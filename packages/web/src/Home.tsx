import { isChanging, wakeButtons } from "./wake";
import { Bot, ChevronRight, Layers, LoaderCircle, MessageSquare, Play, Search, Square } from "lucide-react";
import { useRef, useState } from "react";
import { useSlidingPill } from "./motion";
import type { AgentView, BoardView, GroupView, HarnessView, SessionView } from "@catervas/daemon";
import { JobsHowTheyRun, NeedsYou, Panel, PanelEmpty, RecentList, StateBar, WorkspaceList } from "./Dashboard";
import { groupJobCount, recentConversations, runningCount } from "./overview";
import { JobsComingUp, useListedJobs } from "./JobsView";
import { AgentContextMenu, AgentMenuButton, useContextMenu } from "./Menu";
import { NewAgent, WorkspaceMark } from "./Rail";
import { Directory, openDirectory } from "./Directory";
import { offersLibrary } from "./hostOffers";
import { HomePrompt } from "./HomePrompt";
import { LibrarySymbol, ScheduleSymbol } from "./placeSymbols";
import { store, useCatervas } from "./store";
import { Button, PageHeader, Seal, StatusDot, StatusPill, statusOf, type Status } from "./ui";

// "Asleep" holds only agents that sleep when idle, as in the cloud; a computer's own Catervas never has one there.
const STATES = ["Waiting for you", "Working", "Ready", "Asleep", "Stopped", "Stopped with a problem"] as const;
type StateGroup = (typeof STATES)[number];

/** Which state group an agent belongs to. Agents that are starting or stopping count as working. */
export function stateOf(status: Status): StateGroup {
  if (status.tone === "wait") return "Waiting for you";
  if (status.tone === "work" || status.pulse) return "Working";
  if (status.tone === "run") return "Ready";
  if (status.tone === "fail") return "Stopped with a problem";
  if (status.label === "Asleep") return "Asleep";
  return "Stopped";
}

/** The colour of a group's pill follows the group, not the first agent in it. */
function stateStatus(name: StateGroup): Status {
  const tone: Status["tone"] =
    name === "Waiting for you"
      ? "wait"
      : name === "Working"
        ? "work"
        : name === "Ready"
          ? "run"
          : name === "Stopped with a problem"
            ? "fail"
            : "idle";
  return { tone, label: name, pulse: false };
}

type Grouping = "state" | "workspace";
const GROUPING_KEY = "catervas.home.grouping";

function useGrouping(): [Grouping, (next: Grouping) => void] {
  const [grouping, setGrouping] = useState<Grouping>(() => {
    try {
      return localStorage.getItem(GROUPING_KEY) === "workspace" ? "workspace" : "state";
    } catch {
      return "state";
    }
  });
  return [
    grouping,
    (next) => {
      setGrouping(next);
      try {
        localStorage.setItem(GROUPING_KEY, next);
      } catch {
        // The choice still holds for this visit.
      }
    },
  ];
}

const COLUMNS = "grid items-center gap-3 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,220px)_72px]";
const COMPACT_COLUMNS = "grid items-center gap-3 grid-cols-[minmax(0,1fr)_auto_auto]";

/**
 * Home: the overview of everything Catervas runs. What needs the person comes
 * first, as a notice, and only when something does. Below it, every agent in
 * one panel with how they divide between the states; beside it, the jobs
 * coming up, the workspaces and the newest conversations.
 */
