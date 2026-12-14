import {
  MODEL_LIMIT_PAUSE_MS,
  modelKindOfKey,
  modelOrderProblem,
  modelSourceLabel,
  pickModelSource,
  type ModelAtLimit,
  type ModelCapability,
  type ModelCenterView,
  type ModelSource,
  type ModelSourceKind,
} from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import type { ObjectVault, VaultEntry } from "./vault.js";
import { parseChatGptTokens } from "../../daemon/src/chatgpt-pass.js";

/**
 * The Model center of a workspace in Catervas Cloud (card kcard_2acfb4c71f): the Anthropic API keys, Claude
 * subscription tokens, OpenRouter keys and ChatGPT plans its agents think with, in an order of use. Every model access
 * is the workspace's, shared by all its agents (owner, 12 December 2026). Claude Code takes only the first two. The first in the order is the main one, and each
 * one after it a fallback for when those before it reach their limit, unless the workspace says to stop instead.
 *
 * It takes the place of the workspace's one model key. A key kept the old way becomes the first of the order the
 * first time the Model center is read, so that agents keep their model across the release.
 *
 * The proxy outside each container puts the key in on every model call, so the choice of key is made per call, not
 * at the agent's start. Only the way in is fixed at the start: Claude Code and Cato start differently for an API key,
 * a subscription token, an OpenRouter key and a ChatGPT plan. So each call takes the first usable source of the kind the agent started on, and an
 * agent goes back to the main key by itself once that key's rest is over.
 */

/** What the Model center keeps among the object's own values, apart from the secrets. */
interface Saved {
  sources: ModelSource[];
  order: string[];
  atLimit: ModelAtLimit;
}

/** The two ways a model key reaches Anthropic, as the proxy and the start of a container name them. */
export type ModelKeyKind = "api-key" | "subscription-token";

/** Every way an agent starts on: the two ways to Anthropic, OpenRouter, and a ChatGPT plan. */
export type ModelWay = ModelKeyKind | "openrouter" | "chatgpt";

/** The kinds a cloud workspace takes, as the Model center names them, with the way each reaches its maker. */
const WAY_IN: Partial<Record<ModelSourceKind, ModelWay>> = { anthropic: "api-key", claude: "subscription-token", openrouter: "openrouter", chatgpt: "chatgpt" };

/** The proxy's routes to a maker, and the ways each carries. */
export type CenterRoute = "model" | "chatgpt" | "openrouter";
const ROUTE_WAYS: Record<CenterRoute, readonly ModelWay[]> = { model: ["api-key", "subscription-token"], chatgpt: ["chatgpt"], openrouter: ["openrouter"] };

/** The agent programs that take an OpenRouter key and a ChatGPT plan: Cato only. */
const GOOSE = "goose";

const CENTER_KEY = "catervas.model-center";
/** The way in each agent started on, followed by the agent's id. */
const STARTED_KEY = "catervas.model-started.";
/** Where the source a person chose for an agent in the chat's model list is kept, by agent. */
const PICK_KEY = "catervas.model-pick.";
/** Where a source's secret is kept in the vault. */
const secretName = (sourceId: string) => `model-center/${sourceId}`;
/** The workspace's one model key, as it was kept before the Model center, and its kind. */
const OLD_KEY = "model-key";
const OLD_KIND = "catervas.model-key-kind";
/** A ChatGPT sign-in under way for the Model center. */
const SIGN_IN_KEY = "catervas.model-center-sign-in";

/** A ChatGPT sign-in under way for the Model center: the agent whose container runs it, and the code to type. */
export interface CenterSignIn {
  agentId: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
}

/** The longest a source rests at its limit, and the shortest, whatever the maker says. */
const LONGEST_REST_MS = MODEL_LIMIT_PAUSE_MS;
const SHORTEST_REST_MS = 30_000;

/** The object's own values, as the Model center uses them. */
export interface CenterStorage {
  get<T>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): boolean;
}

/** A source and its secret, as the proxy needs it for one call. */
export interface ModelCredential {
  sourceId: string;
  key: string;
  kind: ModelWay;
}

/** Why no source can be given for a call: none at all, all resting, or only ones the agent did not start on. */
export type NoCredential = { why: "none" | "resting" | "restart" | "stopped"; words: string };

