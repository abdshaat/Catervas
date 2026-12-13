import { NewWorkspaceCard } from "./NewWorkspaceCard";
import {
  Check,
  ChevronDown,
  Mic,
  ArrowDown,
  ArrowUp,
  GripVertical,
  PanelLeftOpen,
  Plus,
  Search,
  Settings as SettingsIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { HostOffers } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ComingSoonTag, NewTag } from "./comingSoon";
import { FloatingMenu, MENU_ITEM, MenuItem, MenuSeparator, anchorBelow, useContextMenu } from "./Menu";
import { AppsSymbol, BoardSymbol, CalendarSymbol, EmailSymbol, HomeSymbol, LibrarySymbol, PagesSymbol, ScheduleSymbol, SheetsAndSlidesSymbol, WaitingSymbol, WhiteboardsSymbol, DesignSystemSymbol } from "./placeSymbols";
import { RAIL_APPS, movePlace, useNewPlaces, useRailLayout, type RailApp, type RailLayout } from "./railApps";
import { COMMAND_KEY, WorkspaceMark } from "./Rail";
import { LOOSE_SPACE, store, useCatervas } from "./store";
import { agentsOn, looseAgents, placeOf, type Place } from "./space";
export { agentsOn, looseAgents, placeOf, spaceOn, type Place } from "./space";
import { Button, LogoMark, Seal } from "./ui";
import { PersonMark } from "./PersonMark";
import { mayMakeWorkspaces } from "./people";

/** How many questions wait for the person among these agents. */
function asking(agents: AgentView[]): number {
  return agents.reduce((total, agent) => total + agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0), 0);
}

/** Open a place of the rail in the workspace on screen. */
export function openPlace(place: Place, space: string | null): void {
  const { agents, groups } = store.snapshot();
  const group = space && space !== LOOSE_SPACE ? groups.find((each) => each.id === space) : undefined;
  switch (place) {
    case "home":
      if (group) store.showGroup(group.id, "overview");
      else store.showPage("home");
      return;
    case "waiting":
      store.showPage("waiting");
      return;
    case "agents": {
      // The list of the workspace's agents, each with its ecosystems; an agent opens from there or the sidebar.
      if (agentsOn(space, agents, groups).length > 0) store.showAgentsList();
      else if (group) store.showGroup(group.id, "overview");
      else store.showPage("home");
      return;
    }
    case "pages":
      // The Pages dashboard of the workspace: every page, with the pinned and recent ones first.
      if (group) store.showGroup(group.id, "pages");
      return;
    case "files":
      // Every spreadsheet, slides and creative of the workspace, with the folders that hold them.
      if (group) store.showGroup(group.id, "files");
      return;
    case "board":
      if (group) store.showGroup(group.id, "board");
      return;
    case "email":
      // The workspace's Outlook mailbox, which an Owner connects and the workspace's agents use as an Owner allows.
      if (group) store.showGroup(group.id, "email");
      return;
    case "jobs":
      if (group) store.showGroup(group.id, "jobs");
      return;
    case "whiteboards":
      // The Whiteboards dashboard of the workspace: every whiteboard as a card with a picture of what is on it.
      if (group) store.showGroup(group.id, "whiteboards");
      return;
    case "design-system":
      // The Design System: the look and the voice of the workspace's project.
      if (group) store.showGroup(group.id, "design-system");
      return;
    case "library":
    case "voice":
    case "settings":
      store.showPage(place);
      return;
  }
}

type RailEntry = { place: Place; label: string; icon: ReactNode; workspaceOnly?: boolean };

const PLACES: RailEntry[] = [
  { place: "home", label: "Home", icon: <HomeSymbol size={20} /> },
  { place: "waiting", label: "Waiting on you", icon: <WaitingSymbol size={20} /> },
  { place: "pages", label: "Pages", icon: <PagesSymbol size={20} />, workspaceOnly: true },
  { place: "files", label: "Sheets and slides", icon: <SheetsAndSlidesSymbol size={20} />, workspaceOnly: true },
  { place: "board", label: "Board", icon: <BoardSymbol size={20} />, workspaceOnly: true },
  { place: "email", label: "Email", icon: <EmailSymbol size={20} />, workspaceOnly: true },
  { place: "jobs", label: "Schedule", icon: <ScheduleSymbol size={20} />, workspaceOnly: true },
  { place: "whiteboards", label: "Whiteboards", icon: <WhiteboardsSymbol size={20} />, workspaceOnly: true },
  { place: "design-system", label: "Design System", icon: <DesignSystemSymbol size={20} />, workspaceOnly: true },
  { place: "library", label: "Library", icon: <LibrarySymbol size={20} /> },
];

