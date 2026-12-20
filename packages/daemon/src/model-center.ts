import {
  limitResetsAt,
  limitRestsUntil,
  MODEL_SOURCE_INFO,
  MODEL_SOURCE_KINDS,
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

/** What the Model center keeps of a workspace, apart from the secrets. */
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

const settingKey = (groupId: string) => `model-center/${groupId}`;
/** Where a source's secret is kept: a key, a token, or for a ChatGPT plan the sign-in file that Goose wrote. */
export const modelSecretKey = (groupId: string, sourceId: string) => `model-center/${groupId}/${sourceId}`;

/** The longest name a person can give a source. */
const LABEL_MAX = 60;

/**
 * The Model center of each workspace (owner, 12 December 2026): any number of keys and subscriptions of each kind,
 * and the order in which the workspace's agents use them. The first in the order is the main one, and each one after
 * it a fallback. The secrets stay in the vault; the dashboard sees only names and the last four characters.
 */
export class ModelCenter {
  constructor(
    private readonly store: ModelCenterStore,
    private readonly vault: Secrets,
    private readonly now: () => number = Date.now,
  ) {}

  read(groupId: string): Saved {
    const raw = this.store.hostSetting(settingKey(groupId));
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

  private write(groupId: string, saved: Saved): void {
    this.store.setHostSetting(settingKey(groupId), JSON.stringify(saved));
  }

  /**
   * Save a pasted key or Claude token. Its kind comes from where it was added; the start of the key is a check, and a
   * key whose start belongs to another kind, or to none the Model center knows, is refused rather than sent elsewhere.
   * Left without a kind, the start alone decides. A new source joins the end of the order.
   */
  addKey(groupId: string, input: { key: string; kind?: ModelSourceKind; label?: string }): ModelSource {
    const key = input.key.trim();
    if (key === "") throw new CatervasError(400, "The key is empty.");
    if (/\s/.test(key)) throw new CatervasError(400, "A key has no spaces in it. Copy it again, whole.");
    const found = modelKindOfKey(key);
    if (input.kind === "chatgpt") throw new CatervasError(400, "A ChatGPT plan is added by signing in, not with a key.");
    if (found === null) {
      throw new CatervasError(
        400,
        "Catervas does not know this kind of key. It takes keys from Anthropic (sk-ant-), OpenAI (sk-), Google (AIza), xAI (xai-) and OpenRouter (sk-or-), and Claude subscription tokens (sk-ant-oat).",
      );
    }
    const kind = input.kind ?? found;
    if (kind !== found) {
      throw new CatervasError(
        400,
        `That looks like ${article(MODEL_SOURCE_INFO[found].name)} ${MODEL_SOURCE_INFO[found].name} key, not ${article(MODEL_SOURCE_INFO[kind].name)} ${MODEL_SOURCE_INFO[kind].name} one. Paste it in the box at the top, and Catervas puts it in its place.`,
      );
    }
    const saved = this.read(groupId);
    for (const source of saved.sources) {
      if (source.kind === kind && this.vault.get(modelSecretKey(groupId, source.id)) === key) {
        throw new CatervasError(409, `This key is already saved, as "${source.label}".`);
      }
    }
    return this.save(groupId, saved, { kind, secret: key, end: key.length > 12 ? key.slice(-4) : null, label: input.label });
  }

  /** Save a ChatGPT plan: the sign-in file that Goose wrote, and the name of the account when it is known. */
  addChatGptPlan(groupId: string, file: string, label?: string): ModelSource {
    return this.save(groupId, this.read(groupId), { kind: "chatgpt", secret: file, end: null, label });
  }

  private save(groupId: string, saved: Saved, input: { kind: ModelSourceKind; secret: string; end: string | null; label?: string }): ModelSource {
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
      addedAt: this.now(),
      limitedUntil: null,
      lastProblem: null,
    };
    this.vault.set(modelSecretKey(groupId, source.id), input.secret);
    this.write(groupId, { ...saved, sources: [...saved.sources, source], order: [...saved.order, source.id] });
    return source;
  }

  rename(groupId: string, sourceId: string, label: string): void {
    const name = label.trim().slice(0, LABEL_MAX);
    if (name === "") throw new CatervasError(400, "The name is empty.");
    const saved = this.read(groupId);
    this.find(saved, sourceId);
    this.write(groupId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, label: name } : each)) });
  }

  remove(groupId: string, sourceId: string): void {
    const saved = this.read(groupId);
    this.find(saved, sourceId);
    this.vault.removePrefix(modelSecretKey(groupId, sourceId));
    this.write(groupId, {
      ...saved,
      sources: saved.sources.filter((each) => each.id !== sourceId),
      order: saved.order.filter((id) => id !== sourceId),
    });
  }

  /** The order of use, any length. Every id must be a saved source, each at most once. */
  setOrder(groupId: string, order: string[]): void {
    const saved = this.read(groupId);
    const problem = modelOrderProblem(saved, order);
    if (problem !== null) throw new CatervasError(problem.startsWith("A key") ? 400 : 404, problem);
    this.write(groupId, { ...saved, order });
  }

  setAtLimit(groupId: string, atLimit: ModelAtLimit): void {
    this.write(groupId, { ...this.read(groupId), atLimit });
  }

  setContinueAfterLimit(groupId: string, continueAfterLimit: boolean): void {
    this.write(groupId, { ...this.read(groupId), continueAfterLimit });
  }

  /**
   * The maker refused because of a limit: the source rests until the reset time the maker gave, with a few minutes
   * more, or for an hour when it gave none (`limitRestsUntil`). Then it counts as usable again. Until 19 December 2026
   * every rest lasted an hour from the last refusal, so a refusal at 20:38 kept a Claude subscription off until 21:38
   * although Claude had said that it resets at 21:00.
   */
  markLimited(groupId: string, sourceId: string, problem: string, timeWords: readonly string[] = [problem]): void {
    const saved = this.read(groupId);
    if (!saved.sources.some((each) => each.id === sourceId)) return;
    const now = this.now();
    // The first words that give a reset time decide it, the error's own before the reply's.
    const withTime = timeWords.find((words) => limitResetsAt(words, now) !== null);
    const until = limitRestsUntil(withTime ?? problem, now);
    const words = problem.replace(/\s+/g, " ").trim().slice(0, 240);
    this.write(groupId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: until, lastProblem: words } : each)) });
  }

  /** Keep what a connection test showed, with the source it was run on. */
  setCapability(groupId: string, sourceId: string, capability: ModelCapability): void {
    const saved = this.read(groupId);
    this.find(saved, sourceId);
    this.write(groupId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, capability } : each)) });
  }

  /** The secrets of every other workspace's sources of this kind, for the isolation check only. They go nowhere else. */
  secretsOfOthers(groupId: string, groupIds: string[], kind: ModelSourceKind): string[] {
    const found: string[] = [];
    for (const other of groupIds) {
      if (other === groupId) continue;
      for (const source of this.read(other).sources) {
        if (source.kind !== kind) continue;
        const secret = this.vault.get(modelSecretKey(other, source.id));
        if (secret !== undefined) found.push(secret);
      }
    }
    return found;
  }

  /** The secret of one source of this workspace, for a check that talks to its maker. */
  secretOf(groupId: string, sourceId: string): string {
    this.find(this.read(groupId), sourceId);
    const secret = this.vault.get(modelSecretKey(groupId, sourceId));
    if (secret === undefined) throw new CatervasError(404, "That key or subscription is not in this workspace's Model center.");
    return secret;
  }

  /** The person says to try it again now. */
  clearLimit(groupId: string, sourceId: string): void {
    const saved = this.read(groupId);
    this.find(saved, sourceId);
    this.write(groupId, { ...saved, sources: saved.sources.map((each) => (each.id === sourceId ? { ...each, limitedUntil: null, lastProblem: null } : each)) });
  }

  /** Update a ChatGPT plan's saved sign-in file, after Goose renewed its tokens in an agent's folder. */
  updateSecret(groupId: string, sourceId: string, secret: string): void {
    if (!this.read(groupId).sources.some((each) => each.id === sourceId)) return;
    this.vault.set(modelSecretKey(groupId, sourceId), secret);
  }

  /**
   * The source an agent uses: the first in the order that its harness can take and that is not resting at its limit,
   * after the one given in `after` when there is one. The one given in `prefer`, which a person chose in the chat,
   * comes first while it is ready. With `orResting`, the source whose rest ends first when every one rests. Null
   * when there is none.
   */
  pick(
    groupId: string,
    kinds: ReadonlySet<ModelSourceKind>,
    after?: string,
    prefer?: string,
    orResting = false,
  ): { source: ModelSource; secret: string } | null {
    const saved = this.read(groupId);
    const now = this.now();
    const skip = new Set<string>();
    for (;;) {
      const source = pickModelSource(saved, kinds, now, { ...(after !== undefined && { after }), ...(prefer !== undefined && { prefer }), skip, orResting });
      if (!source) return null;
      const secret = this.vault.get(modelSecretKey(groupId, source.id));
      if (secret !== undefined) return { source, secret };
      skip.add(source.id);
    }
  }

  /** Forget everything of a workspace that is deleted. */
  removeGroup(groupId: string): void {
    this.vault.removePrefix(`${modelSecretKey(groupId, "")}`);
    this.write(groupId, emptyCenter());
  }

  private find(saved: Saved, sourceId: string): ModelSource {
    const source = saved.sources.find((each) => each.id === sourceId);
    if (!source) throw new CatervasError(404, "That key or subscription is not in this workspace's Model center.");
    return source;
  }
}

function article(name: string): string {
  return /^[AEIOUx]/.test(name) ? "an" : "a";
}

export function isModelKind(value: unknown): value is ModelSourceKind {
  return typeof value === "string" && (MODEL_SOURCE_KINDS as readonly string[]).includes(value);
}
