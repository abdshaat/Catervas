import { CalendarDays, ChevronRight, Clock, Eye, History, MessageSquare, MoreHorizontal, Play, Plus, Repeat, Square, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentView, JobRunEntry, JobSummary } from "@catervas/daemon";
import { AsksFirstLine } from "./AsksFirstLine";
import { isJobQuestion } from "./jobAnswers";
import { RunDetails, showJob, wakesWords, JobSwitch, type JobsOwner } from "./JobParts";
import { JobQuestion } from "./JobQuestion";
import { FloatingMenu, MenuItem, anchorBelow } from "./Menu";
import { jobWritingWords } from "./newJobChatLogic";
import { ago, wakeWords } from "./overview";
import { ScheduleSymbol } from "./placeSymbols";
import {
  BAR_WORDS,
  barsOf,
  clock,
  dayOf,
  failuresInARow,
  groupJobs,
  inWords,
  lengthWords,
  makingOf,
  newestRun,
  todayOf,
  type Bar,
  type InMaking,
  questionOf,
  type Need,
  type Today,
} from "./scheduleLogic";
import { StepQuestion } from "./StepQuestion";
import { store, useCatervas } from "./store";
import { Button, EmptyNote, Seal } from "./ui";

/*
 * The Schedule place, drawn again on 20 December 2026 (design "Proposal: Schedule" in the Catervas dashboard design
 * system). The jobs stand in four groups by what they need from the person, under a strip of
 * today's wake-ups. One job opens in the editor of JobsView.tsx.
 */

