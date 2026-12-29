import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { attachmentSize } from "@catervas/core";
import type { AgentView, ProjectFileView } from "@catervas/daemon";
import { compareLines, shownPath, type ChangedLine, type FileChange } from "./fileChangesLogic";
import { Markdown } from "./Markdown";
import { isMarkdown } from "./skillCardLogic";
import { store } from "./store";
import { Button } from "./ui";

/** How many lines of a file show at first, and how many more each press of the button brings. */
const FIRST_LINES = 40;
const MORE_LINES = 5000;
/** The most characters of one line that show at first. */
const FIRST_CHARACTERS = 400;
/** The most characters of an opened file that are drawn. */
const OPENED_CHARACTERS = 200_000;

const count = (n: number) => n.toLocaleString("en-US");

/** The text that a file holds now, null when there is no such file, or why nobody can compare with it. */
type Present = { text: string | null } | "unread" | "outside";

/** What a person reads where the lines cannot be compared. Each one says what a yes can overwrite. */
const NOT_COMPARED = {
  unread: "Catervas could not compare this with the file that is there now. If the file exists, the agent writes over all of it.",
  outside: "This file is outside the project, so Catervas does not show what it holds now. If the file exists, the agent writes over all of it.",
};

/** A change that names no old text: the file is new, or the agent writes over the whole of it. Only the file tells which. */
const writesWhole = (change: FileChange) => !change.deleted && change.parts.length === 1 && change.parts[0]!.before === null;

/** What the files that wait to be written hold now, by their path. */
function usePresentFiles(agentId: string, sessionId: string | null, changes: FileChange[], asked: boolean): Record<string, Present> {
  const [present, setPresent] = useState<Record<string, Present>>({});
  useEffect(() => {
    if (!asked) return;
    let current = true;
    for (const { path } of changes.filter(writesWhole)) {
      const say = (found: Present) => current && setPresent((before) => ({ ...before, [path]: found }));
      if (sessionId === null) say("unread");
      else
        store.readAskedFile(agentId, sessionId, path).then(
          (file) => say("missing" in file ? (file.missing === "new" ? { text: null } : "outside") : file.text === null ? "unread" : { text: file.text }),
          () => say("unread"),
        );
    }
    return () => {
      current = false;
    };
  }, [agentId, sessionId, changes, asked]);
  return present;
}

/**
 * What an agent changes in its files, line by line: on the approval that asks for it ("asked"), in the opened step and
 * on the checkpoint. A file that was written ("done") can be opened and downloaded. The view keeps its own height, so
 * that the buttons under it stay in view.
 */
