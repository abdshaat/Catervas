import { useState, type ReactNode } from "react";
import type { ThreadRequest } from "@catervas/core";
import type { WorkspaceThread } from "@catervas/daemon";
import { PullRequestSymbol } from "./PullRequestSymbol";
import { store, useCatervas } from "./store";
import { PULL_WORDS, pullRequestWords, pullState, requestMark, requestOutcome, stoppedThreads, threadTitle } from "./threadsLogic";
import { Button, ConfirmButton } from "./ui";

/**
 * What Waiting on you, Settled and the panel beside the chat draw of a thread (owner, 19 December 2026): the
 * person's requests, each with its mark, and the thread itself as a card.
 */

/** A moment as Waiting on you writes it: "19 Dec, 14:05". */
export function whenWords(at: number): string {
  return new Date(at).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
}

/** Open the conversation of a thread, as Waiting on you opens the conversation of a question. */
export function openThread(thread: Pick<WorkspaceThread, "agentId" | "sessionId">, onOpen: (agentId: string) => void): void {
  store.selectSession(thread.agentId, thread.sessionId);
  onOpen(thread.agentId);
}

/** The colour of each mark: open plain, waiting for merge in the colour of work, settled in green, closed quiet. */
const MARK_TONE: Record<ThreadRequest["state"], string> = {
  open: "text-ink-2",
  merge: "text-work-ink",
  settled: "text-run",
  closed: "text-ink-3",
};

/**
 * One request of a thread: its mark, its words, the pull requests it waits on, and on an open one a quiet Close
 * button, which tells Catervas that the person no longer wants it. With `outcome`, a settled or closed request also
 * says what came of it.
 */
export function RequestRow({ request, outcome = false }: { request: ThreadRequest; outcome?: boolean }) {
  const { questions } = useCatervas();
  const mark = requestMark(request);
  const pulls = request.state === "merge" || request.state === "open" ? pullRequestWords(request) : null;
  const result = outcome && (request.state === "settled" || request.state === "closed") ? requestOutcome(request) : null;
  return (
    <li className="flex min-h-7 flex-wrap items-start gap-x-2 gap-y-1 text-[13px]">
      <span className={`mt-px w-4 shrink-0 text-center font-medium ${MARK_TONE[request.state]}`} title={mark.label} aria-hidden>
        {mark.symbol}
      </span>
      <span className="sr-only">{mark.label}:</span>
      <span className="min-w-0 flex-1 basis-32">
        <span className={`[overflow-wrap:anywhere] ${request.state === "closed" ? "text-ink-3 line-through" : "text-ink"}`}>{request.words}</span>
        {pulls && <span className="ml-1.5 text-[12px] text-ink-3">{pulls}</span>}
        {result && <span className="mt-0.5 block text-[12px] text-ink-3 [overflow-wrap:anywhere]">{result}</span>}
      </span>
      {request.state === "open" && (
        <span className="-my-0.5 max-w-full">
          <ConfirmButton
            dense
            ask={questions.closeRequest}
            title="Close this request: you no longer want it"
            aria-label={`Close the request “${request.words}”`}
            question="You no longer want it. Work that runs now goes on."
            confirmLabel="Close the request"
            onConfirm={() => void store.closeRequest(request.agentId, request.sessionId, request.id)}
          >
            Close
          </ConfirmButton>
        </span>
      )}
    </li>
  );
}

