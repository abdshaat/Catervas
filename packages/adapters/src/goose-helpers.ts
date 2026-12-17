import type { AgentEvent, ToolKind } from "@catervas/core";

/**
 * Cato's helpers (card kcard_f47c6ac7d5, 17 December 2026). A wire capture of goose-acp 1.62.0 showed how Goose runs
 * a helper that its `delegate` tool starts:
 *
 * - The delegate call finishes at once with "Delegated to subagent <id>" and `_meta.goose.subagentSessionId`, and the
 *   helper then works while the lead's turn waits. So the call is kept running here until the helper ends.
 * - Goose tells the helper's start and end only to a client that declares its own notices
 *   (`clientCapabilities._meta.goose.customNotifications`), as `status_message` notices: "Running subagent <id> …",
 *   "Subagent <id> completed", "Subagent <id> failed: <reason>". A stopped helper sends no notice.
 * - Goose sends none of the helper's steps. Its record of the helper, `_goose/unstable/session/export`, answers while
 *   the helper works, with the helper's service, model and conversation. So it is read every few seconds, and each
 *   new step and word goes on, marked with the delegate call as its `parent`, as Claude Code marks a subagent's steps.
 */

/** How often a working helper's record is read. */
export const HELPER_READ_MS = 2_000;

/** How long the end of the lead's turn waits for the last read of its helpers. */
const LAST_READ_MS = 5_000;

/** The tool with which a Goose helper hands back its answer, which is the helper's answer and not a step. */
const FINAL_OUTPUT = "final_output";

type Request = (method: string, params: unknown) => Promise<any>;
type Emit = (sessionId: string, event: AgentEvent) => void;

interface Helper {
  /** The lead's conversation. */
  sessionId: string;
  /** The delegate call that started it, which marks every step it took. */
  callId: string;
  /** Goose's id for the helper's own conversation. */
  childId: string;
  /** The ids of its messages already passed on. */
  seen: Set<string>;
  /** The steps it started that have not finished yet, with their input as JSON. */
  open: Map<string, string>;
  model: string | null;
  answer: string | null;
  timer: ReturnType<typeof setInterval> | null;
  reading: Promise<void> | null;
  /** Set once its end began, so that a notice and the end of the turn end it once. */
  ending: Promise<void> | null;
  ended: boolean;
}

/** What Goose's notices say of a helper. */
export function readHelperNotice(message: string): { childId: string; state: "started" | "completed" | "failed"; reason: string | null } | null {
  const started = /^Running subagent (\S+)/.exec(message);
  if (started) return { childId: started[1]!, state: "started", reason: null };
  const completed = /^Subagent (\S+) completed\b/.exec(message);
  if (completed) return { childId: completed[1]!, state: "completed", reason: null };
  const failed = /^Subagent (\S+) failed: ?([\s\S]*)$/.exec(message);
  if (failed) return { childId: failed[1]!, state: "failed", reason: failed[2]!.trim() || null };
  return null;
}

/** What kind of step a Goose tool is, by its name, for the symbol the chat draws beside it. */
function kindOf(name: string): ToolKind {
  if (/shell|command/i.test(name)) return "execute";
  if (/^(edit|write)$|__(edit|write)/i.test(name)) return "edit";
  if (/^(tree|read|read_image|load)$|__(tree|read)/i.test(name)) return "read";
  return "other";
}

/** The answer a helper handed back with final_output: its summary, or the whole input as text. */
function answerOf(input: unknown): string | null {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const values = Object.values(input as Record<string, unknown>);
    if (values.length === 1 && typeof values[0] === "string") return values[0].trim() || null;
    return JSON.stringify(input, null, 2);
  }
  return typeof input === "string" && input.trim() !== "" ? input.trim() : null;
}

const record = (value: unknown): Record<string, any> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {});

export class GooseHelpers {
  private readonly helpers = new Map<string, Helper>();
  /**
   * The messages already passed on for helpers that ended, by Goose's id, for the most recent ones. A delegate call
   * with `resume` goes on in the same helper record, and only what is new in it is passed on under the new call.
   */
  private readonly endedSeen = new Map<string, Set<string>>();

