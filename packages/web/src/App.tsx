import {
  ArrowLeft,
  ChevronRight,
  FileText,
  Home as HomeIcon,
  Inbox as InboxIcon,
  LoaderCircle,
  MessagesSquare,
  Moon,
  Play,
  Search,
  Settings as SettingsIcon,
  Sheet,
  Square,
  Sun,
  X,
  Plus,
} from "lucide-react";
import { JoiningNotice } from "./JoiningNotice";
import { UpdateNotice } from "./UpdateNotice";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { playOut, useFadeOnChange, useSlidingPill } from "./motion";
import type { AgentView, DeletedPage, GroupView } from "@catervas/daemon";
import { Chat } from "./Chat";
import { CommandBar } from "./CommandBar";
import { ConversationBar } from "./Conversations";
import { Discord } from "./Discord";
import { AgentConnectors } from "./AgentConnectors";
import { GlobalSettings } from "./GlobalSettings";
import { VoiceTyping } from "./VoiceTyping";
import { Groups } from "./Groups";
import { Home } from "./Home";
import { WaitingOnYou } from "./Waiting";
import { agentsOn, NavRail, spaceOn, TopBar } from "./Shell";
import { LOOSE_SPACE } from "./space";
import { cardsWaitingOnYou } from "./waitingCards";
import { Library } from "./Library";
import { AgentMenuButton, AGENT_TAB_ICONS } from "./Menu";
import { agentTabsFor, AGENT_TAB_LABELS, onAgentTabWanted, type AgentTab } from "./agentTabs";
import { returnFocusToOpener } from "./menuKeys";
import { ItemMenu } from "./Folders";
import { BoardMenu, COMMAND_KEY, Rail, waitingCount, WorkspaceMark } from "./Rail";
import { Connectors, Settings } from "./Settings";
import { AgentJobsView } from "./JobsView";
import { LoopsView } from "./LoopsView";
import { SkillsPage } from "./Skills";
import { store, useCatervas, type SettingsSection } from "./store";
import { Terminal } from "./Terminal";
import { setThemeChoice, useThemeChoice } from "./theme";
import { Button, buttonClass, LogoLockup, LogoMark, PageHeader, Seal, StatusPill, statusOf, useHarnessName, type Status } from "./ui";
import { needsSignIn } from "./chat";
import { HarnessLogo, Welcome } from "./Welcome";
import { AgentsNotOffered } from "./NotOffered";
import { isChanging, sleepsWhenIdle, wakeButtons } from "./wake";
import { CloudConnections } from "./CloudConnections";
import { AgentsOverview } from "./AgentsOverview";
import { WakeLine } from "./WakeLine";
import { NOT_INVITED_WORDS, SIGN_OUT_ADDRESS, terminalRefusal } from "./cloudWords";
import { CloudSkills } from "./CloudSkills";
import { WorkspaceItemView } from "./WorkspaceItem";
import { PagePath } from "./PagePath";
import { DeletedList, DeletedPageView } from "./DeletedPages";
import { iconFor, toneFor } from "./itemIcon";
import { foldersOf, itemsOf, trailTo } from "./workspaceItems";
import { FirstUseQuestion, useFirstUseTicks } from "./FirstUse";
import { mayMakeWorkspaces } from "./people";
import { OwnAppSetup } from "./OwnAppSetup";

// The whiteboard brings its own drawing library, so it is loaded only when one is opened.
const LazyWhiteboard = lazy(() => import("./Whiteboard").then((module) => ({ default: module.Whiteboard })));

function Whiteboard(props: React.ComponentProps<typeof LazyWhiteboard>) {
  return (
    <Suspense
      fallback={<div className="flex flex-1 items-center justify-center text-[13px] text-ink-3">Opening the whiteboard…</div>}
    >
      <LazyWhiteboard {...props} />
    </Suspense>
  );
}

