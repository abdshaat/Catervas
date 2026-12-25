import fs from "node:fs";
import type { ChatGptConnectorsView, ChatGptItem } from "@catervas/core";
import { sameName, type CodexAccount, type CodexConnector, type CodexPlugin } from "./codex-account.js";
import { CatervasError } from "./errors.js";

/**
 * The connectors and skills of a person's own ChatGPT account, for agents on Codex (owner, 22 December 2026).
 *
 * The account is a ChatGPT plan of the agent's Model center, which Catervas signs in and renews already. Codex loads
 * every connector and every installed plugin of the plan it runs on by itself. So each one is off until the person
 * switches it on for this agent, or adds it at chatgpt.com from this agent's tab.
 */

type Part = "connector" | "plugin";
const PARTS: Part[] = ["connector", "plugin"];

/** What is kept of one plan, in the host's settings. */
interface Saved extends CodexAccount {
  checkedAt: number | null;
  /** The ids that are on. */
  on: Record<Part, string[]>;
  /** The ids that are on and that the account no longer has. */
  gone: string[];
}
/**
 * By the id of the plan's source in the Model center. An agent that moves to a second plan at a limit must not get the
 * Gmail of that plan because the person allowed the Gmail of the first one: both have the same id.
 */
type Plans = Record<string, Saved>;

const EMPTY: Saved = { connectors: [], plugins: [], checkedAt: null, on: { connector: [], plugin: [] }, gone: [] };
const settingKey = (agentId: string) => `chatgpt-connectors/${agentId}`;

/** A list this new is taken as what the account had before a visit to chatgpt.com, without another look. */
const FRESH_MS = 5 * 60_000;
/** How long a visit to chatgpt.com from an agent's tab counts as adding for that agent. */
const CHOOSING_MS = 15 * 60_000;

export interface ChatGptConnectorsHost {
  hostSetting(key: string): string | null;
  setHostSetting(key: string, value: string): void;
  /** The first ChatGPT plan in the agent's Model center, whether it holds another key too, and until when the plan rests. */
  plan(agentId: string): { sourceId: string; name: string; otherKey: boolean; limitedUntil: number | null } | null;
  /** Ask Codex what the account of a plan has. `first` gets what is known before the names of all skills are. */
  read(agentId: string, sourceId: string, first: (account: CodexAccount) => void): Promise<CodexAccount>;
  /** Make sure that the order of the Model center holds the plan. */
  useSource(agentId: string, sourceId: string): void;
  /** The agents of other workspaces that can use a ChatGPT account too, and what the person calls them. */
  elsewhere(agentId: string): { id: string; agent: string; workspace: string | null }[];
  /** Which ChatGPT account a plan is, or null when it cannot be told. Two plans can be one account. */
  accountOf(agentId: string, sourceId: string): string | null;
  /** Tell the dashboards that something of this agent changed. */
  changed(agentId: string): void;
  /** Restart the agent, if it runs, so that it starts with what is on now. */
  restart(agentId: string): void;
}

interface Live {
  /** Counts the reads under way. */
  reading: number;
  problem: string | null;
  justAdded: ChatGptConnectorsView["justAdded"];
  /** What the account had when the person left for chatgpt.com from this tab. */
  choosing: { sourceId: string; had: Set<string>; until: number } | null;
  /** Reads run one after the other, so that a later answer never loses to an earlier one. */
  queue: Promise<unknown>;
}

const listOf = (saved: Saved, part: Part): (CodexConnector | CodexPlugin)[] => (part === "connector" ? saved.connectors : saved.plugins);

interface Item extends Omit<ChatGptItem, "usedBy"> {
  parts: Record<Part, string | null>;
}

/**
 * The account as the person knows it: Linear is one thing there, and to Codex a connector and a plugin with skills. They
 * share a switch when they have one name. A plugin such as "Data Analytics" uses the connectors of many services, and
 * must not switch those on.
 */
