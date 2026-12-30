import { ChevronDown, ExternalLink, PanelRight, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangedFile, PullRequestChanges, SessionView } from "@catervas/daemon";
import { Line } from "./FileChanges";
import { checksWords, patchLines } from "./pullRequestChangesLogic";
import { PullRequestSymbol } from "./PullRequestSymbol";
import { store, useCatervas } from "./store";
import { pullState } from "./threadsLogic";
import { Button, ConfirmButton } from "./ui";

/**
 * What a pull request of a thread changes, beside the chat: each file with its added and removed lines. A person who
 * decided about a change had to open GitHub to see it (user test of 28 December 2026). Under the files is the button that
 * merges it, after one question (owner, 29 December 2026).
 */

/** How many lines of a file show at first, and how many files are open at first. */
const FIRST_LINES = 200;
const FIRST_FILES = 20;
/** How often the view asks for news while checks run. */
const CHECKS_AGAIN_MS = 30_000;

const count = (n: number) => n.toLocaleString("en-US");
const files = (n: number) => `${count(n)} ${n === 1 ? "file" : "files"}`;
const STATE = { draft: "Draft", open: "Open", merged: "Merged", closed: "Closed", unseen: "Not visible to Catervas" };

type Pull = NonNullable<SessionView["pullRequest"]>;

/** The rows of the Progress panel that open the view: one for each pull request, and the branch that has none yet. */
export function ChangesRows({ pulls, branch, openUrl, onOpen }: { pulls: readonly Pull[]; branch: SessionView["branch"]; openUrl: string | null; onOpen: (url: string) => void }) {
  const several = new Set(pulls.map((pull) => pull.url.split("/")[4])).size > 1;
  return (
    <div className="-mx-1">
      <ul className="space-y-0.5">
        {pulls.map((pull) => (
          <li key={pull.url}>
            <button
              type="button"
              aria-current={pull.url === openUrl ? "true" : undefined}
              aria-label={`See the changes of pull request ${pull.number}`}
              title="See the changes beside the chat"
              onClick={() => onOpen(pull.url)}
              className={`flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors ${pull.url === openUrl ? "bg-active" : "hover:bg-hover"}`}
            >
              <PullRequestSymbol state={pullState(pull)} size={14} />
              <span className="min-w-0 flex-1 truncate text-ink">
                {several && `${pull.url.split("/")[4]} `}#{pull.number}
                <span className="text-ink-3"> · {STATE[pullState(pull)]}</span>
              </span>
              <span className="shrink-0 text-[12px] text-ink-2">See the changes</span>
              <PanelRight size={14} aria-hidden className="shrink-0 text-ink-3" />
            </button>
          </li>
        ))}
      </ul>
      {branch && (
        <p className="px-1.5 py-1 text-ink-2 [overflow-wrap:anywhere]">
          Branch <span className="font-medium text-ink">{branch.name}</span> is on GitHub without a pull request.{" "}
          <a className="font-medium text-ink underline underline-offset-2" href={branch.url} target="_blank" rel="noopener noreferrer">
            Open one on GitHub
          </a>
        </p>
      )}
    </div>
  );
}

