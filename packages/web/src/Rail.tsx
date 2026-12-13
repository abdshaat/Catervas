import type { WorkspaceColour } from "@catervas/core";
import { newAgentChoices } from "./cloudWords";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronRight,
  Clock,
  FileText,
  GalleryVerticalEnd,
  Image as ImageIcon,
  FolderPlus,
  Home as HomeIcon,
  Inbox as InboxIcon,
  MessagesSquare,
  Mic,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Presentation,
  Search,
  LogOut,
  Settings as SettingsIcon,
  Sheet,
  Trash2,
  UserRound,
  Pin,
} from "lucide-react";
import { groupJobCount } from "./overview";
import { FirstStepsRow } from "./FirstUse";
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { AgentView, GroupBoard, GroupView, HarnessView, WorkspaceItemSummary } from "@catervas/daemon";
import {
  AgentContextMenu,
  AgentMenuButton,
  anchorBelow,
  FloatingMenu,
  MenuItem,
  MenuSeparator,
  useContextMenu,
  useDismiss,
} from "./Menu";
import { LOOSE_SPACE, store, useCatervas, type State } from "./store";
import { openPlace, PhonePlaces, placeOf, type Place } from "./Shell";
import { addAgentRefusal } from "./people";
import { WorkspaceDeleteQuestion } from "./WorkspaceDelete";
import { FOLDER_TONE, MAKE_TONE, WHITEBOARD_TONE } from "./itemIcon";
import { BoardSymbol, ScheduleSymbol } from "./placeSymbols";
import { SIGN_OUT_ADDRESS } from "./cloudWords";
import { Button, Cato, FIELD, Logo, ROW, rowTone, Seal, StatusDot, statusOf, ThemeChoiceControl } from "./ui";
import { HarnessLogo, ImportQuestion, WhereQuestion, type Where } from "./Welcome";
import { FolderTree, NameForm as RenameForm } from "./Folders";
import { PageTree, setPageOpen, SidebarHeading } from "./PageTree";
import { pageTrail } from "./pageTree";
import { changedPages, deletedRoots } from "./pageVersions";
import { CREATIVE_SIZES, foldersOf, itemsOf, MAKE_PLACEHOLDER, type Makeable } from "./workspaceItems";
import { setBoardsList, setFilesList, setPagesList, useBoardsList, useFilesList, usePagesList, type BoardsList, type PagesList } from "./placeLists";
import { usePins } from "./pins";
import { filesDashboard, pagesDashboard } from "./pagesDashboard";
import { WORKSPACE_DRAG_TYPE, dropChangesNothing, moveWorkspace, stepWorkspace, type DropPlace } from "./workspaceOrder";

/** "groups" is the page of one workspace; the code still calls workspaces groups. */
export type NavPage = "home" | "waiting" | "groups" | "library" | "discord" | "voice" | "settings";

/** Ctrl+K on Windows and Linux, ⌘K on a Mac. */
export const COMMAND_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

/** How many approvals and questions in a chat are waiting for the person, across all agents. */
export function waitingCount(agents: AgentView[]): number {
  return agents.reduce((total, agent) => total + agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0), 0);
}

