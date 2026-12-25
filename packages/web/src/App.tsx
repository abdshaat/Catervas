import {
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
  Square,
  Sun,
  X,
  Menu as MenuIcon,
} from "lucide-react";
import { JoiningNotice } from "./JoiningNotice";
import { UpdateNotice } from "./UpdateNotice";
import { updateRuns } from "./updateNoticeLogic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { pending, watchRequests } from "./requestProgress";
import { useFadeOnChange, useSlidingPill } from "./motion";
import type { AgentView, DeletedPage, GroupView } from "@catervas/daemon";
import { Chat } from "./Chat";
import { CommandBar } from "./CommandBar";
import { ConversationBar } from "./Conversations";
import { Discord } from "./Discord";
import { AgentConnectors } from "./AgentConnectors";
import { ChatGptConnectors } from "./ChatGptConnectors";
import { ClaudeConnectors } from "./ClaudeConnectors";
import { GlobalSettings } from "./GlobalSettings";
import { VoiceTyping } from "./VoiceTyping";
import { Groups } from "./Groups";
import { Home } from "./Home";
import { WaitingOnYou } from "./Waiting";
import { agentsOn, spaceOn } from "./Shell";
import { ShowSidebarButton, Sidebar } from "./Sidebar";
import { ConversationSidebar } from "./ConversationSidebar";
import { useHistoryShown } from "./conversationSidebarChoice";
import { LOOSE_SPACE } from "./space";
import { waitingOnYouCount } from "./threadsLogic";
import { Library } from "./Library";
import { AgentMenuButton, AGENT_TAB_ICONS } from "./Menu";
import { agentTabsFor, AGENT_TAB_LABELS, onAgentTabWanted, type AgentTab } from "./agentTabs";
import { ItemMenu } from "./ItemMenu";
import { COMMAND_KEY, waitingCount } from "./Rail";
import { Connectors, Settings } from "./Settings";
import { AgentJobsView } from "./JobsView";
import { LoopsView } from "./LoopsView";
import { SkillsPage } from "./Skills";
import { startWords } from "./startWords";
import { store, useCatervas, type SettingsSection } from "./store";
import { Terminal } from "./Terminal";
import { setThemeChoice, useThemeChoice } from "./theme";
import { Button, buttonClass, LogoLockup, LogoMark, PageHeader, Seal, StatusPill, statusOf, useHarnessName, type Status } from "./ui";
import { needsSignIn } from "./chatLogic";
import { HarnessLogo } from "./InstallPrograms";
import { Welcome } from "./Welcome";
import { isChanging } from "./agentState";
import { AgentsOverview } from "./AgentsOverview";
import { WorkspaceItemView } from "./WorkspaceItem";
import { PagePath } from "./PagePath";
import { DeletedList, DeletedPageView } from "./DeletedPages";
import { artifactsOf, itemsOf } from "./workspaceItems";
import { FirstUseQuestion, useFirstUseTicks } from "./FirstUse";
import { AccountStart } from "./AccountStart";
import { useStartDraft } from "./startDraft";
import { asksForAccount, canStartSignIn } from "./catervasAccountLogic";
import { QuickStart } from "./QuickStart";
import { OwnAppSetup } from "./OwnAppSetup";

function RequestProgress() {
  const active = useSyncExternalStore(watchRequests, pending, pending);
  return active ? (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 bg-focus">
      <span className="sr-only">Request in progress</span>
    </div>
  ) : null;
}

