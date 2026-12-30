import { EventEmitter } from "node:events";
import { QUESTIONS_AT_FIRST, RUN_QUESTIONS, type QuestionSettings } from "@catervas/core";
import { z } from "zod";
import type { Store } from "./store.js";

const KEY = "questions";

const Change = z.strictObject({
  runs: z.enum(RUN_QUESTIONS).optional(),
  dangers: z.boolean().optional(),
  modePerThread: z.boolean().optional(),
  restart: z.boolean().optional(),
  closeRequest: z.boolean().optional(),
  merge: z.boolean().optional(),
  unseenPullRequests: z.boolean().optional(),
});

/** The person's choices of what Catervas asks (see QuestionSettings in core). They hold for this whole Catervas. */
export class Questions extends EventEmitter<{ changed: [QuestionSettings] }> {
  private now: QuestionSettings;

  constructor(private readonly store: Pick<Store, "hostSetting" | "setHostSetting">) {
    super();
    this.now = { ...QUESTIONS_AT_FIRST, ...this.kept() };
  }

  view(): QuestionSettings {
    return { ...this.now };
  }

  change(body: unknown): QuestionSettings {
    const change = Change.parse(body);
    this.now = { ...this.now, ...(Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as Partial<QuestionSettings>) };
    this.store.setHostSetting(KEY, JSON.stringify(this.now));
    this.emit("changed", this.view());
    return this.view();
  }

  /** What was saved. A value that this version does not know, such as one of a later version, counts as not chosen. */
  private kept(): Partial<QuestionSettings> {
    const saved = this.store.hostSetting(KEY);
    if (saved === null) return {};
    try {
      const read = JSON.parse(saved) as Record<string, unknown>;
      return Object.assign({}, ...Object.entries(Change.shape).map(([key, kind]) => {
        const value = kind.safeParse(read[key]);
        return value.success && value.data !== undefined ? { [key]: value.data } : {};
      })) as Partial<QuestionSettings>;
    } catch {
      return {};
    }
  }
}
