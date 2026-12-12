import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  ChevronDown,
  Copy,
  Flag,
  GripVertical,
  MessageSquare,
  MoreHorizontal,
  Play,
  Plus,
  Presentation,
  Square,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useVisibilityJobIds, VisibilityTimers } from "./Visibility";
import { VisibilitySymbol } from "./placeSymbols";
import { WHITEBOARD_TONE } from "./itemIcon";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentView, GroupView, JobAccessNeed, JobDetail, JobRunEntry, JobSummary } from "@catervas/daemon";
import { accessNeedWords } from "./connectorAccess";
import {
  addStep,
  changeStep,
  DAY_CHOICES,
  dayChoice,
  draftOf,
  duplicateStep,
  emptyDraft,
  EXIT_WORDS,
  exitsOfStep,
  KIND_WORDS,
  moveStep,
  numbers,
  placesFor,
  jobLine,
  previewOf,
  problemsOf,
  removeStep,
  routeSummary,
  sameDraft,
  setExit,
  SHORT_DAYS,
  stepsToSave,
  wakeToSave,
  targetOf,
  valueOf,
  type Draft,
  type DraftStep,
  type EditKind,
} from "./jobEdit";
import { JobExtrasSettings } from "./JobExtras";
import { BackToJobs, EFFORT_HELP, everyWords, KindLabel, Label, showJob, wakesWords, type JobsOwner } from "./JobParts";
import { NewJobChat } from "./NewJobChat";
import { FloatingMenu, MenuItem, MenuSeparator, anchorBelow } from "./Menu";
import { ago, wakeWords } from "./overview";
import { HttpError, store, useCatervas } from "./store";
import { Button, ConfirmButton, EmptyNote, FIELD, Seal, Switch } from "./ui";

/** What each kind of step is, in a sentence, as "Add a step" explains it. */
const KIND_HELP: Record<EditKind, string> = {
  task: "A task: the agent does something, then the run goes on.",
  check: "A yes-or-no check: the agent answers a question, and each answer leads somewhere.",
  ask: "A question for you: the run waits until you approve or reject.",
  note: "A note: guidance the agent reads on every run. It is not a step.",
  code: "Run code: Catervas runs a piece of code in the agent's project folder by itself, with no AI model, so it works with no credit left.",
};

/** Whether a draft is made only of Run code steps, besides notes, so that it calls no AI model. */
function codeOnlyDraft(draft: Draft): boolean {
  return draft.steps.some((step) => step.kind === "code") && draft.steps.every((step) => step.kind === "code" || step.kind === "note");
}

/** How often a job made only of Run code steps can wake, as the Wakes up drop-down offers it. */
const EVERY_CHOICES = [1, 5, 10, 15, 30, 60, 120, 360];

const ADD_WORDS: Record<EditKind, string> = { task: "A task", check: "A yes-or-no check", ask: "A question for you", note: "A note", code: "Run code" };

const RESULT_TONE: Record<string, string> = {
  done: "bg-run-soft text-run-ink",
  failed: "bg-fail-soft text-fail-ink",
  "waiting-for-you": "bg-wait-soft text-wait-ink",
  running: "bg-work-soft text-work-ink",
  "not-run": "bg-idle-soft text-idle-ink",
};

/** Whom to ask in chat to set a job up: "the workspace's agent", or the agent itself. */
function askWho(owner: JobsOwner): string {
  return owner.kind === "group" ? "the workspace's agent" : owner.name;
}

/** The mark of a job that belongs to Visibility (owner, 8 December 2026). */
function VisibilityTag() {
  return (
    <span className="ml-2 inline-flex items-center gap-1 rounded bg-hover px-1.5 py-0.5 align-middle text-[11px] font-medium text-ink-2" title="This job belongs to Visibility, under Apps">
      <VisibilitySymbol size={12} /> Visibility
    </span>
  );
}

/** A workspace's Jobs tab: the list of its jobs, or one job open. */
export function JobsView({ group, agents }: { group: GroupView; agents: AgentView[] }) {
  const { openJobId, offers } = useCatervas();
  const owner: JobsOwner = { kind: "group", id: group.id, name: group.name, members: group.members };
  return (
    <>
      <OwnerJobs owner={owner} agents={agents} openJobId={openJobId} />
      {/* Visibility's daily reading and weekly report, which Catervas does by itself; they are not jobs. */}
      {openJobId === null && offers.visibility && (
        <div className="mt-6 empty:hidden">
          <VisibilityTimers group={group} />
        </div>
      )}
    </>
  );
}

/** The Jobs tab of an agent in no workspace: its own jobs, which it runs itself. */
export function AgentJobsView({ agent, agents }: { agent: AgentView; agents: AgentView[] }) {
  const { openAgentJob } = useCatervas();
  const owner: JobsOwner = { kind: "agent", id: agent.id, name: agent.name, members: [agent.id] };
  const openJobId = openAgentJob?.agentId === agent.id ? openAgentJob.jobId : null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-10 md:px-6">
        <OwnerJobs owner={owner} agents={agents} openJobId={openJobId} />
      </div>
    </div>
  );
}

function OwnerJobs({ owner, agents, openJobId }: { owner: JobsOwner; agents: AgentView[]; openJobId: string | null }) {
  // New job is a chat with the job's settings beside it (owner, 30 November 2026). An agent in no workspace has no
  // job tools to write one with, so its New job, and "Set it up step by step", open the step editor.
  if (openJobId === "new" && owner.kind === "group") return <NewJobChat owner={owner} agents={agents} />;
  if (openJobId !== null) return <JobEditor key={openJobId} owner={owner} agents={agents} jobId={openJobId === "new" || openJobId === "new-steps" ? null : openJobId} />;
  return <JobList owner={owner} agents={agents} />;
}