/** The view beside the chat. It asks GitHub when it opens, and again when a reply of the thread begins or ends. */
export function PullRequestView({ agentId, sessionId, url, busy, onClose }: { agentId: string; sessionId: string; url: string; busy: boolean; onClose: () => void }) {
  const [found, setFound] = useState<{ url: string; changes?: PullRequestChanges; problem?: string } | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let current = true;
    store.pullRequestChanges(agentId, sessionId, url).then(
      (changes) => current && setFound({ url, changes }),
      // What was read before stays on the screen, with the problem above it.
      (error: Error) => current && setFound((before) => ({ ...(before?.url === url && before), url, problem: error.message })),
    );
    return () => {
      current = false;
    };
  }, [agentId, sessionId, url, busy, asked]);
  // While checks run, their news comes by itself. Nobody has to open the view again to see that they passed.
  const running = (found?.changes?.merge?.checks?.running ?? 0) > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => document.visibilityState === "visible" && setAsked((times) => times + 1), CHECKS_AGAIN_MS);
    return () => clearInterval(timer);
  }, [running]);
  const [merging, setMerging] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const merge = (seen: PullRequestChanges) => {
    setMerging(true);
    setRefused(null);
    store
      .mergePullRequest(agentId, sessionId, seen)
      .catch((error: Error) => setRefused(error.message))
      .finally(() => {
        setMerging(false);
        // Whatever came of it, the view now shows the pull request as GitHub has it.
        setAsked((times) => times + 1);
      });
  };
  // Escape closes the view, unless the person is typing in a box, where Escape has its own use.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("textarea, input, select, [contenteditable='true']") || target.closest("[role='dialog']"))) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const now = found?.url === url ? found : null;
  const changes = now?.changes;
  const again = useCallback(() => {
    setFound((before) => (before?.changes ? { url: before.url, changes: before.changes } : null));
    setAsked((times) => times + 1);
  }, []);
  const [, , , owner, repo, , number] = url.split("/");
  return (
    <aside aria-label={`Changes of pull request ${number}`} className="flex h-full min-w-0 flex-1 flex-col border-l border-line bg-surface text-[13px]">
      <div className="flex items-start gap-2 border-b border-line px-4 pt-2.5 pb-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
            {changes && <PullRequestSymbol state={changes.state} size={13} />}
            <span className="min-w-0 truncate">
              {owner}/{repo} #{number}
              {changes && ` · ${STATE[changes.state]}`}
            </span>
          </p>
          <h2 className="text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">{changes?.title || `Pull request ${number}`}</h2>
          {changes && (
            <p className="mt-0.5 text-[12px] text-ink-3 [overflow-wrap:anywhere]">
              From branch {changes.branch} into {changes.into}
            </p>
          )}
        </div>
        <a className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={13} aria-hidden /> GitHub
        </a>
        <Button dense iconOnly variant="quiet" aria-label="Close the changes" title="Close (Esc)" icon={<X size={15} aria-hidden />} onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {now?.problem !== undefined && (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-ink-2">
            <span className="min-w-0 flex-1 basis-48">{now.problem}</span>
            <Button dense onClick={again}>
              Try again
            </Button>
          </div>
        )}
        {changes ? <PullRequestFiles changes={changes} /> : now?.problem === undefined && <p role="status" className="text-ink-3">Reading the changes from GitHub…</p>}
      </div>
      {/* A new commit ends a question about the old one. */}
      {changes && <MergeBar key={`${changes.commit} ${changes.into}`} changes={changes} busy={busy} merging={merging} problem={refused} onMerge={() => merge(changes)} />}
    </aside>
  );
}

