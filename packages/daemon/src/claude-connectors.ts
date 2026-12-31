import fs from "node:fs";
import { stripVTControlCharacters } from "node:util";
import type { ClaudeAccount, ClaudeConnector, ClaudeConnectorsView } from "@catervas/core";
import type { AgentTerminal, RunResult } from "@catervas/runtimes";
import { CatervasError } from "./errors.js";

/**
 * The connectors of a person's own Claude account, for agents on Claude Code (owner, 22 December 2026).
 *
 * Claude Code itself signs in, on Anthropic's page, and keeps the sign-in in the agent's own profile. Catervas runs
 * Claude Code's own commands and reads only what they print: the account's email
 * and plan, and the names of its connectors. It never sees the sign-in.
 *
 * One sign-in would give the agent every connector of the account. So Claude Code loads none by itself, and Catervas
 * hands it each one that is on, by its fixed id. A connection belongs to one workspace: an agent of another one, signed
 * in to the same Claude account, cannot have it on, and needs a connection of its own (owner, 22 December 2026).
 */

/** A connector as Claude Code needs it to load this one connection. */
interface Connection extends ClaudeConnector {
  url: string;
}

/** What of an agent is kept, in the host's settings. Nothing secret. */
interface Saved {
  account: ClaudeAccount | null;
  connectors: Connection[];
  checkedAt: number | null;
  /** The ids of the connections that are on. */
  on: string[];
  /** The ids of the connections that the person removed from the list. The account still has them, and names them at each look. */
  removed: string[];
  /**
   * The names that were on in Catervas 0.1.11, which knew no ids. None of them loads until the next look at the account
   * tells which connection each one is.
   */
  allowed?: string[];
  /** The address of each Gmail account by its connection's id, null where no email was sent yet, and when Catervas looked. */
  addresses: Record<string, { address: string | null; at: number }>;
  /** Where the sign-in stood in the Model center's order when it ended, so that a new one takes the same place. */
  place: number | null;
}

const EMPTY: Saved = { account: null, connectors: [], checkedAt: null, on: [], removed: [], addresses: {}, place: null };
const settingKey = (agentId: string) => `claude-connectors/${agentId}`;

const SIGN_IN_MS = 10 * 60_000;
const PAGE_MS = 15_000;
const COMMAND_MS = 30_000;
/** A list this new is taken as what the account had before a visit to claude.ai, without another look. */
const FRESH_MS = 5 * 60_000;
/** How often, and how far apart, Claude Code is asked for the connectors when it answers with none. */
const READ_TRIES = 3;
const READ_PAUSE_MS = 1_500;
/**
 * A run of Claude Code that calls no model: it is asked for its state over its own control messages, and ends. The
 * answer names each connector of the account with its true state and its id. `claude mcp list` is not used: it asks
 * every service, can take half a minute, and says "Connected" also of one that claude.ai has no authorization for.
 */
const LIST_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--settings", '{"syncClaudeAiPlugins":false,"syncClaudeAiSkills":false}'];
const LIST_INPUT = ["initialize", "mcp_status"].map((subtype) => `${JSON.stringify({ type: "control_request", request_id: subtype, request: { subtype } })}\n`).join("");
/**
 * Claude Code tells no address of an account, so for Gmail it is the sender of a sent email (owner, 23 December 2026).
 * The one tool call runs with no model, and only the address is kept.
 */
const GMAIL = "https://gmailmcp.googleapis.com/";
const MAIL_SERVER = "mail";
const MAIL_MS = 20_000;
/** How long after a look that found no sent email the next one comes. */
const NO_ADDRESS_MS = 24 * 60 * 60_000;
/** How long a visit to claude.ai from an agent's tab counts as choosing connectors for that agent. */
const CHOOSING_MS = 15 * 60_000;
/** The addresses a sign-in page of Claude Code may have, so that nothing else is shown to the person as one. */
const PAGE_HOSTS = new Set(["claude.com", "claude.ai", "platform.claude.com"]);

/** How Claude Code marks a connector of the account. */
const ACCOUNT_SCOPE = "claudeai";
const ACCOUNT_TYPE = "claudeai-proxy";
const ACCOUNT_NAME = "claude.ai ";

