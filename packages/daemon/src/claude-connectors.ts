import fs from "node:fs";
import { stripVTControlCharacters } from "node:util";
import type { ClaudeAccount, ClaudeConnector, ClaudeConnectorsView } from "@catervas/core";
import type { AgentTerminal, RunResult } from "@catervas/runtimes";
import { CatervasError } from "./errors.js";

/**
 * The connectors of a person's own Claude account, for agents on Claude Code (owner, 22 December 2026).
 *
 * Claude Code itself signs in, on Anthropic's page, and keeps the sign-in in the agent's own profile. Catervas runs
 * Claude Code's own commands (`claude auth`, `claude mcp list`) and reads only what they print: the account's email
 * and plan, and the names of its connectors. It never sees the sign-in.
 *
 * One sign-in would give the agent every connector of the account. So each one is off until the person switches it on
 * for this agent, or connects it at claude.ai from this agent's tab.
 */

/** What of an agent is kept, in the host's settings. Names only. */
interface Saved {
  account: ClaudeAccount | null;
  connectors: ClaudeConnector[];
  checkedAt: number | null;
  /** The names of the connectors that are on. */
  allowed: string[];
  /** Where the sign-in stood in the Model center's order when it ended, so that a new one takes the same place. */
  place: number | null;
}

const EMPTY: Saved = { account: null, connectors: [], checkedAt: null, allowed: [], place: null };
const settingKey = (agentId: string) => `claude-connectors/${agentId}`;

const SIGN_IN_MS = 10 * 60_000;
const PAGE_MS = 15_000;
const COMMAND_MS = 60_000;
/** A list this new is taken as what the account had before a visit to claude.ai, without another look. */
const FRESH_MS = 5 * 60_000;
/** How often, and how far apart, Claude Code is asked for the connectors when it answers with none. */
const READ_TRIES = 3;
const READ_PAUSE_MS = 1_500;
/**
 * A run of Claude Code that calls no model: "/cost" is one of its own commands. Its first line names each connector
 * with its true state. `claude mcp list` says "Connected" also of one, such as Gmail, that claude.ai has no
 * authorization for yet (seen with 2.1.354 on 22 December 2026).
 */
const STATE_ARGS = ["-p", "/cost", "--output-format", "stream-json", "--verbose", "--settings", '{"syncClaudeAiPlugins":false,"syncClaudeAiSkills":false}'];
/** How long a visit to claude.ai from an agent's tab counts as choosing connectors for that agent. */
const CHOOSING_MS = 15 * 60_000;
/** The addresses a sign-in page of Claude Code may have, so that nothing else is shown to the person as one. */
const PAGE_HOSTS = new Set(["claude.com", "claude.ai", "platform.claude.com"]);

const TOOL_PREFIX = "mcp__";
const ACCOUNT_PREFIX = "claude_ai_";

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

/** The account's connectors in what `claude mcp list` printed, or null when it printed something else. */
export function readConnectorList(printed: string): ClaudeConnector[] | null {
  const text = stripVTControlCharacters(printed);
  if (!/Checking MCP server|No MCP servers configured/i.test(text)) return null;
  const found: ClaudeConnector[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^claude\.ai (.+?): (https?:\/\/\S+)\s.*?- (.+)$/.exec(line.trim());
    if (!match) continue;
    const [, name, url, state] = match;
    let host: string;
    try {
      host = new URL(url!).host;
    } catch {
      continue;
    }
    if (found.some((each) => each.name === name)) continue;
    found.push({ name: name!, host, state: /needs auth/i.test(state!) ? "sign-in" : /✔|✓|\bconnected\b/i.test(state!) && !/fail|not /i.test(state!) ? "ready" : "problem" });
  }
  return found;
}