/**
 * Places that are coming later. The owner's decision of 29 November 2026: Catervas launches without its Calendar,
 * which is shown behind Apps, greyed out with "Coming soon", and cannot be opened. Email came back on 5 December 2026.
 */
const COMING_SOON: { label: string; icon: ReactNode }[] = [{ label: "Calendar", icon: <CalendarSymbol size={20} /> }];

/** What a place of the rail carries while it is dragged, so that only rail places can land on the rail or Apps. */
const RAIL_DRAG_TYPE = "application/x-catervas-rail-place";

function isRailApp(place: Place): place is RailApp {
  return (RAIL_APPS as string[]).includes(place);
}

/** Above or below the middle of an entry decides which side of it a dragged place lands on. */
function dropSide(event: DragEvent<HTMLElement>): "before" | "after" {
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientY < box.top + box.height / 2 ? "before" : "after";
}

/** Where a dragged place would land: before or after one entry, or at the end of the rail. */
type RailDrop = { side: keyof RailLayout; place: RailApp | null; edge: "before" | "after" };

/**
 * The dark rail on the left: the Catervas mark, then the places of the workspace on screen, with Voice and
 * Settings at its foot. It stays dark in the light theme too, the owner's choice of 2026-11-22. Agents have no
 * place of their own on it since 2026-11-25 (idea 13 on the page "Product Ideas"): they are listed in the sidebar
 * beside it and on Home, whose Agents card leads to the list of them all.
 *
 * Since 2026-11-27 (the owner's wish) Board, Schedule and Whiteboards wait behind an Apps button at
 * first. The person drags a place between the rail and Apps, or up and down either of them, and the browser
 * remembers it; Home and Waiting on you stay at the top. A right-click on a place does the same without dragging.
 */
/** Whether this host offers a place of the rail. The rail and the phone's places use the same rule. */
export function placeOffered(each: RailEntry, offers: HostOffers, inWorkspace: boolean): boolean {
  return (
    (!each.workspaceOnly || inWorkspace) &&
    (each.place !== "waiting" || offers.agents) &&
    (each.place !== "jobs" || offers.jobs) &&
    (each.place !== "email" || offers.email) &&
    (each.place !== "design-system" || offers.designSystem) &&
    (each.place !== "library" || offers.shelf || offers.agents)
  );
}

