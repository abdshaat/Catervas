import { GitHubConnectPanel } from "./GitHubConnect";
import { GitHubMark } from "./WorkspaceGitHub";
import { Archive, ArrowLeft, ShieldCheck, Bot, Check, ChevronRight, FileText, Folder, FolderPlus, GalleryVerticalEnd, Image as ImageIcon, Layers, MessageSquare, Plus, Share2, Sheet, Trash2 } from "lucide-react";
import { PagesDashboard } from "./PagesDashboard";
import { FilesDashboard } from "./FilesDashboard";
import { WhiteboardsDashboard } from "./WhiteboardsDashboard";
import { useEffect, useRef, useState } from "react";
import { useFadeOnChange, useSlidingPill } from "./motion";
import { MAIN_TABS, tabRow, useAddedTabs } from "./tabRow";
import { FloatingMenu, MENU_ITEM, MenuSeparator, anchorBelow } from "./Menu";
import type {
  AgentView,
  BoardView,
  CatalogEntry,
  GroupView,
  SessionView,
  HarnessAccount,
  HarnessView,
  LibraryConnector,
  SkillCatalogEntry,
  SkillInfo,
} from "@catervas/daemon";
import { GoalPanel } from "./GoalPanel";
import { ConnectorAccess, FirstDayHomeNote } from "./ConnectorAccess";
import { NewWorkspaceCard } from "./NewWorkspaceCard";
import { Panel, PanelEmpty, RecentList, SharedAccess, StateBar, usePeek } from "./Dashboard";
import { AgentListRow } from "./Home";
import { HomeHero } from "./HomePrompt";
import { PageMark } from "./PageTree";
import { ConnectorsSymbol, PagesSymbol, ScheduleSymbol, SkillsSymbol } from "./placeSymbols";
import { groupJobCount, recentConversations, runningCount } from "./overview";
import { FolderMenu, ItemMenu } from "./Folders";
import { FOLDER_TONE, iconFor, MAKE_TONE, toneFor } from "./itemIcon";
import { NewAgent, WorkspaceMark, WorkspaceMenu } from "./Rail";
import { AgentsNotOfferedText } from "./NotOffered";
import {
  foldersIn,
  foldersOf,
  itemsIn,
  itemsOf,
  CREATIVE_SIZES,
  itemLabel,
  type Makeable,
  recentItems,
  trailTo,
  type WorkspaceItemSummary,
} from "./workspaceItems";
import { Connectors, GitHubSection, Section, Skills } from "./Settings";
import { WorkspaceGitHubButton } from "./WorkspaceGitHub";
import { store, useCatervas, type State, type WorkspaceTab } from "./store";
import { KanbanView } from "./Kanban";
import { JobsComingUp, JobsView, useListedJobs } from "./JobsView";
import { MonthSpending } from "./MonthSpending";
import { EmailView } from "./Email";
import { ActivityView } from "./Activity";
import { WorkspaceDeleteQuestion } from "./WorkspaceDelete";
import { Checklist } from "./FirstUse";
import { CustomiseCards, homeCardsFor, PinnedCard, useHiddenCards, WaitingCard } from "./HomeCards";
import { MembersView } from "./Members";
import { WorkspaceKeysView } from "./WorkspaceKeys";
import { WorkspaceExport } from "./WorkspaceExport";
import { VisibilityApp, VisibilityInvite } from "./Visibility";
import { DesignSystemApp } from "./DesignSystem";
import { WorkspaceNameSection, WorkspaceSettings } from "./WorkspaceSettings";
import { WorkspaceHandover } from "./WorkspaceHandover";
import { mayInvite, mayMakeWorkspaces, mayManagePeople, showsMembers } from "./people";
import { CloudWorkspaceGitHubButton } from "./CloudWorkspaceGitHub";
import { Button, FIELD, PageHeader, ROW, rowTone, Seal, StatusDot, statusOf } from "./ui";

/** A form's button becomes the main button once there is something to send. */
const lead = (ready: boolean) => (ready ? "primary" : "plain");
// The GitHub button at the end of the tab row: on a phone only GitHub's mark shows, so the tabs keep their room. The
// button keeps its name and tooltip. The ">" keeps the rule off the words in the GitHub window opened from it.
const GITHUB_SLOT = "ml-auto flex min-w-0 shrink-0 items-center pl-2 max-sm:pl-1 max-sm:[&>button>span]:hidden max-sm:[&>button]:px-2";

/**
 * Workspaces (called groups in the code and the API): agents that can all use
 * one GitHub account, one set of connectors and one set of skills. Signing in
 * is done once, here, for every agent in the workspace. An agent is made inside
 * a workspace; it cannot be moved into one later.
 */
