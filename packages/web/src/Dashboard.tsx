import { GitHubMark } from "./WorkspaceGitHub";
import { ConnectorsSymbol, SkillsSymbol } from "./placeSymbols";
import {
  Clock,
  Info,
  MessageSquare,
  TriangleAlert,
} from "lucide-react";
import { openQuestion } from "./needsYou";
import { useEffect, type ReactNode } from "react";
import type { BoardScope } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ServiceLogo } from "./Catalog";
import { isJobQuestion, jobQuestionParts, questionAbout } from "./jobAnswers";
import {
  ago,
  countStates,
  STATE_ORDER,
  runningCount,
  STATE_WORDS,
  stateKey,
  type RecentConversation,
  type StateKey,
} from "./overview";
import { WorkspaceMark } from "./Rail";
import { jobsHowTheyRun } from "./agentWords";
import { store } from "./store";
import { Button, Seal } from "./ui";

/*
 * The pieces the Home and workspace dashboards are built from. Each is a
 * panel (level 1: a surface with a hairline, no shadow) holding a dense list,
 * as the rest of Catervas is. Colour appears only for state and for the one main
 * action, as DESIGN.md asks.
 */

/** Fetch, in the background, the whiteboards and conversations a dashboard shows. */
export function usePeek(scopes: BoardScope[], agentIds: string[]): void {
  const key = `${scopes.map((scope) => `${scope.kind}:${scope.id}`).join(",")}|${agentIds.join(",")}`;
  useEffect(() => {
    void store.peek(scopes, agentIds);
    // The key holds everything the effect reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/**
 * A titled panel. The title row carries an optional count and one quiet
 * action; `footer` is a line of small print under the content.
 */
export function Panel({
  title,
  icon,
  count,
  action,
  footer,
  children,
  className = "",
  labelledBy,
}: {
  title: string;
  icon?: ReactNode;
  count?: number;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  const id = labelledBy ?? `panel-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className={`panel flex min-w-0 flex-col overflow-hidden ${className}`}>
      <header className="flex min-h-11 items-center gap-2 border-b border-line px-4 py-2">
        {icon && <span className="text-ink-3">{icon}</span>}
        <h2 id={id} className="text-[13px] font-semibold">
          {title}
        </h2>
        {count !== undefined && <span className="tabular text-[12px] text-ink-3">{count}</span>}
        {action && <span className="ml-auto flex items-center gap-1">{action}</span>}
      </header>
      <div className="min-w-0 flex-1">{children}</div>
      {footer && (
        <footer className="flex items-start gap-2 border-t border-line px-4 py-2.5 text-[12px] text-pretty text-ink-3">
          <Info size={13} aria-hidden className="mt-0.5 shrink-0" />
          <span>{footer}</span>
        </footer>
      )}
    </section>
  );
}

/** A short sentence where a list would be, saying what will appear there and how. */
export function PanelEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-4 py-5">
      <p className="max-w-prose text-[13px] text-pretty text-ink-2">{children}</p>
      {action}
    </div>
  );
}

const BAR: Record<StateKey, string> = {
  wait: "bg-wait",
  fail: "bg-fail",
  work: "bg-work",
  run: "bg-run",
  // Asleep is a softer grey than Stopped: the agent is resting and wakes with the next message.
  idle: "bg-line-strong",
};

/** The small mark beside a state's word, matching the marks used everywhere else. */
function Swatch({ state }: { state: StateKey }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-[2px] ${BAR[state]}`} />;
}

/**
 * How a set of agents divides between the five states: one thin bar split in
 * proportion, and beneath it each state that has agents, with its count in
 * words. The words carry the meaning; the colours only repeat it.
 */
export function StateBar({
  agents,
  className = "",
}: {
  agents: Pick<AgentView, "state" | "activity">[];
  className?: string;
}) {
  const counts = countStates(agents);
  const total = agents.length;
  const present = STATE_ORDER.filter((state) => counts[state] > 0);
  if (total === 0) return null;
  return (
    <div className={className}>
      <div aria-hidden className="flex h-1.5 w-full gap-[3px] overflow-hidden rounded-full">
        {present.map((state) => (
          <span key={state} className={`bar-part ${BAR[state]} h-full first:rounded-l-full last:rounded-r-full`} style={{ flexGrow: counts[state] }} />
        ))}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
        {present.map((state) => (
          <li key={state} className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <Swatch state={state} />
            <span className="tabular font-medium text-ink">{counts[state]}</span>
            {STATE_WORDS[state]}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One line under a jobs panel's title, saying what the times mean and what a job needs in order to wake. */
export function JobsHowTheyRun({ timeZone }: { timeZone?: string }) {
  return (
    <p className="flex items-start gap-2 border-b border-line px-4 py-2.5 text-[12px] text-pretty text-ink-2">
      <Info size={13} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
      <span>{jobsHowTheyRun(timeZone)}</span>
    </p>
  );
}

/** The newest conversations, each with its agent and how long ago it began. */
export function RecentList({ items, showAgent = true }: { items: RecentConversation[]; showAgent?: boolean }) {
  return (
    <ul>
      {items.map(({ agent, session }) => (
        <li key={`${agent.id}-${session.id}`} className="border-t border-line first:border-t-0">
          <button
            onClick={async () => {
              await store.selectAgent(agent.id);
              store.selectSession(agent.id, session.id);
            }}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover"
          >
            {showAgent ? (
              <Seal agent={agent} size={24} />
            ) : (
              <span className="inline-flex size-6 shrink-0 items-center justify-center text-ink-3">
                <MessageSquare size={14} aria-hidden />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px]">{session.title?.trim() || "Untitled conversation"}</span>
              <span className="block truncate text-[12px] text-ink-3">
                {showAgent ? `${agent.name} · ` : ""}
                {ago(session.createdAt)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Every workspace on one line each: its tile and name, how many agents and
 * jobs it holds, and the states that need noticing. A row opens the workspace.
 */
export function WorkspaceList({
  groups,
  agents,
  jobCounts,
}: {
  groups: GroupView[];
  agents: AgentView[];
  jobCounts: Record<string, number>;
}) {
  return (
    <ul>
      {groups.map((group) => {
        const members = agents.filter((agent) => agent.group?.id === group.id);
        const counts = countStates(members);
        const jobs = jobCounts[group.id] ?? 0;
        const facts = [
          `${members.length} ${members.length === 1 ? "agent" : "agents"}`,
          group.boards.length > 0 ? `${jobs} ${jobs === 1 ? "job" : "jobs"}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li key={group.id} className="border-t border-line first:border-t-0">
            <button
              onClick={() => store.showGroup(group.id)}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover"
            >
              <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={24} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{group.name}</span>
                <span className="block truncate text-[12px] text-ink-3">{facts}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2.5 text-[12px]">
                {counts.wait > 0 && (
                  <span className="flex items-center gap-1 text-wait-ink" title={`${counts.wait} waiting for you`}>
                    <Clock size={12} aria-hidden />
                    <span className="tabular">{counts.wait}</span>
                    <span className="sr-only">waiting for you</span>
                  </span>
                )}
                {counts.fail > 0 && (
                  <span className="flex items-center gap-1 text-fail-ink" title={`${counts.fail} stopped with a problem`}>
                    <TriangleAlert size={12} aria-hidden />
                    <span className="tabular">{counts.fail}</span>
                    <span className="sr-only">stopped with a problem</span>
                  </span>
                )}
                {runningCount(members) > 0 && <span className="tabular text-ink-3">{runningCount(members)} running</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * What needs the person now: each question an agent is waiting on, and each
 * agent that stopped with a problem. Shown as a level-3 notice, above
 * everything, and only when there is something in it.
 */
export function NeedsYou({ agents, onOpen }: { agents: AgentView[]; onOpen: (agentId: string) => void }) {
  const waiting = agents.flatMap((agent) => agent.pendingPermissions.map((permission) => ({ agent, permission })));
  const broken = agents.filter((agent) => stateKey(agent) === "fail");
  const count = waiting.length + broken.length;
  if (count === 0) return null;
  // Only problems: the notice takes the problem colour and mark, not waiting's.
  const onlyProblems = waiting.length === 0;
  return (
    <section
      aria-labelledby="needs-you"
      className={`overflow-hidden ${onlyProblems ? "rounded-[12px] border border-fail bg-fail-soft text-fail-ink" : "notice"}`}
    >
      <header className="flex items-center gap-2 px-4 pt-3 pb-2">
        {onlyProblems ? <TriangleAlert size={15} aria-hidden /> : <Clock size={15} aria-hidden />}
        <h2 id="needs-you" className="text-[13px] font-semibold">
          {count === 1 ? "One thing needs you" : `${count} things need you`}
        </h2>
        {waiting.length > 1 && (
          <Button variant="quiet" dense className="ml-auto !text-wait-ink hover:!bg-wait/15" onClick={() => store.showPage("waiting")}>
            Answer in Waiting on you
          </Button>
        )}
      </header>
      <ul className="px-1.5 pb-1.5">
        {waiting.map(({ agent, permission }) => (
          <li key={`${agent.id}-${permission.id}`} className="flex items-center gap-3 rounded-md bg-surface/70 px-2.5 py-2 not-first:mt-1">
            <Seal agent={agent} size={24} />
            {isJobQuestion(permission.id) ? (
              // A job's question is words for the person, not the name of a tool.
              <p className="min-w-0 flex-1 truncate text-[13px] text-ink" title={jobQuestionParts(permission.tool).question}>
                <span className="font-medium">{agent.name}</span>{" "}
                <span className="text-ink-2">
                  asks you{questionAbout(jobQuestionParts(permission.tool))}:
                </span>{" "}
                {jobQuestionParts(permission.tool).question}
              </p>
            ) : (
              <p className="min-w-0 flex-1 truncate text-[13px] text-ink" title={`${agent.name} wants to ${permission.tool}`}>
                <span className="font-medium">{agent.name}</span> <span className="text-ink-2">wants to</span>{" "}
                <span className="font-mono text-[12px]">{permission.tool}</span>
              </p>
            )}
            <Button dense onClick={() => openQuestion(agent.id, permission.sessionId, (id, session) => store.selectSession(id, session), onOpen)}>
              Answer
            </Button>
          </li>
        ))}
        {broken.map((agent) => (
          <li key={agent.id} className="flex items-center gap-3 rounded-md bg-surface/70 px-2.5 py-2 not-first:mt-1">
            <Seal agent={agent} size={24} />
            <TriangleAlert size={14} aria-hidden className="-ml-1 shrink-0 text-fail" />
            <p className="min-w-0 flex-1 truncate text-[13px] text-ink" title={agent.error ?? undefined}>
              <span className="font-medium">{agent.name}</span>{" "}
              <span className="text-ink-2">stopped with a problem{agent.error ? `: ${agent.error}` : "."}</span>
            </p>
            <Button dense onClick={() => onOpen(agent.id)}>
              Look
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What a workspace shares, in brief: its GitHub account, its connectors as a
 * row of marks, and its skills by name. "Manage" leads to the full controls.
 */
export function SharedAccess({ group, onManage }: { group: GroupView; onManage: () => void }) {
  const connectors = group.connectors;
  return (
    <dl className="text-[13px]">
      <div className="flex items-start gap-3 px-4 py-3">
        <dt className="flex w-[92px] shrink-0 items-center gap-2 text-ink-3">
          <GitHubMark size={14} />
          GitHub
        </dt>
        <dd className="min-w-0 flex-1">
          {group.github ? (
            <>
              <span className="block truncate font-medium">{group.github.login}</span>
              <span className="block truncate text-[12px] text-ink-3">Commits as {group.github.name || group.github.login}</span>
            </>
          ) : (
            <button className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={onManage}>
              Not connected
            </button>
          )}
        </dd>
      </div>
      <div className="flex items-start gap-3 border-t border-line px-4 py-3">
        <dt className="flex w-[92px] shrink-0 items-center gap-2 text-ink-3">
          <ConnectorsSymbol size={16} />
          Connectors
        </dt>
        <dd className="min-w-0 flex-1">
          {connectors.length === 0 ? (
            <span className="text-ink-3">None yet</span>
          ) : (
            <ul className="flex flex-wrap gap-1.5" aria-label={`${connectors.length} connectors`}>
              {connectors.slice(0, 8).map((connector) => (
                <li key={connector.name} title={connector.name}>
                  <ServiceLogo name={connector.name} size={24} />
                  <span className="sr-only">{connector.name}</span>
                </li>
              ))}
              {connectors.length > 8 && (
                <li className="inline-flex h-6 items-center px-1 text-[12px] text-ink-3">+{connectors.length - 8}</li>
              )}
            </ul>
          )}
        </dd>
      </div>
      <div className="flex items-start gap-3 border-t border-line px-4 py-3">
        <dt className="flex w-[92px] shrink-0 items-center gap-2 text-ink-3">
          <SkillsSymbol size={16} />
          Skills
        </dt>
        <dd className="min-w-0 flex-1">
          {group.skills.length === 0 ? (
            <span className="text-ink-3">None yet</span>
          ) : (
            <ul className="flex flex-wrap gap-1">
              {group.skills.slice(0, 6).map((skill) => (
                <li key={skill} className="inline-flex h-6 max-w-full items-center truncate rounded-[5px] border border-line px-2 text-[12px] text-ink-2">
                  {skill}
                </li>
              ))}
              {group.skills.length > 6 && (
                <li className="inline-flex h-6 items-center px-1 text-[12px] text-ink-3">+{group.skills.length - 6}</li>
              )}
            </ul>
          )}
        </dd>
      </div>
    </dl>
  );
}
