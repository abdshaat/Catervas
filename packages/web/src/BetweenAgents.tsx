import type { AgentView, HandedWork } from "@catervas/daemon";
import { ArrowLeft, ArrowRight, Check, Circle, CornerUpRight, Forward, MessageSquare, SquarePen, X } from "lucide-react";
import { useRef, useState } from "react";
import { answerFor, otherAgentsOf, threadsFor, type WorkStep } from "./betweenAgentsLogic";
import { chatDraftKey, keepChatDraft, readChatDraft } from "./chatDrafts";
import { afterFailedSend } from "./chatLogic";
import { FloatingMenu, MenuItem, anchorBelow } from "./Menu";
import { store, useCatervas } from "./store";
import { firstLine, REASON_WORDS, threadOf as findThread, threadTitle } from "./threadsLogic";
import { Button } from "./ui";

/** Work that this thread gave to another agent: what, how it stands, and a way to the other thread. */
export function HandedLine({ work }: { work: HandedWork }) {
  const result = firstLine(work.result);
  return (
    <button
      type="button"
      title={`Open the thread of ${work.agentName}`}
      onClick={() => store.openConversation(work.agentId, work.sessionId)}
      className="-my-1 flex min-h-8 w-full items-start gap-2 rounded-md px-1 py-1.5 text-left text-[13px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
    >
      <CornerUpRight size={14} aria-hidden className="mt-[3px] shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        Gave work to <span className="font-medium text-ink">{work.agentName}</span>: {work.words}{" "}
        <span className={`text-[12px] whitespace-nowrap ${work.state === "needs-you" ? "text-wait-ink" : "text-ink-3"}`}>{work.state === "settled" ? "Finished" : REASON_WORDS[work.state]}</span>
        {result && <span className="block text-[12px] text-ink-3"> {result}</span>}
      </span>
      <ArrowRight size={14} aria-hidden className="mt-[3px] shrink-0 text-ink-3" />
    </button>
  );
}

/** Under work that another agent handed over: the way back to the thread that it comes from. */
export function BackToSender({ agent, sessionId }: { agent: AgentView; sessionId: string | null }) {
  const lists = useCatervas().threads;
  const from = findThread(agent.group ? lists[agent.group.id] : undefined, agent.id, sessionId)?.handedFrom;
  if (!from) return null;
  return (
    <Button dense className="mt-2" icon={<ArrowLeft size={14} aria-hidden />} onClick={() => store.openConversation(from.agentId, from.sessionId)}>
      Open the thread of {from.agentName}
    </Button>
  );
}

/**
 * Takes the last answer to a thread of another agent (user test, 29 December 2026: the review of one agent had to be
 * copied by hand into the thread of the other). It only fills the message box there: the person reads it and sends it.
 */
export function UseInThread({ agent, sessionId, answer }: { agent: AgentView; sessionId: string; answer: string }) {
  const { agents, threads: lists } = useCatervas();
  const button = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const others = otherAgentsOf(agents, agent);
  if (others.length === 0) return null;
  const threads = lists[agent.group!.id] ?? [];
  const title = threadTitle(findThread(threads, agent.id, sessionId) ?? { title: null });
  const fill = (agentId: string, session: string) => {
    const key = chatDraftKey(agentId, session);
    keepChatDraft(key, afterFailedSend(answerFor(agent.name, title, answer), readChatDraft(key) ?? ""));
  };
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) button.current?.querySelector("button")?.focus();
  };
  return (
    <span ref={button} className="mt-1 -ml-2 self-start">
      <Button variant="quiet" dense icon={<Forward size={14} aria-hidden />} aria-haspopup="menu" aria-expanded={at !== null} onClick={() => setAt(at ? null : anchorBelow(button.current, 300))}>
        Use in another thread
      </Button>
      {at && (
        <FloatingMenu at={at} label="Use this answer in another thread" width={300} onClose={close} opener={button}>
          {threadsFor(threads, others).map((thread) => (
            <MenuItem
              key={`${thread.agentId} ${thread.sessionId}`}
              icon={<MessageSquare size={14} />}
              about={thread.agentName}
              onSelect={() => {
                setAt(null);
                fill(thread.agentId, thread.sessionId);
                store.openConversation(thread.agentId, thread.sessionId);
              }}
            >
              {threadTitle(thread)}
            </MenuItem>
          ))}
          {others.map((other) => (
            <MenuItem
              key={other.id}
              icon={<SquarePen size={14} />}
              onSelect={() => {
                setAt(null);
                // The new thread is there at once, and its box is drawn after this, so the box finds the answer.
                void store.newChat(other.id);
                const opened = store.snapshot().selectedSession[other.id];
                if (opened) fill(other.id, opened);
              }}
            >
              New thread with {other.name}
            </MenuItem>
          ))}
        </FloatingMenu>
      )}
    </span>
  );
}

/** The points of the person's last message, when the agent recorded fewer requests for it. */
export function MissedPoints({ points, recorded }: { points: readonly string[]; recorded: number }) {
  return (
    <div className="mt-2 text-[12px] text-ink-2">
      <p className="text-pretty">
        Your last message has {points.length} points, and the agent recorded {recorded === 0 ? "no request" : recorded === 1 ? "1 request" : `${recorded} requests`} for them. Compare them with its reply.
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {points.map((point, at) => (
          <li key={at} className="[overflow-wrap:anywhere]">
            {point}{" "}
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEP_MARKS = {
  seen: { said: "Seen", box: "bg-ink-3 text-surface", Icon: Check },
  failed: { said: "Failed", box: "bg-fail-soft text-fail-ink", Icon: X },
} as const;

/** The steps of code work that Catervas saw in the thread. */
export function WorkSteps({ steps }: { steps: readonly WorkStep[] }) {
  return (
    <>
      <ul className="space-y-1.5">
        {steps.map(({ words, state }) => {
          const mark = state === "not-seen" ? null : STEP_MARKS[state];
          return (
            <li key={words} className="flex items-start gap-2">
              {mark ? (
                <span aria-hidden className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full ${mark.box}`}>
                  <mark.Icon size={10} strokeWidth={3} />
                </span>
              ) : (
                <Circle size={16} aria-hidden className="mt-0.5 shrink-0 text-line-strong" />
              )}
              <span className={state === "not-seen" ? "text-ink-3" : "text-ink-2"}>
                <span className="sr-only">{mark?.said ?? "Not seen"}: </span>
                {words}{" "}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[12px] text-pretty text-ink-3">This is what Catervas saw. A step with an empty circle can have happened in a way that Catervas does not see.</p>
    </>
  );
}
