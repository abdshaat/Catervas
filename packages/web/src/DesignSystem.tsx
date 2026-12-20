import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check, Code2, Copy, Download, ExternalLink, LayoutTemplate, Maximize2, MessageSquare, MessageSquarePlus, Pencil, Plus, Send, Trash2, Upload, X } from "lucide-react";
import type { GroupView } from "@catervas/daemon";
import { Button, buttonClass, ConfirmButton } from "./ui";
import { mockupPageAddress } from "./mockupAddress";
import { Markdown } from "./Markdown";
import { DesignSystemSymbol } from "./placeSymbols";
import { PagePath } from "./PagePath";
import { store, useCatervas } from "./store";
import { CommentThreads, pinNumbers } from "./DesignSystemComments";
import { AnimationPoster, CanvasEditor, CanvasView, canvasOf, PlayControl, PreviewFrame, stageClass, type Canvas, type PreviewTheme } from "./DesignSystemPreview";
import {
  call,
  placeEntry,
  CODE_SECTIONS,
  contrast,
  easingCurve,
  isCodeEntry,
  motionKindOf,
  motionVariable,
  type MotionKind,
  contrastGrade,
  DEVICE_WIDTHS,
  fontFaces,
  inkOn,
  isEmpty,
  openCommentsOn,
  SECTIONS,
  sectionInfo,
  type DesignEntry,
  type DesignSection,
  type DesignSystemView,
  type DeviceWidth,
} from "./designSystemApi";

/*
 * A design system's screen (owner, 7 December 2026; design on the page "Design System app (design)").
 * A workspace holds several design systems (card kcard_9687894a43). Since 19 December 2026 they are artifacts beside
 * the pages: the Artifacts place (PagesDashboard.tsx) lists them, and a card or a row of the sidebar's tree opens one
 * design system here, the look and the voice of a project in twelve
 * sections, which the person and the workspace's agents both fill. Components, animations and mockups run live in closed frames
 * (DesignSystemPreview.tsx). The person drags components onto a canvas, reorders items by dragging, drops files into
 * Assets, comments on any item or spot, and sends a suggestion to the agent (DesignSystemComments.tsx). The screen
 * asks Catervas every few seconds whether anything changed, so an agent's work shows as it happens.
 */

/** What a dragged item of a section carries, so that only items of the same section land between each other. */
const ENTRY_DRAG = "application/x-catervas-design-entry";

/** The section the next open of the app shows, such as Mockups from a link; read once. */
let sectionToOpen: DesignSection | null = null;

/** Open a workspace's Design System on one section. */
export function openDesignSystemAt(section: DesignSection): void {
  sectionToOpen = section;
}

/**
 * The design system the person opened, which the address also names. Without one, which the store never leaves, it
 * shows nothing: the Design System's library of before 19 December 2026 is the Artifacts place now.
 */
export function DesignSystemApp({ group }: { group: GroupView }) {
  const systemId = useCatervas().openDesignSystem;
  if (systemId === null) return null;
  return (
    <OneDesignSystem
      key={systemId}
      group={group}
      systemId={systemId}
      onBack={(words, gone) => {
        // The notice, such as "That design system is no longer in this workspace.", shows at the foot of the screen.
        if (words) store.tell(words);
        store.openDesignSystem(null, gone);
      }}
    />
  );
}

/**
 * One design system, with its sections. `onBack` leaves it for the Artifacts place: `gone` is true after a delete
 * or when the design system is no longer there, with a notice in the second case.
 */
function OneDesignSystem({ group, systemId, onBack }: { group: GroupView; systemId: string; onBack: (notice: string | null, gone: boolean) => void }) {
  const library = `/api/groups/${encodeURIComponent(group.id)}/design-systems`;
  const base = `${library}/${encodeURIComponent(systemId)}`;
  const [view, setView] = useState<DesignSystemView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [section, setSection] = useState<DesignSection>(() => {
    const asked = sectionToOpen ?? "overview";
    sectionToOpen = null;
    return asked;
  });
  const [theme, setTheme] = useState<PreviewTheme>("light");
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ section: DesignSection; id: string | null; kind?: MotionKind } | null>(null);
  const [laying, setLaying] = useState<{ id: string | null } | null>(null);
  const [allComments, setAllComments] = useState(false);
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const stamp = useRef<number | null>(null);
  // The latest onBack, so that a new function from the parent does not read the design system again.
  const back = useRef(onBack);
  back.current = onBack;

  const load = useCallback(async () => {
    try {
      const response = await fetch(base);
      const data = await response.json().catch(() => undefined);
      // A design system deleted from another screen, or by an old link, returns the person to the library.
      if (response.status === 404) return back.current(data?.error ?? "That design system is no longer in this workspace.", true);
      if (!response.ok) throw new Error(data?.error ?? "Something went wrong.");
      stamp.current = (data as DesignSystemView).stamp;
      setView(data as DesignSystemView);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [base]);

  useEffect(() => {
    setView(null);
    void load();
  }, [load]);

  // An agent may be filling the design system while the person watches: ask every three seconds whether anything
  // changed, and read it all again only when it did. A hidden tab asks every fifteen.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      try {
        const { stamp: now } = await call<{ stamp: number }>("GET", `${library}/stamp`);
        if (stamp.current !== null && now !== stamp.current) await load();
      } catch {
        // Asked again next time.
      }
      timer = setTimeout(() => void look(), document.hidden ? 15_000 : 3_000);
    };
    timer = setTimeout(() => void look(), 3_000);
    return () => clearTimeout(timer);
  }, [library, load]);

  if (!view) return <p className="text-[13px] text-ink-3">{problem ?? "Opening the design system…"}</p>;

  const remove = async () => {
    try {
      await call("DELETE", base);
      onBack(null, true);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  const nothingYet = SECTIONS.every((each) => isEmpty(view, each.id));
  const openCount = view.comments.filter((comment) => comment.parentId === null && comment.state === "open").length;
  const viewed = viewing ? view.entries.find((entry) => entry.id === viewing) : undefined;
  const changed = () => load();
  const shared = { view, base, groupId: group.id, theme, onChanged: changed, onProblem: setProblem };

  return (
    <div className="mx-auto max-w-7xl text-[13px]">
      {/* The design's own fonts, so that the type samples show in them. They come from inside the page only. */}
      <style>{fontFaces(view.css)}</style>
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-2">
        {/* Where it sits: the workspace, and the pages and design systems it is inside (19 December 2026). Until then
            a button led back to the library of design systems, which is the Artifacts place now. */}
        <PagePath group={group} page={{ id: systemId }} />
        <ConfirmButton dense variant="quiet" aria-label={`Delete ${view.system.name}`} title="Delete" question={`Delete ${view.system.name} with everything in it? It goes to the Deleted list, where it can be brought back.`} confirmLabel="Delete" onConfirm={() => void remove()}>
          <Trash2 size={14} aria-hidden />
          Delete
        </ConfirmButton>
      </div>
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <DesignSystemSymbol size={32} />
        <div className="min-w-0 flex-1">
          {renaming ? (
            <NameForm
              name={view.system.name}
              onCancel={() => setRenaming(false)}
              onSave={async (name) => {
                try {
                  await call("PUT", base, { name });
                  setRenaming(false);
                  setProblem(null);
                  await load();
                } catch (error) {
                  setProblem((error as Error).message);
                }
              }}
            />
          ) : (
            <h2 className="flex items-center gap-1 font-display text-[20px] leading-7 font-semibold">
              <span className="min-w-0 truncate">{view.system.name}</span>
              <button type="button" aria-label={`Rename ${view.system.name}`} title="Rename" onClick={() => setRenaming(true)} className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink">
                <Pencil size={14} aria-hidden />
              </button>
            </h2>
          )}
          <p className="text-ink-2">You and the workspace's agent both read and change it.</p>
        </div>
        <ThemeToggle theme={theme} onTheme={setTheme} />
        <Button variant="plain" icon={<MessageSquare size={14} aria-hidden />} onClick={() => setAllComments(true)}>
          Comments{openCount > 0 && <span className="rounded-[5px] bg-wait-soft px-1.5 text-[12px] leading-5 text-wait-ink">{openCount}</span>}
        </Button>
        {view.agent && (
          <Button variant="primary" icon={<Send size={14} aria-hidden />} onClick={() => setAsking(true)}>
            Ask {view.agent}
          </Button>
        )}
      </header>
      {problem && (
        <p role="alert" className="mb-3 flex items-start gap-2 rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
          <span className="flex-1">{problem}</span>
          <button type="button" aria-label="Close the message" onClick={() => setProblem(null)}>
            <X size={14} aria-hidden />
          </button>
        </p>
      )}
      {nothingYet ? (
        <StartPanel view={view} base={base} onByHand={() => setEditing({ section: "overview", id: null })} onProblem={setProblem} />
      ) : (
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <SectionList view={view} section={section} onSection={setSection} />
          <main className="min-w-0 flex-1 space-y-4" aria-label={sectionInfo(section).title}>
            <SectionView
              {...shared}
              section={section}
              onSection={setSection}
              onView={setViewing}
              onEdit={(id, kind) => setEditing({ section, id, kind })}
              onLay={(id) => setLaying({ id })}
              onEditForm={() => setEditing({ section, id: null })}
            />
          </main>
        </div>
      )}
      {viewed && <Viewer {...shared} entry={viewed} onClose={() => setViewing(null)} onEdit={() => setEditing({ section: viewed.section, id: viewed.id })} onLay={() => setLaying({ id: viewed.id })} />}
      {editing && <EditorSheet {...shared} section={editing.section} id={editing.id} kind={editing.kind} onClose={() => setEditing(null)} onSaved={(entry) => (setEditing(null), entry && isCodeEntry(entry) && setViewing(entry.id))} />}
      {laying && <CanvasSheet {...shared} id={laying.id} onClose={() => setLaying(null)} onSaved={(entry) => (setLaying(null), setSection("mockups"), setViewing(entry.id))} />}
      {allComments && (
        <AllComments
          view={view}
          onClose={() => setAllComments(false)}
          onOpen={(target) => {
            setAllComments(false);
            if (target.startsWith("section:")) setSection(target.slice(8) as DesignSection);
            else {
              const entry = view.entries.find((each) => each.id === target);
              if (!entry) return;
              setSection(entry.section);
              if (isCodeEntry(entry)) setViewing(entry.id);
              else setEditing({ section: entry.section, id: entry.id });
            }
          }}
        />
      )}
      {asking && view.agent && <AskSheet view={view} base={base} onClose={() => setAsking(false)} onProblem={setProblem} />}
    </div>
  );
}

/** The design system's name, changed in place. */
function NameForm({ name, onSave, onCancel }: { name: string; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void onSave(draft.trim()).finally(() => setBusy(false));
      }}
    >
      <label className="sr-only" htmlFor="ds-name">
        Name of the design system
      </label>
      <input
        id="ds-name"
        autoFocus
        className="field h-8 max-w-sm flex-1 font-display text-[16px] font-semibold"
        value={draft}
        maxLength={80}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && onCancel()}
      />
      <Button type="submit" variant="primary" disabled={busy || draft.trim() === ""} aria-busy={busy}>
        Save
      </Button>
      <Button type="button" variant="plain" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