export function App() {
  const state = useCatervas();
  // On a phone the list covers the page. An address that names a page, such as a link to Waiting on you, opens on that
  // page; only the bare address opens on the list.
  const [narrow, setNarrow] = useState<"list" | "agent">(() => (typeof window !== "undefined" && window.location.pathname !== "/" ? "agent" : "list"));
  const [commandOpen, setCommandOpen] = useState(false);
  const [railHidden, setRailHidden] = useRailHidden();
  // The open agent's tab is kept in the store, because it is part of the address (`address.ts`).
  const agentTab = state.agentTab;
  useEffect(() => {
    void store.init();
  }, []);
  // A menu asked for one of the agent's views, such as Terminal on a phone.
  useEffect(
    () =>
      onAgentTabWanted(() => {
        setNarrow("agent");
      }),
    [],
  );

  useDocumentTitle(state);
  useFirstUseTicks();

  // Ctrl+K (⌘K on a Mac) opens the command bar from anywhere; Ctrl+\ hides or shows the sidebar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() === "k") {
        // Inside a page, Ctrl+K belongs to the editor, which makes a link.
        if ((event.target as HTMLElement | null)?.closest?.('[contenteditable="true"]')) return;
        // On the Welcome page there is no search bar; the key used to be remembered, and the bar
        // opened by itself once the first agent was made.
        const { agents, groups } = store.snapshot();
        if (agents.length === 0 && groups.length === 0) return;
        event.preventDefault();
        setCommandOpen((open) => !open);
      } else if (event.key === "\\") {
        event.preventDefault();
        setRailHidden(!railHidden);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [railHidden, setRailHidden]);

  // On a phone, opening a workspace, one of its whiteboards, a page or the Agents page moves on from the sidebar to it.
  const opened =
    state.page === "groups"
      ? `groups:${state.selectedGroupId}`
      : state.page === "board"
        ? `board:${state.selectedBoardId}`
        : state.page === "item"
          ? `item:${state.selectedItem?.itemId}`
          : state.page === "deleted"
            ? `deleted:${state.selectedGroupId}`
            : state.page === "agents" && state.selectedAgentId === null
              ? "agents:list"
        : null;
  const firstOpen = useRef(true);
  useEffect(() => {
    if (firstOpen.current) {
      firstOpen.current = false;
      return;
    }
    if (opened) setNarrow("agent");
  }, [opened]);

  // Each page fades in as it opens, including another agent or workspace on the same kind of page.
  const pageArea = useFadeOnChange<HTMLDivElement>(
    `${state.page}:${opened ?? ""}:${state.page === "agents" ? state.selectedAgentId : ""}`,
  );

  // The workspace on screen, when it is one: its board's cards given to the reader wait on them too, so its board
  // is read even before the board is opened. Kept above the early returns, as every hook must be.
  const screenSpace = spaceOn(state);
  const spaceGroupId = screenSpace !== null && screenSpace !== LOOSE_SPACE ? screenSpace : null;
  const boardHeld = spaceGroupId !== null && state.kanban[spaceGroupId] !== undefined;
  useEffect(() => {
    if (spaceGroupId !== null && !boardHeld && state.phase === "ready") void store.loadKanban(spaceGroupId);
  }, [spaceGroupId, boardHeld, state.phase]);

  if (state.phase === "loading") {
    return (
      <main aria-busy className="fade-in-late flex h-full items-center justify-center">
        <LogoMark size={36} className="pulse text-ink-3" />
        <span className="sr-only">Loading Catervas…</span>
      </main>
    );
  }
  if (state.phase === "not-invited") return <NotInvited waitlist={state.waitlist ?? null} />;
  if (state.phase === "signed-out" || state.phase === "offline") {
    return (
      <Notice
        title={state.phase === "offline" ? "Catervas is not answering" : "Open Catervas from its own link"}
        body={
          state.phase === "offline"
            ? "The dashboard cannot reach Catervas on this machine. Start it again with “catervas start”, then press Try again."
            : "For safety, the dashboard only opens from the link that Catervas prints when it starts. Run “catervas open” and use the link it gives you. You can also paste that link into this tab’s address bar."
        }
      />
    );
  }

  const agent = state.agents.find((candidate) => candidate.id === state.selectedAgentId);
  const noAgents = state.agents.length === 0;
  // The sidebar appears once there is anything to list in it: an agent or a workspace.
  const noRail = noAgents && state.groups.length === 0;
  // On a narrow screen there is room for the sidebar or for one page, not both.
  const showList = narrow === "list" && !noRail;
  const openAgent = (agentId: string) => {
    setNarrow("agent");
    void store.selectAgent(agentId);
  };
  const boardGroup = state.page === "board" ? state.groups.find((group) => group.id === state.selectedGroupId) : undefined;
  const openBoard = boardGroup?.boards.find((board) => board.id === state.selectedBoardId);
  const itemGroup = state.selectedItem ? state.groups.find((group) => group.id === state.selectedItem!.groupId) : undefined;
  const item = itemGroup ? itemsOf(itemGroup)?.find((each) => each.id === state.selectedItem!.itemId) : undefined;
  // A page in the Deleted list, opened from the list or from a link to it, is shown read only (stage 4).
  const deletedItem = itemGroup && !item ? (itemGroup.deletedPages ?? []).find((each) => each.id === state.selectedItem!.itemId) : undefined;
  const deletedGroup = state.page === "deleted" ? state.groups.find((group) => group.id === state.selectedGroupId) : undefined;
  const panelAgent = state.settingsPanel ? state.agents.find((each) => each.id === state.settingsPanel!.agentId) : undefined;
  // One workspace fills the screen at a time (the owner's choice of 2026-11-22).
  const space = spaceOn(state);
  const agentsHere = agentsOn(space, state.agents, state.groups);
  const cardsHere = spaceGroupId === null ? [] : cardsWaitingOnYou(state.kanban[spaceGroupId], state.people[spaceGroupId]?.you ?? null);
  const waitingHere = waitingCount(agentsHere) + cardsHere.length;

  return (
    <div className="fade-in flex h-full bg-canvas">
      {!noRail && <NavRail space={space} waiting={waitingHere} />}
      <div className="flex min-w-0 flex-1 flex-col">
      {!noRail && (
        <TopBar
          space={space}
          waiting={waitingHere}
          onSearch={() => setCommandOpen(true)}
          onShowSidebar={railHidden ? () => setRailHidden(false) : undefined}
        />
      )}
      <div className="flex min-h-0 flex-1">
      {/* The first thing Tab reaches: a way past the sidebar, straight to the page. */}
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-panel px-3 py-2 text-[13px] font-medium shadow-pop focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        onClick={(event) => {
          event.preventDefault();
          pageArea.current?.focus();
        }}
      >
        Skip to the content
      </a>
      {/* Once for each shared workspace a person was added to: the agents act through its accounts. */}
      {/* What the notice tells a person who joins is about the workspace's agents, so it waits until agents are offered. */}
      {state.offers.agents && <JoiningNotice groups={state.groups} people={state.people} me={state.me} />}
      {/* Told to a screen reader whenever the number of questions waiting for the person changes. */}
      <p className="sr-only" role="status">
        {waitingWords(state.agents)}
      </p>
      {!noRail && (
        <Rail
          agents={state.agents}
          harnesses={state.harnesses}
          containers={state.containers}
          accounts={state.harnessAccounts}
          groups={state.groups}
          selectedId={state.selectedAgentId}
          selectedGroupId={state.page === "groups" ? (state.selectedGroupId ?? state.groups[0]?.id ?? null) : null}
          openBoardId={state.page === "board" ? state.selectedBoardId : null}
          selectedItemId={state.selectedItem?.itemId ?? null}
          // It slides in from the left each time it is shown again (styles.css).
          className={`slide-from-left ${showList ? "flex" : "hidden"} ${railHidden ? "md:hidden" : "md:flex"}`}
          onPick={openAgent}
          page={state.page}
          space={space}
          waiting={waitingHere}
          onHide={() => setRailHidden(true)}
          onPage={(page) => {
            setNarrow("agent");
            store.showPage(page);
          }}
          onShowPage={() => setNarrow("agent")}
        />
      )}
      {state.working && (
        <div
          role="status"
          aria-live="polite"
          className="pop pop-in fixed right-4 bottom-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2.5 px-3.5 py-2.5 text-[13px]"
        >
          <LoaderCircle size={15} aria-hidden className="pulse shrink-0 text-ink-3" />
          <span>
            {state.working}
            <span className="block text-[12px] text-ink-3">The first one can take a few seconds.</span>
          </span>
        </div>
      )}
      {/* Announced politely, and never takes the keyboard: Undo is there to press, not focused. */}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-center">
        {state.doneNotice && (
          <div
            key={state.doneNotice.id}
            className={`pop-in pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-3 py-1.5 pr-1.5 pl-3.5 text-[13px] ${
              // A deletion's notice is dark, so that it stands out from the page it was made on.
              state.doneNotice.dark ? "dark-notice rounded-xl shadow-[var(--shadow-pop)]" : "pop"
            }`}
          >
            <span className="min-w-0">{state.doneNotice.text}</span>
            {state.doneNotice.undo && (
              <Button dense onClick={state.doneNotice.undo}>
                Undo
              </Button>
            )}
            <Button variant="quiet" dense iconOnly aria-label="Dismiss" title="Dismiss" onClick={() => store.dismissDone()}>
              <X size={14} aria-hidden />
            </Button>
          </div>
        )}
      </div>
      <div ref={pageArea} id="main-content" tabIndex={-1} className={`min-w-0 flex-1 flex-col outline-none ${showList ? "hidden md:flex" : "flex"}`}>
        <ConnectionLine state={state} />
        {state.offers.updates && <UpdateNotice />}
        {/* The Settings panel covers the page, so while it is open the notice is shown inside it instead. */}
        {!(panelAgent && state.settingsPanel) && <ProblemNotice state={state} className="mx-4 mt-4 md:mx-6" />}
        {/* While a person has no workspace, and may make one, the start page asks for their first project. */}
        {state.firstUse && ((noRail && mayMakeWorkspaces(state.me)) || state.askingFirstUse) ? (
          <FirstUseQuestion again={state.askingFirstUse && state.firstUse.asked && !noRail} />
        ) : state.page === "library" ? (
          <Library
            connectors={state.connectors}
            catalog={state.catalog}
            skills={state.skills}
            skillCatalog={state.skillCatalog}
            agents={state.agents}
            groups={state.groups}
            shelf={state.offers.shelf}
            // With no agents there is no left column, so the way back is always shown.
            alwaysBack={noRail}
            onBack={() => (noRail ? store.showPage("agents") : setNarrow("list"))}
          />
        ) : state.page === "board" && boardGroup && openBoard ? (
          <main className="flex min-h-0 flex-1 flex-col">
            <PageHeader
              title={openBoard.name}
              subtitle={`A whiteboard of the ${boardGroup.name} workspace, shared by every agent in it.`}
              onBack={() => setNarrow("list")}
              action={
                <div className="flex items-center gap-1">
                  <Button
                    variant="quiet"
                    dense
                    icon={<Plus size={14} aria-hidden />}
                    onClick={() => void store.createBoard(boardGroup.id)}
                  >
                    New whiteboard
                  </Button>
                  <BoardMenu key={openBoard.id} board={openBoard} size="header" />
                </div>
              }
            />
            <div className="flex min-h-0 flex-1 flex-col border-t border-line">
              <Whiteboard key={openBoard.id} scope={{ kind: "board", id: openBoard.id }} />
            </div>
          </main>
        ) : state.page === "item" && itemGroup && item ? (
          <ItemPage group={itemGroup} item={item} onBack={() => setNarrow("list")} />
        ) : state.page === "item" && itemGroup && deletedItem ? (
          <DeletedItemPage group={itemGroup} page={deletedItem} onBack={() => setNarrow("list")} />
        ) : deletedGroup ? (
          <DeletedList group={deletedGroup} onBack={() => setNarrow("list")} />
        ) : state.page === "groups" || state.page === "item" ? (
          <Groups
            harnesses={state.harnesses}
            containers={state.containers}
            accounts={state.harnessAccounts}
            alwaysBack={noRail}
            groups={state.groups}
            selectedId={state.selectedGroupId}
            agents={state.agents}
            connectors={state.connectors}
            skills={state.skills}
            skillCatalog={state.skillCatalog}
            catalog={state.catalog}
            github={state.github}
            restartWaiting={state.restartWaiting}
            boards={state.boards}
            sessions={state.sessions}
            onBack={() => (noRail ? store.showPage("agents") : setNarrow("list"))}
          />
        ) : state.page === "discord" ? (
          <Discord
            status={state.discord}
            alwaysBack={noRail}
            onBack={() => (noRail ? store.showPage("agents") : setNarrow("list"))}
          />
        ) : state.page === "voice" ? (
          <VoiceTyping
            status={state.voice}
            alwaysBack={noRail}
            onBack={() => (noRail ? store.showPage("agents") : setNarrow("list"))}
          />
        ) : state.page === "settings" ? (
          <GlobalSettings
            section={state.globalSection}
            agents={state.agents}
            groups={state.groups}
            harnesses={state.harnesses}
            accounts={state.harnessAccounts}
            github={state.github}
            alwaysBack={noRail}
            onBack={() => (noRail ? store.showPage("agents") : setNarrow("list"))}
          />
        ) : state.page === "waiting" && !noAgents ? (
          <WaitingOnYou agents={agentsHere} groupId={spaceGroupId} onOpen={openAgent} onBack={() => setNarrow("list")} />
        ) : agent && state.page === "agents" ? (
          <AgentPage
            key={agent.id}
            agent={agent}
            sessions={state.sessions[agent.id] ?? []}
            sessionId={state.selectedSession[agent.id] ?? null}
            events={state.events[agent.id] ?? []}
            skills={state.skills}
            skillCatalog={state.skillCatalog}
            restartWaiting={state.restartWaiting[agent.id] === true}
            tab={agentTab}
            onTab={(tab) => store.showAgentTab(tab)}
            onBack={() => setNarrow("list")}
            connectors={state.connectors}
            catalog={state.catalog}
          />
        ) : state.page === "agents" && !noAgents ? (
          <AgentsOverview agents={agentsHere} onOpen={openAgent} onBack={() => setNarrow("list")} />
        ) : !noAgents ? (
          <Home
            agents={state.agents}
            harnesses={state.harnesses}
            containers={state.containers}
            accounts={state.harnessAccounts}
            groups={state.groups}
            boards={state.boards}
            sessions={state.sessions}
            onOpen={openAgent}
            onBack={() => setNarrow("list")}
          />
        ) : !state.offers.agents ? (
          <AgentsNotOffered />
        ) : (
          <Welcome
            harnesses={state.harnesses}
            containers={state.containers}
            accounts={state.harnessAccounts}
            onPage={(page) => store.showPage(page)}
          />
        )}
      </div>
      {panelAgent && state.settingsPanel && !(state.page === "agents" && agentTab === "customize" && panelAgent.id === agent?.id && !state.settingsPanel.confirmDelete) && (
        <SettingsPanel
          agent={panelAgent}
          section={state.settingsPanel.section}
          onClose={() => store.closeSettings()}
          notice={<ProblemNotice state={state} className="mx-4 mt-3 md:mx-6" />}
        >
          <Settings
            agent={panelAgent}
            startSection={state.settingsPanel.section}
            toolchains={state.toolchains}
            connectors={state.connectors}
            skills={state.skills}
            skillCatalog={state.skillCatalog}
            catalog={state.catalog}
            github={state.github}
            accounts={state.harnessAccounts}
            restartWaiting={state.restartWaiting[panelAgent.id] === true}
            onOpenSkills={() => {
              // "Browse the library" in Settings leads to the agent's own Skills tab.
              store.closeSettings();
              store.showAgentTab("skills");
            }}
          />
        </SettingsPanel>
      )}
      </div>
      </div>
      {!noRail && <CommandBar open={commandOpen} onClose={() => setCommandOpen(false)} />}
      <OwnAppSetup />
    </div>
  );
}

