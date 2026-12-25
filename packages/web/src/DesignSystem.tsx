import { Chooser } from "./Chooser";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Code2, Download, ExternalLink, LayoutTemplate, Maximize2, MessageSquare, MessageSquarePlus, PanelRightClose, PanelRightOpen, Pencil, Plus, Send, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import type { GroupView } from "@catervas/daemon";
import { Button, buttonClass, ConfirmButton } from "./ui";
import { mockupPageAddress } from "./mockupAddress";
import { Markdown } from "./Markdown";
import { DesignSystemSymbol } from "./placeSymbols";
import { PagePath } from "./PagePath";
import { CopyButton } from "./CopyButton";
import { ItemMenu } from "./ItemMenu";
import { when } from "./pageVersions";
import { store, useCatervas } from "./store";
import { useThemeMode } from "./themeMode";
import { artifactsOf } from "./workspaceItems";
import { Copyable, DownloadButton, Notice, SearchBox, StateChip, StateChooser, ThreadLink } from "./DesignSystemParts";
import { CommentThreads, pinNumbers } from "./DesignSystemComments";
import { deleteItem, DeletedItems, History, HistoryLine } from "./DesignSystemHistory";
import { AnimationPoster, CanvasEditor, CanvasView, canvasOf, DidNotRun, PlayControl, PreviewFrame, stageClass, type Canvas, type PreviewTheme } from "./DesignSystemPreview";
import {
  barOf,
  call,
  colourGroups,
  copyName,
  findEntries,
  MOCKUP_STATES,
  mockupState,
  pageColours,
  paintedOn,
  placeEntry,
  CODE_SECTIONS,
  contrast,
  easingCurve,
  isCodeEntry,
  motionKindOf,
  type MotionKind,
  contrastGrade,
  DEVICE_WIDTHS,
  fontFaces,
  inkOn,
  isEmpty,
  examplesOf,
  partsOf,
  usersOf,
  withShownAt,
  type DesignExample,
  openCommentsOn,
  SECTIONS,
  sectionInfo,
  type DesignEntry,
  type DesignSection,
  type DesignSystemView,
  type DesignVersion,
  type DeviceWidth,
  type MockupState,
} from "./designSystemApi";
import { useReadAgainOnChange } from "./DesignSystemLibrary";

/*
 * A design system's screen (owner, 7 December 2026; design on the page "Design System app (design)").
 * A workspace holds several design systems. Since 19 December 2026 they are artifacts beside
 * the pages: the Artifacts place (PagesDashboard.tsx) lists them, and a card or a row of the sidebar's tree opens one
 * design system here, the look and the voice of a project in twelve
 * sections, which the person and the workspace's agents both fill. Components, animations and mockups run live in closed frames
 * (DesignSystemPreview.tsx). The person drags components onto a canvas, reorders items by dragging, drops files into
 * Assets, comments on any item or spot, and sends a suggestion to the agent (DesignSystemComments.tsx). The screen
 * asks Catervas every few seconds whether anything changed, so an agent's work shows as it happens.
 */

/** What a dragged item of a section carries, so that only items of the same section land between each other. */
const ENTRY_DRAG = "application/x-catervas-design-entry";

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
  // The section and the open item are the dashboard's place, so that the address names them (25 December 2026).
  const { designSection: section, designItem: openItem } = useCatervas();
  const [typed, setTyped] = useState("");
  const goTo = useCallback((to: DesignSection, item: string | null = null) => {
    if (item === null) setTyped("");
    store.showDesignPlace(to, item);
  }, []);
  const [chosenTheme, setTheme] = useState<PreviewTheme | null>(null);
  const mode = useThemeMode();
  const [editing, setEditing] = useState<{ section: DesignSection; id: string | null; kind?: MotionKind } | null>(null);
  const [laying, setLaying] = useState<{ id: string | null } | null>(null);
  const [allComments, setAllComments] = useState(false);
  /** The request the Ask panel opens with, or null while it is closed. */
  const [asking, setAsking] = useState<string | null>(null);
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
      setView({ ...(data as DesignSystemView), entries: withShownAt((data as DesignSystemView).entries) });
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [base]);

  useEffect(() => {
    setView(null);
    void load();
  }, [load]);

  useReadAgainOnChange(library, stamp, load);

  // An address can name an item that somebody deleted. Its section shows then.
  const gone = view !== null && openItem !== null && !view.entries.some((entry) => entry.id === openItem);
  useEffect(() => {
    if (gone) store.showDesignPlace(section, null, true);
  }, [gone, section]);

  if (!view) return <p className="text-[13px] text-ink-3">{problem ?? "Opening the design system…"}</p>;

  const nothingYet = SECTIONS.every((each) => isEmpty(view, each.id));
  const openCount = view.comments.filter((comment) => comment.parentId === null && comment.state === "open").length;
  const opened = openItem ? view.entries.find((entry) => entry.id === openItem) : undefined;
  const viewed = opened && isCodeEntry(opened) ? opened : undefined;
  const changed = () => load();
  const ask = view.agent ? (words: string) => setAsking(words) : null;
  // Until the person chooses, previews follow the dashboard's own look, where the design has a dark one.
  const theme = chosenTheme ?? (mode === "dark" && view.entries.some((entry) => entry.section === "colours" && text(entry.data.dark)) ? "dark" : "light");
  const shared = { view, base, groupId: group.id, theme, onChanged: changed, onProblem: setProblem, onAsk: ask };
  const item = artifactsOf(group).find((each) => each.id === systemId);
  const found = typed.trim() === "" ? null : findEntries(view, typed);
  const open = (entry: DesignEntry) => goTo(entry.section, entry.id);
  // A new item opens only when the list holds it. Before that, its address looks like one of a deleted item.
  const openSaved = (entry: DesignEntry) => void load().then(() => open(entry));

  return (
    <div className="mx-auto max-w-7xl text-[13px]">
      {/* The design's own fonts, so that the type samples show in them. They come from inside the page only. */}
      <style>{fontFaces(view.css)}</style>
      {/* The bar above names the workspace and the design system. The path shows only what else it sits inside. */}
      {item?.parentId && (
        <div className="mb-2">
          <PagePath group={group} page={{ id: systemId }} />
        </div>
      )}
      <header className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <DesignSystemSymbol size={28} />
        <h2 className="min-w-0 flex-1 basis-52 truncate font-display text-[20px] leading-8 font-semibold" title={view.system.name}>
          {view.system.name}
        </h2>
        <div className="flex items-center gap-1.5">
          <Button variant="plain" className="max-sm:h-11" icon={<MessageSquare size={14} aria-hidden />} onClick={() => setAllComments(true)}>
            <span className="max-sm:sr-only">Comments</span>
            {openCount > 0 && <span className="rounded-[5px] bg-wait-soft px-1.5 text-[12px] leading-5 text-wait-ink">{openCount}</span>}
          </Button>
          <DownloadButton view={view} />
          {view.agent && (
            <Button variant="primary" className="max-sm:h-11" icon={<Send size={14} aria-hidden />} onClick={() => setAsking("")}>
              Ask {view.agent}
            </Button>
          )}
          {item && <ItemMenu groupId={group.id} item={item} size="header" />}
        </div>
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
          <SectionList view={view} section={found ? null : section} onSection={goTo} typed={typed} onTyped={setTyped} />
          <main className="min-w-0 flex-1 space-y-4" aria-label={found ? "What the search found" : sectionInfo(section).title}>
            {found ? (
              <Results {...shared} typed={typed} found={found} onOpen={open} />
            ) : (
            <SectionView
              {...shared}
              onTheme={setTheme}
              section={section}
              onSection={goTo}
              onOpen={open}
              onAdd={(kind) => setEditing({ section, id: null, kind })}
              onLay={(id) => setLaying({ id })}
              onEditForm={() => setEditing({ section, id: null })}
            />
            )}
          </main>
        </div>
      )}
      {viewed && <Viewer {...shared} entry={viewed} key={viewed.id} onOpen={open} onClose={() => goTo(viewed.section)} onEdit={() => setEditing({ section: viewed.section, id: viewed.id })} onLay={() => setLaying({ id: viewed.id })} />}
      {opened && !viewed && <EditorSheet key={opened.id} {...shared} section={opened.section} id={opened.id} onClose={() => store.showDesignPlace(opened.section)} onSaved={() => store.showDesignPlace(opened.section)} />}
      {editing && <EditorSheet {...shared} section={editing.section} id={editing.id} kind={editing.kind} onClose={() => setEditing(null)} onSaved={(entry) => (setEditing(null), entry && isCodeEntry(entry) && openSaved(entry))} />}
      {laying && <CanvasSheet {...shared} id={laying.id} onClose={() => setLaying(null)} onSaved={(entry) => (setLaying(null), openSaved(entry))} />}
      {allComments && (
        <AllComments
          view={view}
          onClose={() => setAllComments(false)}
          onOpen={(target) => {
            setAllComments(false);
            if (target.startsWith("section:")) return goTo(target.slice(8) as DesignSection);
            const entry = view.entries.find((each) => each.id === target);
            if (entry) open(entry);
          }}
        />
      )}
      {asking !== null && view.agent && <AskSheet view={view} base={base} start={asking} onClose={() => setAsking(null)} onProblem={setProblem} />}
    </div>
  );
}