export function Home({
  agents,
  harnesses,
  containers,
  groups,
  boards,
  sessions,
  onOpen,
  onBack,
}: {
  groups: GroupView[];
  agents: AgentView[];
  harnesses: HarnessView[];
  containers: boolean;
  boards: Record<string, BoardView>;
  sessions: Record<string, SessionView[]>;
  onOpen: (agentId: string) => void;
  onBack: () => void;
}) {
  const { jobStatuses, offers } = useCatervas();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [grouping, setGrouping] = useGrouping();
  const groupingRow = useRef<HTMLDivElement>(null);
  const groupingPill = useSlidingPill(groupingRow, grouping);
  const waitingAgents = agents.filter((agent) => agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0) > 0).length;
  const running = runningCount(agents);
  const broken = agents.filter((agent) => agent.state === "error").length;
  // The sentence under the title agrees with the notice below it: it names
  // what is waiting and what has stopped with a problem, or says nothing needs you.
  const needs = [
    waitingAgents > 0 ? `${waitingAgents} waiting for you` : null,
    broken > 0 ? `${broken} stopped with a problem` : null,
  ].filter(Boolean);
  const summary = `${running} of ${agents.length} ${agents.length === 1 ? "agent is" : "agents are"} running. ${
    needs.length === 0 ? "Nothing needs you." : `${needs.join(", ")}.`.replace(/^./, (first) => first.toUpperCase())
  }`;

  // Every job: each workspace's, and each loose agent's own, drawn on a whiteboard or not.
  const jobs = useListedJobs(
    groups,
    agents.filter((agent) => agent.group === null),
  );
  const jobCounts: Record<string, number> = {};
  for (const group of groups) jobCounts[group.id] = groupJobCount(jobStatuses, group.id);
  const recent = recentConversations(agents, sessions, 5);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = agents.filter((agent) => {
    const text = `${agent.name} ${agent.group?.name ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  const sections: { key: string; heading: React.ReactNode; members: AgentView[] }[] =
    grouping === "state"
      ? STATES.map((name) => ({
          key: name,
          heading: <StatusPill status={stateStatus(name)} label={name} />,
          members: matching.filter((agent) => stateOf(statusOf(agent)) === name),
        }))
      : [
          ...groups.map((group) => ({
            key: group.id,
            heading: (
              <span className="flex items-center gap-2 text-[13px] font-medium">
                <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={18} />
                {group.name}
              </span>
            ),
            members: matching.filter((agent) => agent.group?.id === group.id),
          })),
          {
            key: "none",
            heading: <span className="text-[13px] font-medium text-ink-2">In no workspace</span>,
            members: matching.filter((agent) => agent.group === null),
          },
        ];
  const shown = sections.filter((section) => section.members.length > 0);

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader
        title="Home"
        subtitle={summary}
        onBack={onBack}
        action={
          <div className="flex items-center gap-1">
            {offersLibrary(offers) && (
              <Button variant="quiet" icon={<LibrarySymbol size={14} />} onClick={openDirectory}>
                Library
              </Button>
            )}
            <NewAgent variant="button" harnesses={harnesses} containers={containers} groups={groups} />
          </div>
        }
      />
      <div className="@container space-y-4 px-4 pb-10 md:px-6">
        <div className="max-w-3xl empty:hidden">
          <HomePrompt agents={agents} />
        </div>
        <NeedsYou agents={agents} onOpen={onOpen} />
        {/* The first-use checklist moved to the Home of its workspace on 6 December 2026. */}
        {/* The panels arrive one after another as the page opens (styles.css). */}
        <div className="stagger grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(300px,340px)]">
          <Panel
            title="Agents"
            icon={<Bot size={14} aria-hidden />}
            count={agents.length}
            action={
              <div
                ref={groupingRow}
                role="radiogroup"
                aria-label="Group the agents by"
                className="relative flex items-center gap-0.5 rounded-lg border border-line p-0.5"
              >
                <span ref={groupingPill} aria-hidden className="slide-pill" />
                {(
                  [
                    ["state", "By state"],
                    ["workspace", "By workspace"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={grouping === id}
                    data-chosen={grouping === id ? "" : undefined}
                    onClick={() => setGrouping(id)}
                    className={`relative h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                      grouping === id ? "text-ink" : "text-ink-3 hover:bg-hover hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-line px-4 py-3.5">
              <StateBar agents={agents} className="min-w-[220px] flex-1" />
              <label className="relative block w-full max-w-64 max-sm:max-w-none">
                <span className="sr-only">Find an agent</span>
                <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
                <input
                  value={query}
                  placeholder="Find an agent…"
                  autoComplete="off"
                  spellCheck={false}
                  className="field !pl-8"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            </div>
            <div className={`${COLUMNS} hidden h-8 border-b border-line px-4 text-[12px] text-ink-3 md:grid`} role="presentation">
              <span>Name</span>
              {/* The groups already say one of the two, so the column says the other. */}
              <span>{grouping === "state" ? "Workspace" : "State"}</span>
              <span className="sr-only">Actions</span>
            </div>
            {shown.length === 0 && <p className="px-4 py-6 text-[13px] text-ink-2">No agent is called “{query.trim()}”.</p>}
            {shown.map((section) => {
              // While a search is typed, every group shows what it found, folded or not.
              const isClosed = closed[section.key] === true && words.length === 0;
              return (
                <section key={section.key} className="border-b border-line last:border-b-0">
                  <h3 className="m-0">
                    <button
                      aria-expanded={!isClosed}
                      onClick={() => setClosed({ ...closed, [section.key]: !isClosed })}
                      className="flex h-9 w-full items-center gap-2 px-4 text-left transition-colors hover:bg-hover"
                    >
                      <ChevronRight
                        size={14}
                        aria-hidden
                        className={`text-ink-3 transition-transform duration-150 ${isClosed ? "" : "rotate-90"}`}
                      />
                      {section.heading}
                      <span className="tabular text-[12px] text-ink-3">{section.members.length}</span>
                    </button>
                  </h3>
                  {!isClosed && (
                    <ul className="unfold">
                      {section.members.map((agent) => (
                        <AgentListRow key={agent.id} agent={agent} onOpen={onOpen} detail={grouping === "state" ? "workspace" : "state"} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </Panel>

          <div className="stagger grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-1">
            <Panel
              title="Schedule"
              icon={<ScheduleSymbol size={16} />}
              count={jobs?.length}
            >
              {/* Said first, so that the times are read as what they are. */}
              <JobsHowTheyRun timeZone={Object.values(boards)[0]?.timeZone} />
              {jobs !== null && jobs.length === 0 ? (
                <PanelEmpty>
                  No jobs yet. A job is work that runs on a schedule.
                </PanelEmpty>
              ) : (
                jobs !== null && <JobsComingUp jobs={jobs} />
              )}
            </Panel>
            {groups.length > 0 && (
              <Panel title="Workspaces" icon={<Layers size={14} aria-hidden />} count={groups.length}>
                <WorkspaceList groups={groups} agents={agents} jobCounts={jobCounts} />
              </Panel>
            )}
            <Panel title="Recent conversations" icon={<MessageSquare size={14} aria-hidden />}>
              {recent.length === 0 ? (
                <PanelEmpty>No conversations yet.</PanelEmpty>
              ) : (
                <RecentList items={recent} />
              )}
            </Panel>
          </div>
        </div>
        {/* The directory of connectors and skills, which used to be a page of its own at the foot of the sidebar. */}
        {offersLibrary(offers) && (
          <div className="border-t border-line pt-6">
            <Directory />
          </div>
        )}
      </div>
    </main>
  );
}

/**
 * One agent in a list: its seal and name, its workspace, its state, and on
 * hover a way to start or stop it and its "⋯" menu. Right-click opens the same menu.
 */
export function AgentListRow({
  agent,
  onOpen,
  detail = "workspace",
  compact = false,
}: {
  agent: AgentView;
  onOpen: (agentId: string) => void;
  /** What the middle column says: the agent's workspace, or its state. */
  detail?: "workspace" | "state";
  /** In a narrow card, such as on a workspace's Home: the name takes the room and the state follows it at every width. */
  compact?: boolean;
}) {
  const status = statusOf(agent);
  const running = agent.state === "running";
  const changing = isChanging(agent);
  // Where agents sleep, the row's button wakes the agent or puts it to sleep, in those words.
  const words = wakeButtons(agent);
  const action = running ? (words?.sleep ?? "Stop") : (words?.wake ?? "Start");
  const context = useContextMenu();
  return (
    <li
      className={`${compact ? COMPACT_COLUMNS : COLUMNS} group min-h-11 cursor-pointer border-t border-line px-4 transition-colors first:border-t-0 hover:bg-hover`}
      onClick={() => onOpen(agent.id)}
      onContextMenu={context.onContextMenu}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <Seal agent={agent} size={24} />
        <button
          className="min-w-0 truncate text-left text-[13px] font-medium"
          title={agent.name}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(agent.id);
          }}
        >
          {agent.name}
        </button>
      </span>
      {detail === "workspace" ? (
        <span className="min-w-0 truncate text-[13px] text-ink-2 max-md:hidden">
          {agent.group?.name ?? <span className="text-ink-3">None</span>}
        </span>
      ) : (
        <span className={`flex min-w-0 items-center gap-1.5 text-[13px] text-ink-2 ${compact ? "" : "max-md:hidden"}`}>
          <StatusDot status={status} />
          <span className="truncate">{status.label}</span>
        </span>
      )}
      <span className="flex items-center justify-end gap-0.5">
        {/* On a phone the state shows as a mark; grouped by workspace, its word too. */}
        <span className={`items-center gap-1.5 text-[12px] text-ink-2 shrink-0 whitespace-nowrap ${compact ? "hidden" : "flex md:hidden"}`}>
          <StatusDot status={status} />
          {detail === "state" && <span className="truncate">{status.label}</span>}
        </span>
        <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <Button
            variant="quiet"
            iconOnly
            className="!size-7 max-sm:!size-11"
            title={`${action} ${agent.name}`}
            aria-label={`${action} ${agent.name}`}
            disabled={changing}
            onClick={(event) => {
              event.stopPropagation();
              void store.lifecycle(agent.id, running ? "stop" : "start");
            }}
          >
            {changing ? (
              <LoaderCircle size={13} aria-hidden className="animate-spin motion-reduce:animate-none" />
            ) : running ? (
              <Square size={12} fill="currentColor" aria-hidden />
            ) : (
              <Play size={12} fill="currentColor" aria-hidden />
            )}
          </Button>
          <AgentMenuButton agent={agent} className="!size-7 max-sm:!size-11" />
        </span>
      </span>
      {context.at && <AgentContextMenu agent={agent} at={context.at} onClose={context.close} />}
    </li>
  );
}