/** The clock the list reads, moved on every half minute so that "in 40 min" and the line for now stay true. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const BAR_TONE: Record<Bar, string> = {
  done: "h-3.5 bg-run",
  failed: "h-3.5 bg-fail",
  asks: "h-3.5 bg-wait",
  running: "h-3.5 bg-work sched-beat",
  missed: "h-1.5 bg-line-strong",
  stopped: "h-1.5 bg-ink-3",
  none: "h-3.5 border border-line",
};

const MARK_TONE: Record<Bar | "later", string> = {
  done: "bg-run",
  failed: "bg-fail",
  asks: "bg-wait",
  running: "bg-work sched-beat",
  missed: "bg-canvas border-2 border-line-strong",
  stopped: "bg-ink-3",
  none: "bg-canvas border-2 border-line-strong",
  later: "bg-canvas border-2 border-ink-3",
};

const MARK_WORDS: Record<Bar | "later", string> = { ...BAR_WORDS, missed: "Did not run", later: "Later today" };

export function ScheduleList({
  owner,
  agents,
  jobs,
  problem,
  askWho,
}: {
  owner: JobsOwner;
  agents: AgentView[];
  jobs: JobSummary[] | null;
  problem: string | null;
  askWho: string;
}) {
  const now = useNow();
  const { jobStatuses, sessions } = useCatervas();
  const members = agents.filter((agent) => owner.members.includes(agent.id));
  const making = makingOf("job", members, sessions);
  // The conversations of an agent that the person did not open yet are not read, and one of them possibly writes a job.
  const unread = members.filter((agent) => !sessions[agent.id]).map((agent) => agent.id).join(" ");
  useEffect(() => {
    if (unread) void store.peek(unread.split(" "));
  }, [unread]);
  const [everyRun, setEveryRun] = useState(false);
  const groups = useMemo(() => (jobs ? groupJobs(jobs) : null), [jobs]);
  const today = useMemo(() => (jobs ? todayOf(jobs, now) : null), [jobs, now]);
  const timeZone = jobStatuses.find((status) => status.timeZone)?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const on = jobs?.filter((job) => job.on).length ?? 0;
  const off = (jobs?.length ?? 0) - on;
  return (
    <section aria-labelledby="jobs-title" className="mx-auto w-full max-w-[880px] space-y-6 md:pt-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="jobs-title" className="font-display text-[24px] leading-tight font-semibold tracking-tight">
            Schedule
          </h2>
          {jobs !== null && jobs.length > 0 && (
            <p className="mt-1 text-[13px] text-ink-3">
              {on} {on === 1 ? "job" : "jobs"} switched on{off > 0 ? `, ${off} switched off` : ""}. Times are in {timeZone}, the time of this computer.
            </p>
          )}
        </div>
        <span className="flex items-center gap-1.5 max-sm:w-full">
          {jobs !== null && jobs.some((job) => job.recentRuns.length > 0) && (
            <Button variant="quiet" icon={<History size={14} aria-hidden />} aria-expanded={everyRun} onClick={() => setEveryRun(!everyRun)}>
              Every run
            </Button>
          )}
          <Button variant="primary" className="max-sm:flex-1 max-sm:justify-center" icon={<Plus size={14} aria-hidden />} onClick={() => showJob(owner, "new")}>
            New job
          </Button>
        </span>
      </div>
      {problem && <EmptyNote>The jobs could not be read: {problem}</EmptyNote>}
      {!problem && jobs === null && <p className="text-[13px] text-ink-3">Reading the jobs.</p>}
      {making.length > 0 && (
        <ul aria-label="Jobs that an agent writes" className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised">
          {making.map((each) => (
            <MakingRow key={each.sessionId} making={each} />
          ))}
        </ul>
      )}
      {jobs !== null && jobs.length === 0 && making.length === 0 && (
        <div className="rounded-xl border border-line bg-raised px-6 py-10 text-center">
          <span className="mx-auto block w-fit">
            <ScheduleSymbol size={22} />
          </span>
          <p className="mx-auto mt-3 max-w-md text-[13.5px] text-ink-2">
            {owner.kind === "group" ? "This workspace" : owner.name} has no jobs yet. A job is work that an agent does by itself on a schedule. Press New job, or
            ask {askWho} in chat to set one up.
          </p>
        </div>
      )}
      {everyRun && jobs !== null && <EveryRun jobs={jobs} agents={agents} onClose={() => setEveryRun(false)} />}
      {jobs !== null && jobs.length > 0 && today && groups && (
        <>
          <AsksFirstLine agents={agents.filter((agent) => jobs.some((job) => job.agent?.id === agent.id && !job.codeOnly))} what="job" />
          <TodayStrip today={today} now={now} />
          {groups.needs.length > 0 && (
            <Group tone="bg-wait" title="Needs you" count={groups.needs.length}>
              {groups.needs.map(({ job, need }) => (
                <JobRow key={job.id} owner={owner} job={job} agents={agents} now={now} need={need} />
              ))}
            </Group>
          )}
          {groups.running.length > 0 && (
            <Group tone="bg-work" title="Running now" count={groups.running.length}>
              {groups.running.map((job) => (
                <JobRow key={job.id} owner={owner} job={job} agents={agents} now={now} />
              ))}
            </Group>
          )}
          {groups.scheduled.length > 0 && (
            <Group tone="bg-run" title="Scheduled" count={groups.scheduled.length} aside="by next wake-up">
              {groups.scheduled.map((job) => (
                <JobRow key={job.id} owner={owner} job={job} agents={agents} now={now} />
              ))}
            </Group>
          )}
          {groups.off.length > 0 && (
            <Group tone="bg-ink-3" title="Switched off" count={groups.off.length} folds>
              {groups.off.map((job) => (
                <JobRow key={job.id} owner={owner} job={job} agents={agents} now={now} />
              ))}
            </Group>
          )}
        </>
      )}
    </section>
  );
}

/** A job that an agent writes from New job, until it is made: how the agent stands, and the way to its conversation. */
function MakingRow({ making }: { making: InMaking }) {
  const said = jobWritingWords(making.agentName, making.status);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-3 pl-3.5 text-[13px]">
      <span className={`grid size-8 shrink-0 place-items-center rounded-lg bg-sunken ${said.failed ? "text-fail" : "text-ink-2"}`}>
        {said.failed ? <TriangleAlert size={15} aria-hidden /> : <Clock size={15} aria-hidden />}
      </span>
      <p role="status" className="min-w-48 flex-1 text-ink-2">
        {said.text}
      </p>
      <span className="flex gap-1.5">
        <Button dense onClick={() => openChat(making.agentId, making.sessionId)}>
          Open the conversation
        </Button>
        {said.failed && (
          <Button dense variant="quiet" onClick={() => void store.settleThread(making.agentId, making.sessionId)}>
            Dismiss
          </Button>
        )}
      </span>
    </li>
  );
}