export function NavRail({ space, waiting }: { space: string | null; waiting: number }) {
  const state = useCatervas();
  const here = placeOf(state);
  const inWorkspace = space !== null && space !== LOOSE_SPACE;
  const [layout, setLayout] = useRailLayout();
  const [drop, setDrop] = useState<RailDrop | null>(null);
  const offered = (each: RailEntry) => placeOffered(each, state.offers, inWorkspace);
  const entry = (place: RailApp) => PLACES.find((each) => each.place === place)!;
  const top = PLACES.filter((each) => !isRailApp(each.place) && offered(each));
  const main = layout.rail.map(entry).filter(offered);
  const apps = layout.apps.map(entry).filter(offered);
  const foot = [
    ...(state.offers.voice ? [{ place: "voice" as const, label: "Voice", icon: <Mic size={20} aria-hidden /> }] : []),
    ...(state.offers.settings ? [{ place: "settings" as const, label: "Settings", icon: <SettingsIcon size={20} aria-hidden /> }] : []),
  ];
  const carriesPlace = (event: DragEvent) => event.dataTransfer.types.includes(RAIL_DRAG_TYPE);
  // The place that follows another on its side, among those shown, so "after" lands in the right spot.
  const landing = (target: RailDrop): RailApp | null => {
    if (target.place === null) return null;
    if (target.edge === "before") return target.place;
    const shown = (target.side === "rail" ? main : apps).map((each) => each.place as RailApp);
    return shown[shown.indexOf(target.place) + 1] ?? null;
  };
  const move = (place: RailApp, target: RailDrop) => setLayout(movePlace(layout, place, target.side, landing(target)));
  const dropHandlers = (target: (event: DragEvent<HTMLElement>) => RailDrop) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!carriesPlace(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDrop(target(event));
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!carriesPlace(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const place = event.dataTransfer.getData(RAIL_DRAG_TYPE) as Place;
      setDrop(null);
      if (isRailApp(place)) move(place, target(event));
    },
  });
  const dragHandlers = (place: RailApp) => ({
    draggable: true as const,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.dataTransfer.setData(RAIL_DRAG_TYPE, place);
      event.dataTransfer.effectAllowed = "move";
    },
    onDragEnd: () => setDrop(null),
  });
  const item = (each: RailEntry) => {
    const active = here === each.place;
    const count = each.place === "waiting" ? waiting : 0;
    const movable = isRailApp(each.place) ? each.place : null;
    const line = movable && drop?.side === "rail" && drop.place === movable ? drop.edge : null;
    const first = main[0]?.place as RailApp | undefined;
    // Home and Waiting on you do not move; a place dropped on them goes to the top of the places that do.
    const handlers = movable
      ? { ...dragHandlers(movable), ...dropHandlers((event) => ({ side: "rail", place: movable, edge: dropSide(event) })) }
      : top.includes(each)
        ? dropHandlers(() => ({ side: "rail", place: first ?? null, edge: "before" }))
        : {};
    return (
      <li key={each.place} className="relative" {...handlers}>
        {line && <DropLine edge={line} />}
        <RailPlaceButton
          each={each}
          active={active}
          count={count}
          onOpen={() => openPlace(each.place, space)}
          arrange={
            movable
              ? {
                  toOtherSide: () => setLayout(movePlace(layout, movable, "apps")),
                  otherSide: "Move into Apps",
                  up: upOrDown(main, movable, -1, (before) => setLayout(movePlace(layout, movable, "rail", before))),
                  down: upOrDown(main, movable, 1, (before) => setLayout(movePlace(layout, movable, "rail", before))),
                }
              : null
          }
        />
      </li>
    );
  };
  return (
    <nav aria-label="Places" className="rail hidden w-[88px] shrink-0 flex-col items-stretch bg-rail px-2 pb-3 md:flex">
      {/* The rail is dark in both themes, so the logo's yellow square needs no dark edge here: on the light
          theme's edge colour it would draw a brown ring that blurs the square against the dark rail. */}
      <div className="flex h-14 shrink-0 items-center justify-center text-rail-ink [--color-brand-edge:transparent]">
        <LogoMark size={30} />
        <span className="sr-only">Catervas</span>
      </div>
      <ul
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
        // The empty space under the places takes a dragged place to the end of the rail.
        {...dropHandlers(() => ({ side: "rail", place: main.length > 0 ? (main[main.length - 1]!.place as RailApp) : null, edge: "after" }))}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
        }}
      >
        {top.map(item)}
        {main.map(item)}
        {/* Always there in a workspace, even when nothing is left behind it, so a place can be dragged back in. */}
        {(inWorkspace || apps.length > 0) && (
          <AppsPlaces
            places={apps}
            space={space}
            here={here}
            drop={drop?.side === "apps" ? drop : null}
            dropTarget={(place) => dropHandlers((event) => ({ side: "apps", place, edge: place === null ? "after" : dropSide(event) }))}
            dragHandlers={dragHandlers}
            inWorkspace={inWorkspace}
            toRail={(place) => setLayout(movePlace(layout, place, "rail"))}
            upOrDown={(place, step) => upOrDown(apps, place, step, (before) => setLayout(movePlace(layout, place, "apps", before)))}
          />
        )}
      </ul>
      <ul className="mt-2 flex flex-col gap-1">{foot.map(item)}</ul>
    </nav>
  );
}

/**
 * What Move up or Move down does for a place among those shown on its side, or nothing at that end. Moving down
 * puts it before the place two below it, or at the end.
 */
function upOrDown(shown: RailEntry[], place: RailApp, step: -1 | 1, moveBefore: (before: RailApp | null) => void): (() => void) | undefined {
  const places = shown.map((each) => each.place as RailApp);
  const at = places.indexOf(place);
  if (at === -1 || at + step < 0 || at + step >= places.length) return undefined;
  if (step === -1) return () => moveBefore(places[at - 1]!);
  return () => moveBefore(places[at + 2] ?? null);
}