const PAGE_TITLES: Record<string, string> = {
  home: "Home",
  waiting: "Waiting on you",
  library: "Library",
  discord: "Discord",
  voice: "Voice typing",
  settings: "Settings",
  deleted: "Deleted pages",
};

/**
 * The browser tab names the open page, and leads with the number of questions
 * waiting, so a person working in another tab can see that an agent needs them.
 */
function useDocumentTitle(state: ReturnType<typeof useCatervas>) {
  const agent = state.agents.find((candidate) => candidate.id === state.selectedAgentId);
  const group = state.groups.find((candidate) => candidate.id === state.selectedGroupId) ?? state.groups[0];
  const item = state.selectedItem
    ? state.groups
        .flatMap((each) => itemsOf(each) ?? [])
        .find((each) => each.id === state.selectedItem!.itemId)
    : undefined;
  const page =
    state.phase !== "ready"
      ? null
      : state.page === "agents"
        ? (agent?.name ?? (state.agents.length === 0 ? "Welcome" : "Home"))
        : state.agents.length === 0 && (state.page === "home" || state.page === "waiting")
          ? "Welcome"
        : state.page === "groups"
          ? (group?.name ?? "Workspaces")
          : state.page === "board"
            ? `${group?.boards.find((board) => board.id === state.selectedBoardId)?.name ?? "Whiteboard"} · ${group?.name ?? "Workspace"}`
          : state.page === "item"
            ? (item?.name ?? group?.name ?? null)
            : (PAGE_TITLES[state.page] ?? null);
  // The count of waiting questions is from when the page last heard from Catervas, so it is shown only while signed in.
  const waiting = state.phase === "ready" ? waitingCount(state.agents) + state.notices.length : 0;
  const title = `${waiting > 0 ? `(${waiting}) ` : ""}${page ? `${page} · ` : ""}Catervas`;
  useEffect(() => {
    document.title = title;
  }, [title]);
}