  constructor(
    private readonly request: Request,
    private readonly emit: Emit,
    private readonly readEvery = HELPER_READ_MS,
  ) {}

  /** Whether a delegate call started this helper, by Goose's id for it. */
  has(childId: string): boolean {
    return this.helpers.has(childId);
  }

  /** A delegate call answered with the helper's id: the helper works from now on. */
  started(sessionId: string, callId: string, childId: string): void {
    if (this.helpers.has(childId)) return;
    const helper: Helper = { sessionId, callId, childId, seen: new Set(this.endedSeen.get(childId) ?? []), open: new Map(), model: null, answer: null, timer: null, reading: null, ending: null, ended: false };
    this.helpers.set(childId, helper);
    void this.read(helper);
    helper.timer = setInterval(() => void this.read(helper), this.readEvery);
    helper.timer.unref?.();
  }

  /** A notice from Goose. Answers false when it is not about a helper. */
  notice(message: string): boolean {
    const said = readHelperNotice(message);
    if (!said) return false;
    const helper = this.helpers.get(said.childId);
    if (!helper || said.state === "started") return true;
    void this.end(helper, said.state === "completed" ? "ok" : "failed", said.reason);
    return true;
  }

  /**
   * The lead's turn ended. A helper that sent no end notice was stopped with it, or Goose did not send notices: it is
   * read one last time, and counted as finished only when it handed back an answer. Otherwise its call stays as it
   * was, and the chat counts it as stopped with the turn.
   */
  async turnEnded(sessionId: string): Promise<void> {
    const open = [...this.helpers.values()].filter((helper) => helper.sessionId === sessionId && !helper.ended);
    if (open.length === 0) return;
    const ending = Promise.all(open.map((helper) => this.end(helper, "answered", null)));
    // The end of the turn is never held up for long by a record that does not answer.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([ending, new Promise<void>((resolve) => (timer = setTimeout(resolve, LAST_READ_MS)))]);
    clearTimeout(timer);
    for (const helper of open) if (!helper.ended) this.stop(helper);
  }

