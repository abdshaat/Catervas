import {
  limitResetsAt,
  limitRestsUntil,
  MODEL_SOURCE_INFO,
  modelKindOfKey,
  modelOrderProblem,
  pickModelSource,
  type ModelAtLimit,
  type ModelCapability,
  type ModelSource,
  type ModelSourceKind,
} from "@catervas/core";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import type { Secrets } from "./vault.js";

/** What the Model center keeps of one agent, apart from the secrets. */
interface Saved {
  sources: ModelSource[];
  order: string[];
  atLimit: ModelAtLimit;
  continueAfterLimit: boolean;
}

/** Where the Model center reads and writes its settings: Catervas's own settings table. */
export interface ModelCenterStore {
  hostSetting(key: string): string | null;
  setHostSetting(key: string, value: string): void;
}

const emptyCenter = (): Saved => ({ sources: [], order: [], atLimit: "fallback", continueAfterLimit: true });

const settingKey = (centerId: string) => `model-center/${centerId}`;
/** Stands where a source's secret would be, for a sign-in that the agent program keeps itself. */
const OWN_SIGN_IN = "kept-by-the-program";

/** Where a source's secret is kept: a key, a token, or for a ChatGPT plan the sign-in file. */
export const modelSecretKey = (centerId: string, sourceId: string) => `model-center/${centerId}/${sourceId}`;

/** The longest name a person can give a source. */
const LABEL_MAX = 60;

/**
 * The Model center (owner, 12 December 2026): any number of keys and subscriptions of each kind, and the order in
 * which they are used. The first in the order is the main one, and each one after it a fallback. The secrets stay in
 * the vault; the dashboard sees only names and the last four characters.
 *
 * Each agent has a Model center of its own (owner, 20 December 2026), so `centerId` is an agent's id. From
 * 12 to 20 December 2026 a workspace had one Model center that all its agents shared, under the workspace's id;
 * `copyCenter` gives each agent its own copy of such a Model center once.
 */