function itemsIn(saved: Saved): Item[] {
  const isOn = (part: Part, id: string | null) => id !== null && saved.on[part].includes(id);
  const left = new Set(saved.plugins);
  const gone = (id: string) => saved.gone.includes(id) && { gone: true as const };
  const items: Item[] = saved.connectors.map((connector) => {
    const plugin = [...left].find((each) => connector.plugins.includes(each.name) && (sameName(each.name, connector.name) || (each.builtIn && connector.builtIn)));
    if (plugin) left.delete(plugin);
    return {
      id: connector.id,
      name: connector.name,
      about: plugin?.about ?? connector.about,
      connector: true,
      skills: plugin ? plugin.skills : [],
      on: isOn("connector", connector.id) || isOn("plugin", plugin?.id ?? null),
      builtIn: connector.builtIn,
      page: connector.page,
      ...gone(connector.id),
      parts: { connector: connector.id, plugin: plugin?.id ?? null },
    };
  });
  for (const plugin of left) {
    // Without skills, a plugin gives the agent nothing that has no row already.
    if (plugin.skills?.length === 0) continue;
    items.push({ id: plugin.id, name: plugin.name, about: plugin.about, connector: false, skills: plugin.skills, on: isOn("plugin", plugin.id), builtIn: plugin.builtIn, page: null, ...gone(plugin.id), parts: { connector: null, plugin: plugin.id } });
  }
  return items;
}

export class ChatGptConnectors {
  private readonly live = new Map<string, Live>();

  constructor(
    private readonly host: ChatGptConnectorsHost,
    private readonly now: () => number = Date.now,
  ) {}

  private plans(agentId: string): Plans {
    const raw = this.host.hostSetting(settingKey(agentId));
    return raw === null || raw === "" ? {} : (JSON.parse(raw) as Plans);
  }

  private read(agentId: string, sourceId: string): Saved {
    return this.plans(agentId)[sourceId] ?? EMPTY;
  }

  private write(agentId: string, sourceId: string, saved: Saved): void {
    this.host.setHostSetting(settingKey(agentId), JSON.stringify({ ...this.plans(agentId), [sourceId]: saved }));
  }

  private of(agentId: string): Live {
    let live = this.live.get(agentId);
    if (!live) this.live.set(agentId, (live = { reading: 0, problem: null, justAdded: [], choosing: null, queue: Promise.resolve() }));
    return live;
  }

  view(agentId: string): ChatGptConnectorsView {
    const plan = this.host.plan(agentId);
    const saved = plan ? this.read(agentId, plan.sourceId) : EMPTY;
    const live = this.of(agentId);
    const taken = plan ? this.taken(agentId, plan.sourceId) : new Map<string, NonNullable<ChatGptItem["usedBy"]>>();
    return {
      account: plan && { sourceId: plan.sourceId, name: plan.name },
      items: itemsIn(saved).map(({ parts, ...each }) => ({ ...each, usedBy: (parts.connector !== null && taken.get(parts.connector)) || null })),
      checkedAt: saved.checkedAt,
      checking: live.reading > 0,
      problem: live.problem,
      justAdded: live.justAdded,
      otherKey: plan?.otherKey ?? false,
      limitedUntil: plan?.limitedUntil ?? null,
    };
  }

  /**
   * The connectors of this ChatGPT account that agents of other workspaces have on. A connector's id is the same for
   * every account, so the account counts too.
   */
  private taken(agentId: string, sourceId: string): Map<string, NonNullable<ChatGptItem["usedBy"]>> {
    const taken = new Map<string, NonNullable<ChatGptItem["usedBy"]>>();
    const account = this.host.accountOf(agentId, sourceId);
    if (account === null) return taken;
    for (const { id, agent, workspace } of this.host.elsewhere(agentId)) {
      for (const [source, saved] of Object.entries(this.plans(id))) {
        if (saved.on.connector.length === 0 || this.host.accountOf(id, source) !== account) continue;
        for (const on of saved.on.connector) taken.set(on, { agent, workspace });
      }
    }
    return taken;
  }

  /** What is on for one agent shows in the tabs of the others too. */
  private changedEverywhere(agentId: string): void {
    this.host.changed(agentId);
    for (const { id } of this.host.elsewhere(agentId)) if (Object.keys(this.plans(id)).length > 0) this.host.changed(id);
  }

  /** The plan that the agent has to think with before any other key, because something of its account is on. */
  neededPlan(agentId: string): string | undefined {
    const plan = this.host.plan(agentId);
    if (!plan) return undefined;
    const { on } = this.read(agentId, plan.sourceId);
    return on.connector.length + on.plugin.length > 0 ? plan.sourceId : undefined;
  }