const RAIL_KEY = "catervas.sidebar.hidden";

/** Whether the sidebar is hidden on a wide screen, remembered in this browser. */
function useRailHidden(): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === "true";
    } catch {
      return false;
    }
  });
  return [
    hidden,
    (next) => {
      setHidden(next);
      try {
        localStorage.setItem(RAIL_KEY, String(next));
      } catch {
        // The choice still holds for this visit.
      }
    },
  ];
}


function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="fade-in flex h-full items-center justify-center px-6">
      <div className="max-w-md">
        <LogoLockup size={44} className="mb-8" arrive />
        <h1 className="text-[28px] leading-9 font-bold">{title}</h1>
        <p className="mt-2 text-[15px] text-ink-2">{body}</p>
        <Button variant="primary" className="mt-6" onClick={() => void store.start()}>
          Try again
        </Button>
      </div>
    </main>
  );
}

/**
 * The page for a person who signed in to Catervas in the cloud but was not invited. Until 6 December 2026 they saw
 * "Catervas is not answering", which sent them looking for a program on their own computer.
 */
export function NotInvited({ waitlist }: { waitlist: string | null }) {
  return (
    <main className="fade-in flex h-full items-center justify-center px-6">
      <div className="max-w-md">
        <LogoLockup size={44} className="mb-8" arrive />
        <h1 className="text-[28px] leading-9 font-bold">{NOT_INVITED_WORDS.title}</h1>
        <p className="mt-2 text-[15px] text-ink-2">{NOT_INVITED_WORDS.body}</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {waitlist && (
            <a href={waitlist} className={buttonClass({ variant: "primary" })}>
              {NOT_INVITED_WORDS.waitlist}
            </a>
          )}
          <a href={SIGN_OUT_ADDRESS} className="text-[14px] font-medium text-ink underline underline-offset-2">
            {NOT_INVITED_WORDS.other}
          </a>
        </div>
      </div>
    </main>
  );
}

