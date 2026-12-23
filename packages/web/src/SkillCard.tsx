import { ChevronDown, ChevronRight, File, FileCode, FileText, Folder, FolderOpen, Image, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SkillContents } from "@catervas/daemon";
import { CopyButton } from "./CopyButton";
import { Markdown } from "./Markdown";
import { playOut, prefersLessMotion, useFadeOnChange } from "./motion";
import { fileRows, fileWords, foldersAtFirst, foldersOf, isMarkdown, linkedFile, skillText } from "./skillCardLogic";
import { store, type SkillSource } from "./store";
import { Button } from "./ui";

const INSTRUCTIONS = "SKILL.md";

/**
 * One skill, opened from any list that shows it (owner, 23 December 2026): its files in a column on the left, and the
 * file that is open on the right, its instructions first, as formatted text. What can be done with the skill from
 * where it was opened is given by that place: the main thing beside its name, the rest under its files.
 */
export function SkillCard({
  name,
  title = name,
  from,
  mark,
  meta,
  description,
  action,
  notice,
  foot,
  missing,
  onClose,
}: {
  name: string;
  title?: string;
  /** Where its files are read from. */
  from: SkillSource;
  mark: ReactNode;
  /** The quiet line under its name, such as "Skill" and its category. */
  meta: string[];
  /** What it is for, shown at once while its files load. */
  description: string;
  action?: ReactNode;
  /** A line under the name that says what came of the action. */
  notice?: ReactNode;
  foot?: ReactNode;
  /** What to say in place of its files when Catervas has none of it. */
  missing?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  /** Every file read so far, by its path, so that going back to one shows it at once. */
  const [read, setRead] = useState<Record<string, SkillContents["file"]>>({});
  const [skill, setSkill] = useState<SkillContents | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [path, setPath] = useState(INSTRUCTIONS);
  const [folders, setFolders] = useState<ReadonlySet<string>>(new Set());
  /** On a phone the files are a list that opens under the name of the open file. */
  const [listed, setListed] = useState(false);
  const source = from === "shelf" || from === "catalog" ? from : from.id;

  // The card grows out of the row that was pressed, and goes back towards it.
  useLayoutEffect(() => {
    const opener = document.activeElement?.getBoundingClientRect();
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    // The card itself takes the keyboard, so that no button looks chosen before the person has used one.
    card.current?.focus({ preventScroll: true });
    const place = card.current?.getBoundingClientRect();
    if (!place || !card.current) return;
    if (opener && opener.width > 0) {
      card.current.style.transformOrigin = `${opener.left + opener.width / 2 - place.left}px ${opener.top + opener.height / 2 - place.top}px`;
    }
    if (prefersLessMotion() || typeof card.current.animate !== "function") return;
    card.current.animate(
      [
        { opacity: 0, transform: "translateY(12px) scale(0.955)" },
        { opacity: 1, offset: 0.45 },
        { opacity: 1, transform: "none" },
      ],
      { duration: 340, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
  }, []);

  const leaving = useRef(false);
  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    playOut(card.current, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(6px) scale(0.975)" }], () => dialog.current?.close(), { duration: 150, backdrop: true });
  }, []);

  useEffect(() => {
    let current = true;
    setProblem(null);
    if (read[path]) return;
    store
      .readSkill(from, name, path === INSTRUCTIONS ? undefined : path)
      .then((found) => {
        if (!current) return;
        setSkill((before) => {
          if (!before) setFolders(foldersAtFirst(found.files));
          return found;
        });
        setRead((before) => ({ ...before, [found.file.path]: found.file }));
      })
      .catch((error: Error) => current && setProblem(error.message));
    return () => {
      current = false;
    };
    // `source` stands for `from`, which is a new object at each drawing.
  }, [source, name, path]);

  /** Nothing of the skill could be read, so there is nothing to list either. */
  const none = problem !== null && skill === null;
  const files = skill?.files ?? [];
  const rows = useMemo(() => fileRows(files, folders), [skill, folders]);
  const file = read[path];
  const find = useCallback((target: string) => linkedFile(path, target, files), [path, skill]);
  const open = useCallback((next: string) => {
    setPath(next);
    setListed(false);
    setFolders((before) => new Set([...before, ...foldersOf(next)]));
    text.current?.scrollTo({ top: 0 });
  }, []);
  const shown = useFadeOnChange<HTMLDivElement>(file?.path);

  /** Up and Down go from file to file, and Right and Left open and close a folder, as in any list of files. */
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const row = rows[at]!;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0) buttons[at + step]?.focus();
    else if (event.key === "Home") buttons[0]?.focus();
    else if (event.key === "End") buttons.at(-1)?.focus();
    else if (row.kind === "folder" && ((event.key === "ArrowRight" && !row.open) || (event.key === "ArrowLeft" && row.open))) toggle(row.path);
    else return;
    event.preventDefault();
  };
  const toggle = (folder: string) =>
    setFolders((before) => {
      const next = new Set(before);
      if (!next.delete(folder)) next.add(folder);
      return next;
    });

  const list = (
    <nav aria-label={`Files of ${title}`} onKeyDown={keys}>
      <ul className="space-y-px">
        {rows.map((row) => (
          <li key={row.path}>
            <button
              type="button"
              data-row
              title={row.path}
              aria-expanded={row.kind === "folder" ? row.open : undefined}
              aria-current={row.kind === "file" && row.path === path ? "true" : undefined}
              onClick={() => (row.kind === "folder" ? toggle(row.path) : open(row.path))}
              style={{ paddingLeft: 8 + row.depth * 14 }}
              className={`flex h-[30px] w-full items-center gap-2 rounded-md pr-2 text-left text-[13px] transition-colors pointer-coarse:h-11 ${
                row.kind === "file" && row.path === path ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              <RowIcon row={row} />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              {row.kind === "folder" && <ChevronRight size={14} aria-hidden className={`shrink-0 text-ink-3 transition-transform ${row.open ? "rotate-90" : ""}`} />}
            </button>
          </li>
        ))}
      </ul>
      {skill?.more && <p className="px-2 pt-2 text-[12px] text-ink-3">It holds more files than are listed here.</p>}
    </nav>
  );

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      // React hands both on to a dialog that this card was opened from, which would close with it.
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
      className="m-auto h-[min(760px,calc(100dvh-3rem))] w-[min(1040px,calc(100vw-3rem))] max-w-none overflow-visible bg-transparent p-0 text-ink backdrop:bg-black/40 max-sm:h-[calc(100dvh-1rem)] max-sm:w-[calc(100vw-1rem)]"
    >
      <div
        ref={card}
        tabIndex={-1}
        className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-[var(--shadow-pop)] outline-none"
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
          {mark}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] leading-5 font-semibold">{title}</h2>
            <p className="truncate text-[12px] leading-5 text-ink-3">{meta.join("  ·  ")}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 max-sm:order-1 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&_button]:justify-center">{action}</div>
          <Button variant="quiet" iconOnly aria-label="Close" title="Close (Esc)" onClick={close}>
            <X size={16} aria-hidden />
          </Button>
        </header>
        {notice && (
          <p role="status" className="unfold shrink-0 border-b border-line bg-sunken px-4 py-2 text-[13px] text-ink-2">
            {notice}
          </p>
        )}
        <div className="flex min-h-0 flex-1 max-sm:flex-col">
          <aside className={`flex w-[236px] shrink-0 flex-col border-r border-line bg-sidebar max-sm:w-full max-sm:border-r-0 max-sm:border-b ${none ? "hidden" : ""}`}>
            <button
              type="button"
              aria-expanded={listed}
              onClick={() => setListed(!listed)}
              className="hidden h-11 w-full items-center gap-2 px-4 text-left text-[13px] font-medium max-sm:flex"
            >
              <FileText size={15} aria-hidden className="shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 truncate">{path}</span>
              {files.length > 1 && <span className="shrink-0 text-[12px] font-normal text-ink-3">{files.length} files</span>}
              <ChevronDown size={15} aria-hidden className={`shrink-0 text-ink-3 transition-transform ${listed ? "rotate-180" : ""}`} />
            </button>
            <div className={`min-h-0 flex-1 overflow-y-auto p-2 max-sm:max-h-[45dvh] ${listed ? "" : "max-sm:hidden"}`}>
              <p className="px-2 pt-1 pb-1.5 text-[12px] font-medium text-ink-3 max-sm:hidden">{files.length > 0 ? `Files  ·  ${files.length}` : "Files"}</p>
              {list}
            </div>
            {foot && <div className={`shrink-0 space-y-2 border-t border-line p-3 text-[12px] text-ink-3 ${listed ? "" : "max-sm:hidden"}`}>{foot}</div>}
          </aside>
          <div ref={text} tabIndex={0} aria-label={path} role="region" className="min-h-0 min-w-0 flex-1 overflow-y-auto focus-visible:outline-none">
            <div ref={shown} className="mx-auto w-full max-w-[720px] px-8 pt-6 pb-12 max-sm:px-4 max-sm:pt-4">
              {path === INSTRUCTIONS ? (
                (description || skill?.description) && (
                  <p className="mb-5 border-b border-line pb-5 text-[14.5px] leading-relaxed text-ink-2">{description || skill?.description}</p>
                )
              ) : (
                <div className="mb-4 flex min-h-7 items-center gap-2">
                  <p className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-3" title={path}>
                    {path}
                  </p>
                  {file?.text != null && file.text !== "" && <CopyButton text={file.text} words="Copy" label={`Copy the text of ${path}`} />}
                </div>
              )}
              {problem ? (
                <p role="alert" className={none ? "py-16 text-center text-[14px] text-ink-2" : "text-[13px] text-ink-2"}>
                  {none ? (missing ?? problem) : problem}
                </p>
              ) : !file ? (
                <Loading />
              ) : file.picture ? (
                <img src={file.picture} alt={path} className="mx-auto max-h-[60dvh] max-w-full rounded-lg border border-line bg-sunken" />
              ) : file.text === null ? (
                <CannotShow path={path} bytes={file.bytes} />
              ) : file.text.trim() === "" ? (
                <p className="text-[13px] text-ink-3">This file is empty.</p>
              ) : isMarkdown(path) ? (
                <Markdown text={skillText(file.text)} files={find} onFile={open} />
              ) : (
                <pre className="overflow-x-auto rounded-lg border border-line bg-sunken px-4 py-3 font-mono text-[12.5px] leading-relaxed">
                  <code>{file.text}</code>
                </pre>
              )}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

function RowIcon({ row }: { row: { kind: "file" | "folder"; path: string; open: boolean } }) {
  const look = { size: 15, strokeWidth: 1.75, "aria-hidden": true, className: "shrink-0 text-ink-3" } as const;
  if (row.kind === "folder") return row.open ? <FolderOpen {...look} /> : <Folder {...look} />;
  if (isMarkdown(row.path)) return <FileText {...look} className="shrink-0 text-ink-3" />;
  if (/\.(png|jpe?g|gif|webp|svg|avif|ico)$/i.test(row.path)) return <Image {...look} />;
  if (/\.(m?[jt]sx?|c[jt]s|py|sh|rb|go|rs|css|html?|json|ya?ml|toml|sql|php)$/i.test(row.path)) return <FileCode {...look} />;
  return <File {...look} />;
}

/** Grey lines where the text will be, shown only when reading it takes long enough to notice. */
function Loading() {
  return (
    <div role="status" aria-label="Opening the file" className="fade-in-late space-y-3">
      {["w-2/5", "w-full", "w-11/12", "w-4/5"].map((width) => (
        <div key={width} className={`h-3.5 rounded bg-sunken ${width}`} />
      ))}
    </div>
  );
}

/** What stands for a file that is no text and no picture, or is too large to show. */
function CannotShow({ path, bytes }: { path: string; bytes: number }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line-mid px-6 py-12 text-center">
      <File size={22} strokeWidth={1.5} aria-hidden className="text-ink-3" />
      <p className="text-[14px] font-medium">{path.split("/").at(-1)}</p>
      <p className="text-[13px] text-ink-3">{fileWords(path, bytes)}. It goes with the skill, but cannot be shown here.</p>
    </div>
  );
}