/** Read an owner's jobs, and again whenever a job changes or a run begins or ends. */
function useOwnerJobs(owner: JobsOwner): { jobs: JobSummary[] | null; problem: string | null } {
  const { jobStatuses } = useCatervas();
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { kind, id } = owner;
  useEffect(() => {
    let current = true;
    (kind === "group" ? store.groupJobs(id) : store.agentJobs(id)).then(
      (list) => {
        if (!current) return;
        setJobs(list);
        setProblem(null);
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [kind, id, jobStatuses]);
  return { jobs, problem };
}

function JobList({ owner, agents }: { owner: JobsOwner; agents: AgentView[] }) {
  const { jobs, problem } = useOwnerJobs(owner);
  const { offers } = useCatervas();
  const visibilityJobs = useVisibilityJobIds(owner.kind === "group" && offers.visibility ? owner.id : null, jobs?.length ?? 0);
  const agentOf = (id: string | undefined) => agents.find((agent) => agent.id === id);
  const switchJob = (job: JobSummary, on: boolean) => void store.switchJobById(job.id, on);
  return (
    <section aria-labelledby="jobs-title" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="jobs-title" className="text-[15px] font-semibold">
            Schedule
          </h2>
          <p className="text-[12px] text-ink-3">Tasks that run on a schedule.</p>
        </div>
        <Button variant="primary" className="max-sm:w-full max-sm:justify-center" icon={<Plus size={14} aria-hidden />} onClick={() => showJob(owner, "new")}>
          New job
        </Button>
      </div>
      {problem && <EmptyNote>The jobs could not be read: {problem}</EmptyNote>}
      {!problem && jobs === null && <p className="text-[13px] text-ink-3">Reading the jobs.</p>}
      {jobs !== null && jobs.length === 0 && (
        <EmptyNote>
          {owner.kind === "group" ? "This workspace" : owner.name} has no jobs yet. Press New job to make one, or ask {askWho(owner)} in chat, and it
          sets the job up here for you to check.
        </EmptyNote>
      )}
      {jobs !== null && jobs.length > 0 && (
        <>
          <div className="panel overflow-x-auto max-sm:hidden">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] text-ink-3">
                <tr className="border-b border-line">
                  <th scope="col" className="w-12 px-3 py-2 font-medium">
                    <span className="sr-only">Switched on</span>
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">Job</th>
                  <th scope="col" className="px-3 py-2 font-medium">Runs as</th>
                  <th scope="col" className="px-3 py-2 font-medium">When</th>
                  <th scope="col" className="px-3 py-2 font-medium">Next wake-up</th>
                  <th scope="col" className="px-3 py-2 font-medium">Last run</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => {
                  const agent = agentOf(job.agent?.id);
                  return (
                    <tr
                      key={job.id}
                      onClick={() => showJob(owner, job.id)}
                      className="cursor-pointer border-b border-line last:border-b-0 hover:bg-hover"
                    >
                      <td className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
                        <Switch on={job.on} label={`${job.name}, ${job.on ? "switched on" : "switched off"}`} onChange={(on) => switchJob(job, on)} />
                      </td>
                      <td className="px-3 py-2 font-medium">
                        <button className="text-left hover:underline" onClick={() => showJob(owner, job.id)}>
                          {job.name}
                        </button>
                        {visibilityJobs.has(job.id) && <VisibilityTag />}
                        {!job.ready && <span className="ml-2 text-[12px] font-normal text-fail-ink">Needs fixing before it can run</span>}
                      </td>
                      <td className="px-3 py-2">
                        {job.agent ? (
                          <span className="flex items-center gap-2">
                            {agent && <Seal agent={agent} size={20} />}
                            <span className="truncate">{job.agent.name}</span>
                          </span>
                        ) : (
                          <span className="text-ink-3">No agent chosen</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{wakesWords(job.schedule, job.card, job.pullRequestComment, job.email)}</td>
                      <td className="tabular px-3 py-2 text-ink-2">{job.nextWake ? wakeWords(new Date(job.nextWake)) : "—"}</td>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-2">
                          <Label tone={RESULT_TONE[job.lastRun.result] ?? ""}>{job.lastRun.words}</Label>
                          {job.lastRun.at && <span className="tabular text-[12px] text-ink-3">{ago(job.lastRun.at)}</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 sm:hidden">
            {jobs.map((job) => (
              <li key={job.id} className="panel flex items-start gap-3 p-3">
                <div className="pt-3">
                  <Switch on={job.on} label={`${job.name}, ${job.on ? "switched on" : "switched off"}`} onChange={(on) => switchJob(job, on)} />
                </div>
                <button className="min-h-11 min-w-0 flex-1 text-left text-[13px]" onClick={() => showJob(owner, job.id)}>
                  <span className="block font-medium">
                    {job.name}
                    {visibilityJobs.has(job.id) && <VisibilityTag />}
                  </span>
                  <span className="block text-ink-2">
                    {wakesWords(job.schedule, job.card, job.pullRequestComment, job.email)} · {job.agent?.name ?? "No agent chosen"}
                  </span>
                  {job.nextWake && <span className="tabular block text-[12px] text-ink-3">Next: {wakeWords(new Date(job.nextWake)).replace(/^./, (first) => first.toLowerCase())}</span>}
                  <span className="mt-1 flex items-center gap-2">
                    <Label tone={RESULT_TONE[job.lastRun.result] ?? ""}>{job.lastRun.words}</Label>
                    {job.lastRun.at && <span className="tabular text-[12px] text-ink-3">{ago(job.lastRun.at)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Words that a screen reader says when they change, such as where a moved step went. */
function useAnnounce(): [string, (words: string) => void] {
  const [words, setWords] = useState("");
  return [words, (next) => setWords((previous) => (previous === next ? `${next} ` : next))];
}

/** One job, made or changed in full: its steps on the left, its settings and earlier runs on the right. */
function JobEditor({ owner, agents, jobId }: { owner: JobsOwner; agents: AgentView[]; jobId: string | null }) {
  const { harnesses, jobStatuses, offers } = useCatervas();
  const members = agents.filter((agent) => owner.members.includes(agent.id));
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [base, setBase] = useState<Draft | null>(jobId === null ? emptyDraft(members[0]?.id ?? null) : null);
  const [draft, setDraft] = useState<Draft | null>(base);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [tab, setTab] = useState<"steps" | "settings" | "runs">("steps");
  const [announced, announce] = useAnnounce();
  const [effortNote, setEffortNote] = useState<string | null>(null);
  const baseRef = useRef(base);
  const draftRef = useRef(draft);
  baseRef.current = base;
  draftRef.current = draft;

  // The job is read when it opens. Later reads, after a run or a change elsewhere, keep the person's unsaved changes.
  useEffect(() => {
    if (jobId === null) return;
    let current = true;
    store.readJob(jobId).then(
      (read) => {
        if (!current) return;
        setDetail(read);
        const fresh = draftOf(read);
        const old = baseRef.current;
        const mine = draftRef.current;
        setBase(fresh);
        if (mine === null || old === null || sameDraft(mine, old)) setDraft(fresh);
      },
      (error: Error) => current && setGone(error instanceof HttpError && error.status === 404 ? "This job no longer exists." : error.message),
    );
    return () => {
      current = false;
    };
  }, [jobId, jobStatuses]);

  const problems = useMemo(() => (draft ? problemsOf(draft, owner.members) : null), [draft, owner.members]);
  if (gone) {
    return (
      <div className="space-y-3">
        <BackToJobs owner={owner} />
        <EmptyNote>{gone}</EmptyNote>
      </div>
    );
  }
  if (!draft || !base || !problems) return <p className="text-[13px] text-ink-3">Reading the job.</p>;

  const changed = jobId === null || !sameDraft(draft, base);
  const runner = members.find((agent) => agent.id === draft.runner);
  // The dashboard's list of programs gives each one's levels; a program it does not list is asked through the job.
  const listed = runner ? harnesses.find((harness) => harness.id === runner.harness.id) : undefined;
  const efforts = listed ? listed.effort : (detail?.efforts ?? null);
  const harnessName = listed?.name ?? null;

  const update = (next: Draft) => {
    setDraft(next);
    setRefused(null);
  };
  const chooseRunner = (id: string) => {
    const agent = members.find((each) => each.id === id);
    const program = agent ? harnesses.find((harness) => harness.id === agent.harness.id) : undefined;
    const levels = program ? program.effort : null;
    let effort = draft.effort;
    if (levels && !levels.some((level) => level.value === effort)) {
      effort = "low";
      setEffortNote(`${agent?.name ?? "That agent"}'s program has no level called "${draft.effort}", so the effort went back to Low.`);
    } else setEffortNote(null);
    update({ ...draft, runner: id, effort });
  };
  const save = async () => {
    setSaving(true);
    setRefused(null);
    try {
      const saved = await store.saveJob(jobId, owner, {
        name: draft.name.trim(),
        ...wakeToSave(draft),
        steps: stepsToSave(draft),
        runner: draft.runner,
        effort: draft.effort,
        model: draft.model,
        connectors: draft.connectors,
        skills: draft.skills,
        ...(detail && { version: detail.version }),
      });
      if (jobId === null) {
        showJob(owner, saved.id);
        return;
      }
      setDetail(saved);
      const fresh = draftOf(saved);
      setBase(fresh);
      setDraft(fresh);
    } catch (error) {
      setRefused((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    if (jobId === null) showJob(owner, null);
    else update(base);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= draft.steps.length) return;
    const next = moveStep(draft, from, to);
    update(next);
    const step = next.steps[to]!;
    const number = numbers(next).get(step.key);
    announce(number ? `Moved to step ${number} of ${numbers(next).size}` : `Moved to place ${to + 1} of ${next.steps.length}`);
    requestAnimationFrame(() => document.getElementById(`job-step-${step.key}`)?.focus());
  };

  const stepsPanel = (
    <StepList
      draft={draft}
      problems={problems}
      isNew={jobId === null}
      askWho={askWho(owner)}
      onChange={update}
      onMove={move}
    />
  );
  const settingsPanel = (
    <section aria-labelledby="job-settings" className="panel space-y-4 p-4 text-[13px]">
      <h3 id="job-settings" className="text-[14px] font-semibold">
        Settings
      </h3>
      {owner.kind === "agent" ? (
        <p className="space-y-1">
          <span className="block font-medium">Runs as</span>
          <span className="block text-ink-2">{owner.name}, whose own job it is.</span>
        </p>
      ) : (
      <label className="block space-y-1">
        <span className="font-medium">Runs as</span>
        <select className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`} value={draft.runner ?? ""} onChange={(event) => chooseRunner(event.target.value)}>
          {draft.runner === null && <option value="">Choose an agent</option>}
          {members.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      </label>
      )}
      {detail?.agent && detail.accessNeeds.length > 0 && <AccessNeeds agentId={detail.agent.id} needs={detail.accessNeeds} />}
      <WakesUp draft={draft} onChange={update} problems={problems.wake} inWorkspace={owner.kind === "group"} groupId={owner.kind === "group" ? owner.id : null} />
      {codeOnlyDraft(draft) ? (
        // A job made only of code steps calls no AI model, so the model's settings mean nothing for it.
        <p className="text-[12px] text-ink-2">This job only runs code, so it uses no AI model, effort or connectors. It runs even when no model credit is left.</p>
      ) : (
      <>
      <div className="space-y-1">
        {efforts && efforts.length > 0 ? (
          <>
            <label className="block space-y-1">
              <span className="font-medium">Effort</span>
              <select className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`} value={draft.effort} onChange={(event) => update({ ...draft, effort: event.target.value })}>
                {efforts.map((level) => (
                  <option key={level.value} value={level.value}>
                    {level.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[12px] text-ink-2">
              {EFFORT_HELP[draft.effort] ?? "A higher level thinks longer, so each run takes longer and costs more."} Only this job uses it; the agent's own
              conversations keep their own setting.
            </p>
            {effortNote && <p className="text-[12px] text-wait-ink">{effortNote}</p>}
          </>
        ) : (
          <>
            <span className="font-medium">Effort</span>
            <p className="text-[12px] text-ink-2">{harnessName ?? "This agent's program"} has no effort setting for jobs.</p>
          </>
        )}
      </div>
      <JobExtrasSettings
        draft={draft}
        update={update}
        detail={detail}
        jobId={jobId}
        runner={owner.kind === "agent" ? agents.find((agent) => agent.id === owner.id) : runner}
        onDetail={setDetail}
      />
      </>
      )}
    </section>
  );
  const runsPanel = jobId === null ? null : <EarlierRuns jobId={jobId} stamp={`${detail?.run?.id ?? ""}/${detail?.run?.state ?? ""}/${detail?.lastRun.runId ?? ""}`} />;

  return (
    <div className="space-y-4">
      <JobHeader owner={owner} jobId={jobId} detail={detail} draft={draft} onRename={(name) => update({ ...draft, name })} onDetail={setDetail} />
      {detail?.drawing && <DrawingLine detail={detail} onDetail={setDetail} />}
      {jobId === null && (
        <p className="rounded-md border border-line bg-sunken px-3.5 py-2.5 text-[13px] text-ink-2">A new job starts switched off. Run now tries it once.</p>
      )}
      <div role="tablist" aria-label="Parts of the job" className="flex gap-1 border-b border-line pb-2 md:hidden">
        {(["steps", "settings", ...(runsPanel ? ["runs"] : [])] as const).map((each) => (
          <button
            key={each}
            role="tab"
            aria-selected={tab === each}
            onClick={() => setTab(each as typeof tab)}
            className={`h-11 flex-1 rounded-md text-[13px] font-medium ${tab === each ? "bg-active text-ink" : "text-ink-2"}`}
          >
            {each === "steps" ? "Steps" : each === "settings" ? "Settings" : "Runs"}
          </button>
        ))}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
        <div className={`min-w-0 ${changed ? "pb-16" : ""} ${tab === "steps" ? "" : "max-md:hidden"}`}>{stepsPanel}</div>
        <div className="min-w-0 space-y-4">
          <div className={tab === "settings" ? "" : "max-md:hidden"}>{settingsPanel}</div>
          {runsPanel && <div className={tab === "runs" ? "" : "max-md:hidden"}>{runsPanel}</div>}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {announced}
      </p>
      {changed && (
        <div
          role="status"
          className="pop-in sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-line bg-raised px-4 py-3 text-[13px] md:-mx-6 md:px-6"
        >
          <span className="min-w-0 flex-1">
            {refused ? (
              <span className="text-fail-ink">The job was not saved: {refused}</span>
            ) : problems.count > 0 ? (
              <span className="flex items-center gap-1.5 text-fail-ink">
                <TriangleAlert size={14} aria-hidden />
                {problems.count === 1 ? "1 problem to fix before saving" : `${problems.count} problems to fix before saving`}
                {problems.general.length > 0 && <span className="text-ink-2">: {problems.general.join(" ")}</span>}
              </span>
            ) : jobId === null ? (
              "This job is not saved yet."
            ) : (
              "You changed this job."
            )}
          </span>
          <Button variant="quiet" onClick={discard}>
            Discard
          </Button>
          <Button variant="primary" disabled={problems.count > 0 || saving} aria-busy={saving || undefined} onClick={() => void save()}>
            {jobId === null ? "Make the job" : "Save changes"}
          </Button>
        </div>
      )}
    </div>
  );
}

function JobHeader({
  owner,
  jobId,
  detail,
  draft,
  onRename,
  onDetail,
}: {
  owner: JobsOwner;
  jobId: string | null;
  detail: JobDetail | null;
  draft: Draft;
  onRename: (name: string) => void;
  onDetail: (detail: JobDetail) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const going = detail?.run ?? null;
  return (
    <header className="space-y-2">
      <BackToJobs owner={owner} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          aria-label="The job's name"
          value={draft.name}
          placeholder="Name the job"
          onChange={(event) => onRename(event.target.value)}
          className="min-w-[12rem] flex-1 rounded-md border border-transparent bg-transparent px-1 text-[20px] leading-8 font-semibold hover:border-line focus:border-line-mid focus:outline-none"
        />
        {detail && jobId !== null && (
          <span className="flex items-center gap-2">
            <Switch
              on={detail.on}
              label={`${detail.name}, ${detail.on ? "switched on" : "switched off"}`}
              disabled={!detail.ready && !detail.on}
              onChange={(on) => void store.switchJobById(jobId, on).then((read) => read && onDetail(read))}
            />
            <span className="w-[5.5rem] text-[13px] text-ink-2">{detail.on ? "Switched on" : "Switched off"}</span>
            {going ? (
              <Button icon={<Square size={13} aria-hidden />} onClick={() => void store.stopRun(going.id)}>
                Stop the run
              </Button>
            ) : (
              <Button variant="primary" icon={<Play size={13} aria-hidden />} disabled={!detail.ready} onClick={() => void store.runJobById(jobId)}>
                Run now
              </Button>
            )}
            <Button ref={opener} variant="quiet" iconOnly aria-label="More for this job" title="More for this job" onClick={() => setMenu(true)}>
              <MoreHorizontal size={16} aria-hidden />
            </Button>
          </span>
        )}
      </div>
      {detail && jobId !== null && <p className="px-1 text-[13px] text-ink-2">{jobLine(detail, wakesWords({ days: draft.days, time: draft.time, everyMinutes: draft.everyMinutes ?? null }, draft.cardColumn ? { column: draft.cardColumn } : null, draft.pullRequestComment ?? null, draft.email ?? null))}</p>}
      {detail && !detail.ready && detail.problems.length > 0 && jobId !== null && (
        <p className="text-[12px] text-fail-ink">It cannot run until this is fixed: {detail.problems[0]}</p>
      )}
      {menu && detail && jobId !== null && (
        <FloatingMenu at={anchorBelow(opener.current, 224)} label="More for this job" opener={opener} onClose={() => setMenu(false)}>
          <MenuItem
            icon={<Presentation size={14} className={WHITEBOARD_TONE} />}
            onSelect={() => {
              setMenu(false);
              setDrawing(true);
            }}
          >
            {detail.drawing ? "Draw it on another whiteboard…" : "Show on a whiteboard…"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<Trash2 size={14} />}
            danger
            onSelect={() => {
              setMenu(false);
              setDeleting(true);
            }}
          >
            Delete job
          </MenuItem>
        </FloatingMenu>
      )}
      {drawing && detail && <DrawDialog owner={owner} detail={detail} onClose={() => setDrawing(false)} onDetail={onDetail} />}
      {deleting && detail && (
        <div role="alertdialog" aria-label="Delete this job" className="notice flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
          <span className="min-w-0 flex-1">
            Delete "{detail.name}" for good? It stops waking up, and its drawing goes too. A run that is going finishes first.
          </span>
          <Button variant="quiet" onClick={() => setDeleting(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() =>
              void store.deleteJob(detail.id).then((done) => {
                if (done) showJob(owner, null);
              })
            }
          >
            Delete job
          </Button>
        </div>
      )}
    </header>
  );
}

function DrawingLine({ detail, onDetail }: { detail: JobDetail; onDetail: (detail: JobDetail) => void }) {
  const drawing = detail.drawing!;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
      <Presentation size={14} aria-hidden className={WHITEBOARD_TONE} />
      <span className="min-w-0 basis-[calc(100%-2rem)] sm:flex-1 sm:basis-auto">
        Also drawn on the whiteboard {drawing.boardName}. Changes there and here are made to the same job.
      </span>
      <Button variant="quiet" dense onClick={() => store.showBoard(drawing.scope.id)}>
        Open the drawing
      </Button>
      <ConfirmButton
        dense
        confirmLabel="Remove the drawing"
        question={`Remove the drawing from "${drawing.boardName}"? The job keeps running. You can draw it again.`}
        onConfirm={() => void store.removeJobDrawing(detail.id).then((read) => read && onDetail(read))}
      >
        Remove the drawing
      </ConfirmButton>
    </div>
  );
}

function DrawDialog({
  owner,
  detail,
  onClose,
  onDetail,
}: {
  owner: JobsOwner;
  detail: JobDetail;
  onClose: () => void;
  onDetail: (detail: JobDetail) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { jobs } = useOwnerJobs(owner);
  const boards = detail.whiteboards.filter((board) => board.boardId !== detail.drawing?.boardId);
  // An agent in no workspace has one whiteboard of its own, so it cannot be given a new one.
  const canMakeBoard = owner.kind === "group";
  const [chosen, setChosen] = useState<string>(boards[0]?.boardId ?? (canMakeBoard ? "new" : ""));
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  const count = (boardId: string) => jobs?.filter((job) => job.drawing?.boardId === boardId).length ?? 0;
  const name = chosen === "new" ? "a new whiteboard" : `"${boards.find((board) => board.boardId === chosen)?.name ?? ""}"`;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="draw-title"
      onClose={onClose}
      className="m-auto w-[min(460px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50"
    >
      <div className="pop space-y-3 p-5 text-[13px]">
        <h2 id="draw-title" className="text-[16px] font-semibold">
          Show "{detail.name}" on a whiteboard
        </h2>
        <p className="text-ink-2">A change on the drawing changes this job too.</p>
        <fieldset className="space-y-1">
          <legend className="sr-only">Which whiteboard</legend>
          {boards.map((board) => (
            <label key={board.boardId} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-hover">
              <input type="radio" name="board" checked={chosen === board.boardId} onChange={() => setChosen(board.boardId)} />
              <span className="min-w-0 flex-1 truncate">{board.name}</span>
              <span className="text-[12px] text-ink-3">
                {count(board.boardId) === 1 ? "1 job" : `${count(board.boardId)} jobs`}
              </span>
            </label>
          ))}
          {canMakeBoard && (
          <label className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-hover">
            <input type="radio" name="board" checked={chosen === "new"} onChange={() => setChosen("new")} />
            <span>A new whiteboard</span>
          </label>
          )}
          {!canMakeBoard && boards.length === 0 && <p className="px-2 text-ink-3">It is already drawn on {owner.name}'s whiteboard.</p>}
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={chosen === ""}
            onClick={() =>
              void store.drawJob(detail.id, owner.id, chosen === "new" ? null : chosen).then((read) => {
                if (read) onDetail(read);
                onClose();
              })
            }
          >
            Draw it on {name}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

function WakesUp({
  draft,
  onChange,
  problems,
  inWorkspace,
  groupId,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  problems: string[];
  inWorkspace: boolean;
  groupId: string | null;
}) {
  const choice = dayChoice(draft.days);
  const [own, setOwn] = useState(choice === "chosen");
  const { kanban, offers } = useCatervas();
  const board = kanban[groupId ?? ""];
  // The board's columns, for a job that wakes when a card lands in one of them (card kcard_716c18fa97).
  useEffect(() => {
    if (groupId && !board) void store.loadKanban(groupId);
  }, [groupId, board]);
  const columns = board?.columns.map((column) => column.name) ?? [];
  const onEmail = draft.email != null;
  const onComment = !onEmail && draft.pullRequestComment != null;
  const onCard = !onEmail && !onComment && draft.cardColumn != null;
  const onSchedule = !onCard && !onComment && !onEmail;
  // Only a job made only of Run code steps may wake every few minutes, because it calls no AI model.
  const codeOnly = codeOnlyDraft(draft);
  // The addresses of the workspace's own domains, for a job that wakes for each email (card kcard_716c18fa97).
  const [addresses, setAddresses] = useState<string[] | null>(null);
  useEffect(() => {
    if (!groupId || !inWorkspace || addresses !== null) return;
    void store.domainAddresses(groupId).then(setAddresses);
  }, [groupId, inWorkspace, addresses]);
  // Whether the Outlook mailbox can be watched here: Catervas Cloud watches only the own domains (card kcard_41b154077c).
  const [outlook, setOutlook] = useState<boolean | null>(null);
  useEffect(() => {
    if (!groupId || !inWorkspace) return;
    let live = true;
    void store.outlookOffered(groupId).then((offered) => live && setOutlook(offered));
    return () => {
      live = false;
    };
  }, [groupId, inWorkspace]);
  const email = draft.email ?? { address: null, folder: "inbox", from: [], subject: [], perHour: 20 };
  const setEmail = (change: Partial<typeof email>) => onChange({ ...draft, email: { ...email, ...change } });
  return (
    <fieldset className="space-y-1">
      <legend className="font-medium">Wakes up</legend>
      {/* A card that lands in a column, a pull request comment and an email that arrives wake a job since 6 December 2026. */}
      {inWorkspace && (
        <div role="radiogroup" aria-label="What wakes it up" className="flex flex-wrap gap-3 pb-1 text-[13px]">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="wakes" checked={onSchedule} onChange={() => onChange({ ...draft, cardColumn: null, pullRequestComment: null, email: null })} />
            On a schedule
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="wakes" checked={onCard} onChange={() => onChange({ ...draft, cardColumn: columns[0] ?? "To do", pullRequestComment: null, email: null })} />
            When a card lands in a column
          </label>
          {/* A comment on a pull request wakes a job since 6 December 2026, only where Catervas signs in to GitHub from
              the computer: Catervas Cloud does not watch pull request comments yet, so it does not offer the choice (card kcard_41b154077c). */}
          {(offers.github || onComment) && (
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="wakes"
                checked={onComment}
                onChange={() => onChange({ ...draft, cardColumn: null, pullRequestComment: { repository: null, perHour: 20 }, email: null })}
              />
              When someone comments on a pull request
            </label>
          )}
          {(offers.email || onEmail) && (
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="wakes"
                checked={onEmail}
                onChange={() => onChange({ ...draft, cardColumn: null, pullRequestComment: null, email: { address: addresses?.[0] ?? null, folder: "inbox", from: [], subject: [], perHour: 20 } })}
              />
              When an email arrives
            </label>
          )}
        </div>
      )}
      {onEmail ? (
        <div className="space-y-1.5">
          <select
            aria-label="Which mailbox"
            className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
            value={email.address ?? ""}
            onChange={(event) => setEmail({ address: event.target.value === "" ? null : event.target.value })}
          >
            {[...new Set([...(email.address ? [email.address] : []), ...(addresses ?? [])])].map((address) => (
              <option key={address} value={address}>
                {address}
              </option>
            ))}
            {outlook !== false ? (
              <option value="">The Outlook mailbox</option>
            ) : (
              !email.address && (
                <option value="" disabled>
                  {(addresses ?? []).length === 0 ? "No address yet" : "Choose an address"}
                </option>
              )
            )}
          </select>
          {!email.address && outlook !== false && (
            <input
              aria-label="Which folder"
              className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
              placeholder="Folder, such as Inbox"
              value={email.folder === "inbox" ? "" : email.folder}
              onChange={(event) => setEmail({ folder: event.target.value === "" ? "inbox" : event.target.value })}
            />
          )}
          <input
            aria-label="Only from these senders"
            className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
            placeholder="Senders, such as ana@acme.com, globex.com"
            value={email.from.join(",")}
            onChange={(event) => setEmail({ from: event.target.value === "" ? [] : event.target.value.split(",") })}
          />
          <input
            aria-label="Only with these words in the subject"
            className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
            placeholder="Words in the subject, such as invoice, order"
            value={email.subject.join(",")}
            onChange={(event) => setEmail({ subject: event.target.value === "" ? [] : event.target.value.split(",") })}
          />
          <p className="text-[12px] text-ink-3">
            {email.address
              ? "The job starts the moment an email arrives at this address. The agent that runs it must be one of those allowed to read the address, on the Email place."
              : outlook === false
                ? "Choose an address of the workspace's own domains. An Owner adds them on the Email place."
                : "Catervas looks at the Outlook mailbox once a minute."}{" "}
            Leave senders or words empty to let every email through. Each email starts one run, at most {email.perHour} in an hour. A run started by an email asks you before it sends an email.
          </p>
        </div>
      ) : onComment ? (
        <div className="space-y-1">
          <input
            aria-label="Which repository"
            className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
            placeholder="Every chosen repository, or one, such as acme/website"
            value={draft.pullRequestComment?.repository ?? ""}
            onChange={(event) =>
              onChange({ ...draft, pullRequestComment: { perHour: draft.pullRequestComment?.perHour ?? 20, repository: event.target.value === "" ? null : event.target.value } })
            }
          />
          <p className="text-[12px] text-ink-3">
            Only comments from the repository&apos;s owner, its organisation&apos;s members and people invited to work on it wake the job, and never a comment from this workspace&apos;s own GitHub account. Catervas looks for new comments once a minute.
          </p>
        </div>
      ) : onCard ? (
        <select
          aria-label="Which column"
          className={`${FIELD} w-full max-sm:h-11 pointer-coarse:h-11`}
          value={draft.cardColumn ?? ""}
          onChange={(event) => onChange({ ...draft, cardColumn: event.target.value })}
        >
          {[...new Set([...(draft.cardColumn ? [draft.cardColumn] : []), ...columns])].map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <>
      <div className="flex gap-2">
        <select
          aria-label="On which days"
          className={`${FIELD} min-w-0 flex-1 max-sm:h-11 pointer-coarse:h-11`}
          value={own ? "chosen" : choice}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "chosen") {
              setOwn(true);
              return;
            }
            setOwn(false);
            onChange({ ...draft, days: DAY_CHOICES.find((each) => each.value === value)!.days });
          }}
        >
          {DAY_CHOICES.map((each) => (
            <option key={each.value} value={each.value}>
              {each.label}
            </option>
          ))}
          <option value="chosen">Days I choose</option>
        </select>
        {(draft.everyMinutes || codeOnly) && (
          <select
            aria-label="How often"
            className={`${FIELD} w-40 max-sm:h-11 pointer-coarse:h-11`}
            value={draft.everyMinutes ? String(draft.everyMinutes) : "at"}
            onChange={(event) => onChange({ ...draft, everyMinutes: event.target.value === "at" ? null : Number(event.target.value) })}
          >
            <option value="at">At a time</option>
            {[...new Set([...EVERY_CHOICES, ...(draft.everyMinutes ? [draft.everyMinutes] : [])])]
              .sort((a, b) => a - b)
              .map((minutes) => (
                <option key={minutes} value={String(minutes)}>
                  {everyWords(minutes)}
                </option>
              ))}
          </select>
        )}
        {!draft.everyMinutes && (
          <input
            type="time"
            aria-label="At what time"
            className={`${FIELD} w-28 max-sm:h-11 pointer-coarse:h-11`}
            value={draft.time}
            onChange={(event) => event.target.value && onChange({ ...draft, time: event.target.value })}
          />
        )}
      </div>
      {own && (
        <div className="flex flex-wrap gap-1 pt-1">
          {SHORT_DAYS.map((label, day) => {
            const on = draft.days.includes(day);
            return (
              <label key={label} className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[12px] pointer-coarse:h-11 ${on ? "border-primary" : "border-line"}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange({ ...draft, days: on ? draft.days.filter((each) => each !== day) : [...draft.days, day].sort() })}
                />
                {label}
              </label>
            );
          })}
        </div>
      )}
        </>
      )}
      {problems.map((problem) => (
        <p key={problem} className="text-[12px] text-fail-ink">
          {problem}
        </p>
      ))}
    </fieldset>
  );
}

function StepList({
  draft,
  problems,
  isNew,
  askWho,
  onChange,
  onMove,
}: {
  draft: Draft;
  problems: ReturnType<typeof problemsOf>;
  isNew: boolean;
  /** Whom to ask in chat instead, such as "the workspace's agent". */
  askWho: string;
  onChange: (draft: Draft) => void;
  onMove: (from: number, to: number) => void;
}) {
  const number = numbers(draft);
  const [dragged, setDragged] = useState<number | null>(null);
  // The steps opened for changing. A step that is still empty, or has a problem to fix, is shown open as well, so
  // that a new step can be typed into straight away and a problem is never hidden.
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const isOpen = (step: DraftStep) =>
    opened.has(step.key) || (problems.steps.get(step.key)?.length ?? 0) > 0 || (step.title.trim() === "" && step.instructions.trim() === "");
  const toggle = (key: string, open: boolean) =>
    setOpened((before) => {
      const next = new Set(before);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  return (
    <section aria-labelledby="job-steps">
      <h3 id="job-steps" className="sr-only">
        Steps
      </h3>
      <div className="flex items-center gap-2.5 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[13px]">
        <CalendarClock size={15} aria-hidden className="text-ink-3" />
        <span className="font-medium">Wakes up</span>
        <span className="text-ink-2">{wakesWords({ days: draft.days, time: draft.time, everyMinutes: draft.everyMinutes ?? null }, draft.cardColumn ? { column: draft.cardColumn } : null, draft.pullRequestComment ?? null, draft.email ?? null)}</span>
      </div>
      {draft.steps.map((step, index) => (
        <div key={step.key}>
          <AddStep index={index} draft={draft} onChange={onChange} />
          <StepCard
            draft={draft}
            step={step}
            index={index}
            number={number.get(step.key) ?? null}
            problems={problems.steps.get(step.key) ?? []}
            open={isOpen(step)}
            onOpen={(open) => toggle(step.key, open)}
            onChange={onChange}
            onMove={onMove}
            dragging={dragged === index}
            onDragStart={() => setDragged(index)}
            onDrop={() => {
              if (dragged !== null) onMove(dragged, index);
              setDragged(null);
            }}
          />
        </div>
      ))}
      <AddStep index={draft.steps.length} draft={draft} onChange={onChange} last />
      <div className="flex items-center gap-2.5 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[13px]">
        <Flag size={15} aria-hidden className="text-ink-3" />
        <span className="font-medium">The run ends</span>
      </div>
      {isNew && (
        <p className="flex items-start gap-2 pt-3 text-[12px] text-ink-3">
          <MessageSquare size={13} aria-hidden className="mt-0.5 shrink-0" />
          Rather describe it in words? Ask {askWho} in chat, and it sets the job up here for you to check.
        </p>
      )}
    </section>
  );
}

/**
 * The line between two steps, which reads as the run going on, with a small button to add a step there. Only the
 * last one says "Add a step" in words; the others say it when pointed at, and to a screen reader always.
 */
function AddStep({ index, draft, onChange, last = false }: { index: number; draft: Draft; onChange: (draft: Draft) => void; last?: boolean }) {
  const [open, setOpen] = useState(false);
  // Run code is offered only where Catervas can run code (HostOffers.codeJobs).
  const { offers } = useCatervas();
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <div className="group relative flex h-7 items-center justify-center pointer-coarse:h-11">
      <span aria-hidden className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-line-mid" />
      <button
        ref={opener}
        onClick={() => setOpen(true)}
        aria-label={last ? undefined : `Add a step before step ${index + 1}`}
        title="Add a step here"
        className={`relative flex items-center gap-1 rounded-full border border-line bg-canvas text-[12px] text-ink-3 hover:border-line-mid hover:text-ink focus-visible:text-ink ${
          last ? "h-6 px-2.5 pointer-coarse:h-11" : "h-5 w-5 justify-center opacity-60 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:h-9 pointer-coarse:w-9 pointer-coarse:opacity-100"
        }`}
      >
        <Plus size={12} aria-hidden />
        {last && "Add a step"}
      </button>
      {open && (
        <FloatingMenu at={anchorBelow(opener.current, 300)} width={300} label="Add a step" opener={opener} onClose={() => setOpen(false)}>
          {(["task", "check", "ask", "note", ...(offers.codeJobs ? (["code"] as const) : [])] as const).map((kind) => (
            <button
              key={kind}
              role="menuitem"
              tabIndex={-1}
              className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
              onClick={() => {
                setOpen(false);
                const next = addStep(draft, index, kind);
                onChange(next);
                requestAnimationFrame(() => document.getElementById(`job-step-${next.steps[index]!.key}`)?.querySelector("input")?.focus());
              }}
            >
              <span className="block font-medium">{ADD_WORDS[kind]}</span>
              <span className="block text-[12px] text-ink-2">{KIND_HELP[kind]}</span>
            </button>
          ))}
        </FloatingMenu>
      )}
    </div>
  );
}

function StepCard({
  draft,
  step,
  index,
  number,
  problems,
  open,
  onOpen,
  onChange,
  onMove,
  dragging,
  onDragStart,
  onDrop,
}: {
  draft: Draft;
  step: DraftStep;
  index: number;
  number: number | null;
  problems: string[];
  /** Whether the step shows its fields for changing, or only one line of what it does and where it leads. */
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (draft: Draft) => void;
  onMove: (from: number, to: number) => void;
  dragging: boolean;
  onDragStart: () => void;
  onDrop: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const title = step.title.trim() || (step.kind === "note" ? "Note" : "No title yet");
  const named = number === null ? `Note: ${title}` : `Step ${number}, ${KIND_WORDS[step.kind].toLowerCase()}: ${title}`;
  const problemId = `job-step-${step.key}-problems`;
  const fieldsId = `job-step-${step.key}-fields`;
  const routes = routeSummary(draft, step.key);
  const preview = previewOf(step.instructions);
  // The person's problems with this step can be fixed only with its fields open, so then it cannot be closed.
  const mayClose = problems.length === 0 && !(step.title.trim() === "" && step.instructions.trim() === "");
  return (
    <div
      id={`job-step-${step.key}`}
      role="group"
      aria-label={named}
      aria-describedby={problems.length > 0 ? problemId : undefined}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        onMove(index, event.key === "ArrowUp" ? index - 1 : index + 1);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
      className={`panel text-[13px] transition-shadow focus-visible:outline-2 ${open ? "shadow-sm" : "hover:border-line-mid"} ${dragging ? "opacity-50" : ""} ${problems.length > 0 ? "border-fail" : ""}`}
    >
      <div className="flex items-start gap-2 px-3 py-2.5">
        <span
          draggable
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            onDragStart();
          }}
          aria-hidden
          title="Drag to move this step"
          className="mt-0.5 cursor-grab text-ink-3"
        >
          <GripVertical size={14} />
        </span>
        {number !== null ? (
          <span className="tabular mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sunken text-[11px] font-semibold text-ink-2">{number}</span>
        ) : (
          <span className="w-5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <KindLabel kind={step.kind} />
            {open ? (
              <input
                aria-label={number === null ? "The note's title" : `Step ${number}'s title`}
                value={step.title}
                placeholder={step.kind === "note" ? "A title for the note" : "A short title"}
                onChange={(event) => onChange(changeStep(draft, step.key, { title: event.target.value }))}
                className="min-w-0 flex-1 basis-full rounded-md border border-transparent bg-transparent px-1 text-[14px] font-semibold hover:border-line focus:border-line-mid focus:outline-none sm:basis-0"
              />
            ) : (
              <button
                aria-expanded={false}
                aria-controls={fieldsId}
                onClick={() => onOpen(true)}
                className="min-w-0 flex-1 basis-full truncate rounded-md px-1 text-left text-[14px] font-semibold hover:text-ink focus-visible:outline-2 sm:basis-0"
              >
                {title}
              </button>
            )}
          </div>
          {!open && (
            <button tabIndex={-1} aria-hidden onClick={() => onOpen(true)} className="mt-0.5 block w-full min-w-0 px-1 text-left">
              {preview && <span className="block truncate text-[12.5px] text-ink-2">{preview}</span>}
              {routes.length > 0 && (
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  {routes.map((route) => (
                    <span
                      key={route.exit}
                      className={`inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11.5px] ${route.missing ? "bg-fail-soft text-fail-ink" : "bg-sunken text-ink-2"}`}
                    >
                      <span className="text-ink-3">{route.label}</span>
                      <span aria-hidden>→</span>
                      <span className="font-medium text-ink">{route.where}</span>
                    </span>
                  ))}
                </span>
              )}
            </button>
          )}
        </div>
        {(open ? mayClose : true) && (
          <Button
            variant="quiet"
            iconOnly
            aria-expanded={open}
            aria-controls={fieldsId}
            aria-label={open ? `Close ${named}` : `Change ${named}`}
            title={open ? "Close this step" : "Change this step"}
            onClick={() => onOpen(!open)}
          >
            <ChevronDown size={15} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </Button>
        )}
        <Button ref={opener} variant="quiet" iconOnly aria-label={`More for ${named}`} title="More for this step" onClick={() => setMenu(true)}>
          <MoreHorizontal size={15} aria-hidden />
        </Button>
      </div>
      {open && (
        <div id={fieldsId} className="space-y-3 border-t border-line px-3 pt-3 pb-3.5 sm:pl-[4.25rem]">
          <textarea
            aria-label={number === null ? "What the note says" : step.kind === "code" ? `The code step ${number} runs` : `What step ${number} tells the agent`}
            value={step.instructions}
            rows={step.kind === "code" ? 4 : 3}
            spellCheck={step.kind !== "code"}
            placeholder={
              step.kind === "task"
                ? index === 0
                  ? "What should the agent do first?"
                  : "What should the agent do?"
                : step.kind === "check"
                  ? "The yes-or-no question the agent answers"
                  : step.kind === "ask"
                    ? "What you are asked"
                    : step.kind === "code"
                      ? "The code to run in the project folder, such as: python3 scripts/backup.py"
                      : "Guidance the agent reads on every run"
            }
            onChange={(event) => onChange(changeStep(draft, step.key, { instructions: event.target.value }))}
            className={`${FIELD} w-full resize-y leading-relaxed ${step.kind === "code" ? "font-mono text-[12.5px]" : ""}`}
          />
          {step.kind === "code" && (
            <div className="space-y-1">
            <label className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-2">
              Stop the code after
              <input
                type="number"
                min={1}
                max={240}
                aria-label="Most minutes the code may run"
                className={`${FIELD} w-20 max-sm:h-11 pointer-coarse:h-11`}
                value={step.timeoutMinutes ?? 10}
                onChange={(event) => {
                  const minutes = Math.round(Number(event.target.value));
                  if (minutes >= 1 && minutes <= 240) onChange(changeStep(draft, step.key, { timeoutMinutes: minutes }));
                }}
              />
              minutes
            </label>
            <p className="text-[12px] text-ink-3">
              Catervas runs this code in the agent&apos;s project folder, with no AI model. Earlier runs keeps the end of what it prints.
            </p>
            </div>
          )}
          {step.kind === "ask" && (
            <label className="flex items-center gap-2 text-[12px] text-ink-2">
              <input
                type="checkbox"
                checked={step.allowChanges}
                onChange={(event) => onChange(changeStep(draft, step.key, { allowChanges: event.target.checked }))}
              />
              You can also answer with Ask for changes
            </label>
          )}
          {exitsOfStep(step).length > 0 && (
            <div className="grid gap-x-3 gap-y-2 sm:grid-cols-[max-content_minmax(0,24rem)] sm:items-center">
              {exitsOfStep(step).map((exit) => {
                const places = placesFor(draft, step.key, exit);
                const value = valueOf(step.exits[exit]);
                return (
                  <label key={exit} className="contents">
                    <span className="text-[12.5px] text-ink-2">{exit === "next" ? "Then" : EXIT_WORDS[exit]}</span>
                    <select
                      aria-label={EXIT_WORDS[exit]}
                      className={`${FIELD} w-full min-w-0 max-sm:h-11 max-sm:mb-1 pointer-coarse:h-11`}
                      value={value}
                      onChange={(event) => onChange(setExit(draft, step.key, exit, targetOf(event.target.value)))}
                    >
                      {value === "" && <option value="">Choose where it goes</option>}
                      <optgroup label="Go on">
                        {places
                          .filter((place) => place.group === "forward")
                          .map((place) => (
                            <option key={place.value} value={place.value}>
                              {place.label}
                            </option>
                          ))}
                      </optgroup>
                      {places.some((place) => place.group === "repeat") && (
                        <optgroup label="Go back">
                          {places
                            .filter((place) => place.group === "repeat")
                            .map((place) => (
                              <option key={place.value} value={place.value}>
                                {place.label}
                              </option>
                            ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
      {problems.length > 0 && (
        <ul id={problemId} role="alert" className="space-y-0.5 px-3 pb-3 text-[12px] text-fail-ink sm:pl-[4.25rem]">
          {problems.map((problem) => (
            <li key={problem} className="flex items-start gap-1.5">
              <TriangleAlert size={12} aria-hidden className="mt-0.5 shrink-0" />
              {problem}
            </li>
          ))}
        </ul>
      )}
      {menu && (
        <FloatingMenu at={anchorBelow(opener.current, 224)} label={`More for ${named}`} opener={opener} onClose={() => setMenu(false)}>
          <MenuItem icon={<ArrowUp size={14} />} disabled={index === 0} shortcut="Alt ↑" onSelect={() => (setMenu(false), onMove(index, index - 1))}>
            Move up
          </MenuItem>
          <MenuItem
            icon={<ArrowDown size={14} />}
            disabled={index === draft.steps.length - 1}
            shortcut="Alt ↓"
            onSelect={() => (setMenu(false), onMove(index, index + 1))}
          >
            Move down
          </MenuItem>
          <MenuItem icon={<Copy size={14} />} onSelect={() => (setMenu(false), onChange(duplicateStep(draft, step.key)))}>
            Duplicate
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 size={14} />} danger disabled={draft.steps.length === 1} onSelect={() => (setMenu(false), onChange(removeStep(draft, step.key)))}>
            Delete
          </MenuItem>
        </FloatingMenu>
      )}
    </div>
  );
}

function EarlierRuns({ jobId, stamp }: { jobId: string; stamp: string }) {
  const [runs, setRuns] = useState<JobRunEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    void store.jobRunsById(jobId).then((list) => current && setRuns(list));
    return () => {
      current = false;
    };
  }, [jobId, stamp]);
  // A run of code steps has no conversation to open, so it opens in place, with what each step's code printed.
  const [shown, setShown] = useState<string | null>(null);
  const open = (run: JobRunEntry) => {
    if (!run.agentId) return;
    if (!run.sessionId) {
      setShown((before) => (before === run.id ? null : run.id));
      return;
    }
    void store.selectAgent(run.agentId);
    store.selectSession(run.agentId, run.sessionId);
  };
  return (
    <section aria-labelledby="job-runs" className="panel space-y-3 p-4 text-[13px]">
      <h3 id="job-runs" className="text-[14px] font-semibold">
        Earlier runs
      </h3>
      {runs === null && <p className="text-ink-3">Reading them.</p>}
      {runs !== null && runs.length === 0 && <p className="text-ink-3">It has not run yet.</p>}
      {runs !== null && runs.length > 0 && (
        <ul className="space-y-2">
          {runs.map((run) => (
            <li key={run.id}>
              <button
                disabled={!run.sessionId && run.reports.length === 0}
                aria-expanded={!run.sessionId && run.reports.length > 0 ? shown === run.id : undefined}
                onClick={() => open(run)}
                className="block w-full rounded-md p-1.5 text-left hover:bg-hover disabled:hover:bg-transparent"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Label tone={RESULT_TONE[run.result] ?? ""}>{run.words}</Label>
                  <span className="tabular text-[12px] text-ink-3">{ago(run.at)}</span>
                  {run.durationMs !== null && <span className="tabular text-[12px] text-ink-3">took {durationWords(run.durationMs)}</span>}
                </span>
                {run.atStep && run.result !== "done" && <span className="block text-[12px] text-ink-2">Ended at step {run.atStep.number}</span>}
                {run.reason && <span className="line-clamp-2 block text-[12px] text-ink-2">{run.reason}</span>}
              </button>
              {shown === run.id && (
                <ol className="mt-1 space-y-2 pl-1.5">
                  {run.reports.map((report, index) => (
                    <li key={index} className="space-y-1">
                      <span className="block text-[12px] font-medium">
                        {report.label}: {report.result === "done" ? "done" : report.result}
                      </span>
                      {report.summary && (
                        <pre className="max-h-48 overflow-auto rounded-md bg-sunken p-2 font-mono text-[11.5px] whitespace-pre-wrap text-ink-2">{report.summary}</pre>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function durationWords(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** A job as the lists on Home and a workspace's overview show it, with where it belongs. */
export interface ListedJob extends JobSummary {
  /** The workspace's name, or the agent's for an agent's own job. */
  ownerName: string;
}

/** Every job of these workspaces and of these agents in no workspace, soonest wake-up first, read again when any job changes. */
export function useListedJobs(groups: Pick<GroupView, "id" | "name">[], ownAgents: Pick<AgentView, "id" | "name">[]): ListedJob[] | null {
  const { jobStatuses } = useCatervas();
  const [jobs, setJobs] = useState<ListedJob[] | null>(null);
  const key = [...groups.map((each) => `${each.id}:${each.name}`), ...ownAgents.map((each) => `${each.id}:${each.name}`)].join("|");
  useEffect(() => {
    let current = true;
    void Promise.all([
      ...groups.map((group) =>
        store.groupJobs(group.id).then(
          (list) => list.map((job) => ({ ...job, ownerName: group.name })),
          () => [] as ListedJob[],
        ),
      ),
      ...ownAgents.map((agent) =>
        store.agentJobs(agent.id).then(
          (list) => list.map((job) => ({ ...job, ownerName: agent.name })),
          () => [] as ListedJob[],
        ),
      ),
    ]).then((lists) => {
      if (!current) return;
      const all = lists.flat();
      all.sort((a, b) => (a.nextWake ?? Infinity) - (b.nextWake ?? Infinity) || a.name.localeCompare(b.name));
      setJobs(all);
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, jobStatuses]);
  return jobs;
}

/** Open a job where it is changed: a workspace's on its Jobs tab, an agent's own on that agent's Jobs tab. */
export function openListedJob(job: Pick<JobSummary, "id" | "groupId" | "agentId">): void {
  if (job.groupId) store.showJob(job.groupId, job.id);
  else if (job.agentId) store.showAgentJob(job.agentId, job.id);
}

/** A short list of jobs, soonest first: when it next wakes up, its name and where it belongs, and its last run. */
export function JobsComingUp({ jobs, limit = 5, showOwner = true }: { jobs: ListedJob[]; limit?: number; showOwner?: boolean }) {
  const shown = jobs.slice(0, limit);
  return (
    <ul aria-label="Schedule">
      {shown.map((job) => {
        const words = job.on && job.nextWake ? wakeWords(new Date(job.nextWake)) : null;
        const at = words ? words.lastIndexOf(" ") : -1;
        const [day, time] = words ? [words.slice(0, at), words.slice(at + 1)] : [job.on ? "No" : "Switched", job.on ? "schedule" : "off"];
        return (
          <li key={job.id} className="border-t border-line first:border-t-0">
            <button
              onClick={() => openListedJob(job)}
              title={`Open ${job.name}`}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover"
            >
              <span className="flex w-[68px] shrink-0 flex-col leading-tight">
                <span className="text-[11px] text-ink-3">{day}</span>
                <span className={`tabular text-[13px] font-medium ${words ? "text-ink" : "text-ink-3"}`}>{time}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{job.name}</span>
                <span className="block truncate text-[12px] text-ink-3">
                  {[showOwner ? job.ownerName : null, wakesWords(job.schedule, job.card, job.pullRequestComment, job.email), job.groupId && job.agent ? job.agent.name : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              {job.ready ? (
                <Label tone={RESULT_TONE[job.lastRun.result] ?? ""}>{job.lastRun.words}</Label>
              ) : (
                <Label tone="bg-fail-soft text-fail-ink">Needs fixing</Label>
              )}
            </button>
          </li>
        );
      })}
      {jobs.length > limit && <li className="border-t border-line px-4 py-2 text-[12px] text-ink-3">{jobs.length - limit} more</li>}
    </ul>
  );
}

/**
 * Under the agent that runs a job, a line for each category of a connector its runs had to ask about and that is
 * still at Ask, with a link to the level (the screen design of levels of access, section "Jobs"). Catervas writes
 * it after the first run that asked, and it goes once the level is no longer Ask.
 */
function AccessNeeds({ agentId, needs }: { agentId: string; needs: JobAccessNeed[] }) {
  return (
    <ul className="space-y-1" aria-label="Levels of access this job waits on">
      {needs.map((need) => (
        <li key={`${need.connector}/${need.category}`} className="text-[12px] text-wait-ink">
          {accessNeedWords(need)}{" "}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => store.openSettings(agentId, "access")}>
            Change the level
          </button>
        </li>
      ))}
    </ul>
  );
}