/**
 * A line across the top of the page while the dashboard cannot reach Catervas,
 * or when it started without one of its parts. Without it nothing on the page
 * said that the connection was lost: agents went on showing "Ready" or
 * "Working", and a message typed meanwhile quietly joined the waiting list.
 */
function ConnectionLine({ state }: { state: ReturnType<typeof useCatervas> }) {
  if (state.connection === "lost") {
    return (
      <div role="status" aria-live="polite" className="notice mx-4 mt-4 flex shrink-0 items-center gap-2.5 px-3 py-2 text-[13px] md:mx-6">
        <LoaderCircle size={15} aria-hidden className="pulse shrink-0" />
        <span className="min-w-0 flex-1">
          Lost the connection to Catervas, trying again… What you see may be out of date until it is back.
        </span>
      </div>
    );
  }
  if (state.partsMissing) {
    return (
      <div role="status" className="notice mx-4 mt-4 flex shrink-0 items-center gap-3 py-1 pr-1 pl-3 text-[13px] md:mx-6">
        <span className="min-w-0 flex-1">Part of the dashboard could not be loaded, so some lists may be empty.</span>
        <Button dense onClick={() => void store.start()}>
          Try again
        </Button>
      </div>
    );
  }
  return null;
}

/** A workspace's open page or spreadsheet: where it is, its name and menu, and its body. */
function ItemPage({
  group,
  item,
  onBack,
}: {
  group: Parameters<typeof itemsOf>[0];
  item: NonNullable<ReturnType<typeof itemsOf>>[number];
  onBack: () => void;
}) {
  const Icon = iconFor(item);
  // An earlier version is shown in the page's place, and cannot be changed there.
  const readOnly = useCatervas().viewingVersion?.itemId === item.id;
  if (item.kind === "page") {
    // A page lays out its own top bar and title, as Notion does, on the plain surface of a page (2026-11-19).
    return (
      <main className="fade-in flex min-h-0 flex-1 flex-col bg-surface">
        <WorkspaceItemView
          groupId={group.id}
          item={item}
          pageTop={
            <>
              <Button variant="quiet" iconOnly className="md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
                <ArrowLeft size={16} aria-hidden />
              </Button>
              <PagePath group={group as GroupView} page={item} />
            </>
          }
          pageMenu={<ItemMenu groupId={group.id} item={item} size="header" />}
        />
      </main>
    );
  }
  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-line px-4 pt-5 pb-3 md:px-6">
        <div className="flex items-center gap-3">
          <Button variant="quiet" iconOnly className="md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden />
          </Button>
          <Icon size={22} aria-hidden className={`shrink-0 ${toneFor(item)}`} />
          <div className="min-w-0 flex-1">
            {
              <nav aria-label="Where this is" className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
                <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={14} />
                <button className="shrink-0 hover:text-ink hover:underline" onClick={() => store.showGroup(group.id)}>
                  {group.name}
                </button>
                {/* The folders it sits in, from the top down. */}
                {trailTo(foldersOf(group as GroupView), item.folderId ?? null).map((folder) => (
                  <span key={folder.id} className="flex min-w-0 items-center gap-1.5">
                    <ChevronRight size={12} aria-hidden className="shrink-0" />
                    <span className="truncate">{folder.name}</span>
                  </span>
                ))}
              </nav>
            }
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[20px] leading-7 font-semibold tracking-tight" title={item.name}>
                {item.name}
              </h1>
              {readOnly && <ReadOnlyMark />}
            </div>
          </div>
          <ItemMenu groupId={group.id} item={item} size="header" />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <WorkspaceItemView groupId={group.id} item={item} />
      </div>
    </main>
  );
}