/** The state of each connector in the first line that a run of Claude Code printed, by name. Empty when it names none. */
export function readConnectorStates(printed: string): Map<string, ClaudeConnector["state"]> {
  const states = new Map<string, ClaudeConnector["state"]>();
  for (const line of printed.split("\n")) {
    if (!line.startsWith("{")) continue;
    let message: { type?: unknown; subtype?: unknown; mcp_servers?: unknown };
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.type !== "system" || message.subtype !== "init" || !Array.isArray(message.mcp_servers)) continue;
    for (const { name, status } of message.mcp_servers as { name?: unknown; status?: unknown }[]) {
      if (typeof name !== "string" || !name.startsWith("claude.ai ")) continue;
      // "pending" is one that still connects: claude.ai has its authorization.
      states.set(name.slice("claude.ai ".length), status === "needs-auth" ? "sign-in" : status === "connected" || status === "pending" ? "ready" : "problem");
    }
  }
  return states;
}

/** The name Claude Code gives a connector in its tools: "Microsoft 365" is "claude_ai_Microsoft_365". */
export function connectorKey(name: string): string {
  return `claude.ai ${name}`.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}

/** The connector of the account that a tool belongs to, or null for every other tool. */
export function connectorKeyOfTool(tool: string): string | null {
  if (!tool.startsWith(TOOL_PREFIX + ACCOUNT_PREFIX)) return null;
  const rest = tool.slice(TOOL_PREFIX.length);
  const end = rest.indexOf("__");
  return end === -1 ? rest : rest.slice(0, end);
}

export interface ClaudeConnectorsHost {
  hostSetting(key: string): string | null;
  setHostSetting(key: string, value: string): void;
  /** Run one of Claude Code's own commands in the agent's environment. */
  run(agentId: string, args: string[], timeoutMs: number, env?: Record<string, string>): Promise<RunResult>;
  /** Start its sign-in. `pages` is the file that the page to open is written into. */
  signIn(agentId: string): Promise<{ terminal: AgentTerminal; pages: string }>;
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
  /** Restart the agent, if it runs, so that it starts with what is on now. */
  restart(agentId: string): void;
  /** The command Claude Code runs before each call to one of these connectors. */
  gateCommand: string;
}