/** The account in what `claude auth status` printed: null when nobody is signed in with a Claude plan, undefined when it cannot be read. */
export function readAuthStatus(printed: string): ClaudeAccount | null | undefined {
  const from = printed.indexOf("{");
  const to = printed.lastIndexOf("}");
  if (from === -1 || to < from) return undefined;
  let status: Record<string, unknown>;
  try {
    status = JSON.parse(printed.slice(from, to + 1));
  } catch {
    return undefined;
  }
  if (typeof status.loggedIn !== "boolean") return undefined;
  const plan = typeof status.subscriptionType === "string" && status.subscriptionType !== "" ? status.subscriptionType : null;
  // A key or a Console account has no connectors.
  if (!status.loggedIn || (status.authMethod !== "claude.ai" && plan === null)) return null;
  const ends = typeof status.loginExpiresAt === "string" ? Date.parse(status.loginExpiresAt) : NaN;
  return { email: typeof status.email === "string" ? status.email : null, plan, endsAt: Number.isFinite(ends) ? ends : null };
}

/** The account's connectors in what Claude Code answered about its state, or null when it did not answer. */
export function readConnectors(printed: string): Connection[] | null {
  for (const line of printed.split("\n")) {
    if (!line.startsWith("{")) continue;
    let message: { response?: { response?: { mcpServers?: unknown } } };
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    const servers = message.response?.response?.mcpServers;
    if (!Array.isArray(servers)) continue;
    return (servers as { name?: unknown; status?: unknown; scope?: unknown; config?: { id?: unknown; url?: unknown } }[]).flatMap(({ name, status, scope, config }) =>
      typeof name === "string" && scope === ACCOUNT_SCOPE && typeof config?.id === "string" && typeof config.url === "string"
        ? // "pending" is one that still connects: claude.ai has its authorization.
          [{ id: config.id, name: name.startsWith(ACCOUNT_NAME) ? name.slice(ACCOUNT_NAME.length) : name, url: config.url, state: status === "needs-auth" ? "sign-in" : status === "connected" || status === "pending" ? "ready" : "problem" } as const]
        : [],
    );
  }
  return null;
}

interface Mail {
  labelIds?: unknown;
  sender?: unknown;
}