function ThemeToggle({ theme, onTheme }: { theme: PreviewTheme; onTheme: (theme: PreviewTheme) => void }) {
  return (
    <div role="radiogroup" aria-label="Look of the previews" className="flex rounded-lg border border-line p-0.5">
      {(["light", "dark"] as const).map((each) => (
        <button
          key={each}
          type="button"
          role="radio"
          aria-checked={theme === each}
          onClick={() => onTheme(each)}
          className={`h-7 rounded-md px-2.5 text-[12px] ${theme === each ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
        >
          {each === "light" ? "Light" : "Dark"}
        </button>
      ))}
    </div>
  );
}

/** The first open: the agent can make the whole design system from one request, or the person starts by hand. */
function StartPanel({ view, base, onByHand, onProblem }: { view: DesignSystemView; base: string; onByHand: () => void; onProblem: (words: string | null) => void }) {
  return (
    <section className="panel mx-auto max-w-2xl px-6 py-8 text-center">
      <DesignSystemSymbol size={48} className="mx-auto" />
      <h3 className="mt-3 font-display text-[20px] font-semibold">Start the design system</h3>
      <p className="mx-auto mt-1 max-w-prose text-ink-2">
        One place for how this project looks and talks: colours, type, spacing, components, animations, whole screens and the words it uses. Agents follow it when they make anything people see.
      </p>
      {view.agent ? (
        <div className="mt-5 text-left">
          <AskForm view={view} base={base} start onSent={() => undefined} onProblem={onProblem} />
          <p className="mt-3 text-center text-ink-3">
            or{" "}
            <button type="button" className="text-ink-2 underline underline-offset-2 hover:text-ink" onClick={onByHand}>
              fill it in yourself
            </button>
          </p>
        </div>
      ) : (
        <div className="mt-5">
          <Button variant="primary" onClick={onByHand}>
            Fill it in yourself
          </Button>
          <p className="mt-2 text-ink-3">Add an agent to this workspace to have it made for you.</p>
        </div>
      )}
    </section>
  );
}

const ASK_IDEAS = [
  "Fill every empty section from what you know about this project.",
  "Add hover, pressed and disabled states to every button.",
  "Make a mockup of the main screen on a phone.",
  "Add an animation for a message that arrives.",
];

function AskForm({ view, base, start = false, onSent, onProblem }: { view: DesignSystemView; base: string; start?: boolean; onSent: () => void; onProblem: (words: string | null) => void }) {
  const [text, setText] = useState(start ? "Make the design system for this project: fill every section, and add components with their states, animations and a mockup of the main screen." : "");
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const answer = await call<{ agent: string }>("POST", `${base}/ask`, { text });
      setSent(answer.agent);
      setText("");
      onProblem(null);
      onSent();
    } catch (error) {
      onProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (sent) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-lg bg-run-soft px-3 py-2 text-run-ink">
        <Check size={15} aria-hidden className="mt-0.5 shrink-0" />
        {sent} has the request as a card on the board. Its changes show here as it works.
      </p>
    );
  }
  return (
    <div>
      <label className="mb-1 block text-[12px] text-ink-3" htmlFor="ds-ask">
        What {view.agent} is to do
      </label>
      <textarea id="ds-ask" className="field min-h-20 resize-y py-2" value={text} onChange={(event) => setText(event.target.value)} />
      {!start && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ASK_IDEAS.map((idea) => (
            <button key={idea} type="button" className="rounded-md border border-line px-2 py-1 text-left text-[12px] text-ink-2 hover:bg-hover hover:text-ink" onClick={() => setText(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <Button variant="primary" icon={<Send size={14} aria-hidden />} disabled={busy || text.trim() === ""} aria-busy={busy} onClick={() => void send()}>
          Send to {view.agent}
        </Button>
      </div>
    </div>
  );
}

function SectionList({ view, section, onSection }: { view: DesignSystemView; section: DesignSection; onSection: (section: DesignSection) => void }) {
  return (
    <nav aria-label="Sections" className="md:sticky md:top-2 md:w-52 md:shrink-0">
      <ul className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
        {SECTIONS.map((each) => {
          const count = each.id === "overview" || each.id === "voice" ? null : view.entries.filter((entry) => entry.section === each.id).length;
          const empty = isEmpty(view, each.id);
          const comments = view.comments.filter((comment) => comment.parentId === null && comment.state === "open" && (comment.target === `section:${each.id}` || view.entries.some((entry) => entry.id === comment.target && entry.section === each.id))).length;
          return (
            <li key={each.id} className="shrink-0">
              <button
                type="button"
                aria-current={section === each.id ? "page" : undefined}
                onClick={() => onSection(each.id)}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left whitespace-nowrap transition-colors pointer-coarse:h-11 ${section === each.id ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"}`}
              >
                <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${empty ? "border border-line-strong" : "bg-run"}`} />
                <span className="flex-1">{each.title}</span>
                {comments > 0 && (
                  <span className="flex items-center gap-0.5 text-[11px] text-wait-ink" title={`${comments} open comments`}>
                    <MessageSquare size={11} aria-hidden />
                    {comments}
                  </span>
                )}
                {count !== null && count > 0 && <span className="text-[12px] text-ink-3 tabular-nums">{count}</span>}
                <span className="sr-only">{empty ? ", empty" : ""}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

interface Shared {
  view: DesignSystemView;
  base: string;
  groupId: string;
  theme: PreviewTheme;
  onChanged: () => void;
  onProblem: (words: string | null) => void;
}

function SectionView(
  props: Shared & {
    section: DesignSection;
    onSection: (section: DesignSection) => void;
    onView: (id: string) => void;
    onEdit: (id: string | null, kind?: MotionKind) => void;
    onLay: (id: string | null) => void;
    onEditForm: () => void;
  },
) {
  const { view, section } = props;
  const info = sectionInfo(section);
  const entries = view.entries.filter((entry) => entry.section === section);
  // Animations holds speeds and easings for small movements beside the animations of code (card kcard_2ba4a8ff5f).
  const motion = entries.filter((entry) => motionKindOf(entry) !== null);
  const code = entries.filter((entry) => isCodeEntry(entry));
  const form = section === "overview" || section === "voice";
  return (
    <>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold">{info.title}</h3>
          <p className="text-ink-2">{info.about}</p>
        </div>
        {form ? (
          <Button variant="plain" icon={<Pencil size={14} aria-hidden />} onClick={props.onEditForm}>
            Edit
          </Button>
        ) : (
          <>
            {section === "mockups" && (
              <Button variant="plain" icon={<LayoutTemplate size={14} aria-hidden />} onClick={() => props.onLay(null)}>
                Lay out components
              </Button>
            )}
            {section === "animations" && (
              <>
                <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onEdit(null, "speed")}>
                  Add speed
                </Button>
                <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onEdit(null, "easing")}>
                  Add easing
                </Button>
              </>
            )}
            <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onEdit(null)}>
              Add {info.one}
            </Button>
          </>
        )}
      </div>
      {section === "overview" && <OverviewView {...props} />}
      {section === "voice" && <VoiceView view={view} />}
      {!form && entries.length === 0 && section !== "assets" && (
        <p className="panel px-4 py-5 text-ink-2">
          {info.empty} Press “Add {info.one}”{view.agent ? `, or ask ${view.agent} with the button at the top` : ""}.
        </p>
      )}
      {(section === "colours" || section === "typography" || section === "spacing" || section === "radius" || section === "shadows" || section === "strokes") && entries.length > 0 && (
        <Reorderable {...props} entries={entries} grid={section === "colours" || section === "shadows" || section === "radius" || section === "strokes"}>
          {(entry) => <TokenCard view={view} entry={entry} onOpen={() => props.onEdit(entry.id)} />}
        </Reorderable>
      )}
      {section === "animations" && motion.length > 0 && (
        <section aria-label="Speeds and easings" className="space-y-2">
          <h4 className="text-[13px] font-medium text-ink-2">Speeds and easings for small movements</h4>
          <Reorderable {...props} entries={motion} grid>
            {(entry) => <TokenCard view={view} entry={entry} onOpen={() => props.onEdit(entry.id)} />}
          </Reorderable>
        </section>
      )}
      {CODE_SECTIONS.includes(section) && code.length > 0 && (
        <Reorderable {...props} entries={code} grid>
          {(entry) => <CodeCard {...props} entry={entry} onOpen={() => props.onView(entry.id)} />}
        </Reorderable>
      )}
      {section === "assets" && <AssetsView {...props} entries={entries} />}
      <NotesBlock {...props} />
      <SectionComments {...props} />
    </>
  );
}

/** Items that the person reorders by dragging, or with Alt and an arrow key on a focused item. */
function Reorderable({ entries: saved, grid, base, onChanged, onProblem, children }: Shared & { entries: DesignEntry[]; grid: boolean; children: (entry: DesignEntry) => ReactNode }) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; before: string | null } | null>(null);
  const entries = pending ? placeEntry(saved, pending.id, pending.before) : saved;
  const move = async (id: string, before: string | null) => {
    if (pending) return;
    setPending({ id, before });
    try {
      await call("PUT", `${base}/entries/${id}/place`, { before });
      await onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    } finally {
      setPending(null);
    }
  };
  const keys = (entry: DesignEntry) => (event: ReactKeyboardEvent) => {
    if (!event.altKey) return;
    const at = entries.findIndex((each) => each.id === entry.id);
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      if (at > 0) void move(entry.id, entries[at - 1]!.id);
    } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      if (at < entries.length - 1) void move(entry.id, entries[at + 2]?.id ?? null);
    }
  };
  return (
    <ul className={grid ? "grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3" : "space-y-2"} aria-label="Items. Drag to change the order, or press Alt and an arrow key.">
      {entries.map((entry) => (
        <li
          key={entry.id}
          draggable
          onKeyDown={keys(entry)}
          onDragStart={(event: DragEvent) => {
            event.dataTransfer.setData(ENTRY_DRAG, entry.id);
            event.dataTransfer.effectAllowed = "move";
            setDragged(entry.id);
          }}
          onDragEnd={() => (setDragged(null), setLanding(null))}
          onDragOver={(event) => {
            if (!dragged || dragged === entry.id) return;
            event.preventDefault();
            setLanding(entry.id);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const id = event.dataTransfer.getData(ENTRY_DRAG);
            setLanding(null);
            if (id && id !== entry.id) void move(id, entry.id);
          }}
          className={`relative ${dragged === entry.id ? "opacity-40" : ""}`}
        >
          {landing === entry.id && <span aria-hidden className={`absolute z-10 bg-focus ${grid ? "-left-2 top-0 h-full w-[3px]" : "-top-1.5 left-0 h-[3px] w-full"}`} />}
          {children(entry)}
        </li>
      ))}
    </ul>
  );
}

function CommentBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="flex items-center gap-0.5 rounded-[5px] bg-wait-soft px-1.5 text-[11px] leading-5 text-wait-ink" title={`${count} open comments`}>
      <MessageSquare size={11} aria-hidden />
      {count}
    </span>
  );
}

const usageOf = (entry: DesignEntry) => (typeof entry.data.usage === "string" ? entry.data.usage : null);
const text = (value: unknown) => (typeof value === "string" ? value : "");

function Copyable({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded px-1 font-mono text-[11px] text-ink-2 hover:bg-hover hover:text-ink"
      title="Copy"
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {value}
      {copied ? <Check size={11} aria-label="Copied" /> : <Copy size={11} aria-hidden className="opacity-50" />}
    </button>
  );
}

/** One colour, text style, space, radius, shadow or stroke, drawn as what it is. */
function TokenCard({ view, entry, onOpen }: { view: DesignSystemView; entry: DesignEntry; onOpen: () => void }) {
  const d = entry.data;
  const comments = openCommentsOn(view, entry.id).length;
  const head = (
    <div className="flex items-center gap-1.5">
      <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
      <CommentBadge count={comments} />
    </div>
  );
  const shell = (body: ReactNode, footer?: ReactNode) => (
    <div className="group panel flex h-full flex-col overflow-hidden text-left hover:border-line-strong">
      <button type="button" className="flex flex-1 flex-col text-left" onClick={onOpen} aria-label={`Open ${entry.name}`}>
        {body}
      </button>
      {footer}
    </div>
  );
  switch (entry.section) {
    case "colours": {
      const light = text(d.light);
      const dark = text(d.dark) || light;
      const on = typeof d.on === "string" ? view.entries.find((each) => each.section === "colours" && each.name.toLowerCase() === d.on!.toString().toLowerCase()) : undefined;
      const ratio = on ? contrast(light, text(on.data.light)) : null;
      const ratioDark = on ? contrast(dark, text(on.data.dark) || text(on.data.light)) : null;
      return shell(
        <>
          <div className="flex h-24">
            <span className="flex flex-1 items-end p-2 text-[11px]" style={{ background: light, color: inkOn(light) }}>
              Light
            </span>
            <span className="flex flex-1 items-end p-2 text-[11px]" style={{ background: dark, color: inkOn(dark) }}>
              Dark
            </span>
          </div>
          <div className="space-y-1 p-3">
            {head}
            {typeof d.group === "string" && <p className="text-[12px] text-ink-3">{d.group}</p>}
            {usageOf(entry) && <p className="line-clamp-2 text-[12px] text-ink-2">{usageOf(entry)}</p>}
            {on && ratio !== null && (
              <p className="flex flex-wrap gap-1 text-[11px]">
                <ContrastChip label={`On ${on.name}`} ratio={ratio} />
                {ratioDark !== null && d.dark !== undefined && <ContrastChip label="dark" ratio={ratioDark} />}
              </p>
            )}
          </div>
        </>,
        <div className="flex flex-wrap gap-1 px-2 pb-2">
          <Copyable value={light} />
          {typeof d.dark === "string" && <Copyable value={d.dark} />}
          <Copyable value={`var(--ds-color-${entry.slug})`} />
        </div>,
      );
    }
    case "typography":
      return shell(
        <div className="flex items-baseline gap-4 p-3 max-sm:flex-col">
          <div className="w-44 shrink-0 space-y-0.5">
            {head}
            <p className="font-mono text-[11px] text-ink-3">
              {[d.size, d.weight, d.lineHeight && `/ ${d.lineHeight}`, d.letterSpacing].filter(Boolean).join(" ")}
            </p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
          <p
            className="min-w-0 flex-1 truncate text-ink"
            style={{
              fontFamily: text(d.family),
              fontSize: text(d.size),
              fontWeight: text(d.weight) || undefined,
              lineHeight: text(d.lineHeight) || undefined,
              letterSpacing: text(d.letterSpacing) || undefined,
              textTransform: (text(d.transform) || undefined) as "uppercase" | undefined,
            }}
          >
            {text(d.sample) || "The quick brown fox jumps over the lazy dog"}
          </p>
        </div>,
      );
    case "spacing":
      return shell(
        <div className="flex items-center gap-4 p-3">
          <div className="w-44 shrink-0">{head}</div>
          <span className="font-mono text-[11px] text-ink-3">{text(d.value)}</span>
          <span aria-hidden className="h-4 rounded-sm bg-work" style={{ width: text(d.value), maxWidth: "100%" }} />
          {usageOf(entry) && <span className="ml-auto truncate text-[12px] text-ink-2">{usageOf(entry)}</span>}
        </div>,
      );
    case "radius":
      return shell(
        <>
          <div className="flex h-28 items-center justify-center bg-sunken">
            <span aria-hidden className="size-16 border-2 border-ink bg-surface" style={{ borderRadius: text(d.value) }} />
          </div>
          <div className="space-y-0.5 p-3">
            {head}
            <p className="font-mono text-[11px] text-ink-3">{text(d.value)}</p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
      );
    case "shadows":
      return shell(
        <>
          <div className="flex h-28">
            <span className="flex flex-1 items-center justify-center bg-[#f4f4f2]">
              <span aria-hidden className="size-14 rounded-lg bg-white" style={{ boxShadow: text(d.value) }} />
            </span>
            <span className="flex flex-1 items-center justify-center bg-[#14161a]">
              <span aria-hidden className="size-14 rounded-lg bg-[#24282e]" style={{ boxShadow: text(d.dark) || text(d.value) }} />
            </span>
          </div>
          <div className="space-y-0.5 p-3">
            {head}
            <p className="line-clamp-2 font-mono text-[11px] text-ink-3">{text(d.value)}</p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
      );
    case "strokes":
      return shell(
        <>
          <div className="flex h-28 items-center justify-center bg-sunken">
            <span aria-hidden className="h-14 w-24 rounded-md bg-surface" style={{ border: `${text(d.width)} ${text(d.style) || "solid"} ${text(d.colour) || "currentColor"}` }} />
          </div>
          <div className="space-y-0.5 p-3">
            {head}
            <p className="font-mono text-[11px] text-ink-3">{[d.width, d.style ?? "solid", d.colour].filter(Boolean).join(" ")}</p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
      );
    case "animations": {
      const kind = motionKindOf(entry);
      if (!kind) return shell(<div className="p-3">{head}</div>);
      const value = text(d.value);
      const variable = `var(${motionVariable(kind, entry.slug)})`;
      return shell(
        <>
          <MotionSample kind={kind} value={value} />
          <div className="space-y-0.5 p-3">
            {head}
            <p className="font-mono text-[11px] text-ink-3">{value}</p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
        <div className="flex flex-wrap gap-1 px-2 pb-2">
          <Copyable value={variable} />
        </div>,
      );
    }
    default:
      return shell(<div className="p-3">{head}</div>);
  }
}

/**
 * A speed or an easing, drawn. A dot crosses a track at that speed or along that curve, but only while the pointer
 * is over the card or the card has the focus, never by itself, and not at all when the computer asks for less motion.
 */
function MotionSample({ kind, value }: { kind: MotionKind; value: string }) {
  const curve = kind === "easing" ? easingCurve(value) : null;
  const style = kind === "speed" ? { transitionDuration: value, transitionTimingFunction: "ease-out" } : { transitionDuration: "800ms", transitionTimingFunction: value };
  return (
    <div className="relative flex h-28 flex-col justify-center bg-sunken px-4">
      {curve && (
        <svg aria-hidden viewBox="-4 -24 108 148" className="absolute right-3 top-2 h-24 w-16 text-ink-3" fill="none">
          <path d="M0 100 L100 100 M0 100 L0 0" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
          <path d={`M0 100 C${curve[0] * 100} ${100 - curve[1] * 100} ${curve[2] * 100} ${100 - curve[3] * 100} 100 0`} stroke="currentColor" strokeWidth="2.5" />
        </svg>
      )}
      <div className={`flex flex-col gap-3 ${curve ? "mr-20" : ""}`}>
        <span aria-hidden className="relative h-1 rounded-full bg-line">
          <span
            className="absolute -top-1.5 left-0 size-4 rounded-full bg-work transition-[left] group-hover:left-[calc(100%-1rem)] group-focus-within:left-[calc(100%-1rem)] motion-reduce:transition-none"
            style={style}
          />
        </span>
        <span className="text-[11px] text-ink-3">{kind === "speed" ? "Point at the card to see this speed" : "Point at the card to see this easing"}</span>
      </div>
    </div>
  );
}

function ContrastChip({ label, ratio }: { label: string; ratio: number }) {
  const grade = contrastGrade(ratio);
  return (
    <span className={`rounded-[5px] px-1.5 leading-5 ${grade.good ? "bg-run-soft text-run-ink" : "bg-fail-soft text-fail-ink"}`} title="Contrast of text in this colour, as WCAG measures it">
      {label}: {ratio.toFixed(1)} to 1, {grade.label}
    </span>
  );
}

/** A component, animation or mockup as a card with its live preview. An animation shows still until Play. */
function CodeCard({ view, base, groupId, theme, entry, onOpen }: Shared & { entry: DesignEntry; onOpen: () => void }) {
  const [run, setRun] = useState(0);
  const tab = entry.section === "mockups" ? mockupTab(groupId, view, entry, theme) : null;
  const canvas = canvasOf(entry);
  const comments = openCommentsOn(view, entry.id).length;
  const animation = entry.section === "animations";
  const width = typeof entry.data.width === "number" ? entry.data.width : 1280;
  const height = typeof entry.data.height === "number" ? entry.data.height : entry.section === "mockups" ? 800 : "content";
  return (
    <article className="panel flex h-full flex-col overflow-hidden hover:border-line-strong">
      <div className={`relative flex h-48 items-center overflow-hidden ${stageClass(theme)}`}>
        {/* A click on a mockup opens it alone in a new tab, at full size, to go through it as a visitor does. */}
        {tab && (
          // The keyboard and screen readers use the new-tab button below instead, so they meet one link, not two.
          <a href={tab} target="_blank" rel="noopener noreferrer" draggable={false} tabIndex={-1} aria-hidden className="absolute inset-0 z-10" title={`Open ${entry.name} in a new tab`} />
        )}
        {animation && run === 0 ? (
          <AnimationPoster entry={entry} onPlay={() => setRun(1)} />
        ) : canvas ? (
          <CanvasView base={base} view={view} canvas={canvas} theme={theme} />
        ) : entry.section === "mockups" ? (
          <PreviewFrame base={base} entry={entry} theme={theme} width={width} height={height} fit maxHeight={192} interactive={false} />
        ) : (
          <PreviewFrame base={base} entry={entry} theme={theme} run={run} width={480} fit maxHeight={192} minHeight={60} interactive={false} />
        )}
        {animation && run > 0 && (
          <span className="absolute top-2 right-2">
            <PlayControl playing onPlay={() => setRun(run + 1)} label={entry.name} />
          </span>
        )}
      </div>
      <div className="flex flex-1 items-start gap-2 border-t border-line p-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5">
            <span className="truncate font-medium">{entry.name}</span>
            <CommentBadge count={comments} />
          </p>
          {typeof entry.data.description === "string" && <p className="mt-0.5 line-clamp-2 text-[12px] text-ink-2">{entry.data.description}</p>}
          {animation && Boolean(entry.data.duration || entry.data.easing) && <p className="mt-0.5 font-mono text-[11px] text-ink-3">{[entry.data.duration, entry.data.easing].filter(Boolean).join(" · ")}</p>}
        </div>
        {tab && <NewTabLink address={tab} name={entry.name} iconOnly />}
        <Button dense variant="quiet" iconOnly icon={<Maximize2 size={14} aria-hidden />} aria-label={`Open ${entry.name}`} title="Open" onClick={onOpen} />
      </div>
    </article>
  );
}

/** The address of a mockup's own tab (mockupAddress.ts), in the look the person sees it in. */
const mockupTab = (groupId: string, view: DesignSystemView, entry: DesignEntry, theme: PreviewTheme) =>
  mockupPageAddress({ groupId, systemId: view.system.id, entryId: entry.id, theme });

/** A link that opens a mockup alone in a new tab, drawn as a button. */
function NewTabLink({ address, name, iconOnly = false }: { address: string; name: string; iconOnly?: boolean }) {
  return (
    <a
      href={address}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClass({ variant: iconOnly ? "quiet" : "plain", dense: true, iconOnly })}
      aria-label={`Open ${name} in a new tab`}
      title="Open in a new tab"
    >
      <ExternalLink size={14} aria-hidden />
      {!iconOnly && "New tab"}
    </a>
  );
}

function OverviewView({ view, onSection }: Shared & { onSection: (section: DesignSection) => void }) {
  const d = view.sections.overview.data as { name?: string; summary?: string; audience?: string; personality?: string[]; principles?: string[] };
  const colours = view.entries.filter((entry) => entry.section === "colours");
  const type = view.entries.filter((entry) => entry.section === "typography").slice(0, 3);
  return (
    <div className="space-y-4">
      <section className="panel overflow-hidden">
        {colours.length > 0 && (
          <div className="flex h-3" aria-hidden>
            {colours.map((entry) => (
              <span key={entry.id} className="flex-1" style={{ background: text(entry.data.light) }} />
            ))}
          </div>
        )}
        <div className="p-5">
          <h4 className="font-display text-[28px] leading-tight font-bold">{d.name || "Unnamed project"}</h4>
          {d.summary && <p className="mt-1 max-w-prose text-[15px] text-ink-2">{d.summary}</p>}
          {d.audience && (
            <p className="mt-3">
              <span className="text-ink-3">For </span>
              {d.audience}
            </p>
          )}
          {d.personality && d.personality.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Personality">
              {d.personality.map((word) => (
                <li key={word} className="rounded-full border border-line px-2.5 py-0.5 text-[12px]">
                  {word}
                </li>
              ))}
            </ul>
          )}
          {d.principles && d.principles.length > 0 && (
            <ol className="mt-4 grid gap-2 sm:grid-cols-2">
              {d.principles.map((principle, index) => (
                <li key={principle} className="flex gap-2 rounded-lg bg-sunken p-3">
                  <span className="font-display text-[16px] font-bold text-ink-3">{index + 1}</span>
                  <span>{principle}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
      <section aria-label="Every section">
        <h4 className="mb-2 text-[12px] font-medium text-ink-3">Every section</h4>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
          {SECTIONS.filter((each) => each.id !== "overview").map((each) => {
            const count = view.entries.filter((entry) => entry.section === each.id).length;
            const empty = isEmpty(view, each.id);
            return (
              <li key={each.id}>
                <button type="button" onClick={() => onSection(each.id)} className="panel flex h-full w-full flex-col gap-1 p-3 text-left hover:border-line-strong">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span aria-hidden className={`size-1.5 rounded-full ${empty ? "border border-line-strong" : "bg-run"}`} />
                    {each.title}
                  </span>
                  <span className="text-[12px] text-ink-3">{empty ? "Empty" : each.id === "voice" ? "Filled" : `${count} ${count === 1 ? each.one : each.many}`}</span>
                  {each.id === "typography" && type.length > 0 && (
                    <span className="truncate" style={{ fontFamily: text(type[0]!.data.family) }}>
                      {type[0]!.name}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

const DENSITY_WORDS = ["Symbols and a few words", "Short and plain", "Balanced", "Explains the why", "Explains everything fully"];

function VoiceView({ view }: { view: DesignSystemView }) {
  const d = view.sections.voice.data as { density?: number; tone?: string; readingLevel?: string; symbols?: string; use?: string[]; avoid?: string[]; examples?: { poor?: string; good: string; why?: string }[] };
  if (Object.keys(d).length === 0) return <p className="panel px-4 py-5 text-ink-2">No communication style yet. Press Edit{view.agent ? `, or ask ${view.agent}` : ""}.</p>;
  return (
    <div className="space-y-4">
      {d.density !== undefined && (
        <section className="panel p-4" aria-label="How much it says">
          <h4 className="mb-2 text-[12px] font-medium text-ink-3">How much it says</h4>
          <div className="flex gap-1" role="img" aria-label={`${d.density} of 5: ${DENSITY_WORDS[d.density - 1]}`}>
            {DENSITY_WORDS.map((words, index) => (
              <span key={words} className={`h-2 flex-1 rounded-full ${index < d.density! ? "bg-ink" : "bg-active"}`} />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[12px] text-ink-3">
            <span>Fewer words, more symbols</span>
            <span>Explain everything fully</span>
          </div>
          <p className="mt-2 text-[15px] font-medium">{DENSITY_WORDS[d.density - 1]}</p>
        </section>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {d.tone && <Fact title="Tone">{d.tone}</Fact>}
        {d.readingLevel && <Fact title="Reading level">{d.readingLevel}</Fact>}
        {d.symbols && <Fact title="Symbols and emoji">{d.symbols}</Fact>}
      </div>
      {((d.use?.length ?? 0) > 0 || (d.avoid?.length ?? 0) > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          <WordList title="Words to use" words={d.use ?? []} good />
          <WordList title="Words to avoid" words={d.avoid ?? []} good={false} />
        </div>
      )}
      {d.examples && d.examples.length > 0 && (
        <section aria-label="Examples">
          <h4 className="mb-2 text-[12px] font-medium text-ink-3">Examples</h4>
          <ul className="space-y-2">
            {d.examples.map((example, index) => (
              <li key={index} className="panel grid gap-px overflow-hidden sm:grid-cols-2">
                {example.poor && (
                  <div className="bg-fail-soft/60 p-3">
                    <p className="flex items-center gap-1 text-[12px] font-medium text-fail-ink">
                      <X size={12} aria-hidden /> Not this
                    </p>
                    <p className="mt-1">{example.poor}</p>
                  </div>
                )}
                <div className={`bg-run-soft/60 p-3 ${example.poor ? "" : "sm:col-span-2"}`}>
                  <p className="flex items-center gap-1 text-[12px] font-medium text-run-ink">
                    <Check size={12} aria-hidden /> This
                  </p>
                  <p className="mt-1">{example.good}</p>
                </div>
                {example.why && <p className="px-3 py-2 text-[12px] text-ink-2 sm:col-span-2">{example.why}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel p-3">
      <h4 className="text-[12px] font-medium text-ink-3">{title}</h4>
      <p className="mt-1">{children}</p>
    </section>
  );
}

function WordList({ title, words, good }: { title: string; words: string[]; good: boolean }) {
  return (
    <section className="panel p-3">
      <h4 className="text-[12px] font-medium text-ink-3">{title}</h4>
      {words.length === 0 ? (
        <p className="mt-1 text-ink-3">None</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {words.map((word) => (
            <li key={word} className={`flex items-center gap-1 rounded-[5px] px-1.5 leading-6 ${good ? "bg-run-soft text-run-ink" : "bg-fail-soft text-fail-ink"}`}>
              {good ? <Check size={11} aria-hidden /> : <X size={11} aria-hidden />}
              {word}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What a file dropped on Assets becomes: an SVG kept as its text, a picture or a font kept as a data address. */
async function assetFromFile(file: File): Promise<{ name: string; data: Record<string, unknown> }> {
  const name = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Asset";
  if (file.size > 2_200_000) throw new Error(`${file.name} is larger than 2 MB. Make it smaller first.`);
  if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
    return { name, data: { kind: /logo/i.test(file.name) ? "logo" : "icon", svg: await file.text() } };
  }
  const dataUrl = await new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
  const font = /\.(woff2?|ttf|otf)$/i.exec(file.name);
  if (font) {
    const type = { woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf" }[font[1]!.toLowerCase() as "woff"];
    return { name, data: { kind: "font", family: `"${name}"`, dataUrl: dataUrl.replace(/^data:[^;]*;/, `data:${type};`) } };
  }
  if (!/^data:image\/(png|jpeg|gif|webp);/.test(dataUrl)) throw new Error(`${file.name} is not a picture or a font that the design system keeps (SVG, PNG, JPEG, GIF, WebP, WOFF, TTF or OTF).`);
  return { name, data: { kind: /logo/i.test(file.name) ? "logo" : "picture", dataUrl } };
}

/** An asset's picture as an address an image can show. SVG is shown as a picture, so no script in it runs. */
const assetPicture = (entry: DesignEntry) =>
  typeof entry.data.svg === "string" ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(entry.data.svg)}` : typeof entry.data.dataUrl === "string" && entry.data.kind !== "font" ? entry.data.dataUrl : null;

function AssetsView({ view, base, theme, entries, onChanged, onProblem, onEdit }: Shared & { entries: DesignEntry[]; onEdit: (id: string | null) => void }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const take = async (files: FileList | File[]) => {
    setBusy(true);
    try {
      for (const file of [...files]) {
        const asset = await assetFromFile(file);
        let name = asset.name;
        for (let n = 2; view.entries.some((each) => each.section === "assets" && each.name.toLowerCase() === name.toLowerCase()); n++) name = `${asset.name} ${n}`;
        await call("POST", `${base}/entries`, { section: "assets", name, data: asset.data });
      }
      onProblem(null);
      onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          if (event.dataTransfer.files.length > 0) void take(event.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center ${over ? "border-focus bg-work-soft" : "border-line-mid"}`}
      >
        <Upload size={20} aria-hidden className="text-ink-3" />
        <p className="text-ink-2">{busy ? "Adding…" : "Drop logos, icons, pictures or fonts here"}</p>
        <Button dense variant="plain" onClick={() => picker.current?.click()}>
          Choose files
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          accept=".svg,.png,.jpg,.jpeg,.gif,.webp,.woff,.woff2,.ttf,.otf"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            if (event.target.files) void take(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      {entries.length > 0 && (
        <Reorderable view={view} base={base} groupId="" theme="light" onChanged={onChanged} onProblem={onProblem} entries={entries} grid>
          {(entry) => {
            const picture = assetPicture(entry);
            const background = text(entry.data.background);
            return (
              <div className="panel flex h-full flex-col overflow-hidden hover:border-line-strong">
                <button type="button" className="flex flex-1 flex-col text-left" onClick={() => onEdit(entry.id)} aria-label={`Open ${entry.name}`}>
                  <span className={`flex h-32 items-center justify-center p-4 ${background ? "" : stageClass(theme)}`} style={background ? { background } : undefined}>
                    {picture ? (
                      <img src={picture} alt="" className="max-h-full max-w-full object-contain" />
                    ) : (
                      <span className={`text-[28px] ${theme === "dark" ? "text-white" : "text-[#14161a]"}`} style={{ fontFamily: text(entry.data.family) }}>
                        Aa
                      </span>
                    )}
                  </span>
                  <span className="space-y-0.5 p-3">
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
                      <CommentBadge count={openCommentsOn(view, entry.id).length} />
                    </span>
                    <span className="block text-[12px] text-ink-3 capitalize">{text(entry.data.kind)}</span>
                    {usageOf(entry) && <span className="line-clamp-2 block text-[12px] text-ink-2">{usageOf(entry)}</span>}
                  </span>
                </button>
                {(picture || typeof entry.data.dataUrl === "string") && (
                  <a
                    className="flex items-center gap-1 border-t border-line px-3 py-1.5 text-[12px] text-ink-2 hover:text-ink"
                    href={typeof entry.data.dataUrl === "string" ? entry.data.dataUrl : picture!}
                    download={`${entry.slug}${typeof entry.data.svg === "string" ? ".svg" : ""}`}
                  >
                    <Download size={12} aria-hidden /> Download
                  </a>
                )}
              </div>
            );
          }}
        </Reorderable>
      )}
    </div>
  );
}

function NotesBlock({ view, base, section, onChanged, onProblem }: Shared & { section: DesignSection }) {
  const notes = view.sections[section].notes;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(notes);
  useEffect(() => {
    if (!editing) setDraft(notes);
  }, [notes, editing]);
  const save = async () => {
    try {
      await call("PUT", `${base}/sections/${section}`, { notes: draft });
      setEditing(false);
      onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  return (
    <section className="panel p-4" aria-label="Notes">
      <div className="flex items-center gap-2">
        <h4 className="flex-1 text-[12px] font-medium text-ink-3">Notes and rules</h4>
        {!editing && (
          <Button dense variant="quiet" icon={<Pencil size={13} aria-hidden />} onClick={() => setEditing(true)}>
            {notes ? "Edit" : "Write notes"}
          </Button>
        )}
      </div>
      {editing ? (
        <div className="mt-2">
          <textarea className="field min-h-32 resize-y py-2 font-mono text-[12px]" value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Notes in Markdown" autoFocus />
          <div className="mt-2 flex justify-end gap-1.5">
            <Button dense variant="quiet" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button dense variant="primary" onClick={() => void save()}>
              Save notes
            </Button>
          </div>
        </div>
      ) : notes ? (
        <div className="mt-1 text-ink">
          <Markdown text={notes} />
        </div>
      ) : (
        <p className="mt-1 text-ink-3">Rules to follow and mistakes to avoid in this section.</p>
      )}
    </section>
  );
}

function SectionComments(props: Shared & { section: DesignSection }) {
  const [open, setOpen] = useState(false);
  const target = `section:${props.section}`;
  const count = openCommentsOn(props.view, target).length;
  return (
    <section className="panel p-4" aria-label="Comments on this section">
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <MessageSquarePlus size={14} aria-hidden className="text-ink-3" />
        <span className="flex-1 text-[12px] font-medium text-ink-3">Comments on {sectionInfo(props.section).title}</span>
        <CommentBadge count={count} />
      </button>
      {open && (
        <div className="mt-3">
          <CommentThreads view={props.view} base={props.base} target={target} onChanged={props.onChanged} onProblem={props.onProblem} />
        </div>
      )}
    </section>
  );
}

/** The layers open now, oldest first. */
const openLayers: { current: HTMLDivElement | null }[] = [];

/** A level-2 layer over the page, closed by its button, by Escape or by a press on the veil. */
function Layer({ label, wide = false, side = true, onClose, children }: { label: string; wide?: boolean; side?: boolean; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.focus();
    // Escape closes the layer on top even when the focus left it, as it does after a button inside it is pressed and
    // goes away. Only the newest layer answers, so a layer opened from another closes first.
    openLayers.push(box);
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || openLayers[openLayers.length - 1] !== box || event.defaultPrevented) return;
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("keydown", keys);
      openLayers.splice(openLayers.indexOf(box), 1);
      opener?.focus?.();
    };
  }, []);
  return (
    <div className={`fixed inset-0 z-40 flex ${side ? "justify-end" : "items-center justify-center md:p-6"}`}>
      <div aria-hidden className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`sheet-in relative flex flex-col overflow-hidden bg-panel shadow-[var(--shadow-pop)] focus:outline-none ${
          side ? `h-full w-full border-l border-line ${wide ? "md:w-[min(760px,100vw)]" : "md:w-[min(460px,100vw)]"}` : "h-full w-full md:h-[min(92vh,960px)] md:max-w-[1400px] md:rounded-xl md:border md:border-line"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function SheetHeader({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      <Button variant="quiet" iconOnly icon={<X size={16} aria-hidden />} aria-label="Close" onClick={onClose} />
    </div>
  );
}

/** A component, animation or mockup at full size: its look and width, comments on spots, its notes and its code. */
function Viewer({ view, base, groupId, theme: startTheme, entry, onClose, onEdit, onLay, onChanged, onProblem }: Shared & { entry: DesignEntry; onClose: () => void; onEdit: () => void; onLay: () => void }) {
  const [theme, setTheme] = useState<PreviewTheme>(startTheme);
  const [device, setDevice] = useState<DeviceWidth>("fit");
  const [run, setRun] = useState(entry.section === "animations" ? 0 : 1);
  const [commenting, setCommenting] = useState(false);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [tab, setTab] = useState<"comments" | "about" | "code">("comments");
  const [scriptProblem, setScriptProblem] = useState<string | null>(null);
  const canvas = canvasOf(entry);
  const open = view.comments.filter((comment) => comment.target === entry.id && comment.parentId === null && comment.state === "open");
  const numbers = pinNumbers(open);
  const pins = open.filter((comment) => comment.x !== null && comment.y !== null);
  const deviceWidth = DEVICE_WIDTHS.find((each) => each.id === device)!.width;
  // A mockup is made for a width of its own, such as a phone's, which Fit shows.
  const ownWidth = entry.section === "mockups" && typeof entry.data.width === "number" ? entry.data.width : null;
  const width = canvas ? canvas.width : (deviceWidth ?? ownWidth);
  const fixedHeight = entry.section === "mockups" ? (typeof entry.data.height === "number" ? entry.data.height : 800) : null;
  const remove = async () => {
    try {
      await call("DELETE", `${base}/entries/${entry.id}`);
      onClose();
      onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  const showProblem = useCallback((words: string | null) => setScriptProblem(words), []);
  return (
    <Layer label={`${sectionInfo(entry.section).title}: ${entry.name}`} side={false} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <span className="text-[12px] text-ink-3">{sectionInfo(entry.section).title}</span>
        <span aria-hidden className="text-ink-3">/</span>
        <h3 className="truncate font-semibold">{entry.name}</h3>
      </SheetHeader>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <ThemeToggle theme={theme} onTheme={setTheme} />
        {!canvas && (
          <div role="radiogroup" aria-label="Width" className="flex rounded-lg border border-line p-0.5">
            {DEVICE_WIDTHS.map((each) => (
              <button
                key={each.id}
                type="button"
                role="radio"
                aria-checked={device === each.id}
                onClick={() => setDevice(each.id)}
                className={`h-7 rounded-md px-2.5 text-[12px] ${device === each.id ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {each.label}
              </button>
            ))}
          </div>
        )}
        {entry.section === "animations" && <PlayControl playing={run > 0} onPlay={() => setRun(run + 1)} label={entry.name} />}
        <Button
          dense
          variant={commenting ? "primary" : "plain"}
          icon={<MessageSquarePlus size={14} aria-hidden />}
          aria-pressed={commenting}
          onClick={() => {
            setCommenting(!commenting);
            setTab("comments");
          }}
        >
          {commenting ? "Click a spot to comment" : "Comment on a spot"}
        </Button>
        <span className="ml-auto flex items-center gap-1">
          {entry.section === "mockups" && <NewTabLink address={mockupTab(groupId, view, entry, theme)} name={entry.name} />}
          {canvas ? (
            <Button dense variant="plain" icon={<LayoutTemplate size={14} aria-hidden />} onClick={onLay}>
              Edit layout
            </Button>
          ) : (
            <Button dense variant="plain" icon={<Pencil size={14} aria-hidden />} onClick={onEdit}>
              Edit
            </Button>
          )}
          <ConfirmButton dense variant="quiet" aria-label={`Delete ${entry.name}`} question={`Delete ${entry.name} and its comments?`} confirmLabel="Delete" onConfirm={() => void remove()}>
            <Trash2 size={14} aria-hidden />
          </ConfirmButton>
        </span>
      </div>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-sunken p-4 md:p-8">
          {scriptProblem && (
            <p role="alert" className="mx-auto mb-3 max-w-3xl rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
              The preview's script failed: {scriptProblem}
            </p>
          )}
          <div className="relative mx-auto" style={{ width: width ?? "100%", maxWidth: canvas ? "100%" : undefined }}>
            <div className={`overflow-hidden rounded-lg border border-line ${stageClass(theme)}`}>
              {run === 0 ? (
                <div className="h-64">
                  <AnimationPoster entry={entry} onPlay={() => setRun(1)} />
                </div>
              ) : canvas ? (
                <CanvasView base={base} view={view} canvas={canvas} theme={theme} interactive={!commenting} />
              ) : (
                <PreviewFrame base={base} entry={entry} theme={theme} run={run} width={width} height={fixedHeight ?? "content"} minHeight={160} onProblem={showProblem} interactive={!commenting} />
              )}
            </div>
            {/* The layer of pins sits above the frame. While commenting, it takes the click to place a new pin. */}
            <div
              className={`absolute inset-0 ${commenting ? "cursor-crosshair" : "pointer-events-none"}`}
              onClick={(event) => {
                if (!commenting) return;
                const box = event.currentTarget.getBoundingClientRect();
                setSpot({ x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
                setCommenting(false);
                setTab("comments");
              }}
            >
              {pins.map((comment) => (
                <button
                  key={comment.id}
                  type="button"
                  className="pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-wait text-[11px] font-semibold text-white shadow-[var(--shadow-pop)]"
                  style={{ left: `${comment.x! * 100}%`, top: `${comment.y! * 100}%` }}
                  aria-label={`Comment ${numbers.get(comment.id)} by ${comment.author}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setHighlighted(comment.id);
                    setTab("comments");
                  }}
                >
                  {numbers.get(comment.id)}
                </button>
              ))}
              {spot && (
                <span aria-hidden className="absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-wait bg-wait/20" style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }} />
              )}
            </div>
          </div>
        </div>
        <aside className="flex min-h-0 w-full shrink-0 flex-col border-line max-md:h-[45%] max-md:border-t md:w-[380px] md:border-l">
          <div role="tablist" aria-label="About this preview" className="flex shrink-0 gap-1 border-b border-line px-3 py-2">
            {(
              [
                ["comments", `Comments${open.length > 0 ? ` (${open.length})` : ""}`],
                ["about", "About"],
                ...(canvas ? [] : [["code", "Code"]]),
              ] as [typeof tab, string][]
            ).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-7 rounded-md px-2.5 text-[12px] ${tab === id ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {tab === "comments" && (
              <CommentThreads view={view} base={base} target={entry.id} spot={spot} onSpotUsed={() => setSpot(null)} highlighted={highlighted} onChanged={onChanged} onProblem={onProblem} />
            )}
            {tab === "about" && <About entry={entry} view={view} />}
            {tab === "code" && !canvas && <CodeEditor base={base} entry={entry} onChanged={onChanged} onProblem={onProblem} />}
          </div>
        </aside>
      </div>
    </Layer>
  );
}

function About({ entry, view }: { entry: DesignEntry; view: DesignSystemView }) {
  const d = entry.data;
  const canvas = canvasOf(entry);
  const rows: [string, unknown][] = [
    ["Description", d.description],
    ["When to use it", d.usage],
    ["Duration", d.duration],
    ["Easing", d.easing],
    ["What starts it", d.trigger],
    ["Size", entry.section === "mockups" && (d.width || d.height) ? `${d.width ?? "?"} × ${d.height ?? "?"}` : undefined],
  ];
  return (
    <dl className="space-y-3">
      {rows
        .filter(([, value]) => typeof value === "string" && value !== "")
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-[12px] text-ink-3">{label}</dt>
            <dd className="whitespace-pre-wrap">{value as string}</dd>
          </div>
        ))}
      {canvas && (
        <div>
          <dt className="text-[12px] text-ink-3">Made of</dt>
          <dd>{[...new Set(canvas.placed.map((placed) => view.entries.find((each) => each.id === placed.entry)?.name).filter(Boolean))].join(", ") || "Nothing yet"}</dd>
        </div>
      )}
      <div>
        <dt className="text-[12px] text-ink-3">Last changed</dt>
        <dd>
          {new Date(entry.changedAt).toLocaleString()}
          {entry.changedBy ? ` by ${entry.changedBy}` : ""}
        </dd>
      </div>
    </dl>
  );
}

function CodeEditor({ base, entry, onChanged, onProblem }: { base: string; entry: DesignEntry; onChanged: () => void; onProblem: (words: string | null) => void }) {
  const [code, setCode] = useState({ html: text(entry.data.html), css: text(entry.data.css), js: text(entry.data.js) });
  const [saved, setSaved] = useState(false);
  useEffect(() => setCode({ html: text(entry.data.html), css: text(entry.data.css), js: text(entry.data.js) }), [entry.changedAt, entry.data.html, entry.data.css, entry.data.js]);
  const save = async () => {
    try {
      await call("PUT", `${base}/entries/${entry.id}`, { data: code });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      onProblem(null);
      onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  return (
    <div className="space-y-3">
      {(["html", "css", "js"] as const).map((part) => (
        <label key={part} className="block">
          <span className="mb-1 flex items-center gap-1 text-[12px] text-ink-3">
            <Code2 size={12} aria-hidden /> {part === "js" ? "Script" : part.toUpperCase()}
          </span>
          <textarea
            className="field min-h-28 resize-y py-2 font-mono text-[12px] leading-5"
            spellCheck={false}
            value={code[part]}
            onChange={(event) => setCode({ ...code, [part]: event.target.value })}
          />
        </label>
      ))}
      <div className="flex justify-end">
        <Button dense variant="primary" onClick={() => void save()}>
          {saved ? "Saved" : "Save and run"}
        </Button>
      </div>
    </div>
  );
}

type FieldKind = "text" | "colour" | "area" | "code" | "number" | "select" | "list";
interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  options?: string[];
}

const ENTRY_FIELDS: Partial<Record<DesignSection, FieldSpec[]>> = {
  colours: [
    { key: "light", label: "Light look", kind: "colour", hint: "A CSS colour, such as #1F6FEB" },
    { key: "dark", label: "Dark look", kind: "colour", hint: "Left empty, the light value" },
    { key: "group", label: "Group", kind: "text", hint: "Such as Brand, Neutral or State" },
    { key: "on", label: "Sits on", kind: "text", hint: "The name of the colour it is used on, to check contrast" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  typography: [
    { key: "family", label: "Font", kind: "text", hint: "A CSS font list, such as 'Inter', sans-serif" },
    { key: "size", label: "Size", kind: "text", hint: "Such as 16px" },
    { key: "weight", label: "Weight", kind: "text", hint: "Such as 400 or 600" },
    { key: "lineHeight", label: "Line height", kind: "text", hint: "Such as 1.5 or 24px" },
    { key: "letterSpacing", label: "Letter spacing", kind: "text", hint: "Such as -0.01em" },
    { key: "transform", label: "Capitals", kind: "select", options: ["", "none", "uppercase", "lowercase", "capitalize"] },
    { key: "sample", label: "Sample text", kind: "text" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  spacing: [
    { key: "value", label: "Size", kind: "text", hint: "Such as 8px" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  radius: [
    { key: "value", label: "Radius", kind: "text", hint: "Such as 8px or 9999px for a pill" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  shadows: [
    { key: "value", label: "Shadow", kind: "text", hint: "A CSS box-shadow, such as 0 4px 12px rgb(0 0 0 / 0.12)" },
    { key: "dark", label: "Shadow in the dark look", kind: "text" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  strokes: [
    { key: "width", label: "Width", kind: "text", hint: "Such as 1px" },
    { key: "style", label: "Style", kind: "select", options: ["solid", "dashed", "dotted", "double"] },
    { key: "colour", label: "Colour", kind: "colour" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  components: [
    { key: "description", label: "What it is", kind: "area" },
    { key: "usage", label: "When to use it", kind: "area" },
    { key: "html", label: "HTML", kind: "code", hint: "Show its states side by side. Use var(--ds-color-NAME) and the other values." },
    { key: "css", label: "CSS", kind: "code" },
    { key: "js", label: "Script", kind: "code" },
  ],
  animations: [
    { key: "description", label: "What it shows", kind: "area" },
    { key: "duration", label: "Duration", kind: "text", hint: "Such as 240ms" },
    { key: "easing", label: "Easing", kind: "text", hint: "Such as cubic-bezier(0.2, 0, 0, 1)" },
    { key: "trigger", label: "What starts it", kind: "text" },
    { key: "html", label: "HTML", kind: "code" },
    { key: "css", label: "CSS", kind: "code" },
    { key: "js", label: "Script", kind: "code" },
  ],
  mockups: [
    { key: "description", label: "What screen it is", kind: "area" },
    { key: "width", label: "Width", kind: "number", hint: "In pixels, such as 1280 or 390" },
    { key: "height", label: "Height", kind: "number", hint: "In pixels" },
    { key: "html", label: "HTML", kind: "code" },
    { key: "css", label: "CSS", kind: "code" },
    { key: "js", label: "Script", kind: "code" },
  ],
  assets: [
    { key: "kind", label: "Kind", kind: "select", options: ["logo", "icon", "picture", "font", "other"] },
    { key: "usage", label: "When to use it", kind: "area" },
    { key: "background", label: "Background to show it on", kind: "colour" },
    { key: "family", label: "Font family name", kind: "text", hint: "For a font: the name styles use, such as \"Inter\"" },
    { key: "svg", label: "SVG", kind: "code", hint: "Or drop a file on Assets" },
  ],
};

/** The fields of a speed or an easing, the Animations items that are values for small movements. */
const MOTION_FIELDS: Record<MotionKind, FieldSpec[]> = {
  speed: [
    { key: "value", label: "Duration", kind: "text", hint: "A time, such as 120ms or 0.2s" },
    { key: "usage", label: "When to use it", kind: "area", hint: "Such as hover and press" },
  ],
  easing: [
    { key: "value", label: "Easing", kind: "text", hint: "Such as ease-out or cubic-bezier(0.2, 0, 0, 1)" },
    { key: "usage", label: "When to use it", kind: "area", hint: "Such as things that arrive" },
  ],
};

const FORM_FIELDS: Partial<Record<DesignSection, FieldSpec[]>> = {
  overview: [
    { key: "name", label: "Project name", kind: "text" },
    { key: "summary", label: "What it is, in a sentence", kind: "area" },
    { key: "audience", label: "Who it is for", kind: "area" },
    { key: "personality", label: "Personality", kind: "list", hint: "A few words, one a line, such as calm" },
    { key: "principles", label: "Principles", kind: "list", hint: "One a line" },
  ],
  voice: [
    { key: "density", label: "How much it says", kind: "select", options: ["", "1", "2", "3", "4", "5"], hint: "1 is symbols and a few words, 5 explains everything fully" },
    { key: "tone", label: "Tone", kind: "area" },
    { key: "readingLevel", label: "Reading level", kind: "text" },
    { key: "symbols", label: "Symbols and emoji", kind: "area", hint: "When to use them, and when not" },
    { key: "use", label: "Words to use", kind: "list", hint: "One a line" },
    { key: "avoid", label: "Words to avoid", kind: "list", hint: "One a line" },
  ],
};

/** Add or change an item, or the fields of the Overview or the communication style. */
function EditorSheet({ view, base, section, id, kind: newKind, onClose, onSaved, onChanged, onProblem }: Shared & { section: DesignSection; id: string | null; kind?: MotionKind; onClose: () => void; onSaved: (entry: DesignEntry | null) => void }) {
  const entry = id ? view.entries.find((each) => each.id === id) : undefined;
  const form = section === "overview" || section === "voice";
  const kind = section === "animations" ? (entry ? motionKindOf(entry) : (newKind ?? null)) : null;
  const fields = (form ? FORM_FIELDS[section] : kind ? MOTION_FIELDS[kind] : ENTRY_FIELDS[section]) ?? [];
  const startValues = useMemo(() => {
    const source = form ? view.sections[section].data : (entry?.data ?? {});
    return Object.fromEntries(fields.map((field) => {
      const value = source[field.key];
      return [field.key, Array.isArray(value) ? value.join("\n") : value === undefined || value === null ? "" : String(value)];
    }));
    // Read once when the sheet opens, so a change by an agent meanwhile does not undo what the person typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [name, setName] = useState(entry?.name ?? "");
  const [values, setValues] = useState<Record<string, string>>(startValues);
  const [examples, setExamples] = useState<{ poor: string; good: string; why: string }[]>(() =>
    section === "voice" ? ((view.sections.voice.data.examples as { poor?: string; good: string; why?: string }[] | undefined) ?? []).map((each) => ({ poor: each.poor ?? "", good: each.good, why: each.why ?? "" })) : [],
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const info = sectionInfo(section);

  const data = () => {
    const out: Record<string, unknown> = {};
    for (const field of fields) {
      const value = values[field.key]?.trim() ?? "";
      if (field.kind === "list") out[field.key] = value === "" ? [] : value.split("\n").map((each) => each.trim()).filter(Boolean);
      else if (field.kind === "number" || (section === "voice" && field.key === "density")) out[field.key] = value === "" ? null : Number(value);
      else if (field.kind === "code") out[field.key] = values[field.key] ?? "";
      else out[field.key] = value === "" ? null : value;
    }
    if (kind) out.kind = kind;
    if (section === "voice") out.examples = examples.filter((each) => each.good.trim() !== "").map((each) => ({ poor: each.poor.trim(), good: each.good.trim(), why: each.why.trim() || null }));
    return out;
  };

  const save = async () => {
    setBusy(true);
    try {
      let saved: DesignEntry | null = null;
      if (form) await call("PUT", `${base}/sections/${section}`, { data: data() });
      else if (entry) saved = await call<DesignEntry>("PUT", `${base}/entries/${entry.id}`, { name, data: data() });
      else saved = await call<DesignEntry>("POST", `${base}/entries`, { section, name, data: data() });
      onProblem(null);
      onChanged();
      onSaved(saved);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!entry) return;
    try {
      await call("DELETE", `${base}/entries/${entry.id}`);
      onChanged();
      onClose();
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  const title = form ? `Edit ${info.title}` : entry ? entry.name : `Add ${kind ?? info.one}`;
  const wide = (CODE_SECTIONS.includes(section) && !kind) || section === "voice";
  return (
    <Layer label={title} wide={wide} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <h3 className="truncate font-semibold">{title}</h3>
      </SheetHeader>
      <form
        className="min-h-0 flex-1 overflow-y-auto"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-y-3 p-4">
          {problem && (
            <p role="alert" className="rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
              {problem}
            </p>
          )}
          {!form && (
            <label className="block">
              <span className="mb-1 block text-[12px] text-ink-3">Name</span>
              <input className="field" value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
            </label>
          )}
          {fields.map((field) => (
            <FieldInput key={field.key} field={field} value={values[field.key] ?? ""} onChange={(value) => setValues({ ...values, [field.key]: value })} />
          ))}
          {section === "voice" && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-[12px] text-ink-3">Examples of poor and good text</legend>
              {examples.map((example, index) => (
                <div key={index} className="space-y-1.5 rounded-lg border border-line p-2">
                  <input className="field" placeholder="Not this" aria-label={`Example ${index + 1}, not this`} value={example.poor} onChange={(event) => setExamples(examples.map((each, at) => (at === index ? { ...each, poor: event.target.value } : each)))} />
                  <input className="field" placeholder="This" aria-label={`Example ${index + 1}, this`} value={example.good} onChange={(event) => setExamples(examples.map((each, at) => (at === index ? { ...each, good: event.target.value } : each)))} />
                  <input className="field" placeholder="Why" aria-label={`Example ${index + 1}, why`} value={example.why} onChange={(event) => setExamples(examples.map((each, at) => (at === index ? { ...each, why: event.target.value } : each)))} />
                  <Button dense variant="quiet" onClick={() => setExamples(examples.filter((_, at) => at !== index))}>
                    Remove example
                  </Button>
                </div>
              ))}
              <Button dense variant="plain" icon={<Plus size={13} aria-hidden />} onClick={() => setExamples([...examples, { poor: "", good: "", why: "" }])}>
                Add an example
              </Button>
            </fieldset>
          )}
          {entry && !isCodeEntry(entry) && (
            <section className="border-t border-line pt-3" aria-label="Comments">
              <h4 className="mb-2 text-[12px] font-medium text-ink-3">Comments</h4>
              <CommentThreads view={view} base={base} target={entry.id} onChanged={onChanged} onProblem={setProblem} />
            </section>
          )}
        </div>
        <div className="sticky bottom-0 flex items-center gap-2 border-t border-line bg-panel px-4 py-3">
          {entry && (
            <ConfirmButton dense variant="danger" question={`Delete ${entry.name}?`} confirmLabel="Delete" onConfirm={() => void remove()}>
              Delete
            </ConfirmButton>
          )}
          <span className="flex-1" />
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <button type="submit" className="press inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-ink hover:bg-primary-hover disabled:opacity-50" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Layer>
  );
}

function FieldInput({ field, value, onChange }: { field: FieldSpec; value: string; onChange: (value: string) => void }) {
  const label = <span className="mb-1 block text-[12px] text-ink-3">{field.label}</span>;
  const hint = field.hint ? <span className="mt-0.5 block text-[11px] text-ink-3">{field.hint}</span> : null;
  if (field.kind === "select") {
    return (
      <label className="block">
        {label}
        <select className="field" value={value} onChange={(event) => onChange(event.target.value)}>
          {field.options!.map((option) => (
            <option key={option} value={option}>
              {option === "" ? "Not set" : option}
            </option>
          ))}
        </select>
        {hint}
      </label>
    );
  }
  if (field.kind === "area" || field.kind === "list" || field.kind === "code") {
    return (
      <label className="block">
        {label}
        <textarea
          className={`field resize-y py-2 ${field.kind === "code" ? "min-h-36 font-mono text-[12px] leading-5" : "min-h-16"}`}
          spellCheck={field.kind !== "code"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {hint}
      </label>
    );
  }
  if (field.kind === "colour") {
    // The browser's colour picker only reads #rrggbb; any other CSS colour is typed.
    const picked = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
    return (
      <label className="block">
        {label}
        <span className="flex gap-2">
          <input type="color" aria-label={`${field.label}, picker`} className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-line-strong bg-input p-0.5" value={picked} onChange={(event) => onChange(event.target.value)} />
          <input className="field font-mono" value={value} onChange={(event) => onChange(event.target.value)} />
        </span>
        {hint}
      </label>
    );
  }
  return (
    <label className="block">
      {label}
      <input className="field" type={field.kind === "number" ? "number" : "text"} value={value} onChange={(event) => onChange(event.target.value)} />
      {hint}
    </label>
  );
}

/** A mockup laid out from components on a canvas: a new one, or the layout of one already there. */
function CanvasSheet({ view, base, theme, id, onClose, onSaved, onChanged, onProblem }: Shared & { id: string | null; onClose: () => void; onSaved: (entry: DesignEntry) => void }) {
  const entry = id ? view.entries.find((each) => each.id === id) : undefined;
  const [name, setName] = useState(entry?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start: Canvas = (entry && canvasOf(entry)) ?? { width: 1200, height: 800, placed: [] };
  const save = async (canvas: Canvas) => {
    if (name.trim() === "") {
      setProblem("Give the mockup a name first.");
      return;
    }
    setBusy(true);
    try {
      const saved = entry
        ? await call<DesignEntry>("PUT", `${base}/entries/${entry.id}`, { name, data: { canvas } })
        : await call<DesignEntry>("POST", `${base}/entries`, { section: "mockups", name, data: { canvas, description: "Laid out from components." } });
      onProblem(null);
      onChanged();
      onSaved(saved);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Layer label="Lay out components" side={false} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <LayoutTemplate size={16} aria-hidden className="text-ink-3" />
        <h3 className="font-semibold">{entry ? `Layout of ${entry.name}` : "New mockup from components"}</h3>
      </SheetHeader>
      {problem && (
        <p role="alert" className="mx-4 mt-2 rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
          {problem}
        </p>
      )}
      <CanvasEditor
        base={base}
        view={view}
        start={start}
        theme={theme}
        saving={busy}
        onSave={(canvas) => void save(canvas)}
        onCancel={onClose}
        title={<input className="field h-7 max-w-72" placeholder="Name of the mockup" aria-label="Name of the mockup" value={name} onChange={(event) => setName(event.target.value)} />}
      />
    </Layer>
  );
}

/** Every open comment of the design system, by what it is about. */
function AllComments({ view, onClose, onOpen }: { view: DesignSystemView; onClose: () => void; onOpen: (target: string) => void }) {
  const open = view.comments.filter((comment) => comment.parentId === null && comment.state === "open");
  const targets = [...new Set(open.map((comment) => comment.target))];
  const nameOf = (target: string) => {
    if (target.startsWith("section:")) return `${sectionInfo(target.slice(8) as DesignSection).title} (the section)`;
    const entry = view.entries.find((each) => each.id === target);
    return entry ? `${entry.name}, in ${sectionInfo(entry.section).title}` : "A deleted item";
  };
  return (
    <Layer label="Open comments" onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <h3 className="font-semibold">Open comments</h3>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {targets.length === 0 && <p className="text-ink-2">No open comments. Comment on any item, or on a spot of a preview.</p>}
        {targets.map((target) => (
          <section key={target}>
            <button type="button" className="mb-1.5 text-left text-[12px] font-medium text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => onOpen(target)}>
              {nameOf(target)}
            </button>
            <ul className="space-y-1.5">
              {open
                .filter((comment) => comment.target === target)
                .map((comment) => (
                  <li key={comment.id}>
                    <button type="button" className="panel w-full p-2.5 text-left hover:border-line-strong" onClick={() => onOpen(target)}>
                      <span className="flex items-center gap-1.5 text-[12px]">
                        <span className="font-medium">{comment.author}</span>
                        {comment.kind === "suggestion" && <span className="rounded-[5px] bg-work-soft px-1.5 leading-5 text-work-ink">Suggestion</span>}
                        {comment.threadId && <span className="text-ink-3">sent to {view.agent ?? "the agent"}</span>}
                      </span>
                      <span className="mt-0.5 line-clamp-3 block">{comment.text}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </Layer>
  );
}

function AskSheet({ view, base, onClose, onProblem }: { view: DesignSystemView; base: string; onClose: () => void; onProblem: (words: string | null) => void }) {
  return (
    <Layer label={`Ask ${view.agent}`} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <h3 className="font-semibold">Ask {view.agent}</h3>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <p className="mb-3 text-ink-2">{view.agent} gets the request as a card on the board, and its changes show in this design system as it works.</p>
        <AskForm view={view} base={base} onSent={() => undefined} onProblem={onProblem} />
      </div>
    </Layer>
  );
}