export function Groups({
  groups,
  selectedId,
  agents,
  harnesses,
  containers,
  accounts,
  connectors,
  skills,
  skillCatalog,
  catalog,
  github,
  restartWaiting,
  boards,
  sessions,
  onBack,
  alwaysBack = false,
}: {
  groups: GroupView[];
  /** The group to show. When it names none, the first group is shown. */
  selectedId: string | null;
  agents: AgentView[];
  /** What is needed to make a new agent inside a group. */
  harnesses: HarnessView[];
  containers: boolean;
  accounts: HarnessAccount[];
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  /** The ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  catalog: CatalogEntry[];
  github: State["github"];
  /** Agents with a change that takes effect only when they next start. */
  restartWaiting: Record<string, boolean>;
  /** Whiteboards and conversations the store holds, for the workspace's overview. */
  boards: Record<string, BoardView>;
  sessions: Record<string, SessionView[]>;
  onBack: () => void;
  /** Show the way back on wide screens too, for when there is no left column. */
  alwaysBack?: boolean;
}) {
  const group = groups.find((candidate) => candidate.id === selectedId) ?? groups[0];
  // Running agents with a change they have not picked up yet, such as a
  // connector that was just added to their group.
  const waiting = agents.filter((agent) => agent.state === "running" && restartWaiting[agent.id]);
  if (group && !alwaysBack) {
    return (
      <Workspace
        key={group.id}
        group={group}
        agents={agents}
        waiting={waiting}
        harnesses={harnesses}
        containers={containers}
        accounts={accounts}
        connectors={connectors}
        skills={skills}
        skillCatalog={skillCatalog}
        catalog={catalog}
        github={github}
        boards={group.boards.map((each) => boards[`board:${each.id}`])}
        sessions={sessions}
        onBack={onBack}
      />
    );
  }
  return (
    <main className="fade-in min-h-0 flex-1 overflow-y-auto">
      {/* With no sidebar beside it, the page sits in the middle of the window. */}
      <div className={`w-full max-w-3xl ${alwaysBack ? "mx-auto" : ""}`}>
        <PageHeader
          title={group ? group.name : "Workspaces"}
          subtitle={
            group
              ? group.members.length === 0
                ? "No agent yet. The workspace's agent, and any agents that only run its jobs, use its GitHub, connectors and skills."
                : group.members.length === 1
                  ? "The workspace's agent uses this workspace's GitHub, connectors and skills."
                  : "The workspace's agent, and any agents that only run its jobs, use this workspace's GitHub, connectors and skills."
              : "A workspace gives its agent one GitHub account, one set of connectors and one set of skills."
          }
          onBack={onBack}
          alwaysBack={alwaysBack}
        />
        <div className="space-y-4 px-4 pb-10 md:px-6">
          {waiting.length > 0 && (
            <div role="status" className="notice flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1">
                Changes are waiting. They take effect when{" "}
                {waiting.length === 1 ? `${waiting[0]!.name} restarts` : `these ${waiting.length} agents restart`}.
              </span>
              <Button
                variant="primary"
                onClick={() => {
                  for (const agent of waiting) void store.lifecycle(agent.id, "restart");
                }}
              >
                Restart now
              </Button>
            </div>
          )}
          {alwaysBack && groups.length > 1 && (
            <ul aria-label="Workspaces" className="flex flex-wrap gap-1">
              {groups.map((each) => (
                <li key={each.id}>
                  <button
                    onClick={() => store.showGroup(each.id)}
                    aria-current={each.id === group?.id ? "true" : undefined}
                    className={`${ROW} !w-auto !px-3 ${rowTone(each.id === group?.id)}`}
                  >
                    {each.name}
                    <span className="text-[12px] text-ink-3">{each.members.length}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {group && (
            <Group
              key={group.id}
              group={group}
              agents={agents}
              harnesses={harnesses}
              containers={containers}
              accounts={accounts}
              connectors={connectors}
              skills={skills}
              skillCatalog={skillCatalog}
              catalog={catalog}
              github={github}
            />
          )}
          {(groups.length === 0 || alwaysBack) && <NewGroup first={groups.length === 0} />}
        </div>
      </div>
    </main>
  );
}


/**
 * The + beside a workspace's tabs: the tabs that are not in the row, such as List or Schedule. Choosing one
 * puts it in the row and opens it; a tab already put there can be taken off again. A tab opened from elsewhere, such
 * as Schedule from the sidebar, shows in the row while it is open, and the menu offers to keep it there.
 */
function MoreTabs({
  choices,
  added,
  visiting,
  onAdd,
  onRemove,
}: {
  choices: { id: WorkspaceTab; label: string }[];
  added: WorkspaceTab[];
  visiting: WorkspaceTab | null;
  onAdd: (id: WorkspaceTab) => void;
  onRemove: (id: WorkspaceTab) => void;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const inRow = choices.filter((each) => added.includes(each.id));
  const off = choices.filter((each) => !added.includes(each.id));
  const run = (action: () => void) => () => {
    close(false);
    action();
  };
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label="Add a tab"
        title="Add a tab"
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 240)))}
        className={`flex size-8 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-hover hover:text-ink pointer-coarse:size-11 ${at ? "bg-hover text-ink" : ""}`}
      >
        <Plus size={16} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} label="Tabs" width={240} onClose={close} opener={opener}>
          {off.length > 0 && (
            <>
              <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Add a tab</p>
              {off.map((each) => (
                <button key={each.id} role="menuitem" tabIndex={-1} className={MENU_ITEM} onClick={run(() => onAdd(each.id))}>
                  <Plus size={15} aria-hidden className="text-ink-3" />
                  <span className="min-w-0 flex-1 truncate">{each.label}</span>
                  {each.id === visiting && <span className="text-[11px] text-ink-3">Open now</span>}
                </button>
              ))}
            </>
          )}
          {/* The owner's decision of 29 November 2026: the Calendar comes after the launch, greyed out until then. Email came back on 5 December 2026. */}
          <MenuSeparator />
          <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Coming soon</p>
          {["Calendar"].map((label) => (
            <button key={label} role="menuitem" tabIndex={-1} disabled aria-disabled title="Coming soon" className={MENU_ITEM}>
              <Plus size={15} aria-hidden className="text-ink-3 opacity-50" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
            </button>
          ))}
          {inRow.length > 0 && (
            <>
              <MenuSeparator />
              <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Added to the row</p>
              {inRow.map((each) => (
                <button
                  key={each.id}
                  role="menuitemcheckbox"
                  aria-checked
                  tabIndex={-1}
                  className={MENU_ITEM}
                  title={`Take ${each.label} off the row`}
                  onClick={run(() => onRemove(each.id))}
                >
                  <Check size={15} aria-hidden className="text-ink-3" />
                  <span className="min-w-0 flex-1 truncate">{each.label}</span>
                </button>
              ))}
            </>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * One workspace's page. The overview comes first:
 * its agents and how they are doing, its jobs, what it shares and its newest
 * conversations. Its goal has a tab of its own: what the person wants its agent
 * to achieve, and what the agent last reported. Its pages and files have a tab of their own. The full controls for the accounts it shares are on a tab of
 * their own. Its name and logo are on its Settings tab, which its "⋯" menu also opens; renaming and deleting are in that menu too.
 */
function Workspace({
  group,
  agents,
  waiting,
  harnesses,
  containers,
  accounts,
  connectors,
  skills,
  skillCatalog,
  catalog,
  github,
  boards,
  sessions,
  onBack,
}: {
  group: GroupView;
  agents: AgentView[];
  waiting: AgentView[];
  /** The workspace's whiteboards, in the order the workspace lists them; undefined for one still loading. */
  boards: (BoardView | undefined)[];
  sessions: Record<string, SessionView[]>;
  harnesses: HarnessView[];
  containers: boolean;
  accounts: HarnessAccount[];
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  skillCatalog: SkillCatalogEntry[];
  catalog: CatalogEntry[];
  github: State["github"];
  onBack: () => void;
}) {
  // The open tab is kept in the store, so that the sidebar's "Board" row can open the board.
  const { workspaceTab: tab } = useCatervas();
  const setTab = (next: WorkspaceTab) => store.setWorkspaceTab(next);
  const tabRowRef = useRef<HTMLDivElement>(null);
  const [addedTabs, setAddedTabs] = useAddedTabs();
  const tabPanel = useFadeOnChange<HTMLDivElement>(tab);
  const members = agents.filter((agent) => group.members.includes(agent.id));
  const items = itemsOf(group);
  usePeek(
    group.boards.map((each) => ({ kind: "board" as const, id: each.id })),
    members.map((agent) => agent.id),
  );
  // Every job of the workspace, drawn on a whiteboard or not.
  const { jobStatuses, people, me, offers } = useCatervas();
  const groupPeople = people[group.id];
  const jobs = useListedJobs([group], []);
  const jobCount = groupJobCount(jobStatuses, group.id);
  const recent = recentConversations(members, sessions, 6);
  const [hiddenCards, setHiddenCards] = useHiddenCards();
  const offeredCards = homeCardsFor(offers, items !== null);
  const tabs: { id: WorkspaceTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "list", label: "List" },
    { id: "board", label: "Board" },
    ...(offers.email ? [{ id: "email" as const, label: "Email" }] : []),
    ...(offers.jobs ? [{ id: "jobs" as const, label: "Schedule", count: jobCount }] : []),
    ...(offers.agents ? [{ id: "goal" as const, label: "Goal" }] : []),
    ...(offers.activity && offers.agents ? [{ id: "activity" as const, label: "Activity" }] : []),
    ...(items !== null ? [{ id: "pages" as const, label: "Pages", count: items.filter((item) => item.kind === "page").length }] : []),
    ...(items !== null ? [{ id: "files" as const, label: "Sheets and slides", count: items.filter((item) => item.kind !== "page").length }] : []),
    { id: "whiteboards" as const, label: "Whiteboards", count: group.boards.length },
    ...(offers.visibility ? [{ id: "visibility" as const, label: "Visibility" }] : []),
    ...(offers.designSystem ? [{ id: "design-system" as const, label: "Design System" }] : []),
    ...(items !== null ? [{ id: "items" as const, label: "All files", count: items.length }] : []),
    ...(offers.shelf ? [{ id: "access" as const, label: "Shared access" }] : []),
    // Only where the host keeps the workspace's own model key and spending limit, as in the cloud.
    // Where the keys are in the Model center of Settings, this tab keeps only the spending.
    ...(offers.workspaceKeys ? [{ id: "keys" as const, label: offers.modelCenter ? "Spending" : "Model and spending" }] : []),
    // Only where more than one person can be in a workspace: on one person's own machine nothing changes.
    ...(showsMembers(groupPeople, me) ? [{ id: "members" as const, label: "Members", count: groupPeople ? groupPeople.members.length + groupPeople.invitations.length : undefined }] : []),
    // Its name and logo; also opened from Settings in its "⋯" menu.
    { id: "settings" as const, label: "Settings" },
  ];
  // Handing the workspace over to its client when the work ends: on the Shared access tab, or on Settings where that
  // tab is not offered. Only an Owner may, so a Member does not see it; where nobody else is in it, the person is its Owner.
  const ownerHere = !groupPeople || groupPeople.you.role === "owner";
  const handover = (
    <Section
      title="Hand over to the client"
      icon={<Archive size={15} aria-hidden />}
      tone="danger"
      hint="Give the client the workspace as files, then close it."
    >
      <WorkspaceHandover group={group} />
    </Section>
  );
  // Only the main tabs and those the person added are in the row; the rest wait behind + (the owner's wish of 2026-11-27).
  const { row, extra, visiting } = tabRow(
    tabs.map((each) => each.id),
    addedTabs,
    tab,
  );
  const shownTabs = tabs.filter((each) => row.includes(each.id));
  const extraTabs = tabs.filter((each) => extra.includes(each.id));
  // The pill measures again when the row itself changes, not only when another tab is chosen.
  const tabPill = useSlidingPill(tabRowRef, `${tab} ${row.join(" ")}`);
  const running = runningCount(members);
  const facts = [
    offers.agents ? `${members.length} ${members.length === 1 ? "agent" : "agents"}` : null,
    members.length > 0 ? `${running} running` : null,
    jobCount > 0 ? `${jobCount} ${jobCount === 1 ? "job" : "jobs"}` : null,
    items !== null && items.length > 0 ? `${items.length} ${items.length === 1 ? "page or file" : "pages and files"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col overflow-y-auto">
      {/* A thin band of the workspace's colour across the top of its page, the same colour as its tile. */}
      <div aria-hidden data-testid="workspace-band" className="h-[3px] shrink-0" style={{ background: `var(--color-ws-${group.colour})` }} />
      <header className="shrink-0 px-4 pt-5 md:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="quiet" iconOnly className="md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden />
          </Button>
          <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={32} />
          <div className="min-w-[11rem] flex-1">
            <h1 className="truncate text-[20px] leading-7 font-semibold tracking-tight">{group.name}</h1>
            <p className="text-[12px] text-ink-3">
              {facts}
              {offers.monthSpending && offers.agents && members.length > 0 && (
                <>
                  {facts ? " · " : ""}
                  <MonthSpending groupId={group.id} />
                </>
              )}
            </p>
          </div>
          {/* On a phone the actions move under the name, so the facts are not squeezed. */}
          <span className="ml-auto flex items-center gap-1">
            <NewAgent variant="group" group={group} harnesses={harnesses} containers={containers} accounts={accounts} />
            <WorkspaceMenu group={group} memberCount={members.length} size="header" />
          </span>
        </div>
        <div className="mt-4 flex items-center gap-1 border-b border-line pb-2">
          <div
            ref={tabRowRef}
            role="tablist"
            aria-label={`Views of ${group.name}`}
            className="scroll-hint relative flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            <span ref={tabPill} aria-hidden className="slide-pill" />
            {shownTabs.map((each) => (
              <button
                key={each.id}
                role="tab"
                data-chosen={tab === each.id ? "" : undefined}
                id={`ws-tab-${each.id}`}
                aria-selected={tab === each.id}
                aria-controls="ws-view"
                onClick={() => setTab(each.id)}
                className={`relative flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors pointer-coarse:h-11 ${
                  tab === each.id ? "text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
                }`}
              >
                {each.label}
                {each.count !== undefined && <span className="tabular text-[12px] font-normal text-ink-3">{each.count}</span>}
              </button>
            ))}
          </div>
          {extraTabs.length + addedTabs.length > 0 && (
            <MoreTabs
              choices={tabs.filter((each) => !MAIN_TABS.includes(each.id))}
              added={addedTabs}
              visiting={visiting}
              onAdd={(id) => {
                setAddedTabs([...addedTabs.filter((each) => each !== id), id]);
                setTab(id);
              }}
              onRemove={(id) => {
                setAddedTabs(addedTabs.filter((each) => each !== id));
                if (tab === id) setTab("overview");
              }}
            />
          )}
          {/* The workspace's GitHub account sits at the right end of the tab row (the owner's wish of 27 November 2026). */}
          {offers.github ? (
            <span className={GITHUB_SLOT}>
              <WorkspaceGitHubButton group={group} github={github} />
            </span>
          ) : (
            // In the cloud the workspace signs in to GitHub by itself, with a code (owner, 6 December 2026).
            offers.hostedAgents && (
              <span className={GITHUB_SLOT}>
                <CloudWorkspaceGitHubButton group={group} owner={mayManagePeople(groupPeople)} />
              </span>
            )
          )}
        </div>
      </header>
      <div ref={tabPanel} id="ws-view" role="tabpanel" aria-labelledby={`ws-tab-${tab}`} className="space-y-4 px-4 pt-4 pb-10 md:px-6">
        {waiting.length > 0 && (
          <div role="status" className="notice pop-in flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
            <span className="min-w-0 flex-1">
              Changes are waiting. They take effect when{" "}
              {waiting.length === 1 ? `${waiting[0]!.name} restarts` : `these ${waiting.length} agents restart`}.
            </span>
            <Button
              variant="primary"
              onClick={() => {
                for (const agent of waiting) void store.lifecycle(agent.id, "restart");
              }}
            >
              Restart now
            </Button>
          </div>
        )}
        {tab === "board" && <KanbanView group={group} agents={agents} />}
        {tab === "list" && <KanbanView group={group} agents={agents} layout="list" />}
        {tab === "email" && offers.email && <EmailView group={group} agents={agents} />}
        {tab === "jobs" && <JobsView group={group} agents={agents} />}
        {tab === "activity" && offers.activity && <ActivityView group={group} />}
        {tab === "overview" && (
          <div className="@container">
            {/* The greeting and the message box come first, in the middle (the owner's design of 25 November 2026). */}
            <div className="mb-8">
              <HomeHero agents={members} workspaceName={group.name} />
            </div>
            <div className="mx-auto max-w-6xl">
            {/* The first-use checklist sits under the message box, on the Home of the workspace it is about. */}
            <div className="mb-4 empty:hidden">
              <Checklist groupId={group.id} />
            </div>
            {/* The first-day note of levels of access, until it is closed or shown on an Access screen. */}
            <div className="mb-4 empty:hidden">
              <FirstDayHomeNote
                offered={offers.connectorAccess}
                workspaceConnectors={group.connectors.length}
                members={members}
                onOpenWorkspaceAccess={() => setTab("access")}
              />
            </div>
            {/* The card that leads to Visibility, until a site is chosen or the person closes it. */}
            {offers.visibility && (
              <div className="mb-4 empty:hidden">
                <VisibilityInvite group={group} />
              </div>
            )}
            <div className="mb-3 flex items-center justify-end gap-1">
              <CustomiseCards offered={offeredCards} hidden={hiddenCards} onChange={setHiddenCards} />
            </div>
            {/* Home's cards: Waiting on you, Pages and files, Coming up on the schedule; Customise takes one off or puts another back. */}
            <div className="stagger grid items-start gap-4 @3xl:grid-cols-2 @6xl:grid-cols-3">
              {offeredCards
                .filter((card) => !hiddenCards.includes(card))
                .map((card) => (
                  <div key={card} className="grid min-w-0">
                    {card === "waiting" && <WaitingCard members={members} groupId={group.id} />}
                    {card === "pinned" && <PinnedCard group={group} />}
                    {card === "agents" && (
                <Panel
                  title="Agents"
                  icon={<Bot size={14} aria-hidden />}
                  count={members.length}
                  action={
                    // The list of every agent with its ecosystems. The rail had an Agents place for it until 2026-11-25.
                    members.length > 0 && (
                      <Button variant="quiet" dense onClick={() => store.showAgentsList()}>
                        See all
                      </Button>
                    )
                  }
                >
                  {members.length === 0 && !offers.agents ? (
                    <PanelEmpty>
                      <AgentsNotOfferedText titled />
                    </PanelEmpty>
                  ) : members.length === 0 ? (
                    <PanelEmpty
                      action={<NewAgent variant="group" group={group} harnesses={harnesses} containers={containers} accounts={accounts} />}
                    >
                      No agent yet.
                    </PanelEmpty>
                  ) : (
                    <>
                      {/* With a handful of agents the rows already say it all; the bar earns its place above that. */}
                      {members.length > 4 && <StateBar agents={members} className="border-b border-line px-4 py-3.5" />}
                      <ul>
                        {members.map((agent) => (
                          <AgentListRow key={agent.id} agent={agent} detail="state" compact onOpen={(id) => void store.selectAgent(id)} />
                        ))}
                      </ul>
                    </>
                  )}
                </Panel>
                    )}
                    {card === "recent" && (
                <Panel title="Recent chats" icon={<MessageSquare size={14} aria-hidden />}>
                    {recent.length === 0 ? (
                      <PanelEmpty>No chats yet.</PanelEmpty>
                    ) : (
                      <RecentList items={recent} />
                    )}
                  </Panel>
                    )}
                    {card === "pages" && items !== null && (
                  <Panel
                    title="Pages, sheets and slides"
                    icon={<PagesSymbol size={16} />}
                    action={
                      <Button variant="quiet" dense onClick={() => setTab("items")}>
                        {items.length > 0 ? "Open all" : "Open the list"}
                      </Button>
                    }
                  >
                    {items.length === 0 ? (
                      <PanelEmpty>
                        No pages, sheets or slides yet.
                      </PanelEmpty>
                    ) : (
                      <RecentFiles group={group} items={recentItems(items, 5)} />
                    )}
                  </Panel>
                    )}
                    {card === "jobs" && (
                <Panel
                    title="Coming up on the schedule"
                    icon={<ScheduleSymbol size={16} />}
                    count={jobs?.length}
                    action={
                      jobs && jobs.length > 0 ? (
                        <Button variant="quiet" dense onClick={() => store.showGroup(group.id, "jobs")}>
                          All jobs
                        </Button>
                      ) : undefined
                    }
                  >
                    {jobs === null ? (
                      <JobsLoading />
                    ) : jobs.length === 0 ? (
                      <PanelEmpty
                        action={
                          <Button icon={<Plus size={14} aria-hidden />} onClick={() => store.showJob(group.id, "new")}>
                            New job
                          </Button>
                        }
                      >
                        No jobs yet. A job is work that runs on a schedule.
                      </PanelEmpty>
                    ) : (
                      <JobsComingUp jobs={jobs} limit={6} showOwner={false} />
                    )}
                  </Panel>
                    )}
                    {card === "access" && (
                <Panel
                    title="Shared access"
                    icon={<Share2 size={14} aria-hidden />}
                    action={
                      <Button variant="quiet" dense onClick={() => setTab("access")}>
                        Manage
                      </Button>
                    }
                  >
                    <SharedAccess group={group} onManage={() => setTab("access")} />
                  </Panel>
                    )}
                  </div>
                ))}
            </div>
            {offeredCards.every((card) => hiddenCards.includes(card)) && (
              <p className="text-[13px] text-ink-3">Every card is off Home.</p>
            )}
            </div>
          </div>
        )}
        {/* The goal has a tab of its own: what the person wants the workspace's agent to achieve, and how it stands. */}
        {tab === "goal" && offers.agents && <GoalPanel group={group} />}
        {tab === "pages" && items !== null && <PagesDashboard group={group} items={items} />}
        {tab === "files" && items !== null && <FilesDashboard group={group} items={items} />}
        {tab === "whiteboards" && <WhiteboardsDashboard group={group} />}
        {tab === "visibility" && offers.visibility && <VisibilityApp group={group} people={groupPeople} members={members} />}
        {tab === "design-system" && offers.designSystem && <DesignSystemApp group={group} />}
        {tab === "items" && items !== null && <ItemList group={group} items={items} />}
        {tab === "members" && (
          <MembersView group={group} people={groupPeople} invites={mayInvite(me)} cloudInvites={me?.mayInviteToCloud === true} startsAlone={me?.mayInviteToCloud !== undefined} />
        )}
        {tab === "keys" && <WorkspaceKeysView group={group} people={groupPeople} />}
        {tab === "settings" && <WorkspaceSettings group={group} />}
        {/* Where there is no Shared access tab, as in the cloud, the handover is the last part of Settings. */}
        {tab === "settings" && offers.handover && ownerHere && !offers.shelf && <div className="mt-4 max-w-3xl">{handover}</div>}
        {tab === "access" && (
          <div className="max-w-3xl space-y-4">
            {offers.shelf ? (
              <>
                <Section title="GitHub" icon={<GitHubMark size={15} />} hint="Agents act as this account, unless one has its own.">
                  <GitHubSection agent={group} github={github} />
                </Section>
                <Section title="Connectors" icon={<ConnectorsSymbol size={17} />} hint="Changes apply on the next start.">
                  <Connectors agent={group} library={connectors} catalog={catalog} />
                </Section>
              </>
            ) : (
              // In the cloud the workspace signs in to GitHub by itself and each agent keeps its own connectors. Until
              // 7 December 2026 this tab showed the computer's forms there, and the GitHub part said "GitHub sign-in is
              // not set up for this installation yet" (owner, from the checklist's Connect GitHub).
              <CloudWorkspaceAccess group={group} members={members} owner={ownerHere} />
            )}
            {offers.connectorAccess && (
              <Section
                title="Levels of access"
                icon={<ShieldCheck size={15} aria-hidden />}
                hint="What each agent here may do with these connectors."
              >
                <ConnectorAccess
                  holderId={group.id}
                  holderName={group.name}
                  forWorkspace
                  connectorNames={group.connectors.map((connector) => connector.name).join(",")}
                />
              </Section>
            )}
            {offers.shelf && (
              <Section title="Skills" icon={<SkillsSymbol size={17} />} hint="Changes apply on the next start.">
                <Skills agent={group} library={skills} catalog={skillCatalog} />
              </Section>
            )}
            {offers.exports && (
              <Section title="Export" icon={<Archive size={15} aria-hidden />} hint="A full copy, on a schedule, into your company's own storage.">
                <WorkspaceExport group={group} people={groupPeople} />
              </Section>
            )}
            {offers.handover && ownerHere && handover}
          </div>
        )}
      </div>
    </main>
  );
}

/**
 * The newest pages and files of a workspace, each with the folder
 * it is in and when it was made. A row opens it.
 */
function RecentFiles({ group, items }: { group: GroupView; items: WorkspaceItemSummary[] }) {
  const folders = foldersOf(group);
  return (
    <ul aria-label="Newest pages and files">
      {items.map((item) => {
        const Icon = iconFor(item);
        const folder = item.folderId === null ? undefined : folders.find((each) => each.id === item.folderId);
        return (
          <li key={item.id} className="border-t border-line first:border-t-0">
            <button
              onClick={() => store.showItem(group.id, item.id)}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover"
            >
              <span className={`inline-flex size-6 shrink-0 items-center justify-center ${toneFor(item)}`}>
                {/* A page shows its own emoji, as in the sidebar; the kind's symbol stands in when it has none. */}
                {item.kind === "page" ? <PageMark page={item} size={14} /> : <Icon size={14} aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{item.name}</span>
                <span className="block truncate text-[12px] text-ink-3">
                  {itemLabel(item)}
                  {folder ? ` in ${folder.path}` : ""} · Made {changedWhen(item.createdAt)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A workspace's pages and files, one folder at a time: the way to
 * the folder at the top, then its folders, then what it holds, with ways to
 * make a folder, page or spreadsheet inside it.
 */
function ItemList({ group, items }: { group: GroupView; items: WorkspaceItemSummary[] }) {
  const folders = foldersOf(group);
  const [at, setAt] = useState<string | null>(null);
  const [making, setMaking] = useState<Makeable | "folder" | null>(null);
  const [creativeSize, setCreativeSize] = useState("square");
  const [name, setName] = useState("");
  const current = at === null ? undefined : folders.find((folder) => folder.id === at);
  // The folder being looked at can be deleted or moved away by an agent. Then
  // the page goes to the folder it was in, or the top if that has gone too.
  const lastParent = useRef<string | null>(null);
  if (current) lastParent.current = current.parentId;
  useEffect(() => {
    if (at !== null && !current) {
      const parent = lastParent.current;
      setAt(parent !== null && folders.some((folder) => folder.id === parent) ? parent : null);
    }
  }, [at, current, folders]);
  const here = current ? current.id : null;
  const trail = trailTo(folders, here);
  const shownFolders = foldersIn(folders, here);
  const shownItems = itemsIn(items, here);
  const start = (kind: Makeable | "folder") => {
    setMaking(kind);
    setName("");
  };
  const open = (folderId: string | null) => {
    setAt(folderId);
    setMaking(null);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<FolderPlus size={14} aria-hidden className={FOLDER_TONE} />} onClick={() => start("folder")}>
          New folder
        </Button>
        <Button icon={<FileText size={14} aria-hidden className={MAKE_TONE.page} />} onClick={() => start("page")}>
          New page
        </Button>
        <Button icon={<Sheet size={14} aria-hidden className={MAKE_TONE.spreadsheet} />} onClick={() => start("spreadsheet")}>
          New spreadsheet
        </Button>
        <Button icon={<GalleryVerticalEnd size={14} aria-hidden className={MAKE_TONE.slides} />} onClick={() => start("slides")}>
          New slides
        </Button>
        <Button icon={<ImageIcon size={14} aria-hidden className={MAKE_TONE.creative} />} onClick={() => start("creative")}>
          New creative
        </Button>
      </div>
      {(trail.length > 0 || folders.length > 0) && (
        <div className="flex min-h-8 flex-wrap items-center gap-1">
          <nav aria-label="Folders" className="flex min-w-0 flex-wrap items-center gap-1 text-[13px]">
            <button
              className={`rounded-md px-1.5 py-1 hover:bg-hover ${here === null ? "font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
              aria-current={here === null ? "page" : undefined}
              onClick={() => open(null)}
            >
              All
            </button>
            {trail.map((folder) => (
              <span key={folder.id} className="flex min-w-0 items-center gap-1">
                <ChevronRight size={13} aria-hidden className="shrink-0 text-ink-3" />
                <button
                  className={`truncate rounded-md px-1.5 py-1 hover:bg-hover ${
                    folder.id === here ? "font-medium text-ink" : "text-ink-2 hover:text-ink"
                  }`}
                  aria-current={folder.id === here ? "page" : undefined}
                  onClick={() => open(folder.id)}
                >
                  {folder.name}
                </button>
              </span>
            ))}
          </nav>
          {current && <FolderMenu groupId={group.id} folder={current} />}
        </div>
      )}
      {making && (
        <form
          className="panel pop-in flex flex-wrap items-center gap-2 p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (name.trim() === "") return;
            const made =
              making === "folder"
                ? (await store.createFolder(group.id, name.trim(), here)) !== null
                : await store.createItem(group.id, making, name.trim(), here, creativeSize);
            if (made) setMaking(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setMaking(null);
          }}
        >
          <label htmlFor="ws-new-item" className="sr-only">
            Name of the new {making}
          </label>
          <input
            id="ws-new-item"
            autoFocus
            value={name}
            maxLength={120}
            autoComplete="off"
            placeholder={`Name the ${making}…`}
            className={`${FIELD} max-w-80 min-w-0 flex-1`}
            onChange={(event) => setName(event.target.value)}
          />
          {making === "creative" && (
            <select aria-label="Its size" className={`${FIELD} w-auto`} value={creativeSize} onChange={(event) => setCreativeSize(event.target.value)}>
              {CREATIVE_SIZES.map((size) => (
                <option key={size.id} value={size.id}>
                  {size.label}
                </option>
              ))}
            </select>
          )}
          <Button variant="quiet" onClick={() => setMaking(null)}>
            Cancel
          </Button>
          <Button type="submit" variant={lead(name.trim() !== "")} disabled={name.trim() === ""}>
            Make {making}
          </Button>
        </form>
      )}
      {items.length === 0 && folders.length === 0 ? (
        <EmptyState icon={<FileText size={22} aria-hidden className={MAKE_TONE.page} />} title="No pages or files yet" />
      ) : shownFolders.length === 0 && shownItems.length === 0 ? (
        <p className="panel px-4 py-5 text-[13px] text-ink-2">
          This folder is empty.
        </p>
      ) : (
        <div className="panel overflow-hidden">
          <ul>
            {shownFolders.map((folder) => {
              const count = foldersIn(folders, folder.id).length + itemsIn(items, folder.id).length;
              return (
                <li
                  key={folder.id}
                  className="group grid min-h-11 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-3 transition-colors first:border-t-0 hover:bg-hover md:grid-cols-[minmax(0,1fr)_120px_210px_32px]"
                  onClick={() => open(folder.id)}
                >
                  <button
                    className="flex min-w-0 items-center gap-2.5 text-left"
                    onClick={(event) => {
                      event.stopPropagation();
                      open(folder.id);
                    }}
                  >
                    <Folder size={16} aria-hidden className={`shrink-0 ${FOLDER_TONE}`} />
                    <span className="truncate text-[13px] font-medium">{folder.name}</span>
                  </button>
                  <span className="text-[13px] text-ink-2 max-md:hidden">Folder</span>
                  <span className="text-[13px] text-ink-3 max-md:hidden">
                    {count === 0 ? "Empty" : `${count} ${count === 1 ? "thing" : "things"} inside`}
                  </span>
                  <span
                    className="flex justify-end opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <FolderMenu groupId={group.id} folder={folder} />
                  </span>
                </li>
              );
            })}
            {shownItems.map((item) => {
              const Icon = iconFor(item);
              return (
                <li
                  key={item.id}
                  className="group grid min-h-11 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-3 transition-colors first:border-t-0 hover:bg-hover md:grid-cols-[minmax(0,1fr)_120px_210px_32px]"
                  onClick={() => store.showItem(group.id, item.id)}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon size={16} aria-hidden className={`shrink-0 ${toneFor(item)}`} />
                    <span className="truncate text-[13px] font-medium">{item.name}</span>
                  </span>
                  <span className="text-[13px] text-ink-2 max-md:hidden">{itemLabel(item)}</span>
                  <span className="truncate text-[13px] whitespace-nowrap text-ink-3 max-md:hidden">Changed {changedWhen(item.updatedAt)}</span>
                  <span
                    className="flex justify-end opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <ItemMenu groupId={group.id} item={item} />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "today at 14:05", "yesterday" or a date, for when a page or file was made or last changed. */
function changedWhen(at: number): string {
  const then = new Date(at);
  const now = new Date();
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `today at ${then.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
  if (days === 1) return "yesterday";
  return then.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** What a tab shows when it has nothing in it: what will appear there, and why. */
function EmptyState({ icon, title, body }: { icon: React.ReactNode; title: string; body?: string }) {
  return (
    <div className="panel flex flex-col items-center px-6 py-10 text-center">
      <span className="mb-3 text-ink-3">{icon}</span>
      <p className="text-[14px] font-medium">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[13px] text-pretty text-ink-2">{body}</p>}
    </div>
  );
}

/** The jobs table's shape while the whiteboard is being read, so the page does not jump when it arrives. */
function JobsLoading() {
  return (
    <div role="status" aria-label="Reading the whiteboard" className="fade-in-late">
      {[0, 1].map((row) => (
        <div key={row} className="flex items-center gap-3 border-t border-line px-4 py-3.5 first:border-t-0">
          <span className="size-6 rounded-md bg-hover" />
          <span className="h-3 w-40 rounded bg-hover" />
          <span className="ml-auto h-3 w-24 rounded bg-hover" />
        </div>
      ))}
    </div>
  );
}

/** The words of a workspace's GitHub and connectors in the cloud, kept together so that the tests can read them. */
export const CLOUD_ACCESS_PANEL_WORDS = {
  github: "The account its agents act as on GitHub, unless one has a sign-in of its own.",
  connectors:
    "Here each agent has its own connectors and its own sign-ins.",
  noAgents: "Make an agent first. Then add connectors to it.",
};

/** A workspace's GitHub and connectors in the cloud, where each agent keeps its own connectors. */
export function CloudWorkspaceAccess({ group, members, owner }: { group: GroupView; members: AgentView[]; owner: boolean }) {
  return (
    <>
      {/* The workspace's GitHub sign-in in place, with its logo, as on the start page (owner, 7 December 2026). */}
      <div className="panel px-4 py-4 text-[13px]">
        <GitHubConnectPanel group={group} owner={owner} way="cloud" />
      </div>
      <Section title="Connectors" icon={<ConnectorsSymbol size={17} />} hint={CLOUD_ACCESS_PANEL_WORDS.connectors}>
        {members.length === 0 ? (
          <p className="text-[13px] text-ink-3">{CLOUD_ACCESS_PANEL_WORDS.noAgents}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {members.map((agent) => (
              <Button
                key={agent.id}
                icon={<ConnectorsSymbol size={15} />}
                aria-label={`Connectors of ${agent.name}`}
                title={`Connectors of ${agent.name}`}
                onClick={() => void store.selectAgent(agent.id, "connectors")}
              >
                {agent.name}
              </Button>
            ))}
            <Button variant="quiet" onClick={() => store.showPage("library")}>
              Open the Library
            </Button>
          </div>
        )}
      </Section>
    </>
  );
}

function NewGroup({ first }: { first: boolean }) {
  // The same card as "New workspace" in the workspace switcher, so that a workspace is made one way only.
  const [making, setMaking] = useState(false);
  const { offers, me } = useCatervas();
  if (!mayMakeWorkspaces(me)) return null;
  return (
    <Section
      title={first ? "Make your first workspace" : "Make another workspace"}
      icon={<Layers size={15} aria-hidden />}
      hint={
        offers.workspaceStarter
          ? "It comes with its own agent and a Welcome page."
          : "Connect GitHub and connectors once, for everything inside it."
      }
    >
      <Button variant={first ? "primary" : "plain"} icon={<Plus size={14} aria-hidden />} onClick={() => setMaking(true)}>
        New workspace
      </Button>
      {making && <NewWorkspaceCard onClose={() => setMaking(false)} />}
    </Section>
  );
}

function Group({
  group,
  agents,
  harnesses,
  containers,
  accounts,
  connectors,
  skills,
  skillCatalog,
  catalog,
  github,
}: {
  group: GroupView;
  agents: AgentView[];
  harnesses: HarnessView[];
  containers: boolean;
  accounts: HarnessAccount[];
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  /** The ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  catalog: CatalogEntry[];
  github: State["github"];
}) {
  const [confirming, setConfirming] = useState(false);
  const members = agents.filter((agent) => group.members.includes(agent.id));
  const { offers, people } = useCatervas();

  return (
    <div className="space-y-4">
      <WorkspaceNameSection group={group} />

      <Section
        title="Agents"
        icon={<Bot size={15} aria-hidden />}
        hint="An agent's own GitHub account or connector of the same name wins over the workspace's."
      >
        {members.length === 0 ? (
          <p className="mb-3 text-[13px] text-ink-3">No agents yet.</p>
        ) : (
          <ul className="mb-3 divide-y divide-line">
            {members.map((agent) => {
              const status = statusOf(agent);
              return (
                <li key={agent.id} className="flex items-center gap-2.5 py-1.5 text-[13px]">
                  <Seal agent={agent} size={24} />
                  <span className="min-w-0 flex-1 truncate font-medium">{agent.name}</span>
                  <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
                    <StatusDot status={status} />
                    {status.label}
                  </span>
                  <Button variant="quiet" dense onClick={() => void store.selectAgent(agent.id)}>
                    Open
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <NewAgent
          variant="group"
          group={group}
          harnesses={harnesses}
          containers={containers}
          accounts={accounts}
        />
      </Section>

      {offers.shelf ? (
        <>
          <Section
            title="GitHub"
            icon={<GitHubMark size={15} />}
            hint="Agents act as this account, unless one has its own."
          >
            <GitHubSection agent={group} github={github} />
          </Section>

          <Section
            title="Connectors"
            icon={<ConnectorsSymbol size={17} />}
            hint="A new connection restarts the running agents, and their tasks carry on. A removed one goes on the next start."
          >
            <Connectors agent={group} library={connectors} catalog={catalog} />
          </Section>
        </>
      ) : (
        // In the cloud there is no shelf of a computer to share connectors from: each agent has its own connectors and
        // sign-ins, and the workspace signs in to GitHub by itself. Until 6 December 2026 this place showed the
        // computer's forms, and adding a connector answered "This is not offered by Catervas in the cloud yet".
        <CloudWorkspaceAccess group={group} members={members} owner={mayManagePeople(people[group.id])} />
      )}

      {offers.connectorAccess && (
        <Section
          title="Levels of access"
          icon={<ShieldCheck size={15} aria-hidden />}
          hint="What each agent here may do with these connectors."
        >
          <ConnectorAccess
            holderId={group.id}
            holderName={group.name}
            forWorkspace
            connectorNames={group.connectors.map((connector) => connector.name).join(",")}
          />
        </Section>
      )}

      <Section
        title="Skills"
        icon={<SkillsSymbol size={17} />}
        hint="Changes apply on the next start."
      >
        <Skills agent={group} library={skills} catalog={skillCatalog} />
      </Section>

      <div className="pt-6">
        <Section
          title="Delete this workspace"
          icon={<Trash2 size={15} aria-hidden />}
          tone="danger"
          hint="Only possible once it has no agents. Its pages, spreadsheets, slides, creatives, whiteboards, connectors, keys, sign-ins and skills go for good."
        >
          {!confirming ? (
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Delete {group.name}…
            </Button>
          ) : members.length > 0 ? (
            <div className="space-y-3" role="alert">
              <p className="max-w-prose text-[13px]">
                {group.name} cannot be deleted yet, because it still has{" "}
                {members.length === 1 ? "an agent" : `${members.length} agents`} in it. Delete{" "}
                {members.length === 1 ? "that agent" : "those agents"} first. Deleting an agent removes
                its whole folder.
              </p>
              <div className="flex flex-wrap gap-2">
                {members.map((agent) => (
                  <Button key={agent.id} onClick={() => void store.selectAgent(agent.id)}>
                    Open {agent.name}
                  </Button>
                ))}
                <Button variant="quiet" onClick={() => setConfirming(false)}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <WorkspaceDeleteQuestion group={group} onCancel={() => setConfirming(false)} />
          )}
        </Section>
      </div>
    </div>
  );
}