/** The sender of the newest sent email among these. A thread also holds what others wrote, so only the label counts. */
function senderOf(messages: Mail[]): string | null {
  const sent = messages.filter((each) => Array.isArray(each.labelIds) && each.labelIds.includes("SENT")).at(-1);
  return typeof sent?.sender === "string" ? (/(?<![^\s<>"])[^\s<>"]+@[^\s<>"]+/.exec(sent.sender)?.[0] ?? null) : null;
}

/**
 * The talk with Claude Code that finds the address: one thread with a sent email, and that thread whole when the
 * search shows only its newest emails. `address` stays undefined when the mailbox could not be read.
 */
function addressTalk(): { input: string; reply: (line: string) => string | null | undefined; found: { address: string | null | undefined } } {
  const found: { address: string | null | undefined } = { address: undefined };
  const ask = (id: string, request: object) => `${JSON.stringify({ type: "control_request", request_id: id, request })}\n`;
  const call = (tool: string, args: object) => ask(tool, { subtype: "mcp_call", server: MAIL_SERVER, tool: `mcp__${MAIL_SERVER}__${tool}`, arguments: args });
  const reply = (line: string): string | null | undefined => {
    let answer: { request_id?: string; subtype?: string; response?: { structuredContent?: { threads?: { id?: unknown; messages?: Mail[] }[]; messages?: Mail[] } } } | undefined;
    try {
      answer = (JSON.parse(line) as { response?: typeof answer }).response;
    } catch {
      return undefined;
    }
    const content = answer?.response?.structuredContent;
    if (answer?.request_id === "search_threads") {
      if (answer.subtype !== "success" || !content) return null;
      const [thread] = content.threads ?? [];
      found.address = senderOf(thread?.messages ?? []);
      return found.address === null && typeof thread?.id === "string" ? call("get_thread", { threadId: thread.id }) : null;
    }
    if (answer?.request_id === "get_thread") {
      found.address = answer.subtype === "success" && content ? senderOf(content.messages ?? []) : undefined;
      return null;
    }
    return undefined;
  };
  return { input: ask("initialize", { subtype: "initialize" }) + call("search_threads", { query: "in:sent from:me", pageSize: 1 }), reply, found };
}

/** What claude.ai adds to the name of a further account of one service, such as "Gmail 1f2e3d4c" (seen on 22 December 2026). */
const FURTHER_ACCOUNT = / (?:[0-9a-f]{8}|\(\d+\))$/;

/** The service that a connection is an account of. Accounts of one service have one address, and the name of the first one. */
export function serviceOf(connection: { name: string; url: string }, all: readonly { name: string; url: string }[]): string {
  const [first] = all
    .filter((each) => each.url === connection.url && connection.name.startsWith(`${each.name} `))
    .map((each) => each.name)
    .sort((a, b) => a.length - b.length);
  return first ?? connection.name.replace(FURTHER_ACCOUNT, "");
}

/** The connections that show in the agent's list. */
function shown(saved: Saved): Connection[] {
  return saved.connectors.filter((each) => !saved.removed.includes(each.id));
}

/**
 * The connections that are on, as Claude Code takes them: each under a name of Catervas's own and by its fixed id. Two of
 * one service in one agent are told apart by a number.
 */
function serversOf(connections: Connection[]): Record<string, unknown> {
  const servers: Record<string, unknown> = {};
  for (const connection of connections) {
    const { id, url } = connection;
    const base = `claude-${serviceOf(connection, connections).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "connector"}`;
    let key = base;
    for (let n = 2; key in servers; n++) key = `${base}-${n}`;
    servers[key] = { type: ACCOUNT_TYPE, url, id };
  }
  return servers;
}

export interface ClaudeConnectorsHost {
  hostSetting(key: string): string | null;
  setHostSetting(key: string, value: string): void;
  /** Run one of Claude Code's own commands in the agent's environment. `input` is what it reads. */
  run(agentId: string, args: string[], timeoutMs: number, more?: { env: Record<string, string>; input: string; reply?: (line: string) => string | null | undefined }): Promise<RunResult>;
  /**
   * Start its sign-in. `pages` is the file that the page to open is written into. It is null for a program that the
   * person's browser cannot answer, such as one in a container: the page that shows a code is then the page to open.
   */
  signIn(agentId: string): Promise<{ terminal: AgentTerminal; pages: string | null }>;
  /** Keep the sign-in in the agent's Model center as one of its sources, at its former place when it had one. Nothing changes when it is there. */
  addSource(agentId: string, account: string | null, place: number | null): void;
  /** Take the sign-in out of the Model center. Answers the place it had in the order, or null. */
  removeSource(agentId: string): number | null;
  /** Make sure that the order of the Model center holds the sign-in. */
  useSource(agentId: string): void;
  /** Whether the Model center holds another key the agent could use, and until when the sign-in's plan rests. */
  source(agentId: string): { otherKey: boolean; limitedUntil: number | null };
  /** Tell the dashboards that something of this agent changed. */
  changed(agentId: string): void;
  /** Restart the agent, if it runs, so that it starts with what is on now. For a new plan, only when it does not think with the plan yet. */
  restart(agentId: string, why?: "new-plan"): void;
  /** The agents of other workspaces that can use a Claude account too, and what the person calls them. */
  elsewhere(agentId: string): { id: string; agent: string; workspace: string | null }[];
}

interface Live {
  signingIn: {
    terminal: AgentTerminal;
    page: string | null;
    codePage: string | null;
    byCode: boolean;
    /** The code that waits for the program's answer, with what the program printed since it went. */
    sent: { code: string; printed: string } | null;
    /** The program's words when it asked again for the code. */
    codeProblem: string | null;
    end: (problem: string | null) => void;
  } | null;
  /** Counts the reads under way. */
  reading: number;
  problem: string | null;
  justAdded: ClaudeConnectorsView["justAdded"];
  nothingNew: boolean;
  /** The ids of the connections that were ready when the person left for claude.ai from this tab. */
  choosing: { ready: Set<string>; until: number } | null;
  /** Reads run one after the other, so that a later answer never loses to an earlier one. */
  queue: Promise<unknown>;
}

export class ClaudeConnectors {
  private readonly live = new Map<string, Live>();

  constructor(
    private readonly host: ClaudeConnectorsHost,
    private readonly now: () => number = Date.now,
  ) {}

  private read(agentId: string): Saved {
    const raw = this.host.hostSetting(settingKey(agentId));
    if (raw === null || raw === "") return EMPTY;
    const saved = { ...EMPTY, ...(JSON.parse(raw) as Partial<Saved>) };
    // Catervas 0.1.11 kept no ids.
    return { ...saved, connectors: saved.connectors.filter((each) => each.id !== undefined) };
  }

  private write(agentId: string, saved: Saved): void {
    this.host.setHostSetting(settingKey(agentId), JSON.stringify(saved));
  }

  private of(agentId: string): Live {
    let live = this.live.get(agentId);
    if (!live) this.live.set(agentId, (live = { signingIn: null, reading: 0, problem: null, justAdded: [], nothingNew: false, choosing: null, queue: Promise.resolve() }));
    return live;
  }

  view(agentId: string): ClaudeConnectorsView {
    const saved = this.read(agentId);
    const live = this.of(agentId);
    const on = new Set(saved.on);
    const taken = this.taken(agentId);
    const address = (id: string) => saved.addresses[id]?.address ?? taken.get(id)?.address ?? null;
    const usedBy = (id: string) => {
      const other = taken.get(id);
      return other ? { agent: other.agent, workspace: other.workspace } : null;
    };
    return {
      account: saved.account,
      connectors: shown(saved).map(({ id, name, url, state }) => ({ id, name, service: serviceOf({ name, url }, saved.connectors), address: address(id), state, on: on.has(id), usedBy: usedBy(id) })),
      removed: saved.connectors.filter((each) => saved.removed.includes(each.id)).map((each) => ({ id: each.id, name: each.name, service: serviceOf(each, saved.connectors), address: address(each.id) })),
      checkedAt: saved.checkedAt,
      checking: live.reading > 0,
      signingIn: live.signingIn
        ? {
            page: live.signingIn.page,
            codePage: live.signingIn.codePage,
            ...(live.signingIn.byCode && { byCode: true as const }),
            ...(live.signingIn.codeProblem !== null && { codeProblem: live.signingIn.codeProblem }),
          }
        : null,
      problem: live.problem,
      justAdded: live.justAdded,
      nothingNew: live.nothingNew,
      ...this.host.source(agentId),
    };
  }

  /** The connections that agents of other workspaces have on, by id. An id is claude.ai's own, so it is the same in each. */
  private taken(agentId: string): Map<string, { agent: string; workspace: string | null; address: string | null }> {
    const taken = new Map<string, { agent: string; workspace: string | null; address: string | null }>();
    for (const { id, agent, workspace } of this.host.elsewhere(agentId)) {
      const { on, addresses } = this.read(id);
      for (const each of on) taken.set(each, { agent, workspace, address: addresses[each]?.address ?? null });
    }
    return taken;
  }

  /** What is on for one agent shows in the tabs of the others too. */
  private changedEverywhere(agentId: string): void {
    this.host.changed(agentId);
    for (const { id } of this.host.elsewhere(agentId)) if (this.read(id).connectors.length > 0) this.host.changed(id);
  }

  /**
   * Whether the agent has to think with its own Claude sign-in before any other key. Claude Code loads the account's
   * connectors only then: a key or a pasted token in its environment switches them off.
   */
  needsPlan(agentId: string): boolean {
    const saved = this.read(agentId);
    return saved.account !== null && saved.on.length > 0;
  }

  /** What an agent starts with: the settings and connections of each of its conversations, and the variables of its program. */
  launch(agentId: string): { settings: Record<string, unknown>; servers: Record<string, unknown>; env: Record<string, string> } {
    const saved = this.read(agentId);
    // The account's plugins and skills would come with the sign-in too, and nothing in Catervas shows them.
    const never = { syncClaudeAiPlugins: false, syncClaudeAiSkills: false };
    // Claude Code never loads the account's connectors by itself. A conversation that opens before claude.ai answered
    // has none of the connectors in its first replies, so it waits for them, up to Claude Code's own five seconds. Both
    // are the same with and without a connector, because the program reads them only when it starts, and a switch of a
    // connector must not start it again.
    const env = { ENABLE_CLAUDEAI_MCP_SERVERS: "false", MCP_CONNECTION_NONBLOCKING: "0" };
    const on = saved.account === null ? [] : saved.connectors.filter((each) => saved.on.includes(each.id));
    // This setting would also stop the ones that Catervas hands over.
    if (on.length === 0) return { settings: { ...never, disableClaudeAiConnectors: true }, servers: {}, env };
    return { settings: never, servers: serversOf(on), env };
  }

  /** Start Claude Code's own sign-in. Resolves once its page is known, so that the person's press can open it. */
  async signIn(agentId: string): Promise<ClaudeConnectorsView> {
    const live = this.of(agentId);
    if (live.signingIn) return this.view(agentId);
    live.problem = null;
    const { terminal, pages } = await this.host.signIn(agentId);
    // A second press while the first one started its sign-in keeps the first.
    if (live.signingIn) {
      terminal.close();
      return this.view(agentId);
    }
    let printed = "";
    let known: () => void = () => undefined;
    const page = new Promise<void>((resolve) => (known = resolve));
    const look =
      pages === null
        ? undefined
        : setInterval(() => {
            const found = pageIn(pages);
            if (found === null || !live.signingIn || live.signingIn.page !== null) return;
            live.signingIn.page = found;
            known();
            this.host.changed(agentId);
          }, 100);
    const limit = setTimeout(() => state.end("The sign-in took longer than 10 minutes, so Catervas stopped it. Try again."), SIGN_IN_MS);
    limit.unref?.();
    const state = {
      terminal,
      page: null as string | null,
      codePage: null as string | null,
      byCode: pages === null,
      sent: null as { code: string; printed: string } | null,
      codeProblem: null as string | null,
      end: (problem: string | null) => {
        if (live.signingIn !== state) return;
        live.signingIn = null;
        live.problem = problem;
        clearInterval(look);
        clearTimeout(limit);
        if (pages !== null) fs.rmSync(pages, { force: true });
        terminal.close();
        known();
        this.host.changed(agentId);
      },
    };
    live.signingIn = state;
    terminal.onData((data) => {
      printed = (printed + data).slice(-8192);
      if (state.sent !== null) {
        // Claude Code does not end its sign-in for a code that is not whole. It says so and asks again (seen on
        // 24 December 2026), and without this the person's box would wait for an answer that never comes.
        state.sent.printed = (state.sent.printed + data).slice(-4096);
        const refused = askedAgain(state.sent.printed, state.sent.code);
        if (refused !== null) {
          state.sent = null;
          state.codeProblem = refused;
          this.host.changed(agentId);
        }
      }
      if (state.codePage !== null) return;
      // The page is printed on a line of its own, so it is whole once the next line began.
      const found = /(https:\/\/\S+)\r?\n/.exec(stripVTControlCharacters(printed))?.[1];
      if (found === undefined || !isSignInPage(found)) return;
      state.codePage = found;
      if (state.byCode) {
        state.page = found;
        known();
      }
      this.host.changed(agentId);
    });
    terminal.onExit(() => void this.signInEnded(agentId, state, printed));
    this.host.changed(agentId);
    await Promise.race([page, new Promise((resolve) => setTimeout(resolve, PAGE_MS).unref?.())]);
    return this.view(agentId);
  }

  /** The program ended its sign-in by itself: signed in, or with its own words for what went wrong. */
  private async signInEnded(agentId: string, state: NonNullable<Live["signingIn"]>, printed: string): Promise<void> {
    if (this.of(agentId).signingIn !== state) return;
    const wrong = /Couldn't log in: ([^\r\n]+)/.exec(stripVTControlCharacters(printed))?.[1]?.trim();
    if (wrong) return state.end(wrong);
    await this.refresh(agentId);
    state.end(this.read(agentId).account === null ? "The sign-in ended before it was complete. Try again." : this.of(agentId).problem);
    // An agent with no other key takes the plan at once. One that started on it meanwhile goes on undisturbed.
    if (this.read(agentId).account !== null && !this.host.source(agentId).otherKey) this.host.restart(agentId, "new-plan");
  }

  /** The code that Anthropic's page shows when the browser cannot hand the sign-in back by itself. */
  code(agentId: string, code: string): ClaudeConnectorsView {
    const { signingIn } = this.of(agentId);
    if (!signingIn) throw new CatervasError(409, "No sign-in waits for a code. Press Sign in to Claude first.");
    if (/[\s\p{Cc}]/u.test(code)) throw new CatervasError(400, "That is not a code from Claude's page.");
    // This code waits for its own answer, so the words about the code before it go.
    signingIn.sent = { code, printed: "" };
    signingIn.codeProblem = null;
    signingIn.terminal.write(`${code}\r`);
    return this.view(agentId);
  }

  cancel(agentId: string): ClaudeConnectorsView {
    this.of(agentId).signingIn?.end(null);
    return this.view(agentId);
  }

  /** After an update from Catervas 0.1.11: learn which connections the names of that version meant. */
  async upgrade(agentId: string): Promise<void> {
    if ((this.read(agentId).allowed ?? []).length === 0) return;
    await this.refresh(agentId);
    // One that has run on since then has its connectors by their names.
    this.host.restart(agentId);
  }

  /** Read the account and its connectors again. */
  refresh(agentId: string): Promise<ClaudeConnectorsView> {
    return this.queued(agentId, () => this.readAgain(agentId));
  }

  /** The person goes to claude.ai from this agent's tab: what they connect there now is switched on for this agent. */
  choose(agentId: string): Promise<ClaudeConnectorsView> {
    const live = this.of(agentId);
    live.choosing = null;
    live.justAdded = [];
    live.nothingNew = false;
    const begin = () => {
      const ready = this.read(agentId).connectors.filter((each) => each.state === "ready").map((each) => each.id);
      live.choosing = { ready: new Set(ready), until: this.now() + CHOOSING_MS };
    };
    // A look that starts now could end after a quick person connected the first service, and count it as there before.
    const { checkedAt } = this.read(agentId);
    if (checkedAt !== null && this.now() - checkedAt < FRESH_MS && live.reading === 0) {
      begin();
      return Promise.resolve(this.view(agentId));
    }
    return this.queued(agentId, async () => {
      if (await this.readAgain(agentId)) begin();
    });
  }

  private queued(agentId: string, work: () => Promise<unknown>): Promise<ClaudeConnectorsView> {
    const live = this.of(agentId);
    live.reading += 1;
    this.host.changed(agentId);
    const done = live.queue
      .then(work)
      .catch((error: unknown) => {
        live.problem = `Catervas could not read the Claude account: ${(error as Error).message}`;
      })
      .then(() => {
        live.reading -= 1;
        this.host.changed(agentId);
        return this.view(agentId);
      });
    live.queue = done;
    this.lookForAddresses(agentId);
    return done;
  }

  /** After what is under way, so that nobody waits for it. A mailbox that cannot be read shows without its address. */
  private lookForAddresses(agentId: string): void {
    const live = this.of(agentId);
    live.queue = live.queue.then(() => this.readAddresses(agentId)).catch(() => undefined);
  }

  /** Learn the addresses of the Gmail accounts that this agent has on, or that the person has to tell apart. */
  private async readAddresses(agentId: string): Promise<void> {
    const saved = this.read(agentId);
    const { account, on, addresses } = saved;
    if (account === null) return;
    const taken = this.taken(agentId);
    const mail = shown(saved).filter((each) => each.url.startsWith(GMAIL));
    for (const { id, url, state } of mail) {
      const known = addresses[id];
      if (state !== "ready" || taken.has(id) || (!on.includes(id) && mail.length < 2)) continue;
      if (known && (known.address !== null || this.now() - known.at < NO_ADDRESS_MS)) continue;
      const { input, reply, found } = addressTalk();
      const server = JSON.stringify({ mcpServers: { [MAIL_SERVER]: { type: ACCOUNT_TYPE, url, id } } });
      await this.host.run(agentId, [...LIST_ARGS, "--strict-mcp-config", "--mcp-config", server], MAIL_MS, {
        env: { ENABLE_CLAUDEAI_MCP_SERVERS: "false", MCP_CONNECTION_NONBLOCKING: "0" },
        input,
        reply,
      });
      // Read after the wait: the person can sign out or press a switch meanwhile.
      const now = this.read(agentId);
      if (found.address === undefined || now.account?.email !== account.email) continue;
      this.write(agentId, { ...now, addresses: { ...now.addresses, [id]: { address: found.address, at: this.now() } } });
      if (found.address !== null) this.changedEverywhere(agentId);
    }
  }

  /** Answers whether the list was read. */
  private async readAgain(agentId: string): Promise<boolean> {
    const live = this.of(agentId);
    const unread = "Catervas could not read the connectors of this Claude account. Try again in a moment.";
    const account = readAuthStatus((await this.host.run(agentId, ["auth", "status"], COMMAND_MS)).output);
    // Read after the wait: a switch that the person pressed in the meantime counts, and nothing may turn it back.
    const before = this.read(agentId);
    if (account === undefined) {
      live.problem = unread;
      return false;
    }
    if (account === null) {
      live.problem = before.account === null ? live.problem : "The Claude sign-in of this agent ended. Sign in again.";
      // The person's choices stay for a new sign-in to the same account.
      this.write(agentId, { ...before, account: null, place: before.account === null ? before.place : this.host.removeSource(agentId) });
      if (before.account !== null && before.on.length > 0) this.host.restart(agentId);
      return false;
    }
    // Another account's connectors are other connectors, even under the same names.
    const known = before.account === null || before.account.email === account.email ? before : { ...EMPTY, place: this.host.removeSource(agentId) };
    this.host.addSource(agentId, account.email, known.place);
    this.write(agentId, { ...known, account });
    // The agent can think from here on. The list of connectors takes some seconds more, and nobody has to wait for it.
    this.host.changed(agentId);
    const listed = await this.askForConnectors(agentId, known.connectors);
    if (listed === null) {
      live.problem = unread;
      return false;
    }
    // Claude Code leaves a connector out of a list now and then. One that is on stays on, and says that it is not there.
    const missing = known.connectors.filter((each) => known.on.includes(each.id) && !listed.some((one) => one.id === each.id));
    const connectors = [...listed, ...missing.map((each) => ({ ...each, state: "problem" as const }))];
    live.problem = null;
    const { choosing } = live;
    const taken = this.taken(agentId);
    const free = (each: Connection) => each.state === "ready" && !taken.has(each.id) && !known.on.includes(each.id);
    const added = choosing && this.now() < choosing.until ? connectors.filter((each) => free(each) && !choosing.ready.has(each.id)) : [];
    if (choosing && added.length > 0) {
      for (const each of added) choosing.ready.add(each.id);
      live.justAdded = [...live.justAdded, ...added.map((each) => ({ id: each.id, name: serviceOf(each, connectors) }))];
    }
    live.nothingNew = choosing !== null && this.now() < choosing.until && live.justAdded.length === 0;
    // What was on by its name, where the name means one connection and no other workspace has it.
    const { allowed: names = [], ...now } = this.read(agentId);
    const named = connectors.filter((each) => free(each) && names.includes(each.name) && !now.removed.includes(each.id));
    // A switch pressed while the list was read counts.
    const on = [...new Set([...now.on, ...added.map((each) => each.id), ...named.map((each) => each.id)])];
    const more = on.length > now.on.length;
    if (more) this.host.useSource(agentId);
    // One that the person removed and now connected again is back in the list.
    this.write(agentId, { ...now, account, connectors, checkedAt: this.now(), on, removed: now.removed.filter((id) => !on.includes(id)) });
    if (more || known.on.length !== before.on.length) {
      this.host.restart(agentId);
      this.changedEverywhere(agentId);
    }
    return true;
  }

  /**
   * The account's connectors, or null when they cannot be read. Now and then Claude Code names none, with no word of
   * a fault, when it could not reach claude.ai in time (seen on 22 December 2026). So an empty answer is asked for
   * again, and is not believed about an account that had connectors before.
   */
  private async askForConnectors(agentId: string, before: Connection[]): Promise<Connection[] | null> {
    let found: Connection[] | null = null;
    for (let tries = 0; tries < READ_TRIES && !found?.length; tries++) {
      if (tries > 0) await new Promise((resolve) => setTimeout(resolve, READ_PAUSE_MS));
      // Without the variable, Claude Code answers before it knows the account's connectors.
      found = readConnectors((await this.host.run(agentId, LIST_ARGS, COMMAND_MS, { env: { MCP_CONNECTION_NONBLOCKING: "0" }, input: LIST_INPUT })).output) ?? found;
    }
    return found?.length === 0 && before.length > 0 ? null : found;
  }

  allow(agentId: string, id: string, on: boolean): ClaudeConnectorsView {
    const saved = this.read(agentId);
    if (on) {
      if (saved.account === null) throw new CatervasError(409, "Sign in to Claude first.");
      const connector = saved.connectors.find((each) => each.id === id);
      if (!connector) throw new CatervasError(404, "This Claude account has no such connector.");
      if (connector.state !== "ready") throw new CatervasError(409, `Connect ${connector.name} at claude.ai first.`);
      const other = this.taken(agentId).get(id);
      if (other) throw new CatervasError(409, `${other.workspace ?? other.agent} uses this ${connector.name} account. Each workspace needs its own.`);
    }
    this.of(agentId).justAdded = this.of(agentId).justAdded.filter((each) => each.id !== id);
    if (saved.on.includes(id) !== on) {
      if (on) this.host.useSource(agentId);
      this.write(agentId, { ...saved, on: on ? [...saved.on, id] : saved.on.filter((each) => each !== id), removed: on ? saved.removed.filter((each) => each !== id) : saved.removed });
      this.changedEverywhere(agentId);
      this.host.restart(agentId);
      if (on) this.lookForAddresses(agentId);
    }
    return this.view(agentId);
  }

  /**
   * Take a connection off this agent's list, which also switches it off. Claude Code has no command that takes it out
   * of the account, so only its id is kept, and each later look leaves it out.
   */
  remove(agentId: string, id: string): ClaudeConnectorsView {
    if (!this.read(agentId).connectors.some((each) => each.id === id)) throw new CatervasError(404, "This Claude account has no such connector.");
    this.allow(agentId, id, false);
    const saved = this.read(agentId);
    this.write(agentId, { ...saved, removed: [...new Set([...saved.removed, id])] });
    this.host.changed(agentId);
    return this.view(agentId);
  }

  /** Show a removed connection in the list again, switched off. */
  putBack(agentId: string, id: string): ClaudeConnectorsView {
    const saved = this.read(agentId);
    this.write(agentId, { ...saved, removed: saved.removed.filter((each) => each !== id) });
    this.host.changed(agentId);
    this.lookForAddresses(agentId);
    return this.view(agentId);
  }

  async signOut(agentId: string): Promise<ClaudeConnectorsView> {
    this.cancel(agentId);
    return this.queued(agentId, async () => {
      const live = this.of(agentId);
      const result = await this.host.run(agentId, ["auth", "logout"], COMMAND_MS);
      if (result.code !== 0) throw new CatervasError(502, `Claude Code could not sign out: ${stripVTControlCharacters(result.output).trim().slice(-200)}`);
      const had = this.read(agentId);
      live.problem = null;
      live.justAdded = [];
      live.nothingNew = false;
      live.choosing = null;
      this.host.removeSource(agentId);
      this.write(agentId, EMPTY);
      this.changedEverywhere(agentId);
      if (had.account !== null) this.host.restart(agentId);
    });
  }

  /** Forget a deleted agent. */
  forget(agentId: string): void {
    this.of(agentId).signingIn?.end(null);
    this.live.delete(agentId);
    this.host.setHostSetting(settingKey(agentId), "");
    this.changedEverywhere(agentId);
  }

  /** Stop every sign-in that waits, when Catervas closes. */
  close(): void {
    for (const live of this.live.values()) live.signingIn?.end(null);
  }
}

/** The sign-in page that Claude Code asked to open, once it is there. */
function pageIn(file: string): string | null {
  let lines: string[];
  try {
    lines = fs.readFileSync(file, "utf8").split("\n");
  } catch {
    return null;
  }
  return lines.find(isSignInPage) ?? null;
}

/** The words with which Claude Code asks for the code that its page shows. */
const CODE_QUESTION = "Paste code here";
const NOT_TAKEN = "Claude did not take that code. Copy all of the code from Claude's page, then paste it again.";

/**
 * What Claude Code said about a code when it asks for the code again, from what it printed since the code went. Null
 * while it did not ask again: then the code is on its way to Anthropic, and the program ends with the answer. The
 * terminal repeats the code that it got, and that line is never part of the words.
 */
export function askedAgain(printedSince: string, code: string): string | null {
  const text = stripVTControlCharacters(printedSince);
  const at = text.lastIndexOf(CODE_QUESTION);
  // The question on a line of its own, after the line that the code ended.
  if (at === -1 || !text.slice(0, at).includes("\n")) return null;
  const lines = text.slice(0, text.lastIndexOf("\n", at)).split(/\r?\n/).map((line) => line.trim());
  return lines.filter((line) => line !== "" && !line.includes(code)).join(" ") || NOT_TAKEN;
}

function isSignInPage(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === "https:" && PAGE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