interface Live {
  signingIn: { terminal: AgentTerminal; page: string | null; codePage: string | null; end: (problem: string | null) => void } | null;
  /** Counts the reads under way. */
  reading: number;
  problem: string | null;
  justAdded: string[];
  /** The connectors that were ready when the person left for claude.ai from this tab. */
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
    return raw === null || raw === "" ? EMPTY : { ...EMPTY, ...(JSON.parse(raw) as Partial<Saved>) };
  }

  private write(agentId: string, saved: Saved): void {
    this.host.setHostSetting(settingKey(agentId), JSON.stringify(saved));
  }

  private of(agentId: string): Live {
    let live = this.live.get(agentId);
    if (!live) this.live.set(agentId, (live = { signingIn: null, reading: 0, problem: null, justAdded: [], choosing: null, queue: Promise.resolve() }));
    return live;
  }

  view(agentId: string): ClaudeConnectorsView {
    const saved = this.read(agentId);
    const live = this.of(agentId);
    const on = new Set(saved.allowed);
    return {
      account: saved.account,
      connectors: saved.connectors.map((each) => ({ ...each, on: on.has(each.name) })),
      checkedAt: saved.checkedAt,
      checking: live.reading > 0,
      signingIn: live.signingIn ? { page: live.signingIn.page, codePage: live.signingIn.codePage } : null,
      problem: live.problem,
      justAdded: live.justAdded,
      ...this.host.source(agentId),
    };
  }

  /**
   * Whether the agent has to think with its own Claude sign-in before any other key. Claude Code loads the account's
   * connectors only then: a key or a pasted token in its environment switches them off.
   */
  needsPlan(agentId: string): boolean {
    const saved = this.read(agentId);
    return saved.account !== null && saved.allowed.length > 0;
  }

  /** What an agent starts with: the settings of each of its conversations, and the variables of its program. */
  launch(agentId: string): { settings: Record<string, unknown>; env: Record<string, string> } {
    const saved = this.read(agentId);
    // The account's plugins and skills would come with the sign-in too, and nothing in Catervas shows them.
    const never = { syncClaudeAiPlugins: false, syncClaudeAiSkills: false };
    if (saved.account === null || saved.allowed.length === 0) {
      return { settings: { ...never, disableClaudeAiConnectors: true }, env: { ENABLE_CLAUDEAI_MCP_SERVERS: "false" } };
    }
    const off = saved.connectors.filter((each) => !saved.allowed.includes(each.name));
    return {
      settings: {
        ...never,
        deniedMcpServers: off.map((each) => ({ serverName: `claude.ai ${each.name}` })),
        hooks: { PreToolUse: [{ matcher: `^${TOOL_PREFIX}${ACCOUNT_PREFIX}`, hooks: [{ type: "command", command: this.host.gateCommand }] }] },
      },
      env: {},
    };
  }

  /** Whether a call to a connector of the account may go on, asked before each one. */
  check(agentId: string, tool: string): { allow: true } | { allow: false; message: string } {
    const key = connectorKeyOfTool(tool);
    const saved = this.read(agentId);
    if (key !== null && saved.account !== null && saved.allowed.some((name) => connectorKey(name) === key)) return { allow: true };
    return { allow: false, message: "This connector of the person's Claude account is switched off for you. The person can switch it on in your Claude Connectors tab." };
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
    const look = setInterval(() => {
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
      end: (problem: string | null) => {
        if (live.signingIn !== state) return;
        live.signingIn = null;
        live.problem = problem;
        clearInterval(look);
        clearTimeout(limit);
        fs.rmSync(pages, { force: true });
        terminal.close();
        known();
        this.host.changed(agentId);
      },
    };
    live.signingIn = state;
    terminal.onData((data) => {
      printed = (printed + data).slice(-8192);
      if (state.codePage !== null) return;
      // The page is printed on a line of its own, so it is whole once the next line began.
      const found = /(https:\/\/\S+)\r?\n/.exec(stripVTControlCharacters(printed))?.[1];
      if (found === undefined || !isSignInPage(found)) return;
      state.codePage = found;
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
    // An agent with no other key takes the plan at once.
    if (this.read(agentId).account !== null && !this.host.source(agentId).otherKey) this.host.restart(agentId);
  }

  /** The code that Anthropic's page shows when the browser cannot hand the sign-in back by itself. */
  code(agentId: string, code: string): ClaudeConnectorsView {
    const { signingIn } = this.of(agentId);
    if (!signingIn) throw new CatervasError(409, "No sign-in waits for a code. Press Sign in to Claude first.");
    if (/[\s\p{Cc}]/u.test(code)) throw new CatervasError(400, "That is not a code from Claude's page.");
    signingIn.terminal.write(`${code}\r`);
    return this.view(agentId);
  }

  cancel(agentId: string): ClaudeConnectorsView {
    this.of(agentId).signingIn?.end(null);
    return this.view(agentId);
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
    const begin = () => {
      const ready = this.read(agentId).connectors.filter((each) => each.state === "ready").map((each) => each.name);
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
    return done;
  }

  /** Answers whether the list was read. */
  private async readAgain(agentId: string): Promise<boolean> {
    const live = this.of(agentId);
    const unread = "Catervas could not read the connectors of this Claude account. Try again in a moment.";
    const before = this.read(agentId);
    const account = readAuthStatus((await this.host.run(agentId, ["auth", "status"], COMMAND_MS)).output);
    if (account === undefined) {
      live.problem = unread;
      return false;
    }
    if (account === null) {
      live.problem = before.account === null ? live.problem : "The Claude sign-in of this agent ended. Sign in again.";
      // The person's choices stay for a new sign-in to the same account.
      this.write(agentId, { ...before, account: null, place: before.account === null ? before.place : this.host.removeSource(agentId) });
      if (before.account !== null && before.allowed.length > 0) this.host.restart(agentId);
      return false;
    }
    // Another account's connectors are other connectors, even under the same names.
    const known = before.account === null || before.account.email === account.email ? before : { ...EMPTY, place: this.host.removeSource(agentId) };
    this.host.addSource(agentId, account.email, known.place);
    this.write(agentId, { ...known, account });
    const listed = await this.readConnectors(agentId, known.connectors);
    if (listed === null) {
      live.problem = unread;
      return false;
    }
    // Claude Code leaves a connector out of a list now and then. One that is on stays on, and says that it is not there.
    const missing = known.connectors.filter((each) => known.allowed.includes(each.name) && !listed.some((one) => one.name === each.name));
    const connectors = [...listed, ...missing.map((each) => ({ ...each, state: "problem" as const }))];
    live.problem = null;
    const { choosing } = live;
    const added =
      choosing && this.now() < choosing.until
        ? connectors.filter((each) => each.state === "ready" && !choosing.ready.has(each.name) && !known.allowed.includes(each.name)).map((each) => each.name)
        : [];
    if (choosing && added.length > 0) {
      for (const name of added) choosing.ready.add(name);
      live.justAdded = [...live.justAdded, ...added];
    }
    // A switch pressed while the list was read counts.
    const now = this.read(agentId);
    const allowed = [...now.allowed, ...added.filter((name) => !now.allowed.includes(name))];
    if (added.length > 0) this.host.useSource(agentId);
    this.write(agentId, { ...now, account, connectors, checkedAt: this.now(), allowed });
    if (added.length > 0 || known.allowed.length !== before.allowed.length) this.host.restart(agentId);
    return true;
  }

  /**
   * The account's connectors with their true state, or null when they cannot be read. Two answers are put together:
   * the list, for the addresses, and a run, for the states. Now and then Claude Code gives one of them empty or a
   * connector short, with no word of a fault (seen on 22 December 2026), so an empty answer is asked for again, and
   * is not believed about an account that had connectors before.
   */
  private async readConnectors(agentId: string, before: ClaudeConnector[]): Promise<ClaudeConnector[] | null> {
    let listed: ClaudeConnector[] | null = null;
    let states = new Map<string, ClaudeConnector["state"]>();
    for (let tries = 0; tries < READ_TRIES; tries++) {
      if (tries > 0) await new Promise((resolve) => setTimeout(resolve, READ_PAUSE_MS));
      if (!listed?.length) {
        const printed = await this.host.run(agentId, ["mcp", "list"], COMMAND_MS);
        listed = printed.timedOut ? null : (readConnectorList(printed.output) ?? listed);
      }
      // Without the variable, Claude Code answers before it knows the account's connectors.
      if (states.size === 0) states = readConnectorStates((await this.host.run(agentId, STATE_ARGS, COMMAND_MS, { MCP_CONNECTION_NONBLOCKING: "0" })).output);
      if (listed?.length && states.size > 0) break;
    }
    const known = (name: string) => before.find((each) => each.name === name);
    if (listed === null || (listed.length === 0 && states.size === 0 && before.length > 0)) return null;
    const connectors = listed.map((each) => {
      // Without a true state, "Connected" is not enough: what was known before counts, or else a person has to look.
      const state = states.get(each.name) ?? (each.state === "ready" ? (known(each.name)?.state ?? "problem") : each.state);
      return { ...each, state };
    });
    for (const [name, state] of states) {
      if (!connectors.some((each) => each.name === name)) connectors.push({ name, host: known(name)?.host ?? "", state });
    }
    return connectors;
  }

  allow(agentId: string, name: string, on: boolean): ClaudeConnectorsView {
    const saved = this.read(agentId);
    if (on) {
      if (saved.account === null) throw new CatervasError(409, "Sign in to Claude first.");
      const connector = saved.connectors.find((each) => each.name === name);
      if (!connector) throw new CatervasError(404, `This Claude account has no connector named "${name}".`);
      if (connector.state !== "ready") throw new CatervasError(409, `Connect ${name} at claude.ai first.`);
    }
    const allowed = saved.allowed.filter((each) => each !== name);
    if (on) allowed.push(name);
    this.of(agentId).justAdded = this.of(agentId).justAdded.filter((each) => each !== name);
    if (saved.allowed.includes(name) !== on) {
      if (on) this.host.useSource(agentId);
      this.write(agentId, { ...saved, allowed });
      this.host.changed(agentId);
      this.host.restart(agentId);
    }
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
      live.choosing = null;
      this.host.removeSource(agentId);
      this.write(agentId, EMPTY);
      if (had.account !== null) this.host.restart(agentId);
    });
  }

  /** Forget a deleted agent. */
  forget(agentId: string): void {
    this.of(agentId).signingIn?.end(null);
    this.live.delete(agentId);
    this.host.setHostSetting(settingKey(agentId), "");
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

function isSignInPage(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === "https:" && PAGE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
