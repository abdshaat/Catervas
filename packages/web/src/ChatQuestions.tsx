import { Check } from "lucide-react";
import { useState } from "react";
import type { AgentView } from "@catervas/daemon";
import type { ChatAnswer } from "@catervas/core";
import type { ChatItem } from "./chatLogic";
import { canSendAnswers, oneClickAnswer, answeredWords, type Draft } from "./chatQuestionsLogic";
import { Markdown } from "./Markdown";
import { plainPageNames } from "./markdownLogic";
import { store } from "./store";
import { Button } from "./ui";

/**
 * A card of questions the agent asked inside its chat with ask_in_chat (owner, 26 November 2026): choices to
 * pick one, choices to pick several, or yes and no, with a box under every question for the person's own words
 * (yes-or-no questions too since 7 December 2026). One question with one answer goes with a single click; otherwise Send answers sends them together.
 * The answers reach the agent as the person's next message in this conversation. Waiting on you shows the same
 * card until it is answered, and an answer given in either place closes both.
 */
export function ChatQuestions({
  item,
  agent,
  sessionId,
  shared = false,
  marked = true,
}: {
  item: Extract<ChatItem, { kind: "questions" }>;
  agent: Pick<AgentView, "id" | "name">;
  sessionId: string;
  shared?: boolean;
  /** False on Waiting on you, so that "Open the conversation" finds the chat's own card, not this copy. */
  marked?: boolean;
}) {
  return <QuestionsCard item={item} agent={agent} sessionId={sessionId} shared={shared} marked={marked} />;
}

/** Answers begun and not sent, by the question's id, so that they are there again when the person comes back to the card. */
const UNSENT = new Map<string, Draft[]>();

function QuestionsCard({
  item,
  agent,
  sessionId,
  shared,
  marked,
}: {
  item: Extract<ChatItem, { kind: "questions" }>;
  agent: Pick<AgentView, "id" | "name">;
  sessionId: string;
  shared: boolean;
  marked: boolean;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => UNSENT.get(item.id) ?? item.questions.map(() => ({ picked: [], own: "" })));
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (item.answers !== undefined) {
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        <Check size={14} aria-hidden className="shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{answeredWords(item.questions, shared ? item.answeredBy : undefined)}</span>
      </p>
    );
  }

  if (item.passed) {
    return (
      <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
        {item.questions.length === 1 ? `You replied in the chat instead: ${item.questions[0]!.question}` : `You replied in the chat instead of answering ${item.questions.length} questions`}
      </p>
    );
  }

  async function send(answers: ChatAnswer[]) {
    setSending(true);
    setProblem(null);
    const failed = await store.answerQuestions(agent.id, sessionId, item.id, answers);
    setSending(false);
    if (failed !== null) setProblem(failed);
    else UNSENT.delete(item.id);
  }

  const single = oneClickAnswer(item.questions);
  const set = (index: number, next: Draft) =>
    setDrafts((current) => {
      const all = current.map((each, at) => (at === index ? next : each));
      UNSENT.set(item.id, all);
      return all;
    });

  return (
    <div role="group" aria-label={`Questions from ${agent.name}`} data-question={marked ? item.id : undefined} className="panel pop-in border-line-mid px-4 py-3.5 text-[13px] shadow-xs">
      <p className="text-ink-2">
        <span className="font-medium text-ink">{agent.name}</span> {item.questions.length === 1 ? "asks you" : "asks you a few things"}:
      </p>
      <div className="mt-2 space-y-3.5">
        {item.questions.map((question, index) => {
          const draft = drafts[index]!;
          const ownId = `${item.id}-own-${index}`;
          return (
            <fieldset key={index} disabled={sending} className="min-w-0">
              <legend className="mb-2 text-pretty whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">{question.question}</legend>
              {question.details && (
                // What the person needs to know to answer a question of ask_the_person, with the agent's recommendation.
                <details className="mb-2 text-ink-2">
                  <summary className="cursor-pointer text-[12.5px] text-ink-3 hover:text-ink">Details</summary>
                  <div className="mt-1.5">
                    <Markdown text={plainPageNames(question.details)} small />
                  </div>
                </details>
              )}
              <div role={question.multiple ? "group" : "radiogroup"} aria-label={question.question} className="flex flex-wrap gap-1.5">
                {question.choices.map((choice) => {
                  const chosen = draft.picked.includes(choice);
                  return (
                    <button
                      key={choice}
                      type="button"
                      role={question.multiple ? "checkbox" : "radio"}
                      aria-checked={chosen}
                      title={choice}
                      onClick={() => {
                        if (single) return void send([{ picked: [choice], own: null }]);
                        const picked = question.multiple
                          ? chosen
                            ? draft.picked.filter((each) => each !== choice)
                            : [...draft.picked, choice]
                          : chosen
                            ? []
                            : [choice];
                        set(index, { ...draft, picked });
                      }}
                      className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border px-3 py-1 text-left text-[13px] transition-colors pointer-coarse:min-h-11 ${
                        chosen ? "border-focus bg-surface font-medium text-ink shadow-xs" : "border-line-mid bg-surface text-ink-2 hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {question.multiple && (
                        <span
                          aria-hidden
                          className={`flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border ${chosen ? "border-focus bg-focus text-surface" : "border-line-strong"}`}
                        >
                          {chosen && <Check size={10} strokeWidth={3} />}
                        </span>
                      )}
                      <span className="min-w-0 [overflow-wrap:anywhere]">{choice}</span>
                    </button>
                  );
                })}
              </div>
              <label htmlFor={ownId} className="sr-only">
                Your own answer to {question.question}
              </label>
              <input
                id={ownId}
                value={draft.own}
                maxLength={2000}
                autoComplete="off"
                placeholder={question.kind === "text" ? "Write your answer" : "Or write your own answer"}
                className="field mt-2 w-full"
                onChange={(event) => set(index, { ...draft, own: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && canSendAnswers(item.questions, drafts)) {
                    event.preventDefault();
                    void send(answersOf(drafts));
                  }
                }}
              />
            </fieldset>
          );
        })}
      </div>
      {(!single || drafts.some((draft) => draft.own.trim() !== "")) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button variant="primary" disabled={sending || !canSendAnswers(item.questions, drafts)} onClick={() => void send(answersOf(drafts))}>
            {sending ? "Sending…" : item.questions.length === 1 ? "Send answer" : "Send answers"}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

function answersOf(drafts: readonly Draft[]): ChatAnswer[] {
  return drafts.map((draft) => ({ picked: draft.picked, own: draft.own.trim() === "" ? null : draft.own.trim() }));
}