  /**
   * What Codex is started with, as its own settings on the command line, where they go before the agent's own
   * settings file. `sourceId` is the plan the agent starts on, or null for none. `version` is the installed Codex's.
   */
  overrides(agentId: string, sourceId: string | null, version: string | null): string[] {
    const saved = sourceId === null ? EMPTY : this.read(agentId, sourceId);
    // What the account gets later has no name here, so the default is off. Each known one is named too, because a line
    // in the agent's own file would go before the default.
    const table = (part: Part) => {
      const on = new Set(saved.on[part]);
      const each = [...new Set([...listOf(saved, part).map(({ id }) => id), ...on])].map((id) => `${JSON.stringify(id)}={enabled=${on.has(id)}}`);
      return `{${['"_default"={enabled=false}', ...each].join(",")}}`;
    };
    return [
      // On a Mac, Codex otherwise keeps the sign-ins of its MCP servers in the keychain by name and address alone, so
      // agents of two workspaces would share one account of a service. The agent's own folder keeps them apart.
      'mcp_oauth_credentials_store="file"',
      `features.apps=${saved.on.connector.length > 0}`,
      `apps=${table("connector")}`,
      // The switch for all plugins would also take the ones in the agent's own settings file, which are no part of the
      // account. A Codex too old for the default has no other way.
      ...(saved.on.plugin.length === 0 && !knowsPluginDefault(version) ? ["features.plugins=false"] : []),
      `plugins=${table("plugin")}`,
    ];
  }

  refresh(agentId: string): Promise<ChatGptConnectorsView> {
    return this.queued(agentId, () => this.readAgain(agentId));
  }

  /** The person goes to chatgpt.com from this agent's tab: what they add there now is switched on for this agent. */
  choose(agentId: string): Promise<ChatGptConnectorsView> {
    const live = this.of(agentId);
    live.choosing = null;
    live.justAdded = [];
    const plan = this.planOf(agentId);
    const begin = () => {
      const saved = this.read(agentId, plan.sourceId);
      const had = PARTS.flatMap((part) => listOf(saved, part).map((each) => each.id)).filter((id) => !saved.gone.includes(id));
      live.choosing = { sourceId: plan.sourceId, had: new Set(had), until: this.now() + CHOOSING_MS };
    };
    // A look that starts now could end after a quick person connected the first service, and count it as there before.
    const { checkedAt } = this.read(agentId, plan.sourceId);
    if (checkedAt !== null && this.now() - checkedAt < FRESH_MS && live.reading === 0) {
      begin();
      return Promise.resolve(this.view(agentId));
    }
    return this.queued(agentId, async () => {
      if (await this.readAgain(agentId)) begin();
    });
  }

  private planOf(agentId: string): NonNullable<ReturnType<ChatGptConnectorsHost["plan"]>> {
    const plan = this.host.plan(agentId);
    if (!plan) throw new CatervasError(409, "Sign in with ChatGPT first.");
    return plan;
  }

  private queued(agentId: string, work: () => Promise<unknown>): Promise<ChatGptConnectorsView> {
    const live = this.of(agentId);
    live.reading += 1;
    this.host.changed(agentId);
    const done = live.queue
      .then(work)
      .catch((error: unknown) => {
        live.problem = `Catervas could not read the ChatGPT account: ${(error as Error).message}`;
      })
      .then(() => {
        live.reading -= 1;
        this.host.changed(agentId);
        return this.view(agentId);
      });
    live.queue = done;
    return done;
  }

  /** Answers whether the lists were read. */
  private async readAgain(agentId: string): Promise<boolean> {
    const live = this.of(agentId);
    const plan = this.host.plan(agentId);
    if (!plan) {
      live.problem = null;
      return false;
    }
    const { sourceId } = plan;
    const keep = (found: CodexAccount) => this.keep(agentId, sourceId, found);
    return keep(await this.host.read(agentId, sourceId, keep));
  }