export function FileChanges({
  agent,
  sessionId,
  changes,
  stage,
  tall = false,
}: {
  agent: AgentView;
  /** The thread that tells of the change. */
  sessionId: string | null;
  changes: FileChange[];
  stage: "asked" | "done" | "not-done";
  tall?: boolean;
}) {
  const asked = stage === "asked";
  const present = usePresentFiles(agent.id, sessionId, changes, asked);
  const [shown, setShown] = useState(FIRST_LINES);
  const [opened, setOpened] = useState<string | null>(null);
  const files = useMemo(
    () =>
      changes.map((change) => {
        const now = asked && writesWhole(change) ? present[change.path] : undefined;
        const waits = asked && writesWhole(change) && now === undefined;
        const found = waits ? [] : change.parts.map(({ before, after }) => compareLines(typeof now === "object" ? now.text : before, after));
        return {
          change,
          waits,
          problem: typeof now === "string" ? NOT_COMPARED[now] : null,
          isNew: typeof now === "object" && now.text === null,
          // Where one place of the file ends and the next begins, lines are left out too.
          lines: found.flatMap(({ lines }, at): ChangedLine[] => (at === 0 ? lines : [{ kind: "skip", text: "" }, ...lines])),
          added: found.reduce((sum, each) => sum + each.added, 0),
          removed: found.reduce((sum, each) => sum + each.removed, 0),
        };
      }),
    [changes, asked, present],
  );
  const first = shown === FIRST_LINES;
  const next = first ? MORE_LINES : shown + MORE_LINES;
  const longest = Math.max(...files.map(({ lines }) => lines.length));
  const total = files.reduce((sum, { lines }) => sum + lines.filter((line) => line.kind !== "skip").length, 0);
  const hidden = longest > shown || (first && files.some(({ lines }) => lines.some((line) => line.text.length > FIRST_CHARACTERS)));
  return (
    <div className="overflow-hidden rounded-md border border-line bg-panel text-[12px]">
      <div
        role="region"
        aria-label="Changed lines"
        tabIndex={0}
        className={`${tall ? "max-h-[65dvh]" : first ? "max-h-64" : "max-h-[45dvh]"} overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus`}
      >
        {files.map(({ change, waits, problem, isNew, lines, added, removed }) => {
          const name = shownPath(change.path, agent.workspacePath);
          return (
            <section key={change.path} aria-label={name} className="border-b border-line last:border-b-0">
              <header className="sticky top-0 flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-sunken px-2.5 py-1">
                <span className="min-w-0 flex-1 basis-32 font-mono text-ink [overflow-wrap:anywhere]">{name}</span>
                {(isNew || change.deleted) && <span className="shrink-0 text-ink-2">{isNew ? "New file" : "Deleted"}</span>}
                {added > 0 && <span className="shrink-0 font-mono text-run-ink">+{count(added)}</span>}
                {removed > 0 && <span className="shrink-0 font-mono text-fail-ink">-{count(removed)}</span>}
                {stage === "done" && !change.deleted && sessionId !== null && (
                  <span className="flex shrink-0 gap-1">
                    <Button dense aria-label={`Open ${name}`} onClick={() => setOpened(change.path)}>
                      Open
                    </Button>
                    <Button dense aria-label={`Download ${name}`} onClick={() => void store.downloadProjectFile(agent.id, sessionId, change.path)}>
                      Download
                    </Button>
                  </span>
                )}
              </header>
              {problem && <p className="border-b border-line px-2.5 py-1.5 text-ink-2">{problem}</p>}
              {waits ? (
                <p className="px-2.5 py-1.5 text-ink-2">Comparing with the file…</p>
              ) : added + removed === 0 ? (
                <p className="px-2.5 py-1.5 text-ink-2">No line changes.</p>
              ) : (
                <div className="py-1 font-mono leading-[1.55] text-ink">
                  {lines.slice(0, shown).map((line, at) => (
                    <Line key={at} line={line} whole={!first} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {hidden && (
        <button type="button" onClick={() => setShown(next)} className="flex min-h-8 w-full items-center justify-center border-t border-line font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink">
          {next < longest ? `Show ${count(MORE_LINES)} more lines` : total === 1 ? "Show all of the line" : `Show all ${count(total)} lines`}
        </button>
      )}
      {opened !== null && sessionId !== null && <OpenedFile agent={agent} sessionId={sessionId} path={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

const LINE = {
  add: { sign: "+", look: "bg-run-soft", ink: "text-run-ink" },
  remove: { sign: "-", look: "bg-fail-soft", ink: "text-fail-ink" },
  same: { sign: " ", look: "", ink: "" },
};

/** One line of a change, also in the view of a pull request. */
export function Line({ line: { kind, text }, whole }: { line: ChangedLine; whole: boolean }) {
  if (kind === "skip") {
    const lines = Number(text);
    return (
      <div data-line="skip" className="my-1 bg-sunken px-2.5 font-sans text-ink-3">
        {text === "" ? "…" : `${count(lines)} ${lines === 1 ? "line stays" : "lines stay"} the same`}
      </div>
    );
  }
  const { sign, look, ink } = LINE[kind];
  const left = whole ? 0 : text.length - FIRST_CHARACTERS;
  return (
    <div data-line={kind} className={`flex px-2.5 ${look}`}>
      <span className={`w-4 shrink-0 whitespace-pre select-none ${ink}`}>{sign}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {left > 0 ? text.slice(0, FIRST_CHARACTERS) : text}
        {left > 0 && <span className="font-sans text-ink-3"> … {count(left)} more characters</span>}
      </span>
    </div>
  );
}

/** A file of the project as it is now: Markdown as formatted text, a picture as a picture, and any other text as it is written. */
function OpenedFile({ agent, sessionId, path, onClose }: { agent: AgentView; sessionId: string; path: string; onClose: () => void }) {
  const [file, setFile] = useState<ProjectFileView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    store.readProjectFile(agent.id, sessionId, path).then(
      (found) => current && setFile(found),
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [agent.id, sessionId, path]);
  const text = file?.text?.slice(0, OPENED_CHARACTERS) ?? "";
  const name = shownPath(path, agent.workspacePath);
  return (
    <FileCard
      title={name}
      onClose={onClose}
      action={
        file && (
          <Button dense aria-label={`Download ${name}`} onClick={() => void store.downloadProjectFile(agent.id, sessionId, path)}>
            Download
          </Button>
        )
      }
    >
      {problem !== null ? (
        <p role="alert" className="text-ink-2">{problem}</p>
      ) : file === null ? (
        <p role="status" className="text-ink-3">Opening the file…</p>
      ) : file.picture !== null ? (
        <img src={file.picture} alt={name} className="mx-auto max-h-[65dvh] max-w-full rounded-md border border-line bg-sunken" />
      ) : file.text === null ? (
        <p className="text-ink-2">Catervas cannot show this file here ({attachmentSize(file.bytes)}). Download it to open it.</p>
      ) : text.trim() === "" ? (
        <p className="text-ink-3">This file is empty.</p>
      ) : isMarkdown(path) ? (
        <Markdown text={text} />
      ) : (
        <pre className="font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
      )}
      {file?.text && file.text.length > text.length && <p className="mt-4 border-t border-line pt-3 text-ink-2">This is the start of the file. Download it to read all of it.</p>}
    </FileCard>
  );
}

/** A card over the chat that the person opened, with a name and a way to close it. */
export function FileCard({ title, action, children, onClose }: { title: string; action?: ReactNode; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    // The card itself takes the keyboard, so that no button looks chosen before the person has used one.
    card.current?.focus({ preventScroll: true });
  }, []);
  // Drawn at the end of the page: the chat's own rows can fold while the card is open.
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={title}
      // React hands both on to a card that this one was opened from, which would close with it.
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onCancel={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="m-auto w-[min(860px,calc(100vw-2rem))] max-w-none overflow-visible bg-transparent p-0 text-[13px] text-ink backdrop:bg-black/40 max-sm:w-[calc(100vw-1rem)]"
    >
      <div ref={card} tabIndex={-1} className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-[var(--shadow-pop)] outline-none">
        <header className="flex shrink-0 items-center gap-2 border-b border-line py-2 pr-2 pl-4">
          <h2 className="min-w-0 flex-1 text-[14px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
          {action}
          <Button variant="quiet" iconOnly aria-label="Close" title="Close (Esc)" onClick={() => dialog.current?.close()} icon={<X size={16} aria-hidden />} />
        </header>
        <div tabIndex={0} role="region" aria-label={title} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 focus-visible:outline-none">
          {children}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