/** The side list beside the dark rail: what the workspace on screen holds, its agents, pages and boards. */
export function Rail({
  agents,
  harnesses,
  selectedId,
  selectedGroupId,
  openBoardId = null,
  selectedItemId,
  onPick,
  page,
  onPage,
  onShowPage,
  onHide,
  containers,
  groups,
  space,
  waiting,
  className = "",
}: {
  /** The workspace on screen, or LOOSE_SPACE for the agents in no workspace. */
  space: string | null;
  /** How many questions wait in the workspace on screen. */
  waiting: number;
  containers: boolean;
  /** The workspaces (groups, in the code). */
  groups: GroupView[];
  /** Which page is open, and how to open another. */
  page: State["page"];
  onPage: (page: NavPage) => void;
  /** Brings the page forward on a phone, where the list covers it. */
  onShowPage?: () => void;
  /** Hides the sidebar on a wide screen. */
  onHide: () => void;
  agents: AgentView[];
  harnesses: HarnessView[];
  selectedId: string | null;
  /** The workspace whose page is open, if one is. */
  selectedGroupId: string | null;
  /** The workspace whiteboard that is open, if one is. */
  openBoardId?: string | null;
  /** The page or spreadsheet that is open, if one is. */
  selectedItemId: string | null;
  onPick: (agentId: string) => void;
  className?: string;
}) {
  const { offers, workspaceTab, itemPlace } = useCatervas();
  const [closed, setClosed] = useClosedWorkspaces();
  const inNone = agents.filter((agent) => !groups.some((group) => group.members.includes(agent.id)));
  // One workspace at a time (2026-11-22): the side list holds only the workspace on screen.
  const shownGroup = space !== null && space !== LOOSE_SPACE ? groups.find((group) => group.id === space) : undefined;
  const place = placeOf({ page, workspaceTab, itemPlace });
  const heading = place ? PLACE_HEADINGS[place] : "Home";
  // Pages, Sheets and slides, and Whiteboards each open a column of their own kind only (the owner's wish of 22
  // November; Sheets and slides since 25 November, so that an open spreadsheet is listed beside it).
  const hasItems = shownGroup !== undefined && itemsOf(shownGroup) !== null;
  const column =
    hasItems && place === "pages" ? "pages" : hasItems && place === "files" ? "files" : shownGroup && place === "whiteboards" ? "whiteboards" : null;
  return (
    <nav
      aria-label="Workspace"
      className={`h-full w-full shrink-0 flex-col border-r border-line bg-sidebar md:w-[264px] ${className}`}
    >
      <PhonePlaces space={space} waiting={waiting} onShown={onShowPage} />
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
        <h2 className="min-w-0 truncate font-display text-[18px] font-bold">{heading}</h2>
        <div className="flex items-center gap-1">
          {column === "pages" && shownGroup && (
            <Button variant="quiet" iconOnly title="New page" aria-label="New page" onClick={() => void store.createItem(shownGroup.id, "page", "Untitled")}>
              <Plus size={16} aria-hidden />
            </Button>
          )}
          {column === "files" && shownGroup && (
            <Button variant="quiet" iconOnly title="New spreadsheet" aria-label="New spreadsheet" onClick={() => void store.createItem(shownGroup.id, "spreadsheet", "Untitled spreadsheet")}>
              <Plus size={16} aria-hidden />
            </Button>
          )}
          {column === "whiteboards" && shownGroup && (
            <Button variant="quiet" iconOnly title="New whiteboard" aria-label="New whiteboard" onClick={() => void store.createBoard(shownGroup.id)}>
              <Plus size={16} aria-hidden />
            </Button>
          )}
          <Button
            variant="quiet"
            iconOnly
            className="max-md:hidden"
            title={`Hide this list (${COMMAND_KEY.replace("K", "\\")})`}
            aria-label="Hide this list"
            onClick={onHide}
          >
            <PanelLeftClose size={16} aria-hidden />
          </Button>
        </div>
      </div>
      <ul aria-label="Agents and pages" className="relative min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pt-1 pb-3">
        {shownGroup && column === "pages" && <PagesColumn group={shownGroup} selectedItemId={page === "item" ? selectedItemId : null} />}
        {shownGroup && column === "files" && <FilesColumn group={shownGroup} selectedItemId={page === "item" ? selectedItemId : null} />}
        {shownGroup && column === "whiteboards" && <WhiteboardsColumn group={shownGroup} openBoardId={openBoardId} />}
        {shownGroup && column === null && (
          <WorkspaceBranch
            key={shownGroup.id}
            group={shownGroup}
            members={agents.filter((agent) => shownGroup.members.includes(agent.id))}
            isClosed={closed.includes(shownGroup.id)}
            onToggle={(fold) => setClosed(fold ? [...closed, shownGroup.id] : closed.filter((id) => id !== shownGroup.id))}
            drop={null}
            dragging={false}
            onDragStart={() => undefined}
            onDragOver={() => undefined}
            onDrop={() => undefined}
            onDragEnd={() => undefined}
            onMove={(step) => {
              // Move up and Move down in the workspace's menu still set the order the switcher lists.
              const order = groups.map((group) => group.id);
              const next = stepWorkspace(order, shownGroup.id, step);
              return next === order ? undefined : () => void store.reorderGroups(next);
            }}
            open={page === "groups" && selectedGroupId === shownGroup.id}
            openBoardId={openBoardId}
            selectedAgentId={page === "agents" ? selectedId : null}
            selectedItemId={page === "item" ? selectedItemId : null}
            onPick={onPick}
            harnesses={harnesses}
            containers={containers}
          />
        )}
        {space === LOOSE_SPACE &&
          inNone.map((agent) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              indent={false}
              selected={page === "agents" && agent.id === selectedId}
              onPick={onPick}
            />
          ))}
        {!shownGroup && space !== LOOSE_SPACE && <li className="px-2 py-1 text-[12px] text-ink-3">Nothing here yet.</li>}
      </ul>
      <div className="space-y-0.5 border-t border-line p-2 empty:hidden">
        <FirstStepsRow className={`${ROW} ${rowTone(false)}`} onShown={onShowPage} />
        {offers.signOut && (
          // A plain link: the sign-in in front of the host ends the session at this address and shows its own page.
          <a href={SIGN_OUT_ADDRESS} className={`${ROW} ${rowTone(false)}`}>
            <LogOut size={16} aria-hidden />
            <span className="flex-1">Sign out</span>
          </a>
        )}
      </div>
    </nav>
  );
}

/** A list of the Pages or Whiteboards column, such as "All pages", with how many it holds. */
function ColumnListRow({ icon, label, count, open, onOpen }: { icon: React.ReactNode; label: string; count: number; open: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        onClick={onOpen}
        aria-current={open ? "page" : undefined}
        className={`flex h-8 pointer-coarse:h-11 w-full min-w-0 items-center gap-2 rounded-md pr-2 pl-2 text-left text-[13px] transition-colors ${rowTone(open)}`}
      >
        <span className="flex size-5 shrink-0 items-center justify-center text-ink-3">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="tabular text-[11px] text-ink-3">{count}</span>
      </button>
    </li>
  );
}

const PAGES_LISTS: { id: PagesList; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "All pages", icon: <FileText size={15} aria-hidden className={MAKE_TONE.page} /> },
  { id: "mine", label: "Mine", icon: <UserRound size={15} aria-hidden /> },
  { id: "pinned", label: "Pinned", icon: <Pin size={15} aria-hidden /> },
  { id: "recent", label: "Recent", icon: <Clock size={15} aria-hidden /> },
];

/**
 * The Pages column: only the workspace's pages. At the top the lists the Pages dashboard can show (all of them,
 * those you changed last, the pinned ones and those changed this week), then the tree of pages and the Deleted list.
 */
function PagesColumn({ group, selectedItemId }: { group: GroupView; selectedItemId: string | null }) {
  const { page, selectedGroupId, workspaceTab, agents, me } = useCatervas();
  const list = usePagesList();
  const pins = usePins(group.id);
  const items = itemsOf(group) ?? [];
  const onDashboard = page === "groups" && selectedGroupId === group.id && workspaceTab === "pages";
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  const now = Date.now();
  const counts = Object.fromEntries(
    PAGES_LISTS.map((each) => [each.id, pagesDashboard(items, { pins, agentNames, myPersonId: me?.personId ?? null, query: "", changedBy: "anyone", list: each.id, now }).all.length]),
  ) as Record<PagesList, number>;
  return (
    <>
      {PAGES_LISTS.map((each) => (
        <ColumnListRow
          key={each.id}
          icon={each.icon}
          label={each.label}
          count={counts[each.id]}
          open={onDashboard && list === each.id}
          onOpen={() => {
            setPagesList(each.id);
            store.showGroup(group.id, "pages");
          }}
        />
      ))}
      <li role="presentation" aria-hidden className="mx-2 my-2 border-t border-line" />
      {items.some((item) => item.kind === "page") ? (
        <>
          <PagesHeading items={items} />
          <PageTree groupId={group.id} items={items} selectedItemId={selectedItemId} />
        </>
      ) : (
        <li className="px-2 py-1 text-[12px] text-ink-3">No pages yet. Press + to write one.</li>
      )}
      {(items.some((item) => item.kind === "page") || (group.deletedPages ?? []).length > 0) && <DeletedRow group={group} />}
    </>
  );
}