  /** Keep what was read, and switch on what the person just added. Answers false when the plan left meanwhile. */
  private keep(agentId: string, sourceId: string, found: CodexAccount): boolean {
    const live = this.of(agentId);
    if (this.host.plan(agentId)?.sourceId !== sourceId) return false;
    // A switch pressed while the account was read counts.
    const now = this.read(agentId, sourceId);
    /** What is on and no longer there keeps its row, so that the person sees why it does not work. */
    const lost = <T extends { id: string }>(part: Part, fresh: T[], before: T[]): T[] => before.filter((each) => now.on[part].includes(each.id) && !fresh.some((one) => one.id === each.id));
    const connectors = lost("connector", found.connectors, now.connectors);
    const plugins = lost("plugin", found.plugins, now.plugins);
    const next: Saved = {
      connectors: [...found.connectors, ...connectors],
      plugins: [...found.plugins, ...plugins],
      checkedAt: this.now(),
      on: { connector: [...now.on.connector], plugin: [...now.on.plugin] },
      gone: [...connectors, ...plugins].map((each) => each.id),
    };
    live.problem = null;
    const { choosing } = live;
    const added: Item[] = [];
    if (choosing && choosing.sourceId === sourceId && this.now() < choosing.until) {
      const fresh = (id: string | null) => id !== null && !choosing.had.has(id) && !next.gone.includes(id);
      // ChatGPT brings new tools of its own now and then. The person did not add those.
      const taken = this.taken(agentId, sourceId);
      const free = (item: Item) => item.parts.connector === null || !taken.has(item.parts.connector);
      for (const item of itemsIn(next)) if (free(item) && !item.builtIn && !item.on && PARTS.some((part) => fresh(item.parts[part]))) added.push(item);
      for (const { parts } of added) {
        for (const part of PARTS) {
          const id = parts[part];
          if (id === null) continue;
          choosing.had.add(id);
          next.on[part].push(id);
        }
      }
    }
    // A plugin that joined a connector shares its switch, so it is on when the switch is.
    const joined = itemsIn(next).filter((item) => item.on && !item.gone && PARTS.some((part) => item.parts[part] !== null && !next.on[part].includes(item.parts[part]!)));
    for (const { parts } of joined) for (const part of PARTS) if (parts[part] !== null && !next.on[part].includes(parts[part]!)) next.on[part].push(parts[part]!);
    this.write(agentId, sourceId, next);
    if (added.length > 0) {
      live.justAdded = [...live.justAdded, ...added.map(({ id, name }) => ({ id, name }))];
      this.host.useSource(agentId, sourceId);
    }
    if (added.length > 0 || joined.length > 0) this.host.restart(agentId);
    this.changedEverywhere(agentId);
    return true;
  }

  /** Switch one thing on or off, with its connector and its skills together. */
  allow(agentId: string, id: string, on: boolean): ChatGptConnectorsView {
    const plan = on ? this.planOf(agentId) : this.host.plan(agentId);
    if (!plan) return this.view(agentId);
    const saved = this.read(agentId, plan.sourceId);
    const item = itemsIn(saved).find((each) => each.id === id);
    if (!item) {
      if (on) throw new CatervasError(404, "This ChatGPT account has nothing with that name.");
      return this.view(agentId);
    }
    if (on && item.gone) throw new CatervasError(409, `Add ${item.name} at chatgpt.com again first.`);
    const other = on && item.parts.connector !== null ? this.taken(agentId, plan.sourceId).get(item.parts.connector) : undefined;
    if (other) throw new CatervasError(409, `${other.workspace ?? other.agent} uses ${item.name} of this ChatGPT account. Each workspace needs its own.`);
    const live = this.of(agentId);
    live.justAdded = live.justAdded.filter((each) => each.id !== id);
    if (item.on !== on) {
      const next = { ...saved, on: { ...saved.on } };
      for (const part of PARTS) {
        const own = item.parts[part];
        next.on[part] = saved.on[part].filter((each) => each !== own);
        if (on && own !== null) next.on[part].push(own);
      }
      if (on) this.host.useSource(agentId, plan.sourceId);
      this.write(agentId, plan.sourceId, next);
      this.host.restart(agentId);
    }
    this.changedEverywhere(agentId);
    return this.view(agentId);
  }

  /** A plan left the Model center, and its choices with it. */
  forgetPlan(agentId: string, sourceId: string): void {
    const { [sourceId]: gone, ...rest } = this.plans(agentId);
    if (gone) this.host.setHostSetting(settingKey(agentId), JSON.stringify(rest));
    const live = this.of(agentId);
    live.problem = null;
    live.justAdded = [];
    live.choosing = null;
    this.changedEverywhere(agentId);
  }

  /** Forget a deleted agent. */
  forget(agentId: string): void {
    this.live.delete(agentId);
    this.host.setHostSetting(settingKey(agentId), "");
    this.changedEverywhere(agentId);
  }
}

/** Whether this Codex reads `plugins._default`, which 0.163 brought. A version that cannot be read counts as new. */
function knowsPluginDefault(version: string | null): boolean {
  const found = /(?<!\d)(\d+)\.(\d+)\.\d+/.exec(version ?? "");
  return !found || Number(found[1]) > 0 || Number(found[2]) >= 163;
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * Write the small program that Codex's bridge starts in place of Codex. It adds the settings to Codex's app server,
 * where they hold for every conversation, also for the short ones that the bridge opens by itself, such as for a title.
 */
export function writeCodexStart(file: string, program: string, overrides: string[]): void {
  const added = overrides.map((each) => ` -c ${quoted(each)}`).join("");
  fs.writeFileSync(file, `#!/bin/sh\n# Catervas writes this file again at each start of the agent.\nif [ "$1" = app-server ]; then exec ${quoted(program)} "$@"${added}; fi\nexec ${quoted(program)} "$@"\n`, { mode: 0o700 });
}