export function App() {
  const state = useCatervas();
  // On a phone the list covers the page. An address that names a page, such as a link to Waiting on you, opens on that
  // page; only the bare address opens on the list.
  const [narrow, setNarrow] = useState<"list" | "agent">(() => (typeof window !== "undefined" && window.location.pathname !== "/" ? "agent" : "list"));
  const [commandOpen, setCommandOpen] = useState(false);
  const [railHidden, setRailHidden] = useRailHidden();
  const historyShown = useHistoryShown();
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

  // On a phone, opening a workspace, a page or the Agents page moves on from the sidebar to it.
  const opened =
    state.page === "groups"
      ? `groups:${state.selectedGroupId}`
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
  // Its threads too, for the count beside Waiting on you and the requests beside a chat (threads, 19 December 2026).
  // The quick start fills the window until the agent is connected, also once its workspace is made.
  const [starting, setStarting] = useState(false);
  const threadsHeld = spaceGroupId !== null && state.threads[spaceGroupId] !== undefined;
  useEffect(() => {
    if (spaceGroupId !== null && !threadsHeld && state.phase === "ready" && state.offers.agents) void store.loadThreads(spaceGroupId, true);
  }, [spaceGroupId, threadsHeld, state.phase, state.offers.agents]);

  if (state.phase === "loading") {
    return (
      <main aria-busy className="flex h-full items-center justify-center">
        <LogoMark size={36} className="pulse text-ink-3" />
        <span className="sr-only">Loading Catervas…</span>
      </main>
    );
  }
  if (state.phase === "signed-out" || state.phase === "offline") {
    return (
      <Notice
        title={state.phase === "offline" ? "Catervas is not answering" : "Open Catervas from its own link"}
        body={
          state.phase === "offline"
            ? startWords.offline
            : startWords.signedOut
        }
      />
    );
  }

  const agent = state.agents.find((candidate) => candidate.id === state.selectedAgentId);
  const noAgents = state.agents.length === 0;
  // The sidebar appears once there is anything to list in it: an agent or a workspace.
  const empty = noAgents && state.groups.length === 0;
  const noRail = empty || starting;
  // On a narrow screen there is room for the sidebar or for one page, not both.
  const showList = narrow === "list" && !noRail;
  const openAgent = (agentId: string) => {
    setNarrow("agent");
    void store.selectAgent(agentId);
  };
  const itemGroup = state.selectedItem ? state.groups.find((group) => group.id === state.selectedItem!.groupId) : undefined;
  const item = itemGroup ? itemsOf(itemGroup)?.find((each) => each.id === state.selectedItem!.itemId) : undefined;
  // A page in the Deleted list, opened from the list or from a link to it, is shown read only (stage 4).
  const deletedItem = itemGroup && !item ? (itemGroup.deletedPages ?? []).find((each) => each.id === state.selectedItem!.itemId) : undefined;
  const deletedGroup = state.page === "deleted" ? state.groups.find((group) => group.id === state.selectedGroupId) : undefined;
  // One workspace fills the screen at a time (the owner's choice of 2026-11-22).
  const space = spaceOn(state);
  const agentsHere = agentsOn(space, state.agents, state.groups);
  // The workspace's unsettled threads; for the agents in no workspace, and until the threads are read, the approvals
  // and questions waiting as before.
  const waitingHere = waitingOnYouCount(spaceGroupId === null ? undefined : state.threads[spaceGroupId], waitingCount(agentsHere), spaceGroupId === null ? 0 : (state.notices[spaceGroupId]?.length ?? 0));

  return (
    <div className="fade-in flex h-full bg-canvas">
      {!noRail && railHidden && <ShowSidebarButton onShow={() => setRailHidden(false)} />}
      <div className="flex min-w-0 flex-1 flex-col">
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
        <Sidebar
          space={space}
          waiting={waitingHere}
          onSearch={() => setCommandOpen(true)}
          onHide={() => setRailHidden(true)}
          onShown={() => setNarrow("agent")}
          // It slides in from the left each time it is shown again (styles.css).
          className={`slide-from-left ${showList ? "flex" : "hidden"} ${railHidden ? "md:hidden" : "md:flex"}`}
        />
      )}
      {/* The open agent's conversations, in a second sidebar beside the first on a wide screen (owner, 19 December 2026).
          It hides with the sidebar, so that the Show button at the top left never covers it. */}
      {!noRail && !railHidden && historyShown && state.offers.agents && state.page === "agents" && agent && !agent.jobsOnly && (
        <ConversationSidebar key={agent.id} agent={agent} onShown={() => setNarrow("agent")} className="slide-from-left hidden lg:flex" />
      )}
      <RequestProgress />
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
      <div ref={pageArea} id="main-content" tabIndex={-1} className={`min-w-0 flex-1 flex-col outline-none ${showList ? "hidden md:flex" : "flex"} ${railHidden && !noRail ? "sidebar-hidden" : ""}`}>
        <ConnectionLine state={state} />
        {state.offers.updates && <UpdateNotice />}
        {/* The Settings panel covers the page, so while it is open the notice is shown inside it instead. */}
        <ProblemNotice state={state} className="mx-4 mt-4 md:mx-6" />
        {/* While a person has no workspace, and may make one, the start page asks for their first project. */}
        {state.firstUse && (empty || state.askingFirstUse) ? (
          <StartPage empty={empty} onQuick={setStarting} />
        ) : state.page === "library" ? (
          <Library
            key={space}
            workspaceTargets={new Set([...agentsHere.map((agent) => agent.id), ...(spaceGroupId ? [spaceGroupId] : [])])}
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
        ) : state.page === "item" && itemGroup && state.selectedItem?.itemId.startsWith("opening-") ? (
          <main className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-3">
            <Button variant="quiet" className="self-start" onClick={() => store.showArtifacts(itemGroup.id)}>Back to Artifacts</Button>
            <p role="status" className="text-[13px] text-ink-2">
              {state.selectedItem.itemId.startsWith("opening-sheet-") ? "Opening the sheet…" : "Opening the page…"}
            </p>
          </main>
        ) : state.page === "item" && itemGroup && item ? (
          <ItemPage group={itemGroup} item={item} onBack={() => setNarrow("list")} />
        ) : state.page === "item" && itemGroup && deletedItem && deletedItem.kind !== "page" ? (
          <DeletedList group={itemGroup} onBack={() => setNarrow("list")} />
        ) : state.page === "item" && itemGroup && deletedItem ? (
          <DeletedItemPage group={itemGroup} page={deletedItem} onBack={() => setNarrow("list")} />
        ) : deletedGroup ? (
          <DeletedList group={deletedGroup} onBack={() => setNarrow("list")} />
        ) : state.page === "groups" || state.page === "item" ? (
          <Groups
            harnesses={state.harnesses}
            containers={state.containers}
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
            github={state.github}
            space={spaceGroupId}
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
            groups={state.groups}
            sessions={state.sessions}
            onOpen={openAgent}
            onBack={() => setNarrow("list")}
          />
        ) : (
          <Welcome
            harnesses={state.harnesses}
            containers={state.containers}
            onPage={(page) => store.showPage(page)}
          />
        )}
      </div>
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
  library: "Catervas Skills & Connectors",
  discord: "Discord",
  voice: "Voice typing",
  settings: "Settings",
  deleted: "Deleted artifacts",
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
        : state.page === "groups" && state.workspaceTab === "design-system" && state.openDesignSystem && group
          ? // An open design system names the tab, as an open page does.
            (artifactsOf(group).find((each) => each.id === state.openDesignSystem)?.name ?? group.name)
        : state.page === "groups"
          ? (group?.name ?? "Workspaces")
          : state.page === "item"
            ? (item?.name ?? group?.name ?? null)
            : (PAGE_TITLES[state.page] ?? null);
  // The count of waiting questions is from when the page last heard from Catervas, so it is shown only while signed in.
  const waiting = state.phase === "ready" ? waitingCount(state.agents) : 0;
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
 * A line across the top of the page while the dashboard cannot reach Catervas,
 * or when it started without one of its parts. Without it nothing on the page
 * said that the connection was lost: agents went on showing "Ready" or
 * "Working", and a message typed meanwhile quietly joined the waiting list.
 */