export const CENTER_WORDS = {
  none: "This workspace has no model key yet, so its agents cannot answer. Catervas provides no AI model. An Owner adds a key in the Model center, in the workspace's Settings.",
  resting:
    "Every key in this workspace's Model center is at its limit for now. An Owner can add another key in the Model center, in the workspace's Settings, or wait until a key's limit ends.",
  restart:
    "The key this agent used reached its limit. The next one in the Model center reaches the model another way, so the agent changes to it the next time it starts. Send your message again after the agent sleeps, or stop it in its settings.",
  stopped:
    "The main key of this workspace reached its limit, and its Model center is set to stop at a limit. An Owner can set it to use the next key, in the Model center in the workspace's Settings.",
  tokensOff: "That is a Claude subscription token, and this Catervas takes only Anthropic API keys. Paste an API key from platform.claude.com instead.",
  otherMaker:
    "Catervas Cloud takes Anthropic API keys, Claude subscription tokens, OpenRouter keys and ChatGPT plans. Keys from OpenAI, Google and xAI work in Catervas on your own computer.",
  unknown: "That does not look like an Anthropic API key (sk-ant-), a Claude subscription token (sk-ant-oat) or an OpenRouter key (sk-or-). Paste the whole key, with no spaces.",
  chatgptEnded: "The ChatGPT sign-in of this plan ended. An Owner removes the plan in the Model center and adds it again.",
  notThere: "That key or subscription is not in this workspace's Model center.",
} as const;

/**
 * A key as a person pasted it, checked, with its kind. The Worker checks it before passing it on, because a refusal
 * thrown inside an object reaches the Worker only as a failure, without its words.
 */
export function cloudModelKeyFrom(key: unknown, tokens: boolean): { key: string; kind: "anthropic" | "claude" | "openrouter" } {
  const clean = typeof key === "string" ? key.trim() : "";
  if (clean.length < 20 || clean.length > 400 || /\s/.test(clean)) throw new CatervasError(400, CENTER_WORDS.unknown);
  const kind = modelKindOfKey(clean);
  if (kind === "claude") {
    if (!tokens) throw new CatervasError(400, CENTER_WORDS.tokensOff);
    return { key: clean, kind };
  }
  if (kind === "anthropic" || kind === "openrouter") return { key: clean, kind };
  if (kind === "openai" || kind === "google" || kind === "xai") throw new CatervasError(400, CENTER_WORDS.otherMaker);
  throw new CatervasError(400, CENTER_WORDS.unknown);
}

/** How long a source rests after a refusal for a limit: what the maker said in `retry-after`, or an hour. */
export function restAfter(retryAfter: string | null): number {
  const seconds = retryAfter === null ? NaN : Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return LONGEST_REST_MS;
  return Math.min(LONGEST_REST_MS, Math.max(SHORTEST_REST_MS, seconds * 1000));
}

/** Whether any source of the workspace's Model center has passed its connection test. Read as it is kept, with no waiting. */
export function centerHasUsableSource(kv: CenterStorage): boolean {
  return (kv.get<Saved>(CENTER_KEY)?.sources ?? []).some((source) => source.capability?.usable === true);
}