const FILES_LISTS: { id: PagesList; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "All sheets and slides", icon: <Sheet size={15} aria-hidden className={MAKE_TONE.spreadsheet} /> },
  { id: "mine", label: "Mine", icon: <UserRound size={15} aria-hidden /> },
  { id: "pinned", label: "Pinned", icon: <Pin size={15} aria-hidden /> },
  { id: "recent", label: "Recent", icon: <Clock size={15} aria-hidden /> },
];

/**
 * The Sheets and slides column, laid out as the Pages column is: the lists its dashboard can show, then the folders
 * and the workspace's spreadsheets, slides and creatives. Pages have a column of their own, so a spreadsheet that is
 * open is found here and never among the pages.
 */
function FilesColumn({ group, selectedItemId }: { group: GroupView; selectedItemId: string | null }) {
  const { page, selectedGroupId, workspaceTab, agents, me } = useCatervas();
  const list = useFilesList();
  const pins = usePins(group.id);
  const items = itemsOf(group) ?? [];
  const files = items.filter((item) => item.kind !== "page");
  const folders = foldersOf(group);
  const onDashboard = page === "groups" && selectedGroupId === group.id && workspaceTab === "files";
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  const now = Date.now();
  const counts = Object.fromEntries(
    FILES_LISTS.map((each) => [
      each.id,
      filesDashboard(items, { pins, agentNames, myPersonId: me?.personId ?? null, folderPaths: new Map(), query: "", kind: "all", list: each.id, now }).all.length,
    ]),
  ) as Record<PagesList, number>;
  return (
    <>
      {FILES_LISTS.map((each) => (
        <ColumnListRow
          key={each.id}
          icon={each.icon}
          label={each.label}
          count={counts[each.id]}
          open={onDashboard && list === each.id}
          onOpen={() => {
            setFilesList(each.id);
            store.showGroup(group.id, "files");
          }}
        />
      ))}
      <li role="presentation" aria-hidden className="mx-2 my-2 border-t border-line" />
      {files.length === 0 && folders.length === 0 ? (
        <li className="px-2 py-1 text-[12px] text-ink-3">No spreadsheets, slides or creatives yet. Press + to make one.</li>
      ) : (
        <FolderTree groupId={group.id} folders={folders} items={files} selectedItemId={selectedItemId} />
      )}
    </>
  );
}

const BOARDS_LISTS: { id: BoardsList; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "All whiteboards", icon: <Presentation size={15} aria-hidden className={WHITEBOARD_TONE} /> },
  { id: "pinned", label: "Pinned", icon: <Pin size={15} aria-hidden /> },
];

/** The Whiteboards column: only the workspace's whiteboards, with the lists the dashboard can show at the top. */
function WhiteboardsColumn({ group, openBoardId }: { group: GroupView; openBoardId: string | null }) {
  const { page, selectedGroupId, workspaceTab } = useCatervas();
  const list = useBoardsList();
  const pins = usePins(group.id);
  const onDashboard = page === "groups" && selectedGroupId === group.id && workspaceTab === "whiteboards";
  const pinned = group.boards.filter((board) => pins.some((pin) => pin.kind === "item" && pin.id === board.id));
  const counts: Record<BoardsList, number> = { all: group.boards.length, pinned: pinned.length };
  return (
    <>
      {BOARDS_LISTS.map((each) => (
        <ColumnListRow
          key={each.id}
          icon={each.icon}
          label={each.label}
          count={counts[each.id]}
          open={onDashboard && list === each.id}
          onOpen={() => {
            setBoardsList(each.id);
            store.showGroup(group.id, "whiteboards");
          }}
        />
      ))}
      <li role="presentation" aria-hidden className="mx-2 my-2 border-t border-line" />
      {group.boards.length === 0 ? (
        <li className="px-2 py-1 text-[12px] text-ink-3">No whiteboards yet. Press + to start one.</li>
      ) : (
        <>
          <SidebarHeading>Whiteboards</SidebarHeading>
          {[...group.boards]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((board) => (
              <BoardRow key={board.id} board={board} open={board.id === openBoardId} />
            ))}
        </>
      )}
    </>
  );
}

/** The heading of the side list for each place of the rail. */
const PLACE_HEADINGS: Record<Place, string> = {
  home: "Home",
  waiting: "Waiting on you",
  agents: "Agents",
  pages: "Pages",
  files: "Sheets and slides",
  board: "Board",
  email: "Email",
  jobs: "Schedule",
  whiteboards: "Whiteboards",
  visibility: "Visibility",
  "design-system": "Design System",
  library: "Library",
  voice: "Voice",
  settings: "Settings",
};

const CLOSED_KEY = "catervas.sidebar.closed";

/** Which workspaces are folded in the sidebar, remembered in this browser. */
function useClosedWorkspaces(): [string[], (ids: string[]) => void] {
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as unknown;
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  return [
    closed,
    (ids) => {
      setClosed(ids);
      try {
        localStorage.setItem(CLOSED_KEY, JSON.stringify(ids));
      } catch {
        // The choice still holds for this visit.
      }
    },
  ];
}

/**
 * A workspace's mark: its logo, or its first letter in white on a tile of the workspace's colour. The same colour is
 * on the tufts of its agents' Cato, so that a person sees at a glance which project something belongs to. The name is
 * always beside the mark, so the colour never carries the meaning alone. A mark with no colour, such as for a
 * workspace the dashboard has not heard of yet, is a grey tile.
 */