/** The end of the view: what speaks for or against the merge, and the button, which asks one time before it merges unless the person switched that off. */
export function MergeBar({ changes, busy, merging, problem, onMerge }: { changes: PullRequestChanges; busy: boolean; merging: boolean; problem: string | null; onMerge: () => void }) {
  const { merge, into, number, state } = changes;
  const { questions } = useCatervas();
  if (!merge && state !== "merged") return null;
  const failed = (merge?.checks?.failed.length ?? 0) > 0;
  return (
    <div className="border-t border-line px-4 py-2.5">
      {problem !== null && state !== "merged" && (
        <p role="alert" className="mb-1.5 text-fail-ink [overflow-wrap:anywhere]">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <p role="status" className="min-w-0 flex-1 basis-48 text-ink-2 [overflow-wrap:anywhere]">
          {merge ? (
            <>
              {merge.blocked ?? <span className={failed ? "text-fail-ink" : undefined}>{checksWords(merge.checks)}</span>}
              {busy && " The agent still works in this thread."}
            </>
          ) : (
            `Merged into ${into}.`
          )}
        </p>
        {merge && merge.blocked === undefined && (
          merging ? (
            <Button variant="primary" disabled aria-busy>
              Merging…
            </Button>
          ) : (
            <ConfirmButton
              ask={questions.merge}
              variant={failed && !questions.merge ? "danger" : "primary"}
              confirmVariant={failed ? "danger" : "primary"}
              aria-label={`Merge pull request ${number}`}
              question={`Merge into ${into}${merge.method === "squash" ? " as one commit," : ""} as ${merge.as}?`}
              confirmLabel={failed ? "Merge all the same" : "Yes, merge"}
              onConfirm={onMerge}
            >
              {failed && !questions.merge ? "Merge all the same" : "Merge"}
            </ConfirmButton>
          )
        )}
      </div>
    </div>
  );
}

/** The changed files, each with its lines. */
export function PullRequestFiles({ changes }: { changes: PullRequestChanges }) {
  const missing = changes.fileCount - changes.files.length;
  return (
    <>
      {changes.noDescription !== undefined && (
        <p className="mb-3 rounded-md bg-wait-soft px-3 py-2 text-wait-ink [overflow-wrap:anywhere]">
          {changes.noDescription === "" ? "It has no description. Ask the agent to write one." : `Its description is only the name of a file: ${changes.noDescription}. Ask the agent to write the description again.`}
        </p>
      )}
      <p className="mb-2 flex flex-wrap items-center gap-x-2 text-ink-2">
        <span>{files(changes.fileCount)} changed</span>
        <Counts added={changes.added} removed={changes.removed} />
      </p>
      <div className="space-y-2">
        {changes.files.map((file, at) => (
          <FileCard key={file.path} file={file} first={at < FIRST_FILES} />
        ))}
      </div>
      {missing > 0 && <p className="mt-3 text-ink-2">{missing === 1 ? "1 more file is" : `${count(missing)} more files are`} on GitHub.</p>}
    </>
  );
}

function Counts({ added, removed }: { added: number; removed: number }) {
  if (added + removed === 0) return null;
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-[12px]">
      {added > 0 && <span className="text-run-ink">+{count(added)}</span>}
      {removed > 0 && <span className="text-fail-ink">-{count(removed)}</span>}
    </span>
  );
}

const SAID: Record<ChangedFile["status"], string | null> = { added: "New file", removed: "Deleted", renamed: "Renamed", changed: null };

function FileCard({ file, first }: { file: ChangedFile; first: boolean }) {
  const [open, setOpen] = useState(first);
  const [whole, setWhole] = useState(false);
  const lines = useMemo(() => (open && file.patch !== null ? patchLines(file.patch) : []), [open, file.patch]);
  const said = SAID[file.status];
  return (
    <section aria-label={file.path} className="rounded-md border border-line bg-panel text-[12px]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`sticky -top-3 flex min-h-8 w-full flex-wrap items-center gap-x-2 gap-y-1 bg-sunken px-2.5 py-1 text-left ${open ? "rounded-t-md border-b border-line" : "rounded-md"}`}
      >
        <ChevronDown size={13} aria-hidden className={`shrink-0 text-ink-3 transition-transform ${open ? "" : "-rotate-90"}`} />
        <span className="min-w-0 flex-1 basis-32 font-mono text-ink [overflow-wrap:anywhere]">{file.path}</span>
        {said && <span className="shrink-0 text-ink-2">{said}</span>}
        <Counts added={file.added} removed={file.removed} />
      </button>
      {open && (
        <>
          {file.from !== undefined && <p className="border-b border-line px-2.5 py-1.5 text-ink-2 [overflow-wrap:anywhere]">Its name was {file.from}.</p>}
          {file.patch === null ? (
            <p className="px-2.5 py-1.5 text-ink-2">{file.status === "renamed" && file.added + file.removed === 0 ? "No line changes." : "Its lines cannot be shown here. It is a picture, or it is too large."}</p>
          ) : (
            <div className="py-1 font-mono leading-[1.55] text-ink">
              {(whole ? lines : lines.slice(0, FIRST_LINES)).map((line, at) => (
                <Line key={at} line={line} whole={whole} />
              ))}
            </div>
          )}
          {!whole && (lines.length > FIRST_LINES || lines.some((line) => line.text.length > 400)) && (
            <button type="button" onClick={() => setWhole(true)} className="flex min-h-8 w-full items-center justify-center rounded-b-md border-t border-line font-medium text-ink-2 hover:bg-hover hover:text-ink">
              Show all of this file's changes
            </button>
          )}
        </>
      )}
    </section>
  );
}