/** One group of rows under its small heading. Switched off starts folded. */
function Group({ tone, title, count, aside, folds = false, children }: { tone: string; title: string; count: number; aside?: string; folds?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(!folds);
  const id = `sched-${title.toLowerCase().replace(/\s+/g, "-")}`;
  const heading = (
    <>
      <span aria-hidden className={`size-2 rounded-full ${tone}`} />
      {title}
      <span className="text-ink-3/75 tabular">{count}</span>
    </>
  );
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1.5 flex items-center gap-2 px-1 text-[12px] font-medium text-ink-3">
        {folds ? (
          <button type="button" className="flex items-center gap-2 rounded hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRight size={14} aria-hidden className={`transition-transform ${open ? "rotate-90" : ""}`} />
            {heading}
          </button>
        ) : (
          heading
        )}
        {aside && <span className="ml-auto font-normal text-ink-3/75">{aside}</span>}
      </h3>
      {open && <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised">{children}</ul>}
    </section>
  );
}

/** The strip of today's wake-ups, from 00:00 to 24:00, with a line for now. */
function TodayStrip({ today, now }: { today: Today; now: number }) {
  const { start, end } = dayOf(now);
  const place = (at: number) => `${((at - start) / (end - start)) * 100}%`;
  const [shown, setShown] = useState<number | null>(null);
  const mark = shown === null ? null : today.marks[shown];
  const date = new Date(now).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  return (
    <section aria-label="Today's wake-ups" className="rounded-xl border border-line bg-raised px-4 pt-3 pb-2.5">
      <div className="mb-2.5 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
        <CalendarDays size={14} aria-hidden />
        <span className="text-[13px] font-semibold text-ink">Today</span>
        {date}
        {today.next && (
          <span className="ml-auto flex items-center gap-1.5 text-ink-2">
            <Clock size={13} aria-hidden />
            Next: <span className="font-semibold">{today.next.name}</span> {dayOf(today.next.at).start === start ? `at ${clock(today.next.at)}` : wakeWords(new Date(today.next.at), new Date(now)).toLowerCase()},{" "}
            {inWords(today.next.at, now)}
          </span>
        )}
      </div>
      <div className="relative h-[58px]">
        <div className="absolute inset-x-0 top-3.5 h-5 rounded-md bg-sunken" />
        <div className="sched-past absolute top-3.5 left-0 h-5 rounded-l-md" style={{ width: place(now) }} />
        {today.ticks.length > 0 && (
          <div aria-hidden className="absolute inset-x-0 top-10 h-1">
            {today.ticks.map((tick) => (
              <i
                key={tick.at}
                className={`absolute top-0 h-1 w-0.5 rounded-sm ${tick.bar === "later" ? "bg-line-strong" : tick.bar === "failed" ? "bg-fail" : tick.bar === "done" ? "bg-run/70" : "bg-line-mid"}`}
                style={{ left: place(tick.at) }}
              />
            ))}
          </div>
        )}
        {today.marks.map((each, index) => (
          <span
            key={`${each.jobId}-${each.at}`}
            tabIndex={0}
            role="img"
            aria-label={`${clock(each.at)} ${each.name}: ${MARK_WORDS[each.bar]}`}
            onMouseEnter={() => setShown(index)}
            onMouseLeave={() => setShown(null)}
            onFocus={() => setShown(index)}
            onBlur={() => setShown(null)}
            className={`absolute top-[17px] -ml-[7px] size-3.5 rounded-full ring-2 ring-raised transition-transform hover:scale-125 focus-visible:scale-125 ${MARK_TONE[each.bar]}`}
            style={{ left: place(each.at) }}
          />
        ))}
        <div aria-hidden className="absolute top-1.5 bottom-[18px] -ml-px w-0.5 rounded-sm bg-ink" style={{ left: place(now) }}>
          <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-ink px-1.5 text-[10.5px] leading-[15px] font-semibold whitespace-nowrap text-canvas">{clock(now)}</span>
        </div>
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-3.5 text-[10.5px] text-ink-3/75">
          {["00:00", "06:00", "12:00", "18:00", "24:00"].map((words, index) => (
            <span key={words} className={`absolute ${index === 0 ? "" : index === 4 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${index * 25}%` }}>
              {words}
            </span>
          ))}
        </div>
        {mark && (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-11 z-10 -translate-x-1/2 rounded-md bg-raised px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-[var(--shadow-pop)]"
            style={{ left: `clamp(9%, ${place(mark.at)}, 91%)` }}
          >
            <span className="font-semibold">
              {clock(mark.at)} · {mark.name}
            </span>
            <br />
            <span className="text-ink-3">{MARK_WORDS[mark.bar]}</span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[11.5px] text-ink-3">
        {(
          [
            ["bg-run", "Done"],
            ["bg-fail", "Failed"],
            ["bg-wait", "Asks you"],
            ["bg-work", "Running"],
            ["border-2 border-ink-3", "Later today"],
          ] as const
        ).map(([tone, words]) => (
          <span key={words} className="flex items-center gap-1.5">
            <i aria-hidden className={`inline-block size-2 rounded-full ${tone}`} />
            {words}
          </span>
        ))}
        {today.frequent.length > 0 && <span className="ml-auto">The thin line: {today.frequent.join(", ")}</span>}
        {today.marks.length === 0 && today.ticks.length === 0 && <span className="ml-auto">No job wakes up at a time today.</span>}
      </div>
    </section>
  );
}

/** The symbol of a job: a clock for a time, a repeat sign for every few minutes, a speech bubble for a comment. */
function JobSymbol({ job }: { job: JobSummary }) {
  const Icon = job.pullRequestComment || job.card ? MessageSquare : job.schedule?.everyMinutes ? Repeat : Clock;
  return (
    <span className={`grid size-8 shrink-0 place-items-center rounded-lg bg-sunken ${job.on ? "text-ink-2" : "text-ink-3/75"}`}>
      <Icon size={15} aria-hidden />
    </span>
  );
}

/** One job in the list: its symbol, name and line, its last runs, when it wakes next, its switch and More. */
function JobRow({ owner, job, agents, now, need }: { owner: JobsOwner; job: JobSummary; agents: AgentView[]; now: number; need?: Need }) {
  const [menu, setMenu] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const agent = agents.find((each) => each.id === job.agent?.id);
  const bars = barsOf(job);
  const newest = newestRun(job);
  const open = () => showJob(owner, job.id);
  return (
    <li>
      <div
        className="grid cursor-pointer grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 py-2.5 pr-3 pl-3.5 transition-colors hover:bg-hover sm:grid-cols-[32px_minmax(0,1fr)_116px_112px_auto]"
        onClick={open}
      >
        <JobSymbol job={job} />
        <div className="min-w-0">
          <button type="button" className="block max-w-full truncate text-left text-[14px] font-medium text-ink hover:underline" onClick={(event) => (event.stopPropagation(), open())}>
            <span className={job.on ? "" : "text-ink-3"}>{job.name}</span>
          </button>
          <p className="flex min-w-0 items-center gap-1.5 text-[12.5px] whitespace-nowrap text-ink-3">
            <span className="truncate">{wakesWords(job.schedule, job.card, job.pullRequestComment)}</span>
            <span aria-hidden className="text-ink-3/75">
              ·
            </span>
            {job.agent ? (
              <span className="flex min-w-0 items-center gap-1">
                {agent && <Seal agent={agent} size={14} />}
                <span className="truncate">{job.agent.name}</span>
              </span>
            ) : (
              <span>No agent chosen</span>
            )}
          </p>
        </div>
        <span role="img" aria-label={`Last ${bars.length} runs, oldest first: ${bars.map((bar) => BAR_WORDS[bar]).join(", ")}`} className="hidden h-[18px] items-end gap-[3px] sm:flex">
          {bars.map((bar, index) => (
            <i key={index} title={BAR_WORDS[bar]} className={`w-1.5 rounded-[2px] ${BAR_TONE[bar]}`} />
          ))}
        </span>
        <span className="hidden text-right leading-tight sm:block">
          <WhenWords job={job} now={now} need={need} />
        </span>
        <span className="flex items-center gap-1" onClick={(event) => event.stopPropagation()}>
          <JobSwitch job={job} compact />
          <Button ref={opener} variant="quiet" iconOnly aria-label={`More for ${job.name}`} title="More" onClick={() => setMenu(true)}>
            <MoreHorizontal size={16} aria-hidden />
          </Button>
        </span>
      </div>
      {need === "question" && <QuestionBox job={job} agents={agents} />}
      {(need === "failed" || need === "no-report") && newest && (
        <div className="mx-3.5 mb-3 flex flex-wrap items-center gap-2.5 rounded-lg bg-fail-soft px-3 py-2 text-[13px] sm:ml-[58px]">
          <TriangleAlert size={15} aria-hidden className="shrink-0 text-fail" />
          <p className="min-w-60 flex-1 text-ink-2">
            <span className="font-semibold text-ink">
              {need === "no-report" ? "The agent did not report the result." : newest.atStep ? `Step ${newest.atStep.number} of ${Math.max(job.stepCount, newest.atStep.number)} failed.` : "The last run failed."}
            </span>{" "}
            {newest.reason}
          </p>
          <span className="flex gap-1.5">
            {newest.sessionId && newest.agentId && (
              <Button dense onClick={() => openChat(newest.agentId!, newest.sessionId!)}>
                Open the run
              </Button>
            )}
            <Button dense variant="quiet" disabled={!job.ready} onClick={() => void store.runJobById(job.id)}>
              Run again
            </Button>
          </span>
        </div>
      )}
      {need === "broken" && (
        <div className="mx-3.5 mb-3 flex flex-wrap items-center gap-2.5 rounded-lg bg-fail-soft px-3 py-2 text-[13px] sm:ml-[58px]">
          <TriangleAlert size={15} aria-hidden className="shrink-0 text-fail" />
          <p className="min-w-60 flex-1 text-ink-2">
            <span className="font-semibold text-ink">It cannot run.</span> Open the job to see what to fix.
          </p>
          <Button dense onClick={open}>
            Open the job
          </Button>
        </div>
      )}
      {!need && job.lastRun.result === "running" && newest && (
        <div className="mx-3.5 mb-3 flex flex-wrap items-center gap-3 text-[12.5px] text-ink-2 sm:ml-[58px]">
          {newest.atStep && (
            <span className="inline-flex h-5 items-center gap-1.5 rounded-full bg-work-soft px-2 text-[12px] font-medium text-work-ink">
              <i aria-hidden className="size-1.5 rounded-full bg-current" />
              Step {newest.atStep.number} of {Math.max(job.stepCount, newest.atStep.number)}
            </span>
          )}
          {newest.reason ? <span className="min-w-0">{newest.reason}</span> : newest.atStep && <span className="min-w-0 truncate">{newest.atStep.label}</span>}
          {newest.atStep && !newest.reason && (
            <span aria-hidden className="h-1 max-w-[260px] min-w-16 flex-1 overflow-hidden rounded-sm bg-work-soft">
              <i className="block h-full rounded-sm bg-work" style={{ width: `${(Math.max(newest.atStep.number - 0.5, 0) / Math.max(job.stepCount, newest.atStep.number)) * 100}%` }} />
            </span>
          )}
          <span className="ml-auto flex gap-1">
            {newest.sessionId && newest.agentId && (
              <Button dense variant="quiet" icon={<Eye size={13} aria-hidden />} onClick={() => openChat(newest.agentId!, newest.sessionId!)}>
                Watch
              </Button>
            )}
            <Button dense variant="quiet" icon={<Square size={12} aria-hidden />} onClick={() => void store.stopRun(newest.runId)}>
              Stop this run
            </Button>
          </span>
        </div>
      )}
      {menu && (
        <FloatingMenu at={anchorBelow(opener.current, 224)} label={`More for ${job.name}`} opener={opener} onClose={() => setMenu(false)}>
          <MenuItem icon={<ChevronRight size={14} />} onSelect={() => (setMenu(false), open())}>
            Open the job
          </MenuItem>
          <MenuItem icon={<Play size={14} />} disabled={!job.ready || job.lastRun.result === "running" || job.lastRun.result === "waiting-for-you"} onSelect={() => (setMenu(false), void store.runJobById(job.id))}>
            Run now
          </MenuItem>
        </FloatingMenu>
      )}
    </li>
  );
}

/** Open a run's conversation: go to its agent, and choose the conversation there. Choosing alone leaves the Schedule open. */
function openChat(agentId: string, sessionId: string): void {
  void store.selectAgent(agentId);
  store.selectSession(agentId, sessionId);
}

/** The words at the right of a row: when it wakes next, or how its run stands. */
function WhenWords({ job, now, need }: { job: JobSummary; now: number; need?: Need }) {
  const newest = newestRun(job);
  const pair = (top: string, under: string | null, strong = false) => (
    <>
      <span className={`block ${strong ? "tabular text-[14px] font-semibold text-ink" : "text-[13px] font-medium text-ink-2"}`}>{top}</span>
      {under && <span className="block text-[12px] text-ink-3">{under}</span>}
    </>
  );
  if (need === "question") return pair("Asks you", newest ? `since ${clock(newest.at)}` : null);
  if (need === "failed") {
    const times = failuresInARow(job);
    return pair(times === 1 ? "Failed" : times === 2 ? "Failed twice" : `Failed ${times} times`, newest ? ago(newest.at, now) : null);
  }
  if (need === "no-report") return pair("No report", newest ? ago(newest.at, now) : null);
  if (need === "broken") return pair("Needs fixing", null);
  if (job.lastRun.result === "running" && newest) return pair(lengthWords(now - newest.at), `started ${clock(newest.at)}`);
  if (!job.on) return job.ready ? pair("Off", newest ? `last ran ${ago(newest.at, now).toLowerCase()}` : "never ran") : pair("Needs fixing", null);
  if (job.pullRequestComment || job.card) return pair("On a comment", newest ? `last ${ago(newest.at, now).toLowerCase()}` : "not yet");
  if (job.nextWake === null) return pair("No wake-up", null);
  const sameDay = dayOf(job.nextWake).start === dayOf(now).start;
  return pair(sameDay ? clock(job.nextWake) : wakeWords(new Date(job.nextWake), new Date(now)), inWords(job.nextWake, now), true);
}

/** What a job's run asks, answered in place: a question of the job, or a step of its agent that waits for a Yes. */
function QuestionBox({ job, agents }: { job: JobSummary; agents: AgentView[] }) {
  const newest = newestRun(job);
  const found = questionOf(job, agents);
  return (
    <div className="mx-3.5 mb-3 rounded-lg bg-sunken px-3 py-2.5 shadow-[inset_3px_0_0_var(--color-wait)] sm:ml-[58px]">
      {!found ? (
        <p className="text-[13px] text-ink-2">The question waits on Waiting on you.</p>
      ) : isJobQuestion(found.question.id) ? (
        <JobQuestion agent={found.agent} question={found.question} />
      ) : (
        <StepQuestion agent={found.agent} permission={found.question}>
          {newest?.sessionId && newest.agentId && (
            <Button variant="quiet" icon={<Eye size={13} aria-hidden />} onClick={() => openChat(newest.agentId!, newest.sessionId!)}>
              Open the run
            </Button>
          )}
          {newest && (
            <Button variant="quiet" icon={<Square size={12} aria-hidden />} onClick={() => void store.stopRun(newest.runId)}>
              Stop this run
            </Button>
          )}
        </StepQuestion>
      )}
    </div>
  );
}

/**
 * The newest runs of every job together, newest first, from what the list already holds. A run without a conversation,
 * such as one of code steps, opens in place, as it does in Runs of its job.
 */
export function EveryRun({ jobs, agents = [], onClose }: { jobs: JobSummary[]; agents?: AgentView[]; onClose: () => void }) {
  // `run` is undefined while it is read, and null when it could not be read.
  const [shown, setShown] = useState<{ runId: string; run?: JobRunEntry | null } | null>(null);
  const show = async (jobId: string, runId: string) => {
    if (shown?.runId === runId) return setShown(null);
    setShown({ runId });
    const run = (await store.jobRunsById(jobId)).find((each) => each.id === runId) ?? null;
    setShown((now) => (now?.runId === runId ? { runId, run } : now));
  };
  const runs = jobs
    .flatMap((job) => job.recentRuns.map((run) => ({ job, run })))
    .sort((a, b) => b.run.at - a.run.at)
    .slice(0, 30);
  return (
    <section aria-label="Every run" className="rounded-xl border border-line bg-raised p-3">
      <div className="mb-1 flex items-center gap-2 px-1">
        <h3 className="text-[13px] font-semibold">Every run</h3>
        <span className="text-[12px] text-ink-3">The newest runs of every job</span>
        <Button dense variant="quiet" className="ml-auto" onClick={onClose}>
          Close
        </Button>
      </div>
      <ul>
        {runs.map(({ job, run }) => {
          const bar = barsOf({ ...job, recentRuns: [run] }).at(-1)!;
          return (
            <li key={run.runId}>
              <button
                type="button"
                aria-expanded={run.sessionId && run.agentId ? undefined : shown?.runId === run.runId}
                onClick={() => (run.sessionId && run.agentId ? openChat(run.agentId, run.sessionId) : void show(job.id, run.runId))}
                className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-[13px] hover:bg-hover"
              >
                <i aria-hidden className={`size-2 shrink-0 rounded-full ${MARK_TONE[bar]}`} />
                <span className="w-20 shrink-0 text-ink-2 sm:w-24">{BAR_WORDS[bar]}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{job.name}</span>
                {run.chatDeleted && <span className="shrink-0 text-[12px] text-ink-3">Conversation deleted</span>}
                <span className="tabular shrink-0 text-[12px] text-ink-3">{wakeWords(new Date(run.at))}</span>
                <span className="tabular hidden w-24 shrink-0 text-right text-[12px] text-ink-3/75 sm:block">{run.durationMs !== null ? lengthWords(run.durationMs) : ""}</span>
              </button>
              {shown?.runId === run.runId && (
                <div className="px-1.5 pt-1 pb-2.5 sm:pl-6">
                  {shown.run ? (
                    <RunDetails run={shown.run} folder={agents.find((agent) => agent.id === run.agentId)?.workspacePath ?? null} />
                  ) : (
                    <p className="text-[12px] text-ink-3">{shown.run === undefined ? "Reading the run." : "This run could not be read."}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