/** The pull requests that a thread opened and that none of its requests holds, each as a link to GitHub. */
export function OtherPullRequests({ thread }: { thread: Pick<WorkspaceThread, "otherPullRequests" | "requests"> }) {
  const pulls = thread.otherPullRequests;
  if (pulls.length === 0) return null;
  const title = `${thread.requests.some((request) => request.pullRequests.length > 0) ? "More pull" : "Pull"} requests of this thread`;
  // Two repositories can have the same number, so the repository shows when there are several.
  const several = new Set(pulls.map((pull) => pull.repo)).size > 1;
  return (
    <div className="mt-2 text-[12px] text-ink-3">
      <p>{title}</p>
      <ul aria-label={title} className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
        {pulls.map((pull) => (
          <li key={pull.url}>
            <a className="inline-flex items-center gap-1 text-ink-2 hover:text-ink hover:underline" href={pull.url} target="_blank" rel="noopener noreferrer" title={`${pull.repo} #${pull.number} · ${PULL_WORDS[pullState(pull)]}`}>
              <PullRequestSymbol state={pullState(pull)} size={13} />
              {several && `${pull.repo.split("/")[1]} `}#{pull.number}
              <span className="sr-only">
                {`${pull.repo}, ${PULL_WORDS[pullState(pull)]}`}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Keep the controls in place while a reader moves through one settled thread. */
function SettledRequests({ requests, title }: { requests: ThreadRequest[]; title: string }) {
  const [page, setPage] = useState(0);
  const index = Math.min(page, requests.length - 1);
  const current = requests[index];
  return (
    <>
      {current ? (
        <ul key={current.id} tabIndex={0} aria-label="Requests" className="my-3 min-h-0 flex-1 overflow-y-auto">
          <RequestRow request={current} outcome />
        </ul>
      ) : (
        <p className="my-3 flex-1 text-[13px] text-ink-3">No requests</p>
      )}
      {requests.length > 1 && <div role="group" aria-label={`Requests in ${title}`} className="flex items-center justify-between border-t border-line pt-2">
        <Button dense variant="quiet" disabled={index <= 0} onClick={() => setPage(index - 1)}>
          Previous
        </Button>
        <span aria-live="polite" aria-atomic="true" className="text-[12px] tabular-nums text-ink-3">
          {index + 1} of {requests.length}
        </span>
        <Button dense variant="quiet" disabled={index + 1 >= requests.length} onClick={() => setPage(index + 1)}>
          Show more
        </Button>
      </div>}
    </>
  );
}

/** Settles a whole thread by hand, on its card and beside the chat. */
export function SettleButton({ thread }: { thread: Pick<WorkspaceThread, "agentId" | "sessionId" | "title"> }) {
  const [settling, setSettling] = useState(false);
  return (
    <Button
      variant="quiet"
      dense
      className="-my-0.5 shrink-0"
      aria-busy={settling || undefined}
      disabled={settling}
      title="Settle this thread: its open requests count as finished, and it moves to Settled until you write in it again"
      aria-label={`Settle the thread “${threadTitle(thread)}”`}
      onClick={() => {
        setSettling(true);
        void store.settleThread(thread.agentId, thread.sessionId).finally(() => setSettling(false));
      }}
    >
      Settle
    </Button>
  );
}

/** Lets the agent continue a thread that a restart cut short. A stopped agent starts first, which takes a moment. */
export function GoOnButton({ thread }: { thread: WorkspaceThread }) {
  const [going, setGoing] = useState(false);
  return (
    <Button
      variant="primary"
      dense
      aria-busy={going || undefined}
      disabled={going}
      title="Start the agent and let it continue in this thread"
      aria-label={`Go on with the thread “${threadTitle(thread)}”`}
      onClick={() => {
        setGoing(true);
        void store.goOn(thread.agentId, thread.sessionId).finally(() => setGoing(false));
      }}
    >
      {going ? "Going on…" : "Go on"}
    </Button>
  );
}

/** The sentence about a thread's state, as a soft pill: pink when it needs the person, grey otherwise. */
export function DetailPill({ detail, needsYou }: { detail: string; needsYou: boolean }) {
  return (
    <span className={`inline-flex max-w-full rounded-xl px-2 py-0.5 text-[12px] font-medium [overflow-wrap:anywhere] ${needsYou ? "bg-wait-soft text-wait-ink" : "bg-idle-soft text-idle-ink"}`}>
      {detail}
    </span>
  );
}

/**
 * A thread as a card: its title, which opens the conversation, the agent's name and the time of its last change,
 * then its requests and the sentence about its state. `children` comes last, such as the thread's questions.
 */
export function ThreadCard({
  thread,
  onOpen,
  requests = thread.requests,
  outcome = false,
  when = thread.lastActiveAt,
  settle = false,
  red = !thread.state.settled && thread.state.reason === "needs-you",
  children,
}: {
  thread: WorkspaceThread;
  onOpen: (agentId: string) => void;
  /** The requests to list; every request of the thread when left out. */
  requests?: ThreadRequest[];
  /** Whether each settled or closed request says what came of it, as Settled shows them. */
  outcome?: boolean;
  /** The moment shown beside the agent's name. */
  when?: number;
  /** Whether the card offers a Settle button, which settles the whole thread by hand, as Waiting on you does. */
  settle?: boolean;
  /** Whether the thread needs the person, which makes its sentence pink. */
  red?: boolean;
  children?: ReactNode;
}) {
  const title = threadTitle(thread);
  const detail = thread.state.settled ? null : thread.state.detail;
  return (
    <li className={`panel min-w-0 px-4 py-3.5 ${outcome ? "flex h-56 flex-col" : ""}`}>
      <div className="flex items-start gap-2">
        <button
          type="button"
          className="block min-w-0 flex-1 text-left text-[14px] font-medium text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
          title={`Open the conversation “${title}”`}
          onClick={() => openThread(thread, onOpen)}
        >
          {outcome ? <span className="line-clamp-2">{title}</span> : title}
        </button>
        {settle && !thread.state.settled && <SettleButton thread={thread} />}
      </div>
      <p className={`mt-0.5 text-[12px] text-ink-3 ${outcome ? "truncate" : ""}`}>
        {thread.agentName} · {whenWords(when)}
      </p>
      {outcome ? (
        <SettledRequests requests={requests} title={title} />
      ) : requests.length > 0 && (
        <ul aria-label="Requests" className="mt-2 space-y-1">
          {requests.map((request) => (
            <RequestRow key={request.id} request={request} />
          ))}
        </ul>
      )}
      {!outcome && <OtherPullRequests thread={thread} />}
      {detail && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DetailPill detail={detail} needsYou={red} />
          {stoppedThreads([thread]).length > 0 && <GoOnButton thread={thread} />}
        </div>
      )}
      {children && <div className="mt-3 space-y-2">{children}</div>}
    </li>
  );
}