/** The words beside the title of a page that cannot be changed where it is shown. */
function ReadOnlyMark() {
  return <span className="shrink-0 rounded-md bg-active px-1.5 py-0.5 text-[12px] font-medium text-ink-2">Read only</span>;
}

/** A page in the Deleted list, opened read only: its name, and its text with a band that offers "Bring back". */
function DeletedItemPage({ group, page, onBack }: { group: GroupView; page: DeletedPage; onBack: () => void }) {
  // Laid out as a page is, with a thin top bar and the title in the page, but nothing in it can be changed.
  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col bg-surface">
      <div className="flex h-11 shrink-0 items-center gap-2 px-2 text-[12px] text-ink-3 md:px-4">
        <Button variant="quiet" iconOnly className="md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <nav aria-label="Where this is" className="flex min-w-0 flex-1 items-center gap-1.5">
          <button className="shrink-0 hover:text-ink hover:underline" onClick={() => store.showGroup(group.id)}>
            {group.name}
          </button>
          <span aria-hidden>/</span>
          <button className="shrink-0 hover:text-ink hover:underline" onClick={() => store.showDeleted(group.id)}>
            Deleted
          </button>
        </nav>
        <ReadOnlyMark />
      </div>
      <DeletedPageView group={group} page={page} />
    </main>
  );
}

/**
 * An agent's settings, sliding over the page from the right. The page behind
 * stays where it was; Escape, the close button or a click outside closes it.
 */
/**
 * The notice that something the person asked for failed. It stays until it is
 * dismissed or the same action works. It is drawn in the page, and inside the
 * Settings panel while that is open: the panel lies over the page, so a notice
 * drawn only in the page was hidden behind it with its Dismiss button out of reach.
 */
function ProblemNotice({ state, className = "" }: { state: ReturnType<typeof useCatervas>; className?: string }) {
  if (!state.problem) return null;
  return (
    <div role="alert" className={`notice pop-in flex shrink-0 items-center gap-3 py-1 pr-1 pl-3 text-[13px] ${className}`}>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{state.problem}</span>
      {state.problemSignIn?.message === state.problem && (
        <Button
          dense
          onClick={() => {
            const { agentId } = state.problemSignIn!;
            store.dismissProblem();
            store.openSettings(agentId, "harness");
          }}
        >
          Sign in
        </Button>
      )}
      <Button variant="quiet" iconOnly aria-label="Dismiss" title="Dismiss" onClick={() => store.dismissProblem()}>
        <X size={15} aria-hidden />
      </Button>
    </div>
  );
}

/** What a screen reader is told about the questions waiting for the person. */
function waitingWords(agents: AgentView[]): string {
  const waiting = (agent: AgentView) => agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0);
  const asking = agents.filter((agent) => waiting(agent) > 0);
  if (asking.length === 0) return "";
  const count = asking.reduce((sum, agent) => sum + waiting(agent), 0);
  const names = asking.map((agent) => agent.name).join(", ");
  return `${count} ${count === 1 ? "question is" : "questions are"} waiting for your answer, from ${names}.`;
}