/** The line that shows where a dragged place will land. */
function DropLine({ edge }: { edge: "before" | "after" }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary ${edge === "before" ? "-top-[3px]" : "-bottom-[3px]"}`}
    />
  );
}

const PLACE_TONE = (lit: boolean) =>
  `rail-place relative flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 text-center transition-colors ${
    lit ? "bg-rail-active text-rail-ink" : "text-rail-ink-3 hover:bg-rail-hover hover:text-rail-ink"
  }`;

/** One place on the rail, with a right-click menu that moves it when it can move. */
function RailPlaceButton({
  each,
  active,
  count,
  onOpen,
  arrange,
}: {
  each: RailEntry;
  active: boolean;
  count: number;
  onOpen: () => void;
  arrange: { toOtherSide: () => void; otherSide: string; up?: () => void; down?: () => void } | null;
}) {
  const context = useContextMenu(200);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        onClick={onOpen}
        onContextMenu={arrange ? context.onContextMenu : undefined}
        aria-current={active ? "page" : undefined}
        aria-label={count > 0 ? `${each.label}, ${count} waiting` : each.label}
        className={PLACE_TONE(active)}
      >
        {each.icon}
        <span className={`text-[11px] leading-tight ${active ? "font-medium" : ""}`}>{each.label}</span>
        {count > 0 && (
          <span
            aria-hidden
            className="badge-in tabular absolute top-1 right-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-wait px-1 text-[10px] font-semibold text-white"
          >
            {count}
          </span>
        )}
      </button>
      {arrange && context.at && (
        <FloatingMenu at={context.at} width={200} label={`Arrange ${each.label}`} opener={button} onClose={context.close}>
          <ArrangeItems arrange={arrange} close={context.close} />
        </FloatingMenu>
      )}
    </>
  );
}

/** Move up, Move down and the move to the other side, for a place on the rail or behind Apps. */
function ArrangeItems({
  arrange,
  close,
}: {
  arrange: { toOtherSide: () => void; otherSide: string; up?: () => void; down?: () => void };
  close: () => void;
}) {
  const run = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <>
      <MenuItem icon={<ArrowUp size={15} aria-hidden />} disabled={!arrange.up} onSelect={run(() => arrange.up?.())}>
        Move up
      </MenuItem>
      <MenuItem icon={<ArrowDown size={15} aria-hidden />} disabled={!arrange.down} onSelect={run(() => arrange.down?.())}>
        Move down
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<AppsSymbol size={15} />} onSelect={run(arrange.toOtherSide)}>
        {arrange.otherSide}
      </MenuItem>
    </>
  );
}

/**
 * The rail's Apps button, which opens a menu beside it with the places kept behind it, such as the Board, and the places still to come, greyed out. It is lit
 * while one of those places is on screen, so the rail still shows where the person is. A place dragged onto the
 * button goes behind it; a place dragged out of the menu onto the rail comes out.
 */
function AppsPlaces({
  places,
  space,
  here,
  drop,
  dropTarget,
  dragHandlers,
  inWorkspace,
  toRail,
  upOrDown,
}: {
  places: RailEntry[];
  /** True in a workspace, where the places still to come are listed, greyed out. */
  inWorkspace: boolean;
  space: string | null;
  here: Place | null;
  drop: RailDrop | null;
  /** What a drop onto Apps itself (no place) or onto one of its entries does. */
  dropTarget: (place: RailApp | null) => { onDragOver: (event: DragEvent<HTMLElement>) => void; onDrop: (event: DragEvent<HTMLElement>) => void };
  dragHandlers: (place: RailApp) => { draggable: true; onDragStart: (event: DragEvent<HTMLElement>) => void; onDragEnd: () => void };
  toRail: (place: RailApp) => void;
  upOrDown: (place: RailApp, step: -1 | 1) => (() => void) | undefined;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [arranging, setArranging] = useState<RailApp | null>(null);
  const fresh = useNewPlaces();
  const open = places.find((each) => each.place === here);
  const active = open !== undefined;
  const label = open ? `Apps, ${open.label} open` : "Apps";
  const close = (refocus: boolean) => {
    setAt(null);
    setArranging(null);
    if (refocus) button.current?.focus();
  };
  const target = dropTarget;
  // The arranging choices replace the list, so the keyboard moves to the first of them, and back again after.
  useEffect(() => {
    if (!at) return;
    document.querySelector<HTMLElement>('[role=menu][aria-label="Apps"] [role=menuitem]:not(:disabled)')?.focus();
  }, [arranging, at]);
  return (
    <li className="relative" {...target(null)}>
      {drop && drop.place === null && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-primary" />}
      <button
        ref={button}
        onClick={() => {
          if (at) return close(false);
          const box = button.current?.getBoundingClientRect();
          if (box) setAt({ top: box.top, left: box.right + 8 });
        }}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={label}
        title="Apps: drag a place here to put it away"
        className={PLACE_TONE(active || at !== null)}
      >
        <AppsSymbol size={20} />
        <span className={`text-[11px] leading-tight ${active ? "font-medium" : ""}`}>Apps</span>
      </button>
      {at && (
        <FloatingMenu at={at} width={220} label="Apps" opener={button} onClose={close}>
          {arranging ? (
            <ArrangeItems
              arrange={{
                toOtherSide: () => toRail(arranging),
                otherSide: "Move out of Apps",
                up: upOrDown(arranging, -1),
                down: upOrDown(arranging, 1),
              }}
              close={() => setArranging(null)}
            />
          ) : (
            <>
              {places.map((each) => {
                const place = each.place as RailApp;
                const line = drop?.place === place ? drop.edge : null;
                return (
                  <div
                    key={place}
                    className="group/app relative flex items-center"
                    {...dragHandlers(place)}
                    {...target(place)}
                  >
                    {line && <DropLine edge={line} />}
                    <MenuItem
                      icon={<span className="flex [&_svg]:size-4">{each.icon}</span>}
                      onSelect={() => {
                        close(false);
                        openPlace(each.place, space);
                      }}
                    >
                      {each.label}
                      {fresh.includes(place) && <NewTag />}
                    </MenuItem>
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      title={`Arrange ${each.label}`}
                      aria-label={`Arrange ${each.label}`}
                      onClick={() => setArranging(place)}
                      className="absolute right-1 flex size-6 items-center justify-center rounded-md text-ink-3 opacity-0 transition-opacity group-hover/app:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    >
                      <GripVertical size={14} aria-hidden />
                    </button>
                  </div>
                );
              })}
              {inWorkspace && (
                <>
                  {places.length > 0 && <MenuSeparator />}
                  {COMING_SOON.map((each) => (
                    <MenuItem
                      key={each.label}
                      icon={<span className="flex opacity-50 grayscale [&_svg]:size-4">{each.icon}</span>}
                      disabled
                      title="Coming soon"
                      onSelect={() => undefined}
                    >
                      {each.label}
                      <ComingSoonTag />
                    </MenuItem>
                  ))}
                  <MenuSeparator />
                </>
              )}
              {places.length === 0 && <p className="px-2.5 py-1.5 text-[12px] text-ink-3">Nothing here. Drag a place from the dark bar onto Apps.</p>}
              {places.length > 0 && (
                <p className="px-2.5 pt-1.5 pb-1 text-[11px] leading-snug text-ink-3">Drag a place onto the dark bar to keep it there.</p>
              )}
            </>
          )}
        </FloatingMenu>
      )}
    </li>
  );
}

/**
 * The bar across the top: the workspace switcher on the left, search in the middle, and on the right the
 * number of questions waiting in the workspace on screen, then the person.
 */
export function TopBar({
  space,
  waiting,
  onSearch,
  onShowSidebar,
}: {
  space: string | null;
  waiting: number;
  onSearch: () => void;
  /** Given while the sidebar is hidden on a wide screen: the button that brings it back. */
  onShowSidebar?: () => void;
}) {
  const { me } = useCatervas();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel px-3 md:px-4">
      {/* Without it, a hidden sidebar came back only by its keys, which nothing on screen named (2026-11-25). */}
      {onShowSidebar && (
        <Button
          variant="quiet"
          iconOnly
          className="max-md:hidden"
          title={`Show the sidebar (${COMMAND_KEY.replace("K", "\\")})`}
          aria-label="Show the sidebar"
          onClick={onShowSidebar}
        >
          <PanelLeftOpen size={16} aria-hidden />
        </Button>
      )}
      <WorkspaceSwitcher space={space} />
      <div className="flex min-w-0 flex-1 justify-center">
        <button
          onClick={onSearch}
          aria-keyshortcuts="Control+K Meta+K"
          className="flex h-9 w-full max-w-[460px] items-center gap-2 rounded-lg border border-line bg-canvas px-3 text-left text-[13px] text-ink-3 transition-colors hover:border-line-mid hover:text-ink-2 max-sm:w-9 max-sm:justify-center max-sm:px-0"
          aria-label="Search"
          title={`Search (${COMMAND_KEY})`}
        >
          <Search size={15} aria-hidden />
          <span className="flex-1 max-sm:hidden">Search pages, agents and chats</span>
          <kbd className="font-sans text-[11px] max-sm:hidden">{COMMAND_KEY}</kbd>
        </button>
      </div>
      {waiting > 0 && (
        <button
          onClick={() => store.showPage("waiting")}
          className="badge-in flex h-8 shrink-0 items-center gap-2 rounded-full bg-wait-soft px-3 text-[13px] font-medium text-wait-ink transition-colors hover:bg-wait/20"
        >
          <span aria-hidden className="size-2 rounded-full bg-wait" />
          <span className="tabular">{waiting}</span>
          <span className="max-sm:hidden">waiting on you</span>
          <span className="sr-only sm:hidden">waiting on you</span>
        </button>
      )}
      {me && <PersonMark personId={me.personId} name={me.name} size={30} className="max-sm:hidden" />}
    </header>
  );
}

/** The button at the top left that says which workspace is on screen, and its menu of the others. */
function WorkspaceSwitcher({ space }: { space: string | null }) {
  const { groups, agents, offers, me } = useCatervas();
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [find, setFind] = useState("");
  // Whether the New workspace card is open. It lies over the page, outside the menu, which closes when it opens.
  const [making, setMaking] = useState(false);
  const loose = looseAgents(agents, groups);
  const group = groups.find((each) => each.id === space);
  const name = group ? group.name : space === LOOSE_SPACE ? "Agents in no workspace" : "Catervas";
  // A question waiting in another workspace shows on the switcher, so nothing is missed while looking elsewhere.
  const elsewhere = groups
    .filter((each) => each.id !== space)
    .reduce((total, each) => total + asking(agents.filter((agent) => each.members.includes(agent.id))), 0) +
    (space === LOOSE_SPACE ? 0 : asking(loose));
  const close = (refocus: boolean) => {
    setAt(null);
    setFind("");
    if (refocus) opener.current?.focus();
  };
  const matches = (text: string) => text.toLowerCase().includes(find.trim().toLowerCase());
  const shownGroups = groups.filter((each) => matches(each.name));
  const shownLoose = loose.filter((agent) => matches(agent.name));
  return (
    <>
      <button
        ref={opener}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 320)))}
        className={`relative flex h-9 max-w-[45vw] shrink-0 items-center gap-2 rounded-lg border px-2 text-[14px] font-medium transition-colors md:w-[280px] md:max-w-none ${
          at ? "border-line-strong bg-active" : "border-line bg-canvas hover:border-line-mid"
        }`}
      >
        {group ? <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={22} /> : <LogoMark size={20} />}
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        <ChevronDown size={15} aria-hidden className={`shrink-0 text-ink-3 transition-transform ${at ? "rotate-180" : ""}`} />
        {elsewhere > 0 && (
          <span className="badge-in absolute -top-1 -right-1 size-2.5 rounded-full bg-wait ring-2 ring-panel" title={`${elsewhere} waiting in other workspaces`}>
            <span className="sr-only">{elsewhere} waiting in other workspaces</span>
          </span>
        )}
      </button>
      {at && (
        <FloatingMenu at={at} label="Workspaces" width={320} onClose={close} opener={opener}>
          <div className="p-1.5">
            <input
              value={find}
              onChange={(event) => setFind(event.target.value)}
              placeholder="Find a workspace"
              aria-label="Find a workspace"
              className="field h-9 w-full"
            />
          </div>
          {shownGroups.length > 0 && <p className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-ink-3">Workspaces</p>}
          {shownGroups.map((each) => {
            const members = agents.filter((agent) => each.members.includes(agent.id));
            const running = members.filter((agent) => agent.state === "running").length;
            const waitingHere = asking(members);
            return (
              <button
                key={each.id}
                role="menuitem"
                tabIndex={-1}
                className={`${MENU_ITEM} !h-auto py-1.5 ${each.id === space ? "bg-active" : ""}`}
                onClick={() => {
                  close(false);
                  store.openSpace(each.id);
                }}
              >
                <WorkspaceMark name={each.name} logo={each.logo} colour={each.colour} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{each.name}</span>
                  {offers.agents && (
                    <span className="block text-[12px] text-ink-3">
                      {members.length === 0
                        ? "No agents yet"
                        : `${members.length} ${members.length === 1 ? "agent" : "agents"}, ${running === 0 ? (members.length === 1 ? "stopped" : "all stopped") : `${running} running`}`}
                    </span>
                  )}
                </span>
                {waitingHere > 0 && (
                  <span className="tabular shrink-0 rounded-full bg-wait-soft px-2 py-0.5 text-[12px] font-medium text-wait-ink">{waitingHere} waiting</span>
                )}
                {each.id === space && <Check size={15} aria-hidden className="shrink-0" />}
              </button>
            );
          })}
          {shownLoose.length > 0 && (
            <>
              {shownGroups.length > 0 && <MenuSeparator />}
              <p className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-ink-3">Agents in no workspace</p>
              {shownLoose.map((agent) => (
                <button
                  key={agent.id}
                  role="menuitem"
                  tabIndex={-1}
                  className={`${MENU_ITEM} !h-auto py-1.5 ${space === LOOSE_SPACE && store.snapshot().selectedAgentId === agent.id ? "bg-active" : ""}`}
                  onClick={() => {
                    close(false);
                    void store.selectAgent(agent.id);
                  }}
                >
                  <Seal agent={agent} size={24} />
                  <span className="min-w-0 flex-1 truncate font-medium">{agent.name}</span>
                  {agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0) > 0 && (
                    <span className="tabular shrink-0 rounded-full bg-wait-soft px-2 py-0.5 text-[12px] font-medium text-wait-ink">
                      {agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0)} waiting
                    </span>
                  )}
                </button>
              ))}
            </>
          )}
          {shownGroups.length === 0 && shownLoose.length === 0 && <p className="px-2.5 py-2 text-[13px] text-ink-3">Nothing has that name.</p>}
          {mayMakeWorkspaces(me) && <MenuSeparator />}
          {mayMakeWorkspaces(me) && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={MENU_ITEM}
              onClick={() => {
                close(false);
                setMaking(true);
              }}
            >
              <Plus size={15} aria-hidden className="text-ink-3" />
              New workspace
            </button>
          )}
        </FloatingMenu>
      )}
      {making && (
        <NewWorkspaceCard
          onClose={() => {
            setMaking(false);
            opener.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** The places of the rail, for a phone, where the rail itself has no room: shown at the top of the side list. */
export function PhonePlaces({ space, waiting, onShown }: { space: string | null; waiting: number; onShown?: () => void }) {
  const state = useCatervas();
  const here = placeOf(state);
  const inWorkspace = space !== null && space !== LOOSE_SPACE;
  // The same places as the rail offers, and Settings only where this host has it (the cloud has none, 7 December 2026).
  const shown = [
    ...PLACES.filter((each) => placeOffered(each, state.offers, inWorkspace)),
    ...(state.offers.settings ? [{ place: "settings" as const, label: "Settings", icon: <SettingsIcon size={20} aria-hidden /> }] : []),
  ];
  return (
    <ul aria-label="Places" className="grid grid-cols-4 gap-1 border-b border-line p-2 md:hidden">
      {shown.map((each) => (
        <li key={each.place}>
          <button
            onClick={() => {
              openPlace(each.place, space);
              // On a phone the list covers the page, so the page is brought forward, also when it was already open.
              onShown?.();
            }}
            aria-current={here === each.place ? "page" : undefined}
            className={`relative flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] ${
              here === each.place ? "bg-active font-medium text-ink" : "text-ink-2"
            }`}
          >
            {each.icon}
            {each.label}
            {each.place === "waiting" && waiting > 0 && (
              <span aria-hidden className="absolute top-1 right-2 size-2 rounded-full bg-wait" />
            )}
          </button>
        </li>
      ))}
      {inWorkspace &&
        COMING_SOON.map((each) => (
          <li key={each.label}>
            <span
              aria-disabled="true"
              title="Coming soon"
              className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-center text-[11px] text-ink-3"
            >
              <span className="flex opacity-50 grayscale">{each.icon}</span>
              {each.label}
              <span className="text-[9px] leading-none">Coming soon</span>
            </span>
          </li>
        ))}
    </ul>
  );
}