  /**
   * Which helper asks for a permission, by the delegate call that started it, or null when no helper asks. Goose sends
   * a helper's question in the lead's conversation, under a call id of its own and with the step's input. So each
   * working helper's record is read once more, and the helper with an open step of the same input asks. With no such
   * step, a single working helper is the one.
   */
  async askedBy(sessionId: string, input: unknown): Promise<string | null> {
    const working = [...this.helpers.values()].filter((helper) => helper.sessionId === sessionId && !helper.ended);
    if (working.length === 0) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(working.map((helper) => this.read(helper, true))), new Promise<void>((resolve) => (timer = setTimeout(resolve, LAST_READ_MS)))]);
    clearTimeout(timer);
    const wanted = JSON.stringify(input ?? null);
    const match = working.find((helper) => [...helper.open.values()].includes(wanted));
    return match?.callId ?? (working.length === 1 ? working[0]!.callId : null);
  }

  close(): void {
    for (const helper of this.helpers.values()) this.stop(helper);
    this.helpers.clear();
  }

  private stop(helper: Helper): void {
    helper.ended = true;
    if (helper.timer) clearInterval(helper.timer);
    helper.timer = null;
  }

  /**
   * The helper ended: its last steps, then its call finished with its answer. With "answered", as at the end of the
   * lead's turn, the call finishes only when the helper handed back an answer, and is left as it is otherwise.
   */
  private end(helper: Helper, status: "ok" | "failed" | "answered", reason: string | null): Promise<void> {
    helper.ending ??= this.ended(helper, status, reason);
    return helper.ending;
  }

  private async ended(helper: Helper, status: "ok" | "failed" | "answered", reason: string | null): Promise<void> {
    if (helper.timer) clearInterval(helper.timer);
    helper.timer = null;
    await helper.reading;
    await this.read(helper, true);
    helper.ended = true;
    this.helpers.delete(helper.childId);
    this.endedSeen.set(helper.childId, helper.seen);
    if (this.endedSeen.size > 200) this.endedSeen.delete(this.endedSeen.keys().next().value!);
    const final = status === "answered" ? (helper.answer !== null ? "ok" : null) : status;
    if (final === null) return;
    const text = final === "ok" ? helper.answer : (reason ?? helper.answer ?? "The helper failed.");
    this.emit(helper.sessionId, {
      type: "tool.update",
      id: helper.callId,
      status: final,
      ...(helper.model !== null && { model: helper.model }),
      ...(text !== null && { output: { content: [{ type: "content", content: { type: "text", text } }] } }),
    });
  }

  /** Read the helper's record and pass on what is new in it. One read at a time. */
  private read(helper: Helper, last = false): Promise<void> {
    if (helper.ended || (helper.reading && !last)) return helper.reading ?? Promise.resolve();
    const reading = this.request("_goose/unstable/session/export", { sessionId: helper.childId })
      .then((answer) => this.take(helper, typeof answer?.data === "string" ? JSON.parse(answer.data) : null))
      .catch(() => {
        // A record that cannot be read now is read again at the next turn of the clock.
      })
      .finally(() => {
        if (helper.reading === reading) helper.reading = null;
      });
    helper.reading = reading;
    return reading;
  }

  private take(helper: Helper, session: unknown): void {
    if (helper.ended) return;
    const saved = record(session);
    const model = typeof saved.model_config?.model_name === "string" ? (saved.model_config.model_name as string) : null;
    if (model !== null && model !== helper.model) {
      helper.model = model;
      this.emit(helper.sessionId, { type: "tool.update", id: helper.callId, status: "running", model });
    }
    const messages: unknown[] = Array.isArray(saved.conversation) ? saved.conversation : [];
    // The first message is the task, which the delegate call holds already.
    let first = true;
    for (const each of messages) {
      const message = record(each);
      const id = typeof message.id === "string" ? message.id : null;
      const isFirst = first;
      first = false;
      if (id === null || helper.seen.has(id)) continue;
      helper.seen.add(id);
      if (isFirst && message.role === "user") continue;
      if (message.metadata?.userVisible === false) continue;
      for (const part of Array.isArray(message.content) ? message.content : []) this.part(helper, message.role, record(part));
    }
  }

  private part(helper: Helper, role: unknown, part: Record<string, any>): void {
    const { sessionId, callId: parent, childId } = helper;
    if (role === "assistant" && part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") {
      // The answer it handed back is said once more as its last words; it shows as its answer instead.
      const parsed = safeJson(part.text);
      if (helper.answer !== null && parsed !== null && typeof parsed === "object") return;
      this.emit(sessionId, { type: "message.delta", role: "assistant", text: part.text, parent });
    } else if (role === "assistant" && (part.type === "thinking" || part.type === "reasoning") && typeof (part.thinking ?? part.text) === "string") {
      this.emit(sessionId, { type: "thought.delta", text: String(part.thinking ?? part.text), parent });
    } else if (role === "assistant" && part.type === "toolRequest" && typeof part.id === "string") {
      const call = record(part.toolCall?.value);
      const name = typeof call.name === "string" ? call.name : "tool";
      if (name === FINAL_OUTPUT) {
        helper.answer = answerOf(call.arguments);
        return;
      }
      const id = `${childId}:${part.id}`;
      helper.open.set(id, JSON.stringify(call.arguments ?? null));
      this.emit(sessionId, { type: "tool.call", id, name, kind: kindOf(name), input: call.arguments, parent });
      this.emit(sessionId, { type: "tool.update", id, status: "running", parent });
    } else if (part.type === "toolResponse" && typeof part.id === "string") {
      const id = `${childId}:${part.id}`;
      if (!helper.open.delete(id)) return;
      const result = record(part.toolResult);
      const value = record(result.value);
      const failed = result.status !== "success" || value.isError === true;
      const content = Array.isArray(value.content) ? value.content.map((block: unknown) => ({ type: "content", content: block })) : undefined;
      this.emit(sessionId, { type: "tool.update", id, status: failed ? "failed" : "ok", parent, ...(content && { output: { content } }) });
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