function SettingsPanel({
  agent,
  section,
  onClose,
  notice,
  children,
}: {
  agent: AgentView;
  section: SettingsSection;
  onClose: () => void;
  /** The notice of a failure, shown under the panel's heading. */
  notice?: React.ReactNode;
  children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  // The panel slides back out to the right before it is closed, the way it came in.
  const leaving = useRef(false);
  const close = () => {
    if (leaving.current) return;
    leaving.current = true;
    playOut(
      dialog.current,
      [
        { transform: "none", opacity: 1 },
        { transform: "translateX(24px)", opacity: 0 },
      ],
      () => {
        onClose();
        // The keyboard goes back to the button the panel was opened from, not to the page itself.
        requestAnimationFrame(() => returnFocusToOpener(document.getElementById("main-content")));
      },
      { duration: 160, backdrop: true },
    );
  };
  return (
    <dialog
      ref={dialog}
      aria-label={`${section === "details" ? "Details" : "Settings"} of ${agent.name}`}
      onCancel={(event) => {
        event.preventDefault();
        // Escape inside a confirmation or a menu closes that first, not the panel.
        if (document.activeElement?.closest("[role=group], [role=menu]")) return;
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
      onKeyDown={(event) => {
        // Tab goes round inside the panel, so it never walks out into the page behind or the browser's bar.
        if (event.key !== "Tab" || !dialog.current) return;
        const stops = [...dialog.current.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        )].filter((element) => element.offsetParent !== null);
        if (stops.length === 0) return;
        const first = stops[0]!;
        const last = stops[stops.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
      className="sheet fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-full max-w-none md:w-[min(920px,calc(100vw-256px))] border-l border-line bg-canvas p-0 text-ink shadow-pop backdrop:bg-black/40"
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
          <Seal agent={agent} size={28} />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-ink-3">Settings</p>
            <h2 className="truncate text-[16px] leading-6 font-semibold">{agent.name}</h2>
          </div>
          <Button variant="quiet" iconOnly aria-label="Close the settings" title="Close (Esc)" onClick={close}>
            <X size={16} aria-hidden />
          </Button>
        </header>
        {notice}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </dialog>
  );
}

function AgentPage({
  agent,
  sessions,
  sessionId,
  events,
  skills,
  skillCatalog,
  restartWaiting,
  tab,
  onTab: setTab,
  onBack,
  connectors,
  catalog,
}: {
  onBack: () => void;
  connectors: React.ComponentProps<typeof Settings>["connectors"];
  catalog: React.ComponentProps<typeof Settings>["catalog"];
  restartWaiting: boolean;
  skills: React.ComponentProps<typeof Settings>["skills"];
  skillCatalog: React.ComponentProps<typeof Settings>["skillCatalog"];
  /** The open tab, kept by the page above so Settings can lead to the Skills tab. */
  tab: Tab;
  onTab: (tab: Tab) => void;
  agent: AgentView;
  sessions: React.ComponentProps<typeof Chat>["sessions"];
  sessionId: string | null;
  events: React.ComponentProps<typeof Chat>["events"];
}) {
  const tabs = useRef<HTMLDivElement>(null);
  const harnessName = useHarnessName();
  // Why this person cannot open the agent's terminal, where only an Owner may; null when they can.
  const noTerminal = terminalRefusal(agent, useCatervas().people[agent.group?.id ?? ""]?.you.role);
  const picked = () => setTab("chat");
  const { offers } = useCatervas();
  const tabList = agentTabsFor(agent, offers);
  const tabPill = useSlidingPill(tabs, tab);
  const tabPanel = useFadeOnChange<HTMLDivElement>(tab);
  // An agent whose program refused a message for want of a sign-in says so, instead of a plain "Ready".
  const status: Status =
    agent.state === "running" && agent.activity === "idle" && needsSignIn(events, agent.account)
      ? { label: "Needs signing in", tone: "wait", pulse: false }
      : statusOf(agent);
  const running = agent.state === "running";
  const changing = isChanging(agent);

  return (
    <main className="relative flex min-h-0 flex-1 bg-canvas text-ink">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 px-4 pt-4 md:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="quiet"
              className="md:hidden"
              iconOnly
              title="Show the sidebar"
              aria-label="Show the sidebar"
              onClick={onBack}
            >
              <ArrowLeft size={16} aria-hidden />
            </Button>
            <span className="max-sm:hidden">
              <Seal agent={agent} size={30} />
            </span>
            <div className="min-w-0 flex-1">
              {agent.group && (
                <nav aria-label="Where this agent is" className="text-[12px] leading-4 text-ink-3">
                  <button className="hover:text-ink hover:underline" onClick={() => store.showGroup(agent.group!.id)}>
                    {agent.group.name}
                  </button>
                </nav>
              )}
              <div className="flex min-w-0 items-center gap-x-2 max-lg:flex-wrap">
                <h1 className="max-w-full min-w-0 truncate text-[18px] leading-7 font-semibold tracking-tight max-lg:basis-full" title={agent.name}>
                  {agent.name}
                </h1>
                <button
                  className="shrink-0 rounded-[5px]"
                  title="Show the details"
                  onClick={() => store.openSettings(agent.id, "details")}
                >
                  <StatusPill status={status} />
                </button>
                <span
                  className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-line-mid pr-2.5 pl-1 text-[12px] text-ink-2 max-sm:hidden"
                  title={`This agent runs on ${harnessName(agent.harness.id)}`}
                >
                  <HarnessLogo harness={{ id: agent.harness.id, name: harnessName(agent.harness.id) }} size={18} />
                  {harnessName(agent.harness.id)}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {running ? (
                <Button
                  icon={<Square size={12} fill="currentColor" aria-hidden />}
                  disabled={changing}
                  onClick={() => void store.lifecycle(agent.id, "stop")}
                >
                  {wakeButtons(agent)?.sleep ?? "Stop"}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={
                    changing ? (
                      <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Play size={13} fill="currentColor" aria-hidden />
                    )
                  }
                  disabled={changing}
                  aria-busy={changing}
                  onClick={() => void store.lifecycle(agent.id, "start")}
                >
                  {changing ? (agent.state === "stopping" ? (wakeButtons(agent) ? "Going to sleep…" : "Stopping…") : wakeButtons(agent) ? "Waking up…" : "Starting…") : (wakeButtons(agent)?.wake ?? "Start")}
                </Button>
              )}
              <AgentMenuButton agent={agent} withOpen={false} size="header" />
            </div>
          </div>
          {sleepsWhenIdle(agent) && <WakeLine agent={agent} className="mt-2" />}
          <div
            ref={tabs}
            role="tablist"
            aria-label="Views of this agent"
            className="relative mt-3 flex items-center gap-1 border-b border-line pb-2 max-sm:hidden"
            onKeyDown={(event) => {
              // Arrow keys move between the tabs, as in any tab list.
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (step === 0) return;
              event.preventDefault();
              const next = tabList[(tabList.indexOf(tab) + step + tabList.length) % tabList.length]!;
              setTab(next);
              tabs.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
            }}
          >
            <span ref={tabPill} aria-hidden className="slide-pill" />
            {tabList.map((id) => (
              <button
                key={id}
                id={`tab-${id}`}
                role="tab"
                data-chosen={tab === id ? "" : undefined}
                aria-selected={tab === id}
                aria-controls="agent-view"
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                className={`relative inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium pointer-coarse:h-11 transition-colors ${
                  tab === id ? "text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
                }`}
              >
                <span aria-hidden className="inline-flex shrink-0">
                  {AGENT_TAB_ICONS[id]}
                </span>
                {TAB_LABELS[id]}
              </button>
            ))}
          </div>
          <div className="mt-3 border-b border-line sm:hidden" />
        </header>

        <div ref={tabPanel} id="agent-view" role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
          {tab === "jobs" && !agent.group ? (
            <AgentJobsView agent={agent} agents={[agent]} />
          ) : sleepsWhenIdle(agent) && tab === "skills" ? (
            // An agent in the cloud has the ready-made skills, added one at a time or with an ecosystem. Its terminal is the
            // usual one, which the cloud host answers at the same address as a computer's own Catervas.
            <CloudSkills agent={agent} />
          ) : sleepsWhenIdle(agent) && tab === "connectors" ? (
            <CloudConnections agent={agent} />
          ) : tab === "terminal" && noTerminal ? (
            // A Member is told who may open a terminal; no connection is tried, so no "could not be started" notice.
            <p role="status" className="mx-auto max-w-xl px-6 py-16 text-[14px] text-pretty text-ink-2">
              {noTerminal}
            </p>
          ) : tab === "terminal" ? (
            <Terminal agent={agent} session={sessionId} />
          ) : tab === "customize" ? (
            <CustomizePage agent={agent} restartWaiting={restartWaiting} onOpenSkills={() => setTab("skills")} />
          ) : tab === "connectors" ? (
            <AgentConnectors agent={agent} />
          ) : tab === "loops" && offers.loops ? (
            <LoopsView agent={agent} />
          ) : tab === "skills" ? (
            <SkillsPage agent={agent} shelf={skills} catalog={skillCatalog} restartWaiting={restartWaiting} />
          ) : (
            <>
              <ConversationBar agent={agent} sessions={sessions} sessionId={sessionId} onPick={picked} />
              <Chat
                agent={agent}
                sessions={sessions}
                sessionId={sessionId}
                events={events}
                onOpenSettings={(section) => store.openSettings(agent.id, section)}
              />
            </>
          )}
        </div>
      </div>
    </main>
  );
}

type Tab = AgentTab;
const TAB_LABELS = AGENT_TAB_LABELS;

/**
 * The Customize tab of an agent: all of its settings in the page itself, opening on its instruction files, where
 * files such as RULES.md are added. Its permissions are under Safety. It is the same as the settings panel, which a
 * menu opens over any page; while this tab is showing, a menu's choice of section opens here instead.
 */
function CustomizePage({
  agent,
  restartWaiting,
  onOpenSkills,
}: {
  agent: AgentView;
  restartWaiting: boolean;
  onOpenSkills: () => void;
}) {
  const state = useCatervas();
  const [section, setSection] = useState<SettingsSection>("instructions");
  // "Delete…" in a menu still opens the panel, where the question is already showing.
  const asked = state.settingsPanel?.agentId === agent.id && !state.settingsPanel.confirmDelete ? state.settingsPanel : null;
  useEffect(() => {
    if (!asked) return;
    setSection(asked.section);
    store.closeSettings();
  }, [asked]);
  return (
    <Settings
      agent={agent}
      startSection={section}
      toolchains={state.toolchains}
      connectors={state.connectors}
      skills={state.skills}
      skillCatalog={state.skillCatalog}
      catalog={state.catalog}
      github={state.github}
      accounts={state.harnessAccounts}
      restartWaiting={restartWaiting}
      onOpenSkills={onOpenSkills}
    />
  );
}