export class ModelCenter {
  constructor(
    private readonly store: ModelCenterStore,
    private readonly vault: Secrets,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether anything was ever saved under this id. */
  has(centerId: string): boolean {
    return this.store.hostSetting(settingKey(centerId)) !== null;
  }

  /**
   * Copy the sources of one Model center that pass `keep` into another, with their secrets, ids, order and limit
   * choices. An id the other already has is left alone, so that a second copy changes nothing.
   */
  copyCenter(fromId: string, toId: string, keep: (source: ModelSource) => boolean): void {
    const from = this.read(fromId);
    const to = this.read(toId);
    const have = new Set(to.sources.map((each) => each.id));
    const sources = [...to.sources];
    for (const source of from.sources) {
      if (have.has(source.id) || !keep(source)) continue;
      const secret = this.vault.get(modelSecretKey(fromId, source.id));
      if (secret === undefined) continue;
      this.vault.set(modelSecretKey(toId, source.id), secret);
      sources.push(source);
    }
    const ids = new Set(sources.map((each) => each.id));
    const order = [...to.order, ...from.order.filter((id) => ids.has(id) && !to.order.includes(id))];
    const fresh = !this.has(toId);
    this.write(toId, {
      sources,
      order,
      atLimit: fresh ? from.atLimit : to.atLimit,
      continueAfterLimit: fresh ? from.continueAfterLimit : to.continueAfterLimit,
    });
  }

  read(centerId: string): Saved {
    const raw = this.store.hostSetting(settingKey(centerId));
    if (raw === null) return emptyCenter();
    const saved = JSON.parse(raw) as Saved;
    const ids = new Set(saved.sources.map((each) => each.id));
    return {
      sources: saved.sources,
      order: saved.order.filter((id) => ids.has(id)),
      atLimit: saved.atLimit === "stop" ? "stop" : "fallback",
      continueAfterLimit: saved.continueAfterLimit !== false,
    };
  }

  private write(centerId: string, saved: Saved): void {
    this.store.setHostSetting(settingKey(centerId), JSON.stringify(saved));
  }

  /**
   * Save a pasted key or Claude token. Its kind comes from where it was added; the start of the key is a check, and a
   * key whose start belongs to another kind, or to none the Model center knows, is refused rather than sent elsewhere.
   * Left without a kind, the start alone decides. A new source joins the end of the order.
   */
  addKey(centerId: string, input: { key: string; kind?: ModelSourceKind; label?: string }): ModelSource {
    const { kind, key } = this.readKey(centerId, input);
    return this.save(centerId, this.read(centerId), { kind, secret: key, end: key.length > 12 ? key.slice(-4) : null, label: input.label });
  }

  /** The kind and the clean text of a pasted key that `addKey` would save. Throws when it would not. */
  readKey(centerId: string, input: { key: string; kind?: ModelSourceKind }): { kind: ModelSourceKind; key: string } {
    const key = input.key.trim();
    if (key === "") throw new CatervasError(400, "The key is empty.");
    if (/\s/.test(key)) throw new CatervasError(400, "A key has no spaces in it. Copy it again, whole.");
    const found = modelKindOfKey(key);
    if (input.kind === "chatgpt") throw new CatervasError(400, "A ChatGPT plan is added by signing in, not with a key.");
    if (found === null) {
      throw new CatervasError(
        400,
        "Catervas does not know this kind of key. It takes keys from Anthropic (sk-ant-), OpenAI (sk-), Google (AIza or AQ.), xAI (xai-) and OpenRouter (sk-or-), and Claude subscription tokens (sk-ant-oat).",
      );
    }
    const kind = input.kind ?? found;
    if (kind !== found) {
      throw new CatervasError(
        400,
        `That looks like ${article(MODEL_SOURCE_INFO[found].name)} ${MODEL_SOURCE_INFO[found].name} key, not ${article(MODEL_SOURCE_INFO[kind].name)} ${MODEL_SOURCE_INFO[kind].name} one. Paste it in the box at the top, and Catervas puts it in its place.`,
      );
    }
    const saved = this.read(centerId);
    for (const source of saved.sources) {
      if (source.kind === kind && this.vault.get(modelSecretKey(centerId, source.id)) === key) {
        throw new CatervasError(409, `This key is already saved, as "${source.label}".`);
      }
    }
    return { kind, key };
  }

  /**
   * Keep the agent's own Claude sign-in as a source, so that it has a place in the order, rests at its limit and is
   * followed by a fallback as any other. There is one for each agent. `place` is where it stood before it ended.
   */
  addSignIn(centerId: string, account: string | null, place: number | null = null): ModelSource {
    const saved = this.read(centerId);
    const source = this.save(centerId, saved, { kind: "claude", secret: OWN_SIGN_IN, end: null, label: account ?? "Claude sign-in", signIn: true });
    if (place !== null && place >= 0) {
      const order = this.read(centerId).order.filter((id) => id !== source.id);
      order.splice(place, 0, source.id);
      this.setOrder(centerId, order);
    }
    return source;
  }

  /** Save a ChatGPT plan: its sign-in file, and the name of the account when it is known. */
  addChatGptPlan(centerId: string, file: string, label?: string): ModelSource {
    return this.save(centerId, this.read(centerId), { kind: "chatgpt", secret: file, end: null, label });
  }

  private save(centerId: string, saved: Saved, input: { kind: ModelSourceKind; secret: string; end: string | null; label?: string; signIn?: true }): ModelSource {
    const info = MODEL_SOURCE_INFO[input.kind];
    let label = (input.label ?? "").trim().slice(0, LABEL_MAX);
    if (label === "") {
      // The end of the key shows on a line of its own, so the name does not repeat it.
      const base = info.subscription ? info.name : `${info.name} key`;
      label = base;
      // Two keys can end alike, and plans have no end at all, so the next is numbered rather than refused.
      for (let n = 2; saved.sources.some((each) => each.label === label); n++) label = `${base} (${n})`;
    }
    const source: ModelSource = {
      id: newId("msrc"),
      kind: input.kind,
      label,
      end: input.end,
      ...(input.signIn && { signIn: true as const }),
      addedAt: this.now(),
      limitedUntil: null,
      lastProblem: null,
    };
    this.vault.set(modelSecretKey(centerId, source.id), input.secret);
    this.write(centerId, { ...saved, sources: [...saved.sources, source], order: [...saved.order, source.id] });
    return source;
  }

  /** Keep only these sources, with their secrets. The rest leave, secrets too. */
  keepOnly(centerId: string, ids: ReadonlySet<string>): void {
    const saved = this.read(centerId);
    for (const source of saved.sources) if (!ids.has(source.id)) this.vault.removePrefix(modelSecretKey(centerId, source.id));
    this.write(centerId, { ...saved, sources: saved.sources.filter((each) => ids.has(each.id)), order: saved.order.filter((id) => ids.has(id)) });
  }

  rename(centerId: string, sourceId: string, label: string): void {
    const name = label.trim().slice(0, LABEL_MAX);
    if (name === "") throw new CatervasError(400, "The name is empty.");
    const saved = this.read(centerId);
    this.find(saved, sourceId);
    this.write(centerId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, label: name } : each)) });
  }

  remove(centerId: string, sourceId: string): void {
    const saved = this.read(centerId);
    this.find(saved, sourceId);
    this.vault.removePrefix(modelSecretKey(centerId, sourceId));
    this.write(centerId, {
      ...saved,
      sources: saved.sources.filter((each) => each.id !== sourceId),
      order: saved.order.filter((id) => id !== sourceId),
    });
  }

  /** The order of use, any length. Every id must be a saved source, each at most once. */
  setOrder(centerId: string, order: string[]): void {
    const saved = this.read(centerId);
    const problem = modelOrderProblem(saved, order);
    if (problem !== null) throw new CatervasError(problem.startsWith("A key") ? 400 : 404, problem);
    this.write(centerId, { ...saved, order });
  }

  setAtLimit(centerId: string, atLimit: ModelAtLimit): void {
    this.write(centerId, { ...this.read(centerId), atLimit });
  }

  setContinueAfterLimit(centerId: string, continueAfterLimit: boolean): void {
    this.write(centerId, { ...this.read(centerId), continueAfterLimit });
  }

  /**
   * The maker refused because of a limit: the source rests until the reset time the maker gave, with a few minutes
   * more, or for an hour when it gave none (`limitRestsUntil`). Then it counts as usable again. Until 19 December 2026
   * every rest lasted an hour from the last refusal, so a refusal at 20:38 kept a Claude subscription off until 21:38
   * although Claude had said that it resets at 21:00. `at` is when the maker refused, on whose clock its words are
   * read: Catervas reads a refusal late when it was down, and "resets 8:10pm" read at 10 PM is not tomorrow's.
   */
  markLimited(centerId: string, sourceId: string, problem: string, timeWords: readonly string[] = [problem], at = this.now()): void {
    const saved = this.read(centerId);
    if (!saved.sources.some((each) => each.id === sourceId)) return;
    // The first words that give a reset time decide it, the error's own before the reply's.
    const withTime = timeWords.find((words) => limitResetsAt(words, at) !== null);
    const until = limitRestsUntil(withTime ?? problem, at);
    const words = problem.replace(/\s+/g, " ").trim().slice(0, 240);
    this.write(centerId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: until, lastProblem: words } : each)) });
  }

  /** Keep what a connection test showed, with the source it was run on. */
  setCapability(centerId: string, sourceId: string, capability: ModelCapability): void {
    const saved = this.read(centerId);
    this.find(saved, sourceId);
    this.write(centerId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, capability } : each)) });
  }

  /** Keep what speaks against a source's key, or null when nothing does. `forgetTest` drops the last test's result. */
  setKeyState(centerId: string, sourceId: string, state: ModelSource["keyState"] | null, forgetTest = false): void {
    const saved = this.read(centerId);
    this.find(saved, sourceId);
    const sources = saved.sources.map((each) => {
      if (each.id !== sourceId) return each;
      const { keyState: _old, capability, ...rest } = each;
      return { ...rest, ...(capability && !forgetTest && { capability }), ...(state && { keyState: state }) };
    });
    this.write(centerId, { ...saved, sources });
  }

  /** The secrets of the other Model centers' sources of this kind, for the isolation check only. They go nowhere else. */
  secretsOfOthers(centerId: string, centerIds: string[], kind: ModelSourceKind): string[] {
    const found: string[] = [];
    for (const other of centerIds) {
      if (other === centerId) continue;
      for (const source of this.read(other).sources) {
        if (source.kind !== kind) continue;
        const secret = this.vault.get(modelSecretKey(other, source.id));
        if (secret !== undefined) found.push(secret);
      }
    }
    return found;
  }

  /** The secret of one source of this workspace, for a check that talks to its maker. */
  secretOf(centerId: string, sourceId: string): string {
    this.find(this.read(centerId), sourceId);
    const secret = this.vault.get(modelSecretKey(centerId, sourceId));
    if (secret === undefined) throw new CatervasError(404, "That key or subscription is not in this agent's Model center.");
    return secret;
  }

  /** The person says to try it again now. */
  clearLimit(centerId: string, sourceId: string): void {
    const saved = this.read(centerId);
    this.find(saved, sourceId);
    this.write(centerId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: null, lastProblem: null } : each)) });
  }

  /** Update a ChatGPT plan's saved sign-in file, after a renewal. */
  updateSecret(centerId: string, sourceId: string, secret: string): void {
    if (!this.read(centerId).sources.some((each) => each.id === sourceId)) return;
    this.vault.set(modelSecretKey(centerId, sourceId), secret);
  }

  /**
   * The source an agent uses: the first in the order that its harness can take and that is not resting at its limit,
   * after the one given in `after` when there is one. The one given in `prefer`, which a person chose in the chat,
   * comes first while it is ready. With `orResting`, the source whose rest ends first when every one rests. Null
   * when there is none.
   */
  pick(
    centerId: string,
    kinds: ReadonlySet<ModelSourceKind>,
    after?: string,
    prefer?: string,
    orResting = false,
  ): { source: ModelSource; secret: string } | null {
    const saved = this.read(centerId);
    const now = this.now();
    const skip = new Set<string>();
    for (;;) {
      const source = pickModelSource(saved, kinds, now, { ...(after !== undefined && { after }), ...(prefer !== undefined && { prefer }), skip, orResting });
      if (!source) return null;
      const secret = this.vault.get(modelSecretKey(centerId, source.id));
      if (secret !== undefined) return { source, secret };
      skip.add(source.id);
    }
  }

  /** Forget everything of an agent that is deleted, or of a workspace's old shared Model center. */
  removeCenter(centerId: string): void {
    this.vault.removePrefix(`${modelSecretKey(centerId, "")}`);
    this.write(centerId, emptyCenter());
  }

  private find(saved: Saved, sourceId: string): ModelSource {
    const source = saved.sources.find((each) => each.id === sourceId);
    if (!source) throw new CatervasError(404, "That key or subscription is not in this agent's Model center.");
    return source;
  }
}

function article(name: string): string {
  return /^[AEIOUx]/.test(name) ? "an" : "a";
}