function ConnectionLine({ state }: { state: ReturnType<typeof useCatervas> }) {
  // An update stops Catervas for a moment. Its own line says so.
  if (state.connection === "lost" && (state.updatePressedAt !== null || updateRuns(state.update))) return null;
  if (state.connection === "lost") {
    return (
      <div role="status" aria-live="polite" className="notice mx-4 mt-4 flex shrink-0 items-center gap-2.5 px-3 py-2 text-[13px] md:mx-6">
        <LoaderCircle size={15} aria-hidden className="pulse shrink-0" />
        <span className="min-w-0 flex-1">
          {startWords.lost}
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

/** A workspace's open page: where it is, its name and menu, and its body. */
function ItemPage({
  group,
  item,
  onBack,
}: {
  group: Parameters<typeof itemsOf>[0];
  item: NonNullable<ReturnType<typeof itemsOf>>[number];
  onBack: () => void;
}) {
  // A page lays out its own top bar and title, as Notion does, on the plain surface of a page (2026-11-19).
  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col bg-surface">
      <WorkspaceItemView
        groupId={group.id}
        item={item}
        pageTop={
          <>
            <Button variant="quiet" iconOnly className="shrink-0 md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
              <MenuIcon size={16} aria-hidden />
            </Button>
            <PagePath group={group as GroupView} page={item} />
          </>
        }
        pageMenu={<ItemMenu groupId={group.id} item={item} size="header" />}
      />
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
      <div className="page-bar flex h-12 shrink-0 items-center gap-2 px-2 text-[12px] text-ink-3 md:px-4">
        <Button variant="quiet" iconOnly className="shrink-0 md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
          <MenuIcon size={16} aria-hidden />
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
            const groupId = state.agents.find((agent) => agent.id === agentId)?.group?.id;
            store.dismissProblem();
            if (groupId) store.showGroup(groupId, "settings");
            else store.openSettings(agentId, "general");
          }}
        >
          Open the Model center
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
  const picked = () => setTab("chat");
  const { offers } = useCatervas();
  // The Terminal tab left the header with the redesign of 16 December 2026 (the owner's decision of 28 November that
  // the terminal leaves); the agent's ⋯ menu still opens it, and while it is open its tab shows where the person is.
  const tabList = agentTabsFor(agent, offers).filter((each) => each !== "terminal" || tab === "terminal");
  // In a chat the header also names the conversation. With the tab of the person's own account there too, the words of every tab would
  // push the last ones out of sight, so on a middling screen only the open tab and that one keep theirs.
  const tight = tab === "chat" && tabList.some(isAccountTab);
  const tabPill = useSlidingPill(tabs, tab);
  // On a narrow screen the row of tabs scrolls, and the open tab must be in sight.
  useEffect(() => {
    const row = tabs.current;
    const chosen = row?.querySelector<HTMLElement>(`#tab-${tab}`);
    if (!row || !chosen) return;
    const inSight = chosen.offsetLeft >= row.scrollLeft && chosen.offsetLeft + chosen.offsetWidth <= row.scrollLeft + row.clientWidth;
    if (!inSight) row.scrollLeft = chosen.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2;
  }, [tab]);
  const tabPanel = useFadeOnChange<HTMLDivElement>(tab);
  // An agent whose program refused a message for want of a sign-in says so, instead of a plain "Ready".
  const status: Status =
    agent.state === "running" && agent.activity === "idle" && needsSignIn(events)
      ? { label: "Needs a model", tone: "wait", pulse: false }
      : statusOf(agent);
  const running = agent.state === "running";
  const changing = isChanging(agent);

  return (
    <main className="relative flex min-h-0 flex-1 bg-canvas text-ink">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* One thin header, as in the redesign of 16 December 2026: the agent, its state, its parts and Start or Stop. */}
        <header className="shrink-0 border-b border-line">
          <div className="page-bar flex h-12 items-center gap-2 pr-3 pl-4 md:pl-5">
            <Button variant="quiet" className="shrink-0 md:hidden" iconOnly title="Show the sidebar" aria-label="Show the sidebar" onClick={onBack}>
              <MenuIcon size={16} aria-hidden />
            </Button>
            <div className="flex min-w-[5rem] flex-1 items-center gap-2 md:flex-none">
              <Seal agent={agent} size={18} />
              <h1 className="min-w-0 truncate font-sans text-[14px] font-semibold tracking-[-0.01em]" title={agent.name}>
                {agent.name}
              </h1>
              <button className="shrink-0 rounded-full max-sm:hidden" title={`${status.label}. Show the details`} onClick={() => store.openSettings(agent.id, "details")}>
                <StatusPill status={status} />
              </button>
            </div>
            {/* The open conversation and its menu sit in the header, as on claude.ai, so the chat has no second bar. */}
            {tab === "chat" && (
              <div className="flex min-w-0 items-center gap-1 max-md:hidden">
                <ChevronRight size={14} aria-hidden className="shrink-0 text-ink-3" />
                <ConversationBar agent={agent} sessions={sessions} sessionId={sessionId} onPick={picked} inHeader />
              </div>
            )}
            <div
              ref={tabs}
              role="tablist"
              aria-label="Views of this agent"
              className="relative ml-auto flex min-w-0 items-center gap-0.5 overflow-x-auto"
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
                  aria-label={TAB_LABELS[id]}
                  title={TAB_LABELS[id]}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  className={`relative inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium transition-colors pointer-coarse:h-11 ${
                    tab === id ? "text-ink" : "text-ink-3 hover:bg-hover hover:text-ink"
                  }`}
                >
                  <span aria-hidden className="inline-flex shrink-0 [&_svg]:size-[14px]">
                    {AGENT_TAB_ICONS[id]}
                  </span>
                  <span className={tight && id !== tab && !isAccountTab(id) ? "max-2xl:hidden" : "max-xl:hidden"}>{TAB_LABELS[id]}</span>
                </button>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-1 pl-1">
              {running ? (
                <Button dense icon={<Square size={11} fill="currentColor" aria-hidden />} disabled={changing} onClick={() => void store.lifecycle(agent.id, "stop")}>
                  Stop
                </Button>
              ) : agent.retired !== undefined ? null : (
                <Button
                  dense
                  variant="primary"
                  icon={
                    changing ? (
                      <LoaderCircle size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Play size={12} fill="currentColor" aria-hidden />
                    )
                  }
                  disabled={changing}
                  aria-busy={changing}
                  onClick={() => void store.lifecycle(agent.id, "start")}
                >
                  {changing ? (agent.state === "stopping" ? "Stopping…" : "Starting…") : "Start"}
                </Button>
              )}
              <AgentMenuButton agent={agent} withOpen={false} size="header" />
            </div>
          </div>
        </header>

        <div ref={tabPanel} id="agent-view" role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
          {tab === "jobs" && !agent.group ? (
            <AgentJobsView agent={agent} agents={[agent]} />
          ) : tab === "terminal" ? (
            <Terminal agent={agent} />
          ) : tab === "customize" ? (
            <CustomizePage agent={agent} restartWaiting={restartWaiting} onOpenSkills={() => setTab("skills")} onOpenConnectors={() => setTab("connectors")} />
          ) : tab === "connectors" ? (
            <AgentConnectors agent={agent} />
          ) : tab === "claude-connectors" && agent.claudeConnectors ? (
            <ClaudeConnectors key={agent.id} agent={agent} />
          ) : tab === "chatgpt-connectors" && agent.chatgptConnectors ? (
            <ChatGptConnectors key={agent.id} agent={agent} />
          ) : tab === "loops" && offers.loops ? (
            <LoopsView agent={agent} />
          ) : tab === "skills" ? (
            <SkillsPage key={agent.id} agent={agent} shelf={skills} catalog={skillCatalog} restartWaiting={restartWaiting} />
          ) : (
            <>
              {/* On a phone the header has no room for the conversation, so it keeps its own bar there. */}
              <div className="md:hidden">
                <ConversationBar agent={agent} sessions={sessions} sessionId={sessionId} onPick={picked} />
              </div>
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
/** The tab of the account that the person has with the maker of the agent's program. An agent has at most one. */
const isAccountTab = (tab: Tab) => tab === "claude-connectors" || tab === "chatgpt-connectors";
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
  onOpenConnectors,
}: {
  agent: AgentView;
  restartWaiting: boolean;
  onOpenSkills: () => void;
  onOpenConnectors: () => void;
}) {
  const state = useCatervas();
  // The section asked for by a menu, the state pill or a notice, with a number that changes on each ask, so that asking
  // for the section already chosen still opens it. "Delete…" asks with the delete question already showing.
  const [ask, setAsk] = useState<{ section: SettingsSection; confirmDelete: boolean; n: number }>({ section: "instructions", confirmDelete: false, n: 0 });
  const asked = state.settingsPanel?.agentId === agent.id ? state.settingsPanel : null;
  useEffect(() => {
    if (!asked) return;
    setAsk((before) => ({ section: asked.section, confirmDelete: asked.confirmDelete === true, n: before.n + 1 }));
    store.closeSettings();
  }, [asked]);
  return (
    <Settings
      agent={agent}
      startSection={ask.section}
      askedAt={ask.n}
      confirmDelete={ask.confirmDelete}
      toolchains={state.toolchains}
      connectors={state.connectors}
      skills={state.skills}
      skillCatalog={state.skillCatalog}
      catalog={state.catalog}
      github={state.github}
      restartWaiting={restartWaiting}
      onOpenSkills={onOpenSkills}
      onOpenConnectors={onOpenConnectors}
    />
  );
}


/**
 * The page a person with no workspace sees: the quick start, or the longer page that asks for the project's name, kind
 * and GitHub account when they choose it. Decided once when it opens, because making the workspace must not change it.
 */
function StartPage({ empty, onQuick }: { empty: boolean; onQuick: (quick: boolean) => void }) {
  const { firstUse, askingFirstUse, offers, accountRead, account, me } = useCatervas();
  const [first] = useState(empty && !firstUse?.asked);
  const draft = useStartDraft();
  const [later, setLater] = useState(false);
  const [resuming, setResuming] = useState(false);
  const canQuick = empty && offers.agents && offers.workspaceStarter;
  const [quick, setQuick] = useState(canQuick);
  useEffect(() => {
    onQuick(quick);
    return () => onQuick(false);
  }, [quick, onQuick]);
  if (first && !accountRead) return <main className="h-full" aria-busy />;
  const canSignIn = first && empty && canStartSignIn(me, account);
  if (first && (asksForAccount(me, account, later) || (resuming && canSignIn))) {
    return <AccountStart resume={resuming} onDone={(signedIn) => {
      if (!signedIn) void store.skipWelcome();
      setResuming(false);
      setLater(true);
    }} />;
  }
  async function resumeSignIn() {
    if (await store.signInAccount()) setResuming(true);
  }
  if (quick) return <QuickStart draft={draft} onSteps={() => setQuick(false)} onAccount={canSignIn ? resumeSignIn : undefined} />;
  return <FirstUseQuestion draft={draft} onQuick={canQuick ? () => setQuick(true) : undefined} again={askingFirstUse && firstUse?.asked === true && !empty} />;
}
