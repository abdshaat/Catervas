import { useState } from "react";
import { Bot, Check, Lightbulb, MessageSquare, RotateCcw, Send, Trash2 } from "lucide-react";
import { ThreadLink } from "./DesignSystemParts";
import { Button, ConfirmButton } from "./ui";
import { call, type DesignComment, type DesignSystemView } from "./designSystemApi";

/*
 * Comments and suggestions in the Design System (design-system.ts). A person writes one on an item, on a spot of a
 * preview, or on a whole section. A suggestion can go to the workspace's agent with one press: Catervas opens a
 * thread with the agent, which changes the design and closes the suggestion with a reply.
 */

const when = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The number of a pin on a preview, which the comment beside it also shows. */
export function pinNumbers(comments: DesignComment[]): Map<string, number> {
  const numbers = new Map<string, number>();
  let next = 1;
  for (const comment of comments) if (comment.parentId === null && comment.x !== null) numbers.set(comment.id, next++);
  return numbers;
}

export function CommentThreads({
  view,
  base,
  target,
  spot,
  onSpotUsed,
  highlighted,
  onChanged,
  onProblem,
}: {
  view: DesignSystemView;
  base: string;
  /** An entry's id, or "section:<name>". */
  target: string;
  /** A spot chosen on the preview for the next comment, from 0 to 1 across and down. */
  spot?: { x: number; y: number } | null;
  onSpotUsed?: () => void;
  highlighted?: string | null;
  onChanged: () => void;
  onProblem: (words: string | null) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const threads = view.comments.filter((comment) => comment.target === target && comment.parentId === null);
  const open = threads.filter((comment) => comment.state === "open");
  const done = threads.filter((comment) => comment.state === "done");
  const numbers = pinNumbers(threads.filter((comment) => comment.state === "open"));
  return (
    <div className="space-y-3">
      <NewComment base={base} target={target} spot={spot ?? null} onSaved={() => (onSpotUsed?.(), onChanged())} onProblem={onProblem} />
      {open.length === 0 && done.length === 0 && <p className="text-[12px] text-ink-3">No comments yet.</p>}
      {open.map((comment) => (
        <Thread key={comment.id} view={view} base={base} comment={comment} pin={numbers.get(comment.id)} highlighted={highlighted === comment.id} onChanged={onChanged} onProblem={onProblem} />
      ))}
      {done.length > 0 && (
        <div>
          <button type="button" className="text-[12px] text-ink-3 underline-offset-2 hover:text-ink hover:underline" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
            {showDone ? "Hide" : "Show"} {done.length} done
          </button>
          {showDone && (
            <div className="mt-2 space-y-3 opacity-75">
              {done.map((comment) => (
                <Thread key={comment.id} view={view} base={base} comment={comment} onChanged={onChanged} onProblem={onProblem} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NewComment({ base, target, spot, onSaved, onProblem }: { base: string; target: string; spot: { x: number; y: number } | null; onSaved: () => void; onProblem: (words: string | null) => void }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"comment" | "suggestion">("comment");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || text.trim() === "") return;
    setBusy(true);
    try {
      await call("POST", `${base}/comments`, { target, kind, text, ...(spot && { x: spot.x, y: spot.y }) });
      setText(current => current === text ? "" : current);
      onProblem(null);
      onSaved();
    } catch (error) {
      onProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-lg border border-line bg-surface p-2">
      {spot && <p className="mb-1.5 text-[12px] text-ink-2">On the spot you clicked</p>}
      <textarea
        aria-label="New comment"
        className="field min-h-16 resize-y py-1.5"
        placeholder={kind === "suggestion" ? "Suggest a change, such as “Make the corners rounder”" : "Write a comment"}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
        }}
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <div role="radiogroup" aria-label="Kind" className="flex rounded-md border border-line p-0.5">
          {(["comment", "suggestion"] as const).map((each) => (
            <button
              key={each}
              type="button"
              role="radio"
              aria-checked={kind === each}
              onClick={() => setKind(each)}
              className={`flex h-6 items-center gap-1 rounded px-2 text-[12px] ${kind === each ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
            >
              {each === "comment" ? <MessageSquare size={12} aria-hidden /> : <Lightbulb size={12} aria-hidden />}
              {each === "comment" ? "Comment" : "Suggestion"}
            </button>
          ))}
        </div>
        <Button dense variant="primary" className="ml-auto" disabled={busy || text.trim() === ""} aria-busy={busy} onClick={() => void save()}>
          Post
        </Button>
      </div>
    </div>
  );
}

function Thread({
  view,
  base,
  comment,
  pin,
  highlighted = false,
  onChanged,
  onProblem,
}: {
  view: DesignSystemView;
  base: string;
  comment: DesignComment;
  pin?: number;
  highlighted?: boolean;
  onChanged: () => void;
  onProblem: (words: string | null) => void;
}) {
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const replies = view.comments.filter((each) => each.parentId === comment.id);
  const [busy, setBusy] = useState(false);
  const act = async (method: string, route: string, body?: unknown) => {
    if (busy) return false;
    setBusy(true);
    try {
      await call(method, route, body);
      onProblem(null);
      await onChanged();
      return true;
    } catch (error) {
      onProblem((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={`rounded-lg border bg-surface p-2.5 text-[13px] ${highlighted ? "border-focus" : "border-line"}`} aria-label={`${comment.kind === "suggestion" ? "Suggestion" : "Comment"} by ${comment.author}`}>
      <header className="flex items-center gap-1.5 text-[12px]">
        {pin !== undefined && <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-wait text-[11px] font-semibold text-white">{pin}</span>}
        {comment.byAgent && <Bot size={13} aria-hidden className="text-ink-3" />}
        <span className="font-medium text-ink">{comment.author}</span>
        <span className="text-ink-3">{when(comment.createdAt)}</span>
        {comment.kind === "suggestion" && <span className="ml-auto rounded-[5px] bg-work-soft px-1.5 leading-5 text-work-ink">Suggestion</span>}
        {comment.state === "done" && <span className={`${comment.kind === "suggestion" ? "" : "ml-auto"} rounded-[5px] bg-run-soft px-1.5 leading-5 text-run-ink`}>Done</span>}
      </header>
      <p className="mt-1 whitespace-pre-wrap text-ink">{comment.text}</p>
      {replies.map((each) => (
        <div key={each.id} className="mt-2 border-l-2 border-line pl-2">
          <p className="flex items-center gap-1.5 text-[12px]">
            {each.byAgent && <Bot size={12} aria-hidden className="text-ink-3" />}
            <span className="font-medium">{each.author}</span>
            <span className="text-ink-3">{when(each.createdAt)}</span>
          </p>
          <p className="whitespace-pre-wrap">{each.text}</p>
        </div>
      ))}
      {comment.threadId && comment.state === "open" && <p className="mt-1.5 text-[12px] text-ink-2">Sent to {view.agent ?? "the agent"}. <ThreadLink agentId={view.agentId} threadId={comment.threadId} /></p>}
      <fieldset className="min-w-0" disabled={busy} aria-busy={busy}>
      {replying && (
        <div className="mt-2">
          <textarea aria-label="Reply" className="field min-h-12 resize-y py-1.5" value={reply} onChange={(event) => setReply(event.target.value)} autoFocus />
          <div className="mt-1 flex justify-end gap-1.5">
            <Button dense variant="quiet" onClick={() => setReplying(false)}>
              Cancel
            </Button>
            <Button
              dense
              variant="primary"
              disabled={reply.trim() === ""}
              onClick={() => void act("POST", `${base}/comments`, { parentId: comment.id, text: reply }).then(saved => { if (saved) { setReply(""); setReplying(false); } })}
            >
              Reply
            </Button>
          </div>
        </div>
      )}
      <footer className="mt-1.5 flex flex-wrap items-center gap-0.5">
        {!replying && (
          <Button dense variant="quiet" onClick={() => setReplying(true)}>
            Reply
          </Button>
        )}
        {comment.state === "open" ? (
          <Button dense variant="quiet" icon={<Check size={13} aria-hidden />} onClick={() => void act("PUT", `${base}/comments/${comment.id}`, { state: "done" })}>
            Done
          </Button>
        ) : (
          <Button dense variant="quiet" icon={<RotateCcw size={13} aria-hidden />} onClick={() => void act("PUT", `${base}/comments/${comment.id}`, { state: "open" })}>
            Open again
          </Button>
        )}
        {comment.state === "open" && !comment.threadId && view.agent && (
          <Button dense variant="plain" icon={<Send size={13} aria-hidden />} onClick={() => void act("POST", `${base}/ask`, { commentId: comment.id })}>
            Send to {view.agent}
          </Button>
        )}
        <span className="ml-auto">
          <ConfirmButton dense aria-label="Delete the comment" question="Delete this comment and its replies?" confirmLabel="Delete" onConfirm={() => void act("DELETE", `${base}/comments/${comment.id}`)}>
            <Trash2 size={13} aria-hidden />
          </ConfirmButton>
        </span>
      </footer>
      </fieldset>
    </article>
  );
}