export function WorkspaceMark({
  name,
  logo,
  colour,
  size = 20,
}: {
  name: string;
  logo: string | null;
  colour?: WorkspaceColour;
  size?: number;
}) {
  // A workspace with a logo shows it; one without shows its first letter.
  if (logo) {
    return (
      <img
        aria-hidden
        alt=""
        src={logo}
        draggable={false}
        className="inline-block shrink-0 rounded-[5px] object-contain"
        style={{ width: size, height: size }}
      />
    );
  }
  if (colour) {
    return (
      <span
        aria-hidden
        data-workspace-colour={colour}
        className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold text-white"
        style={{ width: size, height: size, fontSize: size * 0.5, background: `var(--color-ws-${colour})` }}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[5px] border border-line-mid bg-active font-semibold text-ink-2"
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** One agent in the sidebar: its seal, its name, a "⋯" on hover, and its status mark. */
function AgentRow({
  agent,
  indent,
  selected,
  onPick,
}: {
  agent: AgentView;
  indent: boolean;
  selected: boolean;
  onPick: (agentId: string) => void;
}) {
  const status = statusOf(agent);
  const context = useContextMenu();
  return (
    <li>
      <div
        onContextMenu={context.onContextMenu}
        className={`group/row flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1.5 transition-colors ${indent ? "pl-7" : "pl-1"} ${rowTone(selected)}`}
      >
        <button
          onClick={() => onPick(agent.id)}
          aria-current={selected ? "page" : undefined}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-2 pl-1 text-left text-[13px]"
        >
          <Seal agent={agent} size={indent ? 20 : 22} />
          <span className="min-w-0 flex-1 truncate">{agent.name}</span>
        </button>
        <span className="fade-in hidden group-focus-within/row:flex group-hover/row:flex [@media(hover:none)]:flex">
          <AgentMenuButton agent={agent} />
        </span>
        <span title={status.label} className="ml-1 flex">
          <StatusDot status={status} />
          <span className="sr-only">{status.label}</span>
        </span>
      </div>
      {context.at && <AgentContextMenu agent={agent} at={context.at} onClose={context.close} />}
    </li>
  );
}

/** A workspace in the sidebar tree, with its agents, pages and folders beneath it. */
function WorkspaceBranch({
  group,
  members,
  isClosed,
  onToggle,
  drop,
  dragging,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
  open,
  openBoardId,
  selectedAgentId,
  selectedItemId,
  onPick,
  harnesses,
  containers,
}: {
  group: GroupView;
  members: AgentView[];
  isClosed: boolean;
  onToggle: (fold: boolean) => void;
  /** Where a workspace being dragged would land against this one, if over it. */
  drop: DropPlace | null;
  /** Whether this is the workspace being dragged. */
  dragging: boolean;
  onDragStart: () => void;
  onDragOver: (place: DropPlace) => void;
  onDrop: (moved: string, place: DropPlace) => void;
  onDragEnd: () => void;
  /** What Move up or Move down does, or nothing at that end of the list. */
  onMove: (step: -1 | 1) => (() => void) | undefined;
  open: boolean;
  /** The workspace whiteboard that is the open page, if one is. */
  openBoardId: string | null;
  selectedAgentId: string | null;
  selectedItemId: string | null;
  onPick: (agentId: string) => void;
  harnesses: HarnessView[];
  containers: boolean;
}) {
  const items = itemsOf(group);
  const folders = foldersOf(group);
  const context = useContextMenu(240);
  // A question inside a folded workspace still shows on the workspace's own row.
  const waiting = members.filter((agent) => agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0) > 0).length;
  const empty = members.length === 0 && (items === null || items.length === 0) && folders.length === 0;
  // Above or below the middle of the row decides which side the dragged workspace lands on.
  const placeOf = (event: DragEvent<HTMLDivElement>): DropPlace => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2 ? "before" : "after";
  };
  const carriesWorkspace = (event: DragEvent) => event.dataTransfer.types.includes(WORKSPACE_DRAG_TYPE);
  return (
    <li className={dragging ? "opacity-50" : undefined}>
      <div
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(WORKSPACE_DRAG_TYPE, group.id);
          event.dataTransfer.effectAllowed = "move";
          onDragStart();
        }}
        onDragOver={(event) => {
          if (!carriesWorkspace(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          onDragOver(placeOf(event));
        }}
        onDrop={(event) => {
          if (!carriesWorkspace(event)) return;
          event.preventDefault();
          onDrop(event.dataTransfer.getData(WORKSPACE_DRAG_TYPE), placeOf(event));
        }}
        onDragEnd={onDragEnd}
        onContextMenu={context.onContextMenu}
        className={`group/ws relative flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1 transition-colors ${rowTone(open)}`}
      >
        {drop && (
          // The line that shows where the dragged workspace will land.
          <span
            aria-hidden
            className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary ${drop === "before" ? "-top-[2px]" : "-bottom-[2px]"}`}
          />
        )}
        <button
          aria-expanded={!isClosed}
          aria-label={`${isClosed ? "Show" : "Hide"} what is in ${group.name}`}
          title={isClosed ? "Show what is in it" : "Hide what is in it"}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-3 hover:text-ink pointer-coarse:size-11"
          onClick={() => onToggle(!isClosed)}
        >
          <ChevronRight size={14} aria-hidden className={`transition-transform duration-150 ${isClosed ? "" : "rotate-90"}`} />
        </button>
        <button
          onClick={() => store.showGroup(group.id)}
          aria-current={open ? "page" : undefined}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-2 text-left text-[13px]"
        >
          <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} />
          <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
          {isClosed && waiting > 0 ? (
            // Stays visible while the row is pointed at or focused, beside its buttons.
            <span className="badge-in flex items-center gap-1 text-[11px] font-medium text-wait" title={`${waiting} waiting for you`}>
              <Clock size={13} aria-hidden />
              {waiting > 1 && <span className="tabular">{waiting}</span>}
              <span className="sr-only">{waiting} waiting for you</span>
            </span>
          ) : null}
        </button>
        <span className={`fade-in ${open ? "flex" : "hidden"} items-center group-focus-within/ws:flex group-hover/ws:flex [@media(hover:none)]:flex`}>
          <WorkspaceMenu
            group={group}
            memberCount={members.length}
            contextAt={context.at}
            onContextClose={context.close}
            moveUp={onMove(-1)}
            moveDown={onMove(1)}
          />
          <NewAgent
            variant="row"
            group={group}
            harnesses={harnesses}
            containers={containers}
          />
        </span>
      </div>
      {!isClosed && (
        <ul className="unfold space-y-0.5 pt-0.5">
          <KanbanRow groupId={group.id} />
          <JobsRow groupId={group.id} />
          {members.length > 0 && <SidebarHeading>Agents</SidebarHeading>}
          {members.map((agent) => (
            <AgentRow key={agent.id} agent={agent} indent selected={agent.id === selectedAgentId} onPick={onPick} />
          ))}
          {/* Each kind has a list of its own, so that it is easy to find (the owner's wish of 22 November): pages, then
              whiteboards, then slides, sheets and creatives, which are the only things folders hold. */}
          {!empty && (items ?? []).some((item) => item.kind === "page") && (
            <>
              <PagesHeading items={items ?? []} />
              <PageTree groupId={group.id} items={items ?? []} selectedItemId={selectedItemId} />
            </>
          )}
          {/* The Deleted list, under the pages, once the workspace has pages or deleted ones. */}
          {((items ?? []).some((item) => item.kind === "page") || (group.deletedPages ?? []).length > 0) && <DeletedRow group={group} />}
          {group.boards.length > 0 && <SidebarHeading>Whiteboards</SidebarHeading>}
          {group.boards.map((board) => (
            <BoardRow key={board.id} board={board} open={board.id === openBoardId} />
          ))}
          {(folders.length > 0 || (items ?? []).some((item) => item.kind !== "page")) && (
            <>
              <SidebarHeading>{SLIDES_SHEETS_CREATIVES}</SidebarHeading>
              {/* Folders first, each folding open to what it holds, then what sits at the top. */}
              <FolderTree
                groupId={group.id}
                folders={folders}
                items={(items ?? []).filter((item) => item.kind !== "page")}
                selectedItemId={selectedItemId}
              />
            </>
          )}
          {empty && <li className="py-1 pl-8 text-[12px] text-ink-3">Empty</li>}
        </ul>
      )}
    </li>
  );
}

/** The heading over a workspace's spreadsheets, slides and creatives, and the folders that hold them. */
export const SLIDES_SHEETS_CREATIVES = "Sheets and slides";

/**
 * The heading over a workspace's pages. When pages changed since the owner last looked, it says how many, such as
 * "3 changed"; pressing it unfolds the tree to show each of them.
 */
function PagesHeading({ items }: { items: WorkspaceItemSummary[] }) {
  const changed = changedPages(items);
  if (changed.length === 0) return <SidebarHeading>Pages</SidebarHeading>;
  return (
    <li role="presentation" className="flex items-center gap-2 pt-2.5 pb-0.5 pl-8 pr-1.5 text-[12px] font-medium text-ink-3">
      <span>Pages</span>
      <button
        type="button"
        title="Show each page that changed"
        aria-label={`${changed.length} ${changed.length === 1 ? "page" : "pages"} changed since you last looked. Show them.`}
        onClick={() => {
          for (const page of changed) for (const parent of pageTrail(items, page.id)) setPageOpen(parent.id, true);
        }}
        className="flex items-center gap-1.5 rounded-md px-1 text-changed hover:bg-hover pointer-coarse:min-h-11"
      >
        <span aria-hidden className="size-1.5 rounded-full bg-changed" />
        {changed.length} changed
      </button>
    </li>
  );
}

/** The workspace's Deleted list, under its pages. A dot says that someone else deleted a page since the owner last looked. */
function DeletedRow({ group }: { group: GroupView }) {
  const { page, selectedGroupId } = useCatervas();
  const open = page === "deleted" && selectedGroupId === group.id;
  const { rows, anyNew } = deletedRoots(group.deletedPages ?? []);
  return (
    <li>
      <button
        onClick={() => store.showDeleted(group.id)}
        aria-current={open ? "page" : undefined}
        aria-label={anyNew ? "Deleted, pages deleted since you last looked" : "Deleted"}
        className={`mt-1 flex h-8 pointer-coarse:h-11 w-full min-w-0 items-center gap-2 rounded-md pl-8 pr-1.5 text-left text-[13px] transition-colors ${rowTone(open)}`}
      >
        <Trash2 size={15} aria-hidden className="shrink-0 text-ink-3" />
        <span className={`min-w-0 flex-1 truncate ${anyNew ? "font-semibold text-ink" : ""}`}>Deleted</span>
        {rows.length > 0 && <span className="tabular text-[11px] text-ink-3">{rows.length}</span>}
        {anyNew && <span aria-hidden className="size-2 shrink-0 rounded-full bg-changed" />}
      </button>
    </li>
  );
}

/** The workspace's board of cards, at the top of what the workspace holds. It opens the workspace page on its Board tab. */
function KanbanRow({ groupId }: { groupId: string }) {
  const { page, selectedGroupId, workspaceTab } = useCatervas();
  const open = page === "groups" && selectedGroupId === groupId && workspaceTab === "board";
  return (
    <li>
      <button
        onClick={() => store.showGroup(groupId, "board")}
        aria-current={open ? "page" : undefined}
        className={`flex h-8 pointer-coarse:h-11 w-full min-w-0 items-center gap-2 rounded-md pl-8 text-left text-[13px] transition-colors ${rowTone(open)}`}
      >
        <BoardSymbol size={15} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Board</span>
      </button>
    </li>
  );
}

/** The workspace's jobs, under Board, with how many there are. It opens the workspace page on its Jobs tab. */
function JobsRow({ groupId }: { groupId: string }) {
  const { page, selectedGroupId, workspaceTab, jobStatuses, offers } = useCatervas();
  const open = page === "groups" && selectedGroupId === groupId && workspaceTab === "jobs";
  const count = groupJobCount(jobStatuses, groupId);
  if (!offers.jobs) return null;
  return (
    <li>
      <button
        onClick={() => store.showGroup(groupId, "jobs")}
        aria-current={open ? "page" : undefined}
        className={`flex h-8 pointer-coarse:h-11 w-full min-w-0 items-center gap-2 rounded-md pl-8 text-left text-[13px] transition-colors ${rowTone(open)}`}
      >
        <ScheduleSymbol size={15} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Schedule</span>
        {count > 0 && <span className="tabular pr-2 text-[12px] text-ink-3">{count}</span>}
      </button>
    </li>
  );
}

/** One of a workspace's whiteboards in the sidebar, with its own menu. */
function BoardRow({ board, open }: { board: GroupBoard; open: boolean }) {
  const context = useContextMenu(240);
  return (
    <li>
      <div
        onContextMenu={context.onContextMenu}
        className={`group/board flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1 transition-colors ${rowTone(open)}`}
      >
        <button
          onClick={() => store.showBoard(board.id)}
          aria-current={open ? "page" : undefined}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-2 pl-8 text-left text-[13px]"
        >
          <Presentation size={15} aria-hidden className={`shrink-0 ${WHITEBOARD_TONE}`} />
          <span className="min-w-0 flex-1 truncate">{board.name}</span>
        </button>
        <span className={`fade-in ${open ? "flex" : "hidden"} items-center group-focus-within/board:flex group-hover/board:flex [@media(hover:none)]:flex`}>
          <BoardMenu board={board} contextAt={context.at} onContextClose={context.close} />
        </span>
      </div>
    </li>
  );
}

/** The menu of one of a workspace's whiteboards: rename it, or delete it for good. */
export function BoardMenu({
  board,
  contextAt = null,
  onContextClose,
  size = "row",
}: {
  board: GroupBoard;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  size?: "row" | "header";
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "delete">("menu");
  const [name, setName] = useState(board.name);
  const opener = useRef<HTMLButtonElement>(null);
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (contextAt) setName(board.name);
  }, [contextAt, board.name]);
  const workflows = board.workflows;
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for the ${board.name} whiteboard`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11 pointer-coarse:size-11" : "size-6 max-sm:size-9 pointer-coarse:size-11"
        }`}
        onClick={() => {
          if (where) return close(false);
          setName(board.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for the ${board.name} whiteboard`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                Delete…
              </MenuItem>
            </>
          )}
          {mode === "rename" && (
            <RenameForm
              id={`rename-${board.id}`}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== "" && name.trim() !== board.name) void store.renameBoard(board.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              <p>
                Delete {board.name}? Everything drawn on it goes for good
                {workflows > 0 ? `, including ${workflows === 1 ? "its workflow" : `its ${workflows} workflows`}` : ""}.
              </p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => close(true)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  onClick={() => {
                    close(false);
                    void store.deleteBoard(board.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * The "⋯" on a workspace's row, also opened by right-clicking the row: open
 * it, rename it, or delete it once it is empty.
 */
export function WorkspaceMenu({
  group,
  memberCount,
  contextAt = null,
  onContextClose,
  size = "row",
  moveUp,
  moveDown,
}: {
  group: GroupView;
  memberCount: number;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  size?: "row" | "header";
  /** Moves the workspace one place up in the sidebar; missing at the top, or outside the sidebar. */
  moveUp?: () => void;
  /** Moves the workspace one place down in the sidebar; missing at the bottom, or outside the sidebar. */
  moveDown?: () => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "delete">("menu");
  const [name, setName] = useState(group.name);
  const opener = useRef<HTMLButtonElement>(null);
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (contextAt) setName(group.name);
  }, [contextAt, group.name]);
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${group.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11 pointer-coarse:size-11" : "size-6 max-sm:size-9 pointer-coarse:size-11"
        }`}
        onClick={() => {
          if (where) return close(false);
          setName(group.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for ${group.name}`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<ArrowUpRight size={14} />} onSelect={() => { close(false); store.showGroup(group.id); }}>
                Open
              </MenuItem>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              <MenuItem icon={<SettingsIcon size={14} />} onSelect={() => { close(false); store.showGroup(group.id, "settings"); }}>
                Settings
              </MenuItem>
              <MenuItem
                icon={<Presentation size={14} className={WHITEBOARD_TONE} />}
                onSelect={() => {
                  close(false);
                  void store.createBoard(group.id);
                }}
              >
                New whiteboard
              </MenuItem>
              {(moveUp || moveDown) && <MenuSeparator />}
              {moveUp && (
                <MenuItem icon={<ArrowUp size={14} />} onSelect={() => { close(true); moveUp(); }}>
                  Move up
                </MenuItem>
              )}
              {moveDown && (
                <MenuItem icon={<ArrowDown size={14} />} onSelect={() => { close(true); moveDown(); }}>
                  Move down
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                Delete…
              </MenuItem>
            </>
          )}
          {mode === "rename" && (
            <RenameForm
              id={`rename-${group.id}`}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== "" && name.trim() !== group.name) void store.renameGroup(group.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              {memberCount > 0 ? (
                <>
                  <p>
                    {group.name} still has {memberCount === 1 ? "an agent" : `${memberCount} agents`}. Delete{" "}
                    {memberCount === 1 ? "it" : "them"} first.
                  </p>
                  <div className="flex justify-end">
                    <Button variant="quiet" dense onClick={() => close(true)}>
                      Close
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <WorkspaceDeleteQuestion group={group} dense onCancel={() => close(true)} onDelete={() => close(false)} />
                </>
              )}
            </div>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * The way to start an agent. A popover attached to its button: it closes on
 * Escape or a click outside, and gives focus back to the button.
 */
const CHOICE =
  "flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left text-[13px] transition-colors hover:bg-hover";

/** The width of a workspace's New agent menu, w-72, in pixels. */
const GROUP_MENU_WIDTH = 288;

/** Whether a menu opened from a button's left edge would run past the window's right edge, so it opens from its right edge instead. */
export function opensToLeft(button: { left: number; right: number } | null, windowWidth: number): boolean {
  if (!button) return false;
  return button.left + GROUP_MENU_WIDTH > windowWidth - 8 && button.right - GROUP_MENU_WIDTH >= 8;
}

export function NewAgent({
  harnesses,
  containers,
  variant,
  groups = [],
  group,
}: {
  harnesses: HarnessView[];
  containers: boolean;
  /**
   * "button" is the main button on Home; "group" is the button on a workspace's
   * page and "row" the small "+" on a workspace's row in the sidebar, both of
   * which make the agent in that workspace. The sidebar's heading had a "+" of
   * its own until 2026-11-26; it opened nothing, and the owner had it removed.
   */
  variant: "button" | "group" | "row";
  /** The groups a new agent can be made in. */
  groups?: GroupView[];
  /** With variant "group": the group the new agent is made in. */
  group?: GroupView;
}) {
  const [open, setOpen] = useState(false);
  const { offers, people, agents } = useCatervas();
  // A workspace's "+" first asks what to make once Catervas keeps pages and spreadsheets.
  const offersItems = variant === "row" && group !== undefined && itemsOf(group) !== null;
  const firstStep = offersItems ? "choose" : "agent";
  const [making, setMaking] = useState<"choose" | "agent" | "folder" | Makeable>(firstStep);
  const [creativeSize, setCreativeSize] = useState("square");
  const [workspaceName, setWorkspaceName] = useState("");
  const [fixedAt, setFixedAt] = useState({ top: 0, left: 0 });
  // An agent's group is chosen here, when it is made, and at no later time.
  const [chosenGroup, setChosenGroup] = useState("");
  const choices = newAgentChoices(offers);
  // Where every agent must be in a workspace, the first one is chosen until the person picks another.
  const groupId =
    group?.id ?? (groups.some((each) => each.id === chosenGroup) ? chosenGroup : choices.noWorkspace ? null : (groups[0]?.id ?? null));
  // Only an Owner makes agents in a workspace of several people; anyone else is told so before choosing a program.
  const chosen = group ?? groups.find((each) => each.id === groupId);
  const refusedHere = chosen ? addAgentRefusal(people[chosen.id], chosen.name) : null;
  const [asking, setAsking] = useState<HarnessView | null>(null);
  const usable = harnesses.filter((harness) => harness.installed && harness.supported);
  const [where, setWhere] = useState<Where | null>(null);
  /** Whether the agent being made only runs jobs. */
  const [jobsOnly, setJobsOnly] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Whether a workspace's menu opens towards the left of its button, because there is no room on the right. */
  const [toLeft, setToLeft] = useState(false);

  const close = (refocus: boolean) => {
    setOpen(false);
    setAsking(null);
    setWhere(null);
    setJobsOnly(false);
    setMaking(firstStep);
    setWorkspaceName("");
    if (refocus) opener.current?.focus();
  };
  const create = (harnessId: string, place: Where, importContext: boolean) => {
    close(false);
    void store.createAgent(harnessId, place, importContext, groupId, undefined, jobsOnly);
  };

  useDismiss(open, close, [menu, opener]);

  // Put the keyboard inside the list of choices as soon as it opens.
  useEffect(() => {
    if (open && !asking) menu.current?.querySelector<HTMLElement>("input, button, select, label")?.focus();
  }, [open, asking, making]);

  const toggle = () => {
    if (open) return close(false);
    // The row's menu is placed against the window, so the sidebar's scrolling cannot cut it off.
    if (variant === "row") setFixedAt(anchorBelow(opener.current, 320));
    // A workspace's menu opens from its button's left edge, unless that would run past the window's right edge, as
    // it did from the button at the top right of a workspace's Home: the page became wider than its area and
    // scrolled sideways when the "Where should this agent run?" question opened, which closed the menu (27 November
    // 2026). It then opens from the button's right edge instead.
    if (variant === "group") setToLeft(opensToLeft(opener.current?.getBoundingClientRect() ?? null, window.innerWidth));
    setOpen(true);
  };
  const place =
    variant === "button"
      ? "absolute right-0 top-full mt-1 w-72"
      : variant === "group"
        ? `absolute ${toLeft ? "right-0" : "left-0"} top-full mt-1 w-72`
        : "fixed z-30 w-80 max-w-[calc(100vw-1rem)]";
  // Where agents are not offered, the buttons that only make an agent are not shown.
  if (!offers.agents && (variant === "group" || variant === "button")) return null;
  if (!offers.agents && variant === "row" && !offersItems) return null;
  return (
    <div className={variant === "row" ? "inline-flex" : "relative inline-block"}>
      {variant === "row" ? (
        <button
          ref={opener}
          title={offersItems ? `Add to ${group?.name}` : `New agent in ${group?.name ?? "this workspace"}`}
          aria-label={offersItems ? `Add to ${group?.name}` : `New agent in ${group?.name ?? "this workspace"}`}
          aria-expanded={open}
          aria-haspopup="menu"
          className="flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink max-sm:size-9 pointer-coarse:size-11"
          onClick={toggle}
        >
          <Plus size={15} aria-hidden />
        </button>
      ) : variant === "group" ? (
        <Button
          ref={opener}
          icon={<Plus size={14} aria-hidden />}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggle}
        >
          New agent
        </Button>
      ) : (
        <Button
          ref={opener}
          variant="primary"
          icon={<Plus size={14} aria-hidden />}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggle}
        >
          New agent
        </Button>
      )}
      {open && (
        <div ref={menu} className={`pop z-20 ${place}`} style={variant === "row" ? fixedAt : undefined}>
          {making === "choose" && offersItems ? (
            <div className="p-1" role="menu">
              {offers.agents && <button role="menuitem" className={CHOICE} onClick={() => setMaking("agent")}>
                <Cato program="brand" size={16} className="mt-0.5 shrink-0" />
                <span>
                  <span className="block font-medium">New agent</span>
                </span>
              </button>}
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("page")}>
                <FileText size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.page}`} />
                <span className="font-medium">New page</span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("spreadsheet")}>
                <Sheet size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.spreadsheet}`} />
                <span className="font-medium">New spreadsheet</span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("slides")}>
                <GalleryVerticalEnd size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.slides}`} />
                <span className="font-medium">New slides</span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("creative")}>
                <ImageIcon size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.creative}`} />
                <span>
                  <span className="block font-medium">New creative</span>
                  <span className="block text-[12px] text-ink-3">An advert or a social post.</span>
                </span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("folder")}>
                <FolderPlus size={16} aria-hidden className={`mt-0.5 ${FOLDER_TONE}`} />
                <span className="font-medium">New folder</span>
              </button>
            </div>
          ) : (making === "page" || making === "spreadsheet" || making === "slides" || making === "creative" || making === "folder") && group ? (
            <form
              className="pop-in space-y-2 px-4 py-3"
              onSubmit={async (event) => {
                event.preventDefault();
                if (workspaceName.trim() === "") return;
                const made =
                  making === "folder"
                    ? (await store.createFolder(group.id, workspaceName.trim())) !== null
                    : await store.createItem(group.id, making, workspaceName.trim(), null, creativeSize);
                if (made) close(false);
              }}
            >
              <label htmlFor="new-item-name" className="block text-[13px] font-medium">
                Name the {making}
              </label>
              <input
                id="new-item-name"
                value={workspaceName}
                maxLength={120}
                autoComplete="off"
                placeholder={MAKE_PLACEHOLDER[making]}
                className={FIELD}
                onChange={(event) => setWorkspaceName(event.target.value)}
              />
              {making === "creative" && (
                <>
                  <label htmlFor="new-item-size" className="block text-[13px] font-medium">
                    Its size
                  </label>
                  <select id="new-item-size" className={FIELD} value={creativeSize} onChange={(event) => setCreativeSize(event.target.value)}>
                    {CREATIVE_SIZES.map((size) => (
                      <option key={size.id} value={size.id}>
                        {size.label}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => setMaking("choose")}>
                  Back
                </Button>
                <Button type="submit" variant="primary" dense disabled={workspaceName.trim() === ""}>
                  Make {making}
                </Button>
              </div>
            </form>
          ) : asking ? (
            <div>
              {where === null ? (
                <WhereQuestion
                  harness={asking}
                  containers={containers}
                  onCancel={() => setAsking(null)}
                  onAnswer={(choice) =>
                    asking.context.length > 0 ? setWhere(choice) : create(asking.id, choice, false)
                  }
                />
              ) : (
                <ImportQuestion
                  harness={asking}
                  onCancel={() => setWhere(null)}
                  onAnswer={(yes) => create(asking.id, where, yes)}
                />
              )}
            </div>
          ) : (
            <div className="p-1">
              {refusedHere && <p className="px-3 py-2 text-[13px] text-ink-2">{refusedHere}</p>}
              {!refusedHere && usable.length === 0 && (
                <p className="px-3 py-2 text-[13px] text-ink-2">
                  No agent program that Catervas can run was found on this machine. Install Claude Code, Codex
                  or Hermes, then try again.
                </p>
              )}
              {!refusedHere && usable.length > 0 && (
                <p className="px-3 pt-1.5 pb-1 text-[12px] text-ink-3">Choose an agent program</p>
              )}
              {!refusedHere && usable.map((harness) => (
                <button
                  key={harness.id}
                  className="flex h-8 pointer-coarse:h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors hover:bg-hover"
                  onClick={() => (choices.askWhere ? setAsking(harness) : create(harness.id, "docker", false))}
                >
                  <HarnessLogo harness={harness} size={22} />
                  <span className="font-medium">{harness.name}</span>
                </button>
              ))}
              {!refusedHere && usable.length > 0 && (
                <label className="mx-1 my-1 flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-[12px] text-ink-2 hover:bg-hover">
                  <input type="checkbox" className="mt-0.5" checked={jobsOnly} onChange={(event) => setJobsOnly(event.target.checked)} />
                  <span>
                    <span className="font-medium text-ink">Runs jobs only</span>
                    <span className="block">No chat of its own. It starts for a run of its jobs and stops when the run ends.</span>
                  </span>
                </label>
              )}
              {!group && groups.length > 0 && (
                <div className="my-1 border-y border-line px-3 py-2">
                  <label htmlFor={`new-agent-group-${variant}`} className="block text-[12px] text-ink-2">
                    Workspace
                  </label>
                  <select
                    id={`new-agent-group-${variant}`}
                    value={groupId ?? ""}
                    className={`${FIELD} mt-1 w-full`}
                    onChange={(event) => setChosenGroup(event.target.value)}
                  >
                    {choices.noWorkspace && <option value="">None</option>}
                    {groups.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[12px] text-ink-3">This cannot be changed after the agent is made.</p>
                </div>
              )}
              {group && !refusedHere && (
                <p className="px-3 pt-2 pb-1 text-[12px] text-ink-3">
                  It stays in “{group.name}”.
                </p>
              )}
              {!group && choices.fromFile && (
              <label className="flex w-full cursor-pointer rounded-md px-3 py-2 text-[13px] text-ink-2 hover:bg-hover hover:text-ink focus-within:bg-hover">
                <span>
                  From a saved file…
                  <span className="block text-[12px] text-ink-3">
                    Only open a file you trust: it can make the agent run programs.
                  </span>
                </span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    close(false);
                    if (file) void store.importAgent(file);
                  }}
                />
              </label>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