export class CloudModelCenter {
  constructor(
    private readonly kv: CenterStorage,
    private readonly vault: ObjectVault,
    private readonly takesTokens: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The kinds an agent program takes here, or with no program every kind the workspace offers. A Claude token is
   * left out where the deployment stopped taking them; an OpenRouter key and a ChatGPT plan reach Cato only.
   */
  kinds(harnessId: string | null = null): Set<ModelSourceKind> {
    const kinds = new Set<ModelSourceKind>(["anthropic"]);
    if (this.takesTokens()) kinds.add("claude");
    if (harnessId === null || harnessId === GOOSE) {
      kinds.add("openrouter");
      kinds.add("chatgpt");
    }
    return kinds;
  }

  /** The Model center, with a key kept the old way moved in as the first of the order. */
  async read(): Promise<Saved> {
    const kept = this.kv.get<Saved>(CENTER_KEY);
    if (kept) {
      const ids = new Set(kept.sources.map((each) => each.id));
      return { sources: kept.sources, order: kept.order.filter((id) => ids.has(id)), atLimit: kept.atLimit === "stop" ? "stop" : "fallback" };
    }
    const fresh: Saved = { sources: [], order: [], atLimit: "fallback" };
    const old = await this.vault.get(OLD_KEY);
    const entry = this.vault.entry(OLD_KEY);
    if (old === undefined || entry === null) {
      this.kv.put(CENTER_KEY, fresh);
      return fresh;
    }
    const kind: ModelSourceKind = old.startsWith("sk-ant-oat") ? "claude" : "anthropic";
    const source: ModelSource = {
      id: newSourceId(),
      kind,
      label: modelSourceLabel(fresh, kind),
      end: old.length > 12 ? old.slice(-4) : null,
      addedAt: entry.savedAt,
      limitedUntil: null,
      lastProblem: null,
    };
    await this.vault.set(secretName(source.id), old, entry.savedBy);
    const moved: Saved = { ...fresh, sources: [source], order: [source.id] };
    this.kv.put(CENTER_KEY, moved);
    this.vault.remove(OLD_KEY);
    this.kv.delete(OLD_KIND);
    return moved;
  }

  private write(saved: Saved): void {
    this.kv.put(CENTER_KEY, saved);
  }

  /** The Model center as the dashboard sees it: names and the last four characters, never a key. */
  async view(agents: ModelCenterView["agents"]): Promise<ModelCenterView> {
    const saved = await this.read();
    const signIn = this.signIn();
    const signingIn = signIn ? { page: signIn.verificationUrl, code: signIn.userCode, expiresAt: signIn.expiresAt } : null;
    return { sources: saved.sources, order: saved.order, atLimit: saved.atLimit, agents, signingIn, kinds: [...this.kinds()] };
  }

  /** A ChatGPT sign-in under way for the Model center, run by one Cato agent's container, or null. */
  signIn(): CenterSignIn | null {
    const kept = this.kv.get<CenterSignIn>(SIGN_IN_KEY);
    return kept && kept.expiresAt > this.now() ? kept : null;
  }

  setSignIn(signIn: CenterSignIn | null): void {
    if (signIn) this.kv.put(SIGN_IN_KEY, signIn);
    else this.kv.delete(SIGN_IN_KEY);
  }

  /**
   * Save a ChatGPT plan that an agent's container signed in to. A plan of an account already saved takes the new
   * sign-in in place of the old one, so that signing in again repairs a plan whose sign-in ended.
   */
  async addChatGpt(file: string, personId: string, label: string | null): Promise<ModelSource> {
    const tokens = parseChatGptTokens(file);
    if (!tokens) throw new CatervasError(502, "The ChatGPT sign-in file could not be read.");
    const saved = await this.read();
    for (const source of saved.sources.filter((each) => each.kind === "chatgpt")) {
      const kept = parseChatGptTokens((await this.vault.get(secretName(source.id))) ?? "");
      if (kept?.account_id && kept.account_id === tokens.account_id) {
        await this.vault.set(secretName(source.id), JSON.stringify(tokens), personId);
        this.write({ ...saved, sources: saved.sources.map((each) => (each.id === source.id ? { ...each, limitedUntil: null, lastProblem: null } : each)) });
        return source;
      }
    }
    return this.addKey({ key: JSON.stringify(tokens), kind: "chatgpt", ...(label && { label }) }, personId);
  }

  /** Save a checked key at the end of the order, or at its start when `first`. The same key twice is refused. */
  async addKey(input: { key: string; kind: "anthropic" | "claude" | "openrouter" | "chatgpt"; label?: string; first?: boolean }, personId: string): Promise<ModelSource> {
    const saved = await this.read();
    for (const source of saved.sources) {
      if ((await this.vault.get(secretName(source.id))) === input.key) {
        if (input.first) this.write({ ...saved, order: [source.id, ...saved.order.filter((id) => id !== source.id)] });
        else throw new CatervasError(409, `This key is already saved, as "${source.label}".`);
        return source;
      }
    }
    const source: ModelSource = {
      id: newSourceId(),
      kind: input.kind,
      label: modelSourceLabel(saved, input.kind, input.label),
      end: input.kind !== "chatgpt" && input.key.length > 12 ? input.key.slice(-4) : null,
      addedAt: this.now(),
      limitedUntil: null,
      lastProblem: null,
    };
    await this.vault.set(secretName(source.id), input.key, personId);
    this.write({ ...saved, sources: [...saved.sources, source], order: input.first ? [source.id, ...saved.order] : [...saved.order, source.id] });
    return source;
  }

  async rename(sourceId: string, label: string): Promise<void> {
    const name = label.trim().slice(0, 60);
    if (name === "") throw new CatervasError(400, "The name is empty.");
    const saved = await this.read();
    this.find(saved, sourceId);
    this.write({ ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, label: name } : each)) });
  }

  async remove(sourceId: string): Promise<void> {
    const saved = await this.read();
    this.find(saved, sourceId);
    this.vault.remove(secretName(sourceId));
    this.write({ ...saved, sources: saved.sources.filter((each) => each.id !== sourceId), order: saved.order.filter((id) => id !== sourceId) });
  }

  async setOrder(order: unknown): Promise<void> {
    if (!Array.isArray(order) || order.some((id) => typeof id !== "string")) throw new CatervasError(400, "The order is a list of the ids of keys.");
    const saved = await this.read();
    const problem = modelOrderProblem(saved, order as string[]);
    if (problem !== null) throw new CatervasError(problem.startsWith("A key") ? 400 : 404, problem);
    this.write({ ...saved, order: order as string[] });
  }

  async setAtLimit(atLimit: unknown): Promise<void> {
    if (atLimit !== "fallback" && atLimit !== "stop") throw new CatervasError(400, 'Say "fallback" or "stop".');
    this.write({ ...(await this.read()), atLimit });
  }

  async clearLimit(sourceId: string): Promise<void> {
    const saved = await this.read();
    this.find(saved, sourceId);
    this.write({ ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: null, lastProblem: null } : each)) });
  }

  /** Keep what a connection test showed with its source. */
  async setCapability(sourceId: string, capability: ModelCapability): Promise<void> {
    const saved = await this.read();
    this.find(saved, sourceId);
    this.write({ ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, capability } : each)) });
  }

  /** The kind of a source of this workspace, or a refusal that says nothing of other workspaces' sources. */
  async sourceOf(sourceId: string): Promise<ModelSource> {
    return this.find(await this.read(), sourceId);
  }

  /** The maker refused a call for a limit: the source rests for the time given, then counts as usable again. */
  async markLimited(sourceId: string, problem: string, restMs: number): Promise<void> {
    const saved = await this.read();
    if (!saved.sources.some((each) => each.id === sourceId)) return;
    const words = problem.replace(/\s+/g, " ").trim().slice(0, 240);
    const until = this.now() + restMs;
    this.write({ ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: until, lastProblem: words } : each)) });
  }

  /** A source's secret: a key, or for a ChatGPT plan the sign-in file. */
  secretOf(sourceId: string): Promise<string | undefined> {
    return this.vault.get(secretName(sourceId));
  }

  /** Keep a ChatGPT plan's renewed sign-in file. */
  async updateSecret(sourceId: string, secret: string): Promise<void> {
    if (!(await this.read()).sources.some((each) => each.id === sourceId)) return;
    await this.vault.set(secretName(sourceId), secret, this.vault.entry(secretName(sourceId))?.savedBy ?? null);
  }

  /**
   * An agent is about to start: the way in of the source it will use first, written down for it, so that every call
   * it makes after takes a key of that way in. Null when the workspace has no usable source for its program.
   */
  async startFor(agentId: string, harnessId: string | null = null): Promise<{ way: ModelWay; source: ModelSource } | null> {
    const first = await this.inUse(null, harnessId, this.chosen(agentId));
    if (!first) {
      this.kv.delete(STARTED_KEY + agentId);
      return null;
    }
    const way = WAY_IN[first.kind] ?? null;
    if (!way) return null;
    this.kv.put(STARTED_KEY + agentId, way);
    return { way, source: first };
  }

  /** The way in an agent started on, or null for an agent that started before the Model center. */
  startedOn(agentId: string): ModelWay | null {
    return this.kv.get<ModelWay>(STARTED_KEY + agentId) ?? null;
  }

  /** Forget what was kept for an agent that was deleted. */
  forgetAgent(agentId: string): void {
    this.kv.delete(STARTED_KEY + agentId);
    this.kv.delete(PICK_KEY + agentId);
  }

  /**
   * A person chose a model of this source in the agent's chat: the agent starts on it and takes it first for each
   * call while it is usable, before the order. Null goes back to the order.
   */
  choose(agentId: string, sourceId: string | null): void {
    if (sourceId === null) this.kv.delete(PICK_KEY + agentId);
    else this.kv.put(PICK_KEY + agentId, sourceId);
  }

  /** The source a person chose for an agent, or null. */
  chosen(agentId: string): string | null {
    return this.kv.get<string>(PICK_KEY + agentId) ?? null;
  }

  /** The way in of a source's kind, or null for a kind the cloud does not carry. */
  wayOf(kind: ModelSourceKind): ModelWay | null {
    return WAY_IN[kind] ?? null;
  }

  /**
   * The key for one model call of an agent: the first usable source of the way in the agent started on, leaving out
   * the ids in `skip`. An agent that started before the Model center started on the old key, which is now the first
   * of the order, so it takes the first usable source of any kind.
   */
  async credentialFor(agentId: string, skip: ReadonlySet<string> = new Set(), harnessId: string | null = null, route: CenterRoute = "model"): Promise<ModelCredential | NoCredential> {
    const saved = await this.read();
    const kinds = this.kinds(harnessId);
    const ways = ROUTE_WAYS[route];
    const usable = saved.order.map((id) => saved.sources.find((each) => each.id === id)).filter((each): each is ModelSource => each !== undefined && kinds.has(each.kind));
    if (usable.length === 0) return { why: "none", words: CENTER_WORDS.none };
    const started = this.startedOn(agentId);
    const now = this.now();
    // The source a person chose in the chat comes first, and is the main one for this agent.
    const picked = this.chosen(agentId);
    const ordered = picked && usable.some((each) => each.id === picked) ? [usable.find((each) => each.id === picked)!, ...usable.filter((each) => each.id !== picked)] : usable;
    // At "stop" only the main source is used, and a call is refused while it rests.
    const candidates = saved.atLimit === "stop" ? ordered.slice(0, 1) : ordered;
    let other = false;
    for (const source of candidates) {
      if (skip.has(source.id)) continue;
      if (source.limitedUntil !== null && source.limitedUntil > now) continue;
      const way = WAY_IN[source.kind];
      if (!way) continue;
      if (!ways.includes(way) || (started !== null && way !== started)) {
        other = true;
        continue;
      }
      const key = await this.vault.get(secretName(source.id));
      if (key === undefined) continue;
      return { sourceId: source.id, key, kind: way };
    }
    if (saved.atLimit === "stop") return { why: "stopped", words: CENTER_WORDS.stopped };
    if (other) {
      // The agent starts on the next way in when it starts again.
      this.kv.delete(STARTED_KEY + agentId);
      return { why: "restart", words: CENTER_WORDS.restart };
    }
    return { why: "resting", words: CENTER_WORDS.resting };
  }

  /** The first usable source with a secret kept, of any kind an Anthropic way takes, or null. */
  private async first(): Promise<ModelSource | null> {
    return this.inUse(null);
  }

  /** The source an agent of the given way in and program uses now, for the dashboard, or null for none. */
  async inUse(started: ModelWay | null, harnessId: string | null = null, picked: string | null = null): Promise<ModelSource | null> {
    const saved = await this.read();
    const kinds = this.kinds(harnessId);
    const inOrder = saved.order.map((id) => saved.sources.find((each) => each.id === id)).filter((each): each is ModelSource => each !== undefined && kinds.has(each.kind));
    // The source a person chose in the chat comes first.
    const usable = picked && inOrder.some((each) => each.id === picked) ? [inOrder.find((each) => each.id === picked)!, ...inOrder.filter((each) => each.id !== picked)] : inOrder;
    // At "stop" only the main source counts, as for a call.
    const center = { sources: usable, order: (saved.atLimit === "stop" ? usable.slice(0, 1) : usable).map((each) => each.id) };
    const allowed = new Set([...kinds].filter((kind) => started === null || WAY_IN[kind] === started));
    const skip = new Set<string>();
    for (;;) {
      const source = pickModelSource(center, allowed, this.now(), { skip });
      if (!source) return null;
      if (this.vault.entry(secretName(source.id))) return source;
      skip.add(source.id);
    }
  }

  /**
   * The old single-key status, for the dashboard's parts that only ask whether the agents have a model: saved when
   * the order holds a usable source, of the kind of the main one.
   */
  async status(): Promise<{ saved: boolean; kind?: ModelKeyKind } & Partial<VaultEntry>> {
    const main = await this.first();
    if (!main) return { saved: false };
    const entry = this.vault.entry(secretName(main.id));
    const way = WAY_IN[main.kind];
    return { saved: true, kind: way === "subscription-token" ? "subscription-token" : "api-key", ...(entry ?? {}) };
  }

  /** Remove the main source, for the old route that forgot the workspace's one key. */
  async removeMain(): Promise<void> {
    const main = await this.first();
    if (main) await this.remove(main.id);
  }

  private find(saved: Saved, sourceId: string): ModelSource {
    const source = saved.sources.find((each) => each.id === sourceId);
    if (!source) throw new CatervasError(404, CENTER_WORDS.notThere);
    return source;
  }
}

function newSourceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `msrc_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
