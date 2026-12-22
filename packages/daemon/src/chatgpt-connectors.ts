import fs from "node:fs";
import type { ChatGptConnector, ChatGptConnectorsView, ChatGptPart, ChatGptPlugin } from "@catervas/core";
import type { CodexAccount } from "./codex-account.js";
import { CatervasError } from "./errors.js";

/**
 * The connectors and skills of a person's own ChatGPT account, for agents on Codex (owner, 22 December 2026).
 *
 * The account is a ChatGPT plan of the agent's Model center, which Catervas signs in and renews already. Codex loads
 * every connector and every installed plugin of the plan it runs on by itself. So each one is off until the person
 * switches it on for this agent, or adds it at chatgpt.com from this agent's tab.
 */

/** What is kept of one plan, in the host's settings. */
interface Saved {
  connectors: ChatGptConnector[];
  plugins: ChatGptPlugin[];
  checkedAt: number | null;
  /** The ids that are on. */
  on: Record<ChatGptPart, string[]>;
}
/**
 * By the id of the plan's source in the Model center. An agent that moves to a second plan at a limit must not get the
 * Gmail of that plan because the person allowed the Gmail of the first one: both have the same id.
 */
type Plans = Record<string, Saved>;

const EMPTY: Saved = { connectors: [], plugins: [], checkedAt: null, on: { connector: [], plugin: [] } };
const settingKey = (agentId: string) => `chatgpt-connectors/${agentId}`;

/** A list this new is taken as what the account had before a visit to chatgpt.com, without another look. */
const FRESH_MS = 5 * 60_000;
/** How long a visit to chatgpt.com from an agent's tab counts as adding for that agent. */
const CHOOSING_MS = 15 * 60_000;
const PARTS: ChatGptPart[] = ["connector", "plugin"];

export interface ChatGptConnectorsHost {
  hostSetting(key: string): string | null;
  setHostSetting(key: string, value: string): void;
  /** The first ChatGPT plan in the agent's Model center, whether it holds another key too, and until when the plan rests. */
  plan(agentId: string): { sourceId: string; name: string; otherKey: boolean; limitedUntil: number | null } | null;
  /** Ask Codex what the account of a plan has. */
  read(agentId: string, sourceId: string): Promise<CodexAccount>;
  /** Make sure that the order of the Model center holds the plan. */
  useSource(agentId: string, sourceId: string): void;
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

const listOf = (saved: Saved, part: ChatGptPart): (ChatGptConnector | ChatGptPlugin)[] => (part === "connector" ? saved.connectors : saved.plugins);
const mark = (part: ChatGptPart, id: string) => `${part} ${id}`;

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
    return {
      plan: plan && { sourceId: plan.sourceId, name: plan.name },
      connectors: saved.connectors.map((each) => ({ ...each, on: saved.on.connector.includes(each.id) })),
      plugins: saved.plugins.map((each) => ({ ...each, on: saved.on.plugin.includes(each.id) })),
      checkedAt: saved.checkedAt,
      checking: live.reading > 0,
      problem: live.problem,
      justAdded: live.justAdded,
      otherKey: plan?.otherKey ?? false,
      limitedUntil: plan?.limitedUntil ?? null,
    };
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
    const table = (part: ChatGptPart) => {
      const on = new Set(saved.on[part]);
      const each = [...new Set([...listOf(saved, part).map(({ id }) => id), ...on])].map((id) => `${JSON.stringify(id)}={enabled=${on.has(id)}}`);
      return `{${['"_default"={enabled=false}', ...each].join(",")}}`;
    };
    return [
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
      const had = PARTS.flatMap((part) => listOf(saved, part).filter((each) => !each.gone).map((each) => mark(part, each.id)));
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
    const found = await this.host.read(agentId, sourceId);
    // The plan can leave the Model center while its account is read.
    if (this.host.plan(agentId)?.sourceId !== sourceId) return false;
    // A switch pressed while the account was read counts.
    const now = this.read(agentId, sourceId);
    /** What is on and no longer there keeps its row, so that the person sees why it does not work. */
    const withGone = <T extends { id: string; gone?: true }>(part: ChatGptPart, fresh: T[], before: T[]): T[] => [
      ...fresh,
      ...before.filter((each) => now.on[part].includes(each.id) && !fresh.some((one) => one.id === each.id)).map((each) => ({ ...each, gone: true as const })),
    ];
    const next: Saved = {
      connectors: withGone("connector", found.connectors, now.connectors),
      plugins: withGone("plugin", found.plugins, now.plugins),
      checkedAt: this.now(),
      on: { connector: [...now.on.connector], plugin: [...now.on.plugin] },
    };
    live.problem = null;
    const { choosing } = live;
    const added: ChatGptConnectorsView["justAdded"] = [];
    if (choosing && choosing.sourceId === sourceId && this.now() < choosing.until) {
      for (const part of PARTS) {
        for (const each of listOf(next, part)) {
          if (each.gone || choosing.had.has(mark(part, each.id)) || next.on[part].includes(each.id)) continue;
          choosing.had.add(mark(part, each.id));
          next.on[part].push(each.id);
          added.push({ part, id: each.id, name: each.name });
        }
      }
    }
    this.write(agentId, sourceId, next);
    if (added.length > 0) {
      live.justAdded = [...live.justAdded, ...added];
      this.host.useSource(agentId, sourceId);
      this.host.restart(agentId);
    }
    return true;
  }

  allow(agentId: string, part: ChatGptPart, id: string, on: boolean): ChatGptConnectorsView {
    const plan = on ? this.planOf(agentId) : this.host.plan(agentId);
    if (!plan) return this.view(agentId);
    const saved = this.read(agentId, plan.sourceId);
    const each = listOf(saved, part).find((one) => one.id === id);
    if (on && !each) throw new CatervasError(404, `This ChatGPT account has no such ${part}.`);
    if (on && each?.gone) throw new CatervasError(409, `Add ${each.name} at chatgpt.com again first.`);
    const live = this.of(agentId);
    live.justAdded = live.justAdded.filter((one) => one.part !== part || one.id !== id);
    if (saved.on[part].includes(id) !== on) {
      const ids = saved.on[part].filter((one) => one !== id);
      if (on) {
        ids.push(id);
        this.host.useSource(agentId, plan.sourceId);
      }
      this.write(agentId, plan.sourceId, { ...saved, on: { ...saved.on, [part]: ids } });
      this.host.restart(agentId);
    }
    this.host.changed(agentId);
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
    this.host.changed(agentId);
  }

  /** Forget a deleted agent. */
  forget(agentId: string): void {
    this.live.delete(agentId);
    this.host.setHostSetting(settingKey(agentId), "");
  }
}

/** Whether this Codex reads `plugins._default`, which 0.163 brought. A version that cannot be read counts as new. */
function knowsPluginDefault(version: string | null): boolean {
  const found = /(\d+)\.(\d+)\.\d+/.exec(version ?? "");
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