function ThemeToggle({ theme, onTheme }: { theme: PreviewTheme; onTheme: (theme: PreviewTheme) => void }) {
  return (
    <div role="radiogroup" aria-label="Look of the previews" className="flex shrink-0 rounded-lg border border-line p-0.5">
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
          <AskForm view={view} base={base} start onProblem={onProblem} />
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

function AskForm({ view, base, start = false, words = "", onProblem }: { view: DesignSystemView; base: string; start?: boolean; words?: string; onProblem: (words: string | null) => void }) {
  const [text, setText] = useState(start ? "Make the design system for this project: fill every section, and add components with their states, animations and a mockup of the main screen." : words);
  const [sent, setSent] = useState<{ agent: string; agentId: string; threadId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      setSent(await call<{ agent: string; agentId: string; threadId: string }>("POST", `${base}/ask`, { text }));
      setText("");
      onProblem(null);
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
        <span>
          {sent.agent} has the request in a new thread. Its changes show here as it works. <ThreadLink agentId={sent.agentId} threadId={sent.threadId} />
        </span>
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

function SectionList({ view, section, onSection, typed, onTyped }: { view: DesignSystemView; section: DesignSection | null; onSection: (section: DesignSection) => void; typed: string; onTyped: (typed: string) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // On a phone the sections are one row that scrolls, so the open one comes into view.
  useEffect(() => {
    const row = list.current;
    const open = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && open && row.scrollWidth > row.clientWidth) row.scrollTo({ left: open.offsetLeft - row.offsetLeft - 24 });
  }, [section]);
  return (
    <nav aria-label="Sections" className="md:sticky md:top-2 md:w-52 md:shrink-0">
      <div className="mb-2">
        <SearchBox value={typed} onChange={onTyped} />
      </div>
      <ul ref={list} className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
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
                <span className="flex-1">{each.title}</span>
                {comments > 0 && (
                  <span className="flex items-center gap-0.5 text-[11px] text-wait-ink" title={`${comments} open comments`}>
                    <MessageSquare size={11} aria-hidden />
                    {comments}
                  </span>
                )}
                {count !== null && count > 0 && <span className="text-[12px] text-ink-3 tabular-nums">{count}</span>}
                {empty && <span className="text-[11px] text-ink-3">empty</span>}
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
  /** Opens the request to the agent with these words, or null when the workspace has no agent. */
  onAsk: ((words: string) => void) | null;
}

/** The sections whose pictures change with the look. The others show both looks at once, or have none. */
const THEMED: DesignSection[] = ["components", "animations", "mockups", "assets"];

/** What the search found, each item as it shows in its own section. */
function Results({ typed, found, onOpen, ...shared }: Shared & { typed: string; found: DesignEntry[]; onOpen: (entry: DesignEntry) => void }) {
  if (found.length === 0) {
    return (
      <p role="status" className="panel px-4 py-5 text-ink-2">
        Nothing in this design system has “{typed.trim()}”. Try a name, a word of its description, or a value such as #1f6feb.
      </p>
    );
  }
  const sections = [...new Set(found.map((entry) => entry.section))];
  return (
    <>
      <p role="status" className="text-ink-2">
        {found.length === 1 ? "One item has" : `${found.length} items have`} “{typed.trim()}”.
      </p>
      {sections.map((section) => (
        <section key={section} aria-label={sectionInfo(section).title} className="space-y-2">
          <h3 className="text-[13px] font-medium text-ink-2">{sectionInfo(section).title}</h3>
          <ul className={gridOf(section)}>
            {found
              .filter((entry) => entry.section === section)
              .map((entry) => (
                <li key={entry.id} className="relative min-w-0">
                  {isCodeEntry(entry) ? (
                    <CodeCard {...shared} entry={entry} onOpen={() => onOpen(entry)} />
                  ) : section === "assets" ? (
                    <AssetCard view={shared.view} theme={shared.theme} entry={entry} onOpen={() => onOpen(entry)} />
                  ) : (
                    <TokenCard view={shared.view} entry={entry} onOpen={() => onOpen(entry)} />
                  )}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** How the items of a section stand: whole screens large, components wide enough to know them, values small. */
const gridOf = (section: DesignSection) =>
  section === "mockups"
    ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-4"
    : section === "components" || section === "animations"
      ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-3"
      : section === "typography" || section === "spacing"
        ? "space-y-2"
        : "grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3";

/** Says that a font of the text styles is not in the design system, so that no sample shows it. */
function FontNotice({ view, onAsk, onSection }: Pick<Shared, "view" | "onAsk"> & { onSection: (section: DesignSection) => void }) {
  const fonts = view.checks.fonts;
  if (fonts.length === 0) return null;
  const one = fonts.length === 1;
  const named = new Intl.ListFormat("en").format(fonts);
  return (
    <Notice
      title={`${one ? "The font" : "The fonts"} ${named} ${one ? "is" : "are"} not in this design system`}
      action={
        <>
          {onAsk && (
            <Button dense variant="plain" onClick={() => onAsk(`Add the font ${one ? "file" : "files"} of ${named} to Assets, so that every preview shows the correct font.`)}>
              Ask {view.agent}
            </Button>
          )}
          <Button dense variant="plain" onClick={() => onSection("assets")}>
            Add the {one ? "file" : "files"}
          </Button>
        </>
      }
    >
      Until {one ? "its file is" : "their files are"} in Assets, text shows here in another font.
    </Notice>
  );
}

/** Says which items of code use names that are not there, so that parts of them show black or not at all. */
function NamesNotice({ view, entries, onAsk, onOpen }: Pick<Shared, "view" | "onAsk"> & { entries: DesignEntry[]; onOpen?: (entry: DesignEntry) => void }) {
  const broken = entries.filter((entry) => view.checks.names[entry.id]);
  if (broken.length === 0) return null;
  const names = [...new Set(broken.flatMap((entry) => view.checks.names[entry.id]!))];
  const shown = names.slice(0, 6).join(", ") + (names.length > 6 ? ` and ${names.length - 6} more` : "");
  return (
    <Notice
      title={broken.length === 1 && !onOpen ? `This code uses ${names.length === 1 ? "a name" : "names"} that the design system does not have` : `${broken.length === 1 ? "One item uses" : `${broken.length} items use`} names that the design system does not have`}
      action={
        onAsk && (
          <Button
            dense
            variant="plain"
            onClick={() => onAsk(`Correct the code of ${broken.slice(0, 20).map((entry) => `"${entry.name}" (${sectionInfo(entry.section).title})`).join(", ")}${broken.length > 20 ? ` and ${broken.length - 20} more` : ""}. It uses names that this design system does not have: ${names.slice(0, 20).join(", ")}. Use the names that it has, or add what is missing.`)}
          >
            Ask {view.agent}
          </Button>
        )
      }
    >
      {/* The names are for whoever corrects the code, so a list of items leaves them to the open item. */}
      <p>
        Parts of {broken.length === 1 ? "it" : "them"} show black or not at all{onOpen ? "." : ": "}
        {!onOpen && <span className="font-mono text-[11px] break-all">{shown}</span>}
      </p>
      {onOpen && (
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          {broken.slice(0, 8).map((entry) => (
            <button key={entry.id} type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => onOpen(entry)}>
              {entry.name}
            </button>
          ))}
          {broken.length > 8 && <span>and {broken.length - 8} more</span>}
        </p>
      )}
    </Notice>
  );
}

function SectionView(
  props: Shared & {
    section: DesignSection;
    onSection: (section: DesignSection) => void;
    onTheme: (theme: PreviewTheme) => void;
    onOpen: (entry: DesignEntry) => void;
    onAdd: (kind?: MotionKind) => void;
    onLay: (id: string | null) => void;
    onEditForm: () => void;
  },
) {
  const { view, section } = props;
  const info = sectionInfo(section);
  const entries = view.entries.filter((entry) => entry.section === section);
  // Animations holds speeds and easings for small movements beside the animations of code.
  const motion = entries.filter((entry) => motionKindOf(entry) !== null);
  const code = entries.filter((entry) => isCodeEntry(entry));
  const form = section === "overview" || section === "voice";
  const [state, setState] = useState<MockupState | "none" | null>(null);
  const states = section === "mockups" ? [...MOCKUP_STATES.map((each) => ({ id: each.id as MockupState | "none", label: each.many as string })), { id: "none" as const, label: "No state" }].map((each) => ({ ...each, count: code.filter((entry) => (mockupState(entry) ?? "none") === each.id).length })) : [];
  const chips = states.filter((each) => each.count > 0);
  // A state that no mockup has any more shows every mockup.
  const chosen = chips.length > 1 && chips.some((each) => each.id === state) ? state : null;
  const shownCode = chosen ? code.filter((entry) => (mockupState(entry) ?? "none") === chosen) : code;
  return (
    <>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="text-[16px] font-semibold">{info.title}</h3>
          <p className="text-ink-2">{info.about}</p>
        </div>
        {(THEMED.includes(section) && entries.length > 0) || (section === "overview" && view.entries.some(isCodeEntry)) ? <ThemeToggle theme={props.theme} onTheme={props.onTheme} /> : null}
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
                <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onAdd("speed")}>
                  Add speed
                </Button>
                <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onAdd("easing")}>
                  Add easing
                </Button>
              </>
            )}
            <Button variant="plain" icon={<Plus size={14} aria-hidden />} onClick={() => props.onAdd()}>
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
      {section === "typography" && <FontNotice {...props} />}
      {CODE_SECTIONS.includes(section) && <NamesNotice {...props} entries={code} />}
      {section === "colours" &&
        colourGroups(entries).map((group) => (
          <section key={group.name ?? ""} aria-label={group.name ?? "Colours"} className="space-y-2">
            {group.name && (
              <h4 className="text-[13px] font-medium text-ink-2">
                {group.name} <span className="font-normal text-ink-3 tabular-nums">{group.entries.length}</span>
              </h4>
            )}
            <Reorderable {...props} entries={group.entries} whole={entries}>
              {(entry) => <TokenCard view={view} entry={entry} onOpen={() => props.onOpen(entry)} />}
            </Reorderable>
          </section>
        ))}
      {(section === "typography" || section === "spacing" || section === "radius" || section === "shadows" || section === "strokes") && entries.length > 0 && (
        <Reorderable {...props} entries={entries}>
          {(entry) => <TokenCard view={view} entry={entry} onOpen={() => props.onOpen(entry)} />}
        </Reorderable>
      )}
      {section === "animations" && motion.length > 0 && (
        <section aria-label="Speeds and easings" className="space-y-2">
          <h4 className="text-[13px] font-medium text-ink-2">Speeds and easings for small movements</h4>
          <Reorderable {...props} entries={motion} whole={entries} small>
            {(entry) => <TokenCard view={view} entry={entry} onOpen={() => props.onOpen(entry)} />}
          </Reorderable>
        </section>
      )}
      {chips.length > 1 && (
        <div role="radiogroup" aria-label="Mockups to show" className="flex flex-wrap gap-1.5">
          {[{ id: null, label: "All", count: code.length }, ...chips].map((each) => (
            <button
              key={each.id ?? "all"}
              type="button"
              role="radio"
              aria-checked={chosen === each.id}
              onClick={() => setState(each.id)}
              className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] pointer-coarse:h-11 ${chosen === each.id ? "border-transparent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover hover:text-ink"}`}
            >
              {each.label}
              <span className="text-ink-3 tabular-nums">{each.count}</span>
            </button>
          ))}
        </div>
      )}
      {CODE_SECTIONS.includes(section) && shownCode.length > 0 && (
        <Reorderable {...props} entries={shownCode} whole={entries}>
          {(entry) => <CodeCard {...props} entry={entry} onOpen={() => props.onOpen(entry)} />}
        </Reorderable>
      )}
      {section === "assets" && <AssetsView {...props} entries={entries} />}
      <DeletedItems {...props} />
      <NotesBlock {...props} />
      <SectionComments {...props} />
    </>
  );
}

/** Items that the person reorders by dragging, or with Alt and an arrow key on a focused item. */
function Reorderable({
  entries: saved,
  whole = saved,
  section,
  small = false,
  base,
  onChanged,
  onProblem,
  children,
}: Pick<Shared, "base" | "onChanged" | "onProblem"> & {
  entries: DesignEntry[];
  /** Every item of the section, when `entries` is a part of them, such as one group of colours. */
  whole?: DesignEntry[];
  section: DesignSection;
  /** Cards as small as a value's, in a section whose other cards are larger. */
  small?: boolean;
  children: (entry: DesignEntry) => ReactNode;
}) {
  const grid = section !== "typography" && section !== "spacing";
  const [dragged, setDragged] = useState<string | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; before: string | null } | null>(null);
  const entries = pending ? placeEntry(saved, pending.id, pending.before) : saved;
  const move = async (id: string, before: string | null) => {
    if (pending) return;
    setPending({ id, before });
    // The end of a part is just before the item that follows the part in the whole section.
    const last = whole.findIndex((each) => each.id === saved.filter((each) => each.id !== id).at(-1)?.id);
    try {
      await call("PUT", `${base}/entries/${id}/place`, { before: before ?? whole[last + 1]?.id ?? null });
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
    <ul className={gridOf(small ? "radius" : section)} aria-label="Items. Drag to change the order, or press Alt and an arrow key.">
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
          className={`relative min-w-0 ${dragged === entry.id ? "opacity-40" : ""}`}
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
  // Every value has a button that copies the name code uses, so that nobody guesses it.
  const name = copyName(entry);
  const names = name && (
    <div className="flex flex-wrap gap-1 px-2 pb-2">
      <Copyable value={name} />
    </div>
  );
  const shell = (body: ReactNode, footer: ReactNode = names) => (
    <div className="group panel flex h-full flex-col overflow-hidden text-left hover:border-line-strong">
      <button type="button" className="flex flex-1 flex-col text-left" onClick={onOpen} aria-label={`Open ${entry.name}`}>
        {body}
      </button>
      {footer}
    </div>
  );
  // A row, for text styles and spaces, has the button at its end.
  const row = (body: ReactNode) => (
    <div className="group panel flex items-center overflow-hidden text-left hover:border-line-strong max-sm:flex-col max-sm:items-stretch">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen} aria-label={`Open ${entry.name}`}>
        {body}
      </button>
      {name && (
        <span className="shrink-0 px-2 max-sm:pb-2">
          <Copyable value={name} />
        </span>
      )}
    </div>
  );
  switch (entry.section) {
    case "colours": {
      const light = text(d.light);
      const dark = text(d.dark) || light;
      const on = typeof d.on === "string" ? view.entries.find((each) => each.section === "colours" && each.name.toLowerCase() === d.on!.toString().toLowerCase()) : undefined;
      // A see-through colour is drawn on the page's own colour in each look, as it is in the product.
      const page = pageColours(view.entries);
      const ratio = on ? contrast(light, text(on.data.light), page.light) : null;
      const ratioDark = on ? contrast(dark, text(on.data.dark) || text(on.data.light), page.dark) : null;
      return shell(
        <>
          <div className="flex h-24">
            <span className="flex flex-1 items-end p-2 text-[11px]" style={{ background: paintedOn(light, page.light), color: inkOn(light, page.light) }}>
              Light
            </span>
            <span className="flex flex-1 items-end p-2 text-[11px]" style={{ background: paintedOn(dark, page.dark), color: inkOn(dark, page.dark) }}>
              Dark
            </span>
          </div>
          <div className="space-y-1 p-3">
            {head}
            {usageOf(entry) && <p className="line-clamp-2 text-[12px] text-ink-2">{usageOf(entry)}</p>}
            {on && ratio !== null && (
              <p className="flex flex-wrap gap-1 text-[11px]">
                <ContrastChip label={`On ${on.name}`} ratio={ratio} />
                {ratioDark !== null && (d.dark !== undefined || on.data.dark !== undefined) && <ContrastChip label="Dark look" ratio={ratioDark} />}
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
      return row(
        <div className="flex items-baseline gap-4 p-3 max-sm:flex-col max-sm:gap-2">
          <div className="w-44 shrink-0 space-y-0.5 max-sm:w-full">
            {head}
            <p className="font-mono text-[11px] text-ink-3">
              {[d.size, d.weight, d.lineHeight && `/ ${d.lineHeight}`, d.letterSpacing].filter(Boolean).join(" ")}
            </p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
          <p
            className="max-w-full min-w-0 flex-1 truncate text-ink max-sm:w-full"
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
    case "spacing": {
      const bar = barOf(text(d.value));
      return row(
        <div className="flex items-center gap-4 p-3 max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-2">
          <div className="w-36 shrink-0">{head}</div>
          <span className="w-16 shrink-0 font-mono text-[11px] text-ink-3">{text(d.value)}</span>
          {/* Every bar starts at one line, so that the steps compare. One that is longer than the row fades at its end. */}
          <span aria-hidden className="flex w-60 shrink-0 items-center">
            <span className="h-4 max-w-full rounded-sm bg-work" style={{ width: bar.width, ...(bar.cut && { maskImage: "linear-gradient(to right, black 60%, transparent)" }) }} />
          </span>
          {bar.cut && <span className="sr-only">The bar is cut: this space is longer than the row.</span>}
          {usageOf(entry) && <span className="line-clamp-2 min-w-0 flex-1 text-[12px] text-ink-2 max-sm:basis-full">{usageOf(entry)}</span>}
        </div>,
      );
    }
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
          <div className="flex h-28 overflow-hidden">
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
          <div className="flex h-28">
            {(["light", "dark"] as const).map((look) => (
              <span key={look} className="flex flex-1 items-center justify-center px-3" style={{ background: pageColours(view.entries)[look] }}>
                <span
                  aria-hidden
                  className="h-14 w-full max-w-24 rounded-md"
                  style={{ border: `${text(d.width)} ${text(d.style) || "solid"} ${(look === "dark" && text(d.dark)) || text(d.colour) || (look === "dark" ? "#f7f4ee" : "#14161a")}` }}
                />
              </span>
            ))}
          </div>
          <div className="space-y-0.5 p-3">
            {head}
            <p className="font-mono text-[11px] text-ink-3">{[d.width, d.style ?? "solid", d.colour].filter(Boolean).join(" ")}</p>
            {typeof d.dark === "string" && <p className="font-mono text-[11px] text-ink-3">Dark: {d.dark}</p>}
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
      );
    case "animations": {
      const kind = motionKindOf(entry);
      if (!kind) return shell(<div className="p-3">{head}</div>);
      const value = text(d.value);
      return shell(
        <>
          <MotionSample kind={kind} value={value} />
          <div className="space-y-0.5 p-3">
            {head}
            <p className="font-mono text-[11px] text-ink-3">{value}</p>
            {usageOf(entry) && <p className="text-[12px] text-ink-2">{usageOf(entry)}</p>}
          </div>
        </>,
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
        <span className="text-[11px] text-ink-3 pointer-coarse:hidden">{kind === "speed" ? "Point at the card to see this speed" : "Point at the card to see this easing"}</span>
      </div>
    </div>
  );
}

function ContrastChip({ label, ratio }: { label: string; ratio: number }) {
  const grade = contrastGrade(ratio);
  return (
    <span className={`rounded-[5px] px-1.5 leading-5 ${grade.good ? "bg-run-soft text-run-ink" : "bg-fail-soft text-fail-ink"}`} title={`Contrast ${ratio.toFixed(1)} to 1. Text needs 4.5, and large text needs 3.`}>
      {label}: {grade.label}
    </span>
  );
}

/** The width a component or an animation is drawn at on its card, when it names none. It grows with its content. */
const CARD_WIDTH = 420;

/** A component, animation or mockup as a card with its live preview. An animation shows one still picture until Play. */
function CodeCard({ view, base, groupId, theme, entry, onOpen }: Shared & { entry: DesignEntry; onOpen: () => void }) {
  const [run, setRun] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  // Of a component, its other examples still show, and its words are large enough to read.
  const heard = useCallback((words: string | null, empty: boolean) => setFailed(empty ? words : null), []);
  const mockup = entry.section === "mockups";
  const tab = mockup ? mockupTab(groupId, view, entry, theme) : null;
  const canvas = canvasOf(entry);
  const comments = openCommentsOn(view, entry.id).length;
  const animation = entry.section === "animations";
  const given = typeof entry.data.width === "number" ? entry.data.width : null;
  const width = given ?? (mockup ? 1280 : CARD_WIDTH);
  const height = typeof entry.data.height === "number" ? entry.data.height : mockup ? 800 : "content";
  // A screen of a phone shows whole. A wider one fills the card, from its top.
  const tall = mockup && width <= 600 && typeof height === "number" && height > width;
  const broken = view.checks.names[entry.id];
  const preview = canvas ? (
    <CanvasView base={base} view={view} canvas={canvas} theme={theme} />
  ) : mockup ? (
    <PreviewFrame base={base} entry={entry} theme={theme} width={width} height={height} fit maxHeight={tall ? 224 : undefined} onProblem={heard} interactive={false} />
  ) : (
    <PreviewFrame base={base} entry={entry} theme={theme} run={run} still={animation && run === 0} width={width} fit grow maxHeight={200} leastScale={0.7} minHeight={60} interactive={false} />
  );
  return (
    <article className="panel flex h-full flex-col overflow-hidden hover:border-line-strong">
      <div className={`relative flex overflow-hidden ${mockup ? "h-60 items-start" : "h-52 [align-items:safe_center]"} ${tall ? "py-2" : ""} ${stageClass(theme)}`}>
        {animation && run === 0 ? (
          <AnimationPoster base={base} entry={entry} theme={theme} onPlay={() => setRun(1)}>
            {preview}
          </AnimationPoster>
        ) : (
          <>
            {preview}
            {failed !== null && <DidNotRun words={failed} />}
            {/* A click on a mockup opens it alone in a new tab, at full size, to go through it as a visitor does. On a
                component it opens the item, as its name does. The keyboard and screen readers use the buttons below. */}
            {tab ? (
              <a href={tab} target="_blank" rel="noopener noreferrer" draggable={false} tabIndex={-1} aria-hidden className="absolute inset-0" title={`Open ${entry.name} in a new tab`} />
            ) : (
              <button type="button" tabIndex={-1} aria-hidden className="absolute inset-0 cursor-zoom-in" title={`Open ${entry.name}`} onClick={onOpen} />
            )}
          </>
        )}
        {animation && run > 0 && (
          <span className="absolute top-2 right-2">
            <PlayControl playing onPlay={() => setRun(run + 1)} label={entry.name} />
          </span>
        )}
      </div>
      <div className="flex flex-1 items-start gap-2 border-t border-line p-3">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen} aria-label={`Open ${entry.name}`}>
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 truncate font-medium" title={entry.name}>
              {entry.name}
            </span>
            <StateChip state={mockupState(entry)} />
            {broken && (
              <span className="shrink-0 text-wait-ink" title={`Uses names that the design system does not have: ${broken.join(", ")}`}>
                <TriangleAlert size={13} aria-label="Uses names that the design system does not have" />
              </span>
            )}
            <CommentBadge count={comments} />
          </span>
          {typeof entry.data.description === "string" && <span className={`mt-0.5 text-[12px] text-ink-2 ${mockup ? "line-clamp-3" : "line-clamp-2"}`}>{entry.data.description}</span>}
          {animation && Boolean(entry.data.duration || entry.data.easing) && <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-3">{[entry.data.duration, entry.data.easing].filter(Boolean).join(" · ")}</span>}
        </button>
        {tab ? <NewTabLink address={tab} name={entry.name} iconOnly /> : <Button dense variant="quiet" iconOnly icon={<Maximize2 size={14} aria-hidden />} aria-label={`Open ${entry.name} at full size`} title="Open" onClick={onOpen} />}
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

/** A part of the overview: a few items of a section, and the way to all of them. */
function Glimpse({ title, count, onAll, children }: { title: string; count: number; onAll: () => void; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-center gap-2">
        <h4 className="text-[13px] font-medium text-ink-2">{title}</h4>
        <button type="button" className="ml-auto flex items-center gap-0.5 rounded px-1 text-[12px] text-ink-3 hover:bg-hover hover:text-ink pointer-coarse:min-h-11" onClick={onAll}>
          {count === 1 ? "Open" : `See all ${count}`}
          <ChevronRight size={13} aria-hidden />
        </button>
      </div>
      {children}
    </section>
  );
}

/** What the design looks like, before what is written about it: its colours, its type, its parts and its screens. */
function OverviewView(props: Shared & { onSection: (section: DesignSection) => void; onOpen: (entry: DesignEntry) => void }) {
  const { view, onSection, onOpen } = props;
  const d = view.sections.overview.data as { name?: string; summary?: string; audience?: string; personality?: string[]; principles?: string[]; styles?: string; files?: { styles?: string } };
  const of = (section: DesignSection) => view.entries.filter((entry) => entry.section === section);
  const colours = of("colours");
  const type = of("typography");
  const components = of("components");
  const mockups = of("mockups");
  const page = pageColours(view.entries);
  // The agreed screens come first, then those the product has. An old one never stands for the design.
  const rank = (entry: DesignEntry) => ["approved", "built", null, "proposal"].indexOf(mockupState(entry));
  const screens = mockups.filter((entry) => mockupState(entry) !== "old").sort((a, b) => rank(a) - rank(b));
  const empty = SECTIONS.filter((each) => each.id !== "overview" && isEmpty(view, each.id));
  return (
    <div className="space-y-6">
      {(d.summary || d.audience || (d.personality?.length ?? 0) > 0) && (
        <section className="space-y-3">
          {d.summary && <p className="max-w-prose text-[15px] leading-6 text-ink">{d.summary}</p>}
          {d.audience && (
            <p className="max-w-prose text-ink-2">
              <span className="text-ink-3">For </span>
              {d.audience}
            </p>
          )}
          {d.personality && d.personality.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Personality">
              {d.personality.map((word) => (
                <li key={word} className="rounded-full border border-line px-2.5 py-0.5 text-[12px]">
                  {word}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <div className="space-y-2 empty:hidden">
        <FontNotice {...props} />
        <NamesNotice {...props} entries={view.entries.filter(isCodeEntry)} onOpen={onOpen} />
      </div>
      {colours.length > 0 && (
        <Glimpse title="Colours" count={colours.length} onAll={() => onSection("colours")}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
            {colours.slice(0, 16).map((entry) => (
              <li key={entry.id} className="min-w-0">
                <button type="button" className="block w-full text-left" onClick={() => onOpen(entry)} aria-label={`Open ${entry.name}`} title={entry.name}>
                  <span className="flex h-12 overflow-hidden rounded-lg border border-line">
                    <span className="flex-1" style={{ background: paintedOn(text(entry.data.light), page.light) }} />
                    <span className="flex-1" style={{ background: paintedOn(text(entry.data.dark) || text(entry.data.light), page.dark) }} />
                  </span>
                  <span className="mt-1 block truncate text-[12px] text-ink-2">{entry.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </Glimpse>
      )}
      {type.length > 0 && (
        <Glimpse title="Typography" count={type.length} onAll={() => onSection("typography")}>
          <ul className="panel divide-y divide-line">
            {type.slice(0, 4).map((entry) => (
              <li key={entry.id}>
                <button type="button" className="flex w-full items-baseline gap-4 px-3 py-2 text-left hover:bg-hover" onClick={() => onOpen(entry)}>
                  <span className="w-32 shrink-0 truncate text-[12px] text-ink-3">{entry.name}</span>
                  <span className="min-w-0 flex-1 truncate" style={{ fontFamily: text(entry.data.family), fontSize: text(entry.data.size), fontWeight: text(entry.data.weight) || undefined, letterSpacing: text(entry.data.letterSpacing) || undefined }}>
                    {text(entry.data.sample) || "The quick brown fox jumps over the lazy dog"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Glimpse>
      )}
      {components.length > 0 && (
        <Glimpse title="Components" count={components.length} onAll={() => onSection("components")}>
          <ul className={gridOf("components")}>
            {components.slice(0, 6).map((entry) => (
              <li key={entry.id} className="min-w-0">
                <CodeCard {...props} entry={entry} onOpen={() => onOpen(entry)} />
              </li>
            ))}
          </ul>
        </Glimpse>
      )}
      {screens.length > 0 && (
        <Glimpse title="Mockups" count={mockups.length} onAll={() => onSection("mockups")}>
          <ul className={gridOf("mockups")}>
            {screens.slice(0, 4).map((entry) => (
              <li key={entry.id} className="min-w-0">
                <CodeCard {...props} entry={entry} onOpen={() => onOpen(entry)} />
              </li>
            ))}
          </ul>
        </Glimpse>
      )}
      {d.principles && d.principles.length > 0 && (
        <section aria-label="Principles">
          <h4 className="mb-2 text-[13px] font-medium text-ink-2">Principles</h4>
          <ol className="grid gap-2 sm:grid-cols-2">
            {d.principles.map((principle, index) => (
              <li key={principle} className="flex gap-2 rounded-lg bg-sunken p-3">
                <span className="font-display text-[16px] font-bold text-ink-3">{index + 1}</span>
                <span>{principle}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {text(d.styles) !== "" && <StyleSheet styles={text(d.styles)} file={d.files?.styles} />}
      {empty.length > 0 && (
        <p className="text-ink-2">
          Still empty:{" "}
          {empty.map((each, index) => (
            <span key={each.id}>
              {index > 0 && ", "}
              <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => onSection(each.id)}>
                {each.title}
              </button>
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
}

/** The project's own style sheet, closed until somebody wants to read it. */
function StyleSheet({ styles, file }: { styles: string; file?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Style sheet">
      <h4 className="mb-1 text-[13px] font-medium text-ink-2">Style sheet</h4>
      <p className="text-ink-2">
        {/@import\s+["']tailwindcss|@tailwind\s/.test(styles) ? "The project's own CSS, with Tailwind, is in every preview." : "The project's own CSS is in every preview."}
        {file && (
          <>
            {" "}
            It comes from <code className="font-mono text-[12px] break-all">{file}</code>.
          </>
        )}
      </p>
      <button type="button" className="mt-1.5 flex items-center gap-1 rounded text-[12px] font-medium text-ink-3 hover:text-ink pointer-coarse:min-h-11" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide the code" : "Show the code"}
        <ChevronRight size={13} aria-hidden className={open ? "rotate-90" : ""} />
      </button>
      {open && <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-line bg-sunken p-3 font-mono text-[12px] leading-5" tabIndex={0}>{styles}</pre>}
    </section>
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

function AssetsView({ view, base, theme, entries, onChanged, onProblem, onOpen }: Shared & { entries: DesignEntry[]; onOpen: (entry: DesignEntry) => void }) {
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
        <Reorderable section="assets" base={base} onChanged={onChanged} onProblem={onProblem} entries={entries}>
          {(entry) => <AssetCard view={view} theme={theme} entry={entry} onOpen={() => onOpen(entry)} />}
        </Reorderable>
      )}
    </div>
  );
}

/** A logo, an icon, a picture or a font. A font shows in its own letters, which the page has loaded. */
function AssetCard({ view, theme, entry, onOpen }: { view: DesignSystemView; theme: PreviewTheme; entry: DesignEntry; onOpen: () => void }) {
  const picture = assetPicture(entry);
  const background = text(entry.data.background);
  const name = copyName(entry);
  return (
    <div className="panel flex h-full flex-col overflow-hidden hover:border-line-strong">
      <button type="button" className="flex flex-1 flex-col text-left" onClick={onOpen} aria-label={`Open ${entry.name}`}>
        <span className={`flex h-32 w-full items-center justify-center p-4 ${background ? "" : stageClass(theme)}`} style={background ? { background } : undefined}>
          {picture ? (
            <img src={picture} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className={`text-center text-[28px] leading-tight ${theme === "dark" ? "text-white" : "text-[#14161a]"}`} style={{ fontFamily: text(entry.data.family) }}>
              Aa
              <span className="block text-[13px]">ABCdef 0123</span>
            </span>
          )}
        </span>
        <span className="space-y-0.5 p-3">
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
            <CommentBadge count={openCommentsOn(view, entry.id).length} />
          </span>
          <span className="block text-[12px] text-ink-3 capitalize">{text(entry.data.kind)}</span>
          {usageOf(entry) && <span className="line-clamp-2 text-[12px] text-ink-2">{usageOf(entry)}</span>}
        </span>
      </button>
      {name && (
        <span className="px-2 pb-2">
          <Copyable value={name} />
        </span>
      )}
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
      {view.sections[section].changedAt !== null && (
        <div className="mt-3">
          <HistoryLine key={section} label={section === "overview" || section === "voice" ? "History of this section" : "History of the notes"}>
            {() => <History base={base} target={`section:${section}`} stamp={view.sections[section].changedAt ?? 0} onChanged={onChanged} />}
          </HistoryLine>
        </div>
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
        className={`sheet-in relative flex flex-col overflow-hidden bg-panel shadow-[var(--shadow-pop)] !outline-none ${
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
function Viewer({ view, base, groupId, theme: startTheme, entry, onOpen, onClose, onEdit, onLay, onChanged, onAsk }: Shared & { entry: DesignEntry; onOpen: (entry: DesignEntry) => void; onClose: () => void; onEdit: () => void; onLay: () => void }) {
  const [theme, setTheme] = useState<PreviewTheme>(startTheme);
  const [device, setDevice] = useState<DeviceWidth>("fit");
  const [run, setRun] = useState(entry.section === "animations" ? 0 : 1);
  const [commenting, setCommenting] = useState(false);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [scale, setScale] = useState(1);
  const [panel, setPanel] = useState(true);
  const [scriptProblem, setScriptProblem] = useState<string | null>(null);
  /** What did not work, said here, as this panel covers the place where the screen says it. */
  const [problem, onProblem] = useState<string | null>(null);
  const open = view.comments.filter((comment) => comment.target === entry.id && comment.parentId === null && comment.state === "open");
  // What the item is comes first, and its comments where people left some.
  const [tab, setTab] = useState<"comments" | "about" | "code" | "history">(open.length > 0 ? "comments" : "about");
  /** The earlier version that the preview shows, or null for the item as it is now. */
  const [looking, setLooking] = useState<DesignVersion | null>(null);
  // Somebody can change the item meanwhile. The versions have the same numbers then, so what shows stays correct.
  const earlier = looking ? { ...entry, data: { ...entry.data, canvas: undefined, width: undefined, height: undefined, ...looking.data } } : null;
  const numbers = pinNumbers(open);
  const pins = open.filter((comment) => comment.x !== null && comment.y !== null);
  const sized = earlier ?? entry;
  const canvas = canvasOf(sized);
  const deviceWidth = DEVICE_WIDTHS.find((each) => each.id === device)!.width;
  // A mockup is made for a width of its own, such as a phone's, which Fit shows.
  const ownWidth = typeof sized.data.width === "number" ? sized.data.width : entry.section === "mockups" ? 1280 : null;
  const width = canvas ? canvas.width : (deviceWidth ?? ownWidth);
  const examples = examplesOf(entry);
  const [example, setExample] = useState<string | null>(null);
  const oneExample = !looking && examples.some((each) => each.name === example) ? example : null;
  const fixedHeight = entry.section === "mockups" ? (typeof sized.data.height === "number" ? sized.data.height : 800) : null;
  const remove = async () => {
    try {
      await deleteItem(base, entry, onChanged);
      onClose();
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  const showProblem = useCallback((words: string | null) => setScriptProblem(words), []);
  const saveState = async (state: MockupState | null) => {
    try {
      await call("PUT", `${base}/entries/${entry.id}`, { data: { state } });
      onProblem(null);
      onChanged();
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  const state = mockupState(entry);
  const siblings = view.entries.filter((each) => each.section === entry.section && isCodeEntry(each));
  const place = siblings.findIndex((each) => each.id === entry.id);
  // What fits needs no choice of its size.
  const resizable = scale < 1 || full;
  return (
    <Layer label={`${sectionInfo(entry.section).title}: ${entry.name}`} side={false} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <span className="text-[12px] text-ink-3">{sectionInfo(entry.section).title}</span>
        <span aria-hidden className="text-ink-3">/</span>
        <h3 className="truncate font-semibold">{entry.name}</h3>
        <StateChip state={state} />
        {siblings.length > 1 && (
          <span className="ml-auto flex shrink-0 items-center">
            <Button variant="quiet" iconOnly icon={<ChevronLeft size={16} aria-hidden />} aria-label="The one before" title={siblings[place - 1]?.name ?? "This is the first"} disabled={place <= 0} onClick={() => onOpen(siblings[place - 1]!)} />
            <span className="text-[12px] text-ink-3 tabular-nums">
              {place + 1} of {siblings.length}
            </span>
            <Button variant="quiet" iconOnly icon={<ChevronRight size={16} aria-hidden />} aria-label="The one after" title={siblings[place + 1]?.name ?? "This is the last"} disabled={place >= siblings.length - 1} onClick={() => onOpen(siblings[place + 1]!)} />
          </span>
        )}
      </SheetHeader>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <ThemeToggle theme={theme} onTheme={setTheme} />
        {!canvas && (
          <div role="radiogroup" aria-label="Width" className="flex max-sm:hidden rounded-lg border border-line p-0.5">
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
        {examples.length > 1 && !looking && (
          <Chooser look="quiet" label="Example" value={oneExample ?? ""} onChange={(name) => setExample(name === "" ? null : name)} choices={[{ value: "", name: `All ${examples.length} examples` }, ...examples.map((each) => ({ value: each.name, name: each.name }))]} />
        )}
        {resizable && (
          <Button dense variant="plain" aria-pressed={full} onClick={() => setFull(!full)} title={full ? "Shrink it to the space here" : "Show it at its full size, and scroll"}>
            {full ? "Fit" : `${Math.round(scale * 100)}%, show full size`}
          </Button>
        )}
        {entry.section === "animations" && <PlayControl playing={run > 0} onPlay={() => setRun(run + 1)} label={entry.name} />}
        <Button
          dense
          variant={commenting ? "primary" : "plain"}
          icon={<MessageSquarePlus size={14} aria-hidden />}
          aria-pressed={commenting}
          disabled={looking !== null}
          onClick={() => {
            setCommenting(!commenting);
            setTab("comments");
            setPanel(true);
          }}
        >
          {commenting ? "Click a spot to comment" : <span className="max-sm:sr-only">Comment on a spot</span>}
        </Button>
        <span className="ml-auto flex items-center gap-1">
          {entry.section === "mockups" && (
            <>
              {(state === null || state === "proposal") && (
                <Button dense variant="primary" icon={<Check size={14} aria-hidden />} title="Say that this is the screen to build" onClick={() => void saveState("approved")}>
                  Approve
                </Button>
              )}
              <StateChooser entry={entry} onState={(next) => void saveState(next)} />
              <NewTabLink address={mockupTab(groupId, view, entry, theme)} name={entry.name} />
            </>
          )}
          {canvasOf(entry) ? (
            <Button dense variant="plain" icon={<LayoutTemplate size={14} aria-hidden />} onClick={onLay}>
              Edit layout
            </Button>
          ) : (
            <Button dense variant="plain" icon={<Pencil size={14} aria-hidden />} onClick={onEdit}>
              Edit
            </Button>
          )}
          <ConfirmButton dense variant="quiet" aria-label={`Delete ${entry.name}`} question={`Delete ${entry.name}? Its comments do not come back.`} confirmLabel="Delete" onConfirm={() => void remove()}>
            <Trash2 size={14} aria-hidden />
          </ConfirmButton>
          <Button dense variant="quiet" iconOnly icon={panel ? <PanelRightClose size={15} aria-hidden /> : <PanelRightOpen size={15} aria-hidden />} aria-label={panel ? "Hide the panel" : "Show the panel"} title={panel ? "Hide the panel" : "Show the panel"} aria-expanded={panel} onClick={() => setPanel(!panel)} />
        </span>
      </div>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-sunken p-4 md:p-8">
          {problem && (
            <p role="alert" className="mx-auto mb-3 max-w-3xl rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
              {problem}
            </p>
          )}
          {scriptProblem && (
            <div role="alert" className="mx-auto mb-3 flex max-w-3xl flex-wrap items-center gap-2 rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
              <span className="min-w-0 flex-1 basis-52 break-words">The preview's script failed: {scriptProblem}</span>
              {onAsk && view.agent && !looking && (
                <Button dense variant="plain" onClick={() => onAsk(`Correct "${entry.name}" (${sectionInfo(entry.section).title}). Its preview fails with: ${scriptProblem}`)}>
                  Ask {view.agent}
                </Button>
              )}
            </div>
          )}
          {looking && (
            <p role="status" className="mx-auto mb-3 flex max-w-3xl flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2">
              <span className="min-w-0 flex-1 basis-52">You look at version {looking.number}. It shows with the colours and the components of now.</span>
              <Button dense onClick={() => setLooking(null)}>
                Show the item as it is now
              </Button>
            </p>
          )}
          {view.checks.names[entry.id] && !looking && (
            <div className="mx-auto mb-3 max-w-3xl">
              <NamesNotice view={view} entries={[entry]} onAsk={onAsk} />
            </div>
          )}
          {/* As wide as the preview is drawn, so that a pin stands on the spot it was put on at every size. */}
          <div className="relative mx-auto" style={{ width: width ?? "100%", maxWidth: full ? undefined : "100%" }}>
            <div className={`overflow-hidden rounded-lg border border-line ${stageClass(theme)}`}>
              {run === 0 ? (
                <div className="h-64">
                  <AnimationPoster base={base} entry={entry} theme={theme} onPlay={() => setRun(1)} />
                </div>
              ) : canvas ? (
                <CanvasView base={base} view={view} canvas={canvas} theme={theme} interactive={!commenting} full={full} onScale={full ? undefined : setScale} />
              ) : (
                <PreviewFrame base={base} entry={entry} theme={theme} run={run} example={oneExample} version={looking?.number} width={width} height={fixedHeight ?? "content"} fit={!full} grow={!full && entry.section !== "mockups"} onScale={full ? undefined : setScale} minHeight={160} onProblem={showProblem} interactive={!commenting} />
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
              {!looking && pins.map((comment) => (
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
        {panel && (
        <aside className={`flex min-h-0 w-full shrink-0 flex-col border-line max-md:h-[45%] max-md:border-t md:border-l ${tab === "code" ? "md:w-[min(560px,45%)]" : "md:w-[340px]"}`}>
          <div role="tablist" aria-label="About this preview" className="flex shrink-0 gap-1 border-b border-line px-3 py-2">
            {(
              [
                ["about", "About"],
                ["comments", `Comments${open.length > 0 ? ` (${open.length})` : ""}`],
                ...(canvasOf(entry) ? [] : [["code", "Code"]]),
                ["history", "History"],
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
            {tab === "about" && <About entry={entry} view={view} onOpen={onOpen} />}
            {tab === "history" && <History base={base} target={entry.id} stamp={entry.changedAt} looking={looking?.number} onLook={setLooking} onChanged={onChanged} />}
            {tab === "code" && !canvasOf(entry) && <CodeEditor base={base} entry={entry} onChanged={onChanged} />}
          </div>
        </aside>
        )}
      </div>
    </Layer>
  );
}

function About({ entry, view, onOpen }: { entry: DesignEntry; view: DesignSystemView; onOpen: (entry: DesignEntry) => void }) {
  const d = entry.data;
  const parts = partsOf(entry);
  const madeOf = view.entries.filter((each) => parts?.uses?.includes(each.id));
  const users = usersOf(entry, view.entries);
  const links = (items: DesignEntry[]) => (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {items.map((each) => (
        <button key={each.id} type="button" className="text-left underline decoration-line-strong underline-offset-2 hover:decoration-ink" onClick={() => onOpen(each)}>
          {each.name}
        </button>
      ))}
    </span>
  );
  const canvas = canvasOf(entry);
  const rows: [string, unknown][] = [
    ["Description", d.description],
    ["When to use it", d.usage],
    ["Duration", d.duration],
    ["Easing", d.easing],
    ["What starts it", d.trigger],
    ["Files of the project", d.files && typeof d.files === "object" ? Object.values(d.files).join("\n") : undefined],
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
      {parts?.props && parts.props.length > 0 && (
        <div>
          <dt className="mb-1 text-[12px] text-ink-3">What it takes (props)</dt>
          <dd>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {parts.props.map((prop) => (
                <li key={prop.name} className="px-2.5 py-1.5">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <code className="font-mono text-[12px] font-medium">{prop.name}</code>
                    {prop.required && <span className="text-[11px] text-ink-3">needed</span>}
                    {prop.default && <span className="text-[11px] text-ink-3">default {prop.default}</span>}
                  </span>
                  {prop.type && <code className="block font-mono text-[11px] break-words text-ink-2">{prop.type}</code>}
                  {prop.about && <span className="block text-[12px] text-ink-2">{prop.about}</span>}
                </li>
              ))}
            </ul>
          </dd>
        </div>
      )}
      {(canvas || madeOf.length > 0) && (
        <div>
          <dt className="text-[12px] text-ink-3">Made of</dt>
          <dd>{canvas ? (canvas.placed.length === 0 ? "Nothing yet" : links(view.entries.filter((each) => canvas.placed.some((placed) => placed.entry === each.id)))) : links(madeOf)}</dd>
        </div>
      )}
      {users.length > 0 && (
        <div>
          <dt className="text-[12px] text-ink-3">Used in</dt>
          <dd>{links(users)}</dd>
        </div>
      )}
      <div>
        <dt className="text-[12px] text-ink-3">Last changed</dt>
        <dd>
          {when(entry.changedAt)}
          {entry.changedBy ? `, by ${entry.changedBy}` : ""}
        </dd>
      </div>
      {Array.isArray(d.modules) && d.modules.length > 0 && <CameWith files={d.modules as string[]} />}
    </dl>
  );
}

/** The files that an item's file imports. The list can be long, so it opens on a press. */
function CameWith({ files }: { files: string[] }) {
  const [open, setOpen] = useState(files.length <= 5);
  return (
    <div>
      <dt className="text-[12px] text-ink-3">Files that came with it</dt>
      <dd>
        {files.length > 5 && (
          <button type="button" className="flex items-center gap-1 rounded hover:text-ink pointer-coarse:min-h-11" aria-expanded={open} onClick={() => setOpen(!open)}>
            {files.length} files
            <ChevronRight size={13} aria-hidden className={open ? "rotate-90" : ""} />
          </button>
        )}
        {open && (
          <ul className="space-y-0.5">
            {files.map((file) => (
              <li key={file} className="break-all">
                {file}
              </li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  );
}

const PART_WORDS = { react: "React", html: "HTML", css: "CSS", js: "Script" } as const;
type CodePart = keyof typeof PART_WORDS;

/** The examples of a component, each a name and the code that shows it. */
function ExamplesEditor({ examples, onExamples }: { examples: DesignExample[]; onExamples: (examples: DesignExample[]) => void }) {
  const change = (index: number, patch: Partial<DesignExample>) => onExamples(examples.map((each, at) => (at === index ? { ...each, ...patch } : each)));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-[12px] text-ink-3">Examples: its states and kinds, each shown with its name</legend>
      {examples.map((example, index) => (
        <div key={index} className="space-y-1.5 rounded-lg border border-line p-2">
          <div className="flex items-center gap-1">
            <input className="field h-7" placeholder="Name, such as Main" aria-label={`Name of example ${index + 1}`} value={example.name} onChange={(event) => change(index, { name: event.target.value })} />
            {example.code !== "" && <CopyButton text={example.code} label={`Copy the code of ${example.name || `example ${index + 1}`}`} words="Copy" />}
            <Button dense variant="quiet" iconOnly icon={<Trash2 size={13} aria-hidden />} aria-label={`Remove ${example.name || `example ${index + 1}`}`} title="Remove" onClick={() => onExamples(examples.filter((_, at) => at !== index))} />
          </div>
          <textarea className="field resize-y py-2 font-mono text-[12px] leading-5" aria-label={`Code of example ${index + 1}`} rows={Math.min(12, Math.max(2, example.code.split("\n").length))} spellCheck={false} value={example.code} onChange={(event) => change(index, { code: event.target.value })} />
        </div>
      ))}
      <Button dense variant="plain" icon={<Plus size={13} aria-hidden />} onClick={() => onExamples([...examples, { name: "", code: "" }])}>
        Add an example
      </Button>
    </fieldset>
  );
}
const filled = (examples: DesignExample[]) => {
  const kept = examples.filter((each) => each.code.trim() !== "" || each.name.trim() !== "");
  return kept.length > 0 ? kept : null;
};

function CodeEditor({ base, entry, onChanged }: { base: string; entry: DesignEntry; onChanged: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const react = partsOf(entry) !== null;
  // An item in React has no HTML, and seldom a script beside its code.
  const parts: CodePart[] = react ? ["react", "css", ...(text(entry.data.js) ? (["js"] as const) : [])] : ["html", "css", "js"];
  const held = () => Object.fromEntries(parts.map((part) => [part, text(entry.data[part])])) as Record<CodePart, string>;
  const [code, setCode] = useState(held);
  const [examples, setExamples] = useState(() => examplesOf(entry));
  const [saved, setSaved] = useState(false);
  // The item as it was read, so that a new reading with the same words does not undo what the person types.
  useEffect(() => {
    setCode(held());
    setExamples(examplesOf(entry));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.changedAt]);
  const save = async () => {
    try {
      await call("PUT", `${base}/entries/${entry.id}`, { data: entry.section === "components" ? { ...code, examples: filled(examples) } : code });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      setProblem(null);
      onChanged();
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  return (
    <div className="space-y-3">
      {parts.map((part) => (
        <div key={part}>
          <div className="mb-1 flex min-h-7 items-center gap-1 text-[12px] text-ink-3">
            <Code2 size={12} aria-hidden />
            <label htmlFor={`ds-code-${part}`}>{PART_WORDS[part]}</label>
            {code[part] !== "" && (
              <span className="ml-auto">
                <CopyButton text={code[part]} label={`Copy the ${PART_WORDS[part]}`} words="Copy" />
              </span>
            )}
          </div>
          <textarea
            id={`ds-code-${part}`}
            className="field resize-y py-2 font-mono text-[12px] leading-5"
            // As tall as its code, up to a part of the window, so that an empty part takes little room.
            rows={Math.min(24, Math.max(3, code[part].split("\n").length + 1))}
            spellCheck={false}
            value={code[part]}
            onChange={(event) => setCode({ ...code, [part]: event.target.value })}
          />
        </div>
      ))}
      {entry.section === "components" && <ExamplesEditor examples={examples} onExamples={setExamples} />}
      {/* Always in sight, with why the code did not save beside it. */}
      <div className="sticky -bottom-3 -mx-3 -mb-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-3 py-2">
        {problem && (
          <p role="alert" className="basis-full rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
            {problem}
          </p>
        )}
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

const REACT_FIELD: FieldSpec = { key: "react", label: "React", kind: "code", hint: "TSX or JSX, with its imports and exports. Leave it empty to write HTML." };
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
    { key: "dark", label: "Colour in the dark look", kind: "colour", hint: "Left empty, the same colour" },
    { key: "usage", label: "When to use it", kind: "area" },
  ],
  components: [
    { key: "description", label: "What it is", kind: "area" },
    { key: "usage", label: "When to use it", kind: "area" },
    REACT_FIELD,
    { key: "html", label: "HTML", kind: "code", hint: "Use var(--ds-color-NAME) and the other values." },
    { key: "css", label: "CSS", kind: "code" },
    { key: "js", label: "Script", kind: "code" },
  ],
  animations: [
    { key: "description", label: "What it shows", kind: "area" },
    { key: "duration", label: "Duration", kind: "text", hint: "Such as 240ms" },
    { key: "easing", label: "Easing", kind: "text", hint: "Such as cubic-bezier(0.2, 0, 0, 1)" },
    { key: "trigger", label: "What starts it", kind: "text" },
    REACT_FIELD,
    { key: "html", label: "HTML", kind: "code" },
    { key: "css", label: "CSS", kind: "code" },
    { key: "js", label: "Script", kind: "code" },
  ],
  mockups: [
    { key: "description", label: "What screen it is", kind: "area" },
    { key: "width", label: "Width", kind: "number", hint: "In pixels, such as 1280 or 390" },
    { key: "height", label: "Height", kind: "number", hint: "In pixels" },
    REACT_FIELD,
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
    { key: "styles", label: "Style sheet of the project", kind: "code", hint: 'CSS that goes into every preview. With @import "tailwindcss" in it, Tailwind classes work too.' },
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
function EditorSheet({ view, base, section, id, kind: newKind, onClose, onSaved, onChanged, onProblem, onAsk }: Shared & { section: DesignSection; id: string | null; kind?: MotionKind; onClose: () => void; onSaved: (entry: DesignEntry | null) => void }) {
  const entry = id ? view.entries.find((each) => each.id === id) : undefined;
  const form = section === "overview" || section === "voice";
  const kind = section === "animations" ? (entry ? motionKindOf(entry) : (newKind ?? null)) : null;
  const fields = ((form ? FORM_FIELDS[section] : kind ? MOTION_FIELDS[kind] : ENTRY_FIELDS[section]) ?? []).filter(
    // An item keeps the one way it is written in: React, or HTML and a script.
    (field) => !entry || !isCodeEntry(entry) || (partsOf(entry) ? field.key !== "html" && (field.key !== "js" || text(entry.data.js) !== "") : field.key !== "react"),
  );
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
  const [shown, setShown] = useState<DesignExample[]>(() => (entry ? examplesOf(entry) : []));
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
    if (section === "components") out.examples = filled(shown);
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
      await deleteItem(base, entry, onChanged);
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
          {!entry && CODE_SECTIONS.includes(section) && !kind && onAsk && view.agent && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2">
              <span className="min-w-0 flex-1 basis-52 text-ink-2">You do not have to write code. Describe it, and {view.agent} makes it.</span>
              <Button dense onClick={() => (onClose(), onAsk(section === "animations" ? "Make an animation of " : `Make a ${info.one} of `))}>
                Ask {view.agent}
              </Button>
            </div>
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
          {section === "components" && <ExamplesEditor examples={shown} onExamples={setShown} />}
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
          {/* The form holds what the person types, so it closes when a version comes back. */}
          {entry && !isCodeEntry(entry) && (
            <div className="border-t border-line pt-3">
              <HistoryLine>{() => <History base={base} target={entry.id} stamp={entry.changedAt} onChanged={() => (onChanged(), onClose())} />}</HistoryLine>
            </div>
          )}
        </div>
        <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-line bg-panel px-4 py-3">
          {/* Beside Save, so that a long form never hides why it did not save. */}
          {problem && (
            <p role="alert" className="basis-full rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">
              {problem}
            </p>
          )}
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
        <Chooser
          look="field"
          label={field.label}
          value={value}
          onChange={onChange}
          choices={field.options!.map((value) => ({ value, name: value || "Not set" }))}
        />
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

function AskSheet({ view, base, start, onClose, onProblem }: { view: DesignSystemView; base: string; start: string; onClose: () => void; onProblem: (words: string | null) => void }) {
  return (
    <Layer label={`Ask ${view.agent}`} onClose={onClose}>
      <SheetHeader onClose={onClose}>
        <h3 className="font-semibold">Ask {view.agent}</h3>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <p className="mb-3 text-ink-2">{view.agent} gets the request in a new thread, and its changes show in this design system as it works.</p>
        <AskForm view={view} base={base} words={start} onProblem={onProblem} />
      </div>
    </Layer>
  );
}
