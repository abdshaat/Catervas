import { ArrowUp, CalendarClock, ChevronDown, Flag, ListOrdered, Play, Square } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentView, JobDetail } from "@catervas/daemon";
import { Chat } from "./Chat";
import { modelChoices } from "./JobExtras";
import { BackToJobs, EFFORT_HELP, KindLabel, showJob, wakesWords, type JobsOwner } from "./JobParts";
import { DAY_CHOICES, dayChoice, draftOf, jobLine, numbers, previewOf, routeSummary, SHORT_DAYS } from "./jobEdit";
import { finishedCalls, jobMadeIn, newJobMessage, settingsFix, writerFor, type JobChatSettings } from "./newJobChat";
import { store, useCatervas } from "./store";
import { Button, Seal, Switch } from "./ui";
import { sleepsWhenIdle } from "./wake";

/**
 * New job on the Schedule page, as a chat (owner, 30 November 2026). Before anything is sent, the page is a message
 * box like the one on Home, with the job's settings along its bottom edge: who runs it and on which program, the
 * model, the effort, the days and the time. The message opens a new conversation with an agent of the workspace,
 * which writes the steps with create_job. From then on the conversation shows on the left, where the person can
 * answer the agent's questions or ask for changes, and the job shows on the right as its steps, once it is made.
 */
export function NewJobChat({ owner, agents }: { owner: JobsOwner; agents: AgentView[] }) {
  const { harnesses } = useCatervas();
  const members = agents.filter((agent) => owner.members.includes(agent.id));
  const [settings, setSettings] = useState<JobChatSettings | null>(() =>
    members[0] ? { runner: members[0].id, model: null, effort: "low", days: [1, 2, 3, 4, 5], time: "09:00" } : null,
  );
  const [started, setStarted] = useState<{ agentId: string; sessionId: string; settings: JobChatSettings } | null>(null);

  if (!settings) {
    return (
      <div className="space-y-3">
        <BackToJobs owner={owner} />
        <p className="text-[13px] text-ink-2">This workspace has no agent yet, so nobody can write or run a job. Add an agent to the workspace first.</p>
      </div>
    );
  }
  const runner = members.find((agent) => agent.id === settings.runner) ?? members[0]!;
  const program = harnesses.find((harness) => harness.id === runner.harness.id);
  const writer = writerFor(members, runner.id);

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <BackToJobs owner={owner} />
        <h2 className="px-1 text-[20px] leading-8 font-semibold">New job</h2>
      </header>
      {started ? (
        <JobConversation owner={owner} members={members} started={started} />
      ) : (
        <div className="mx-auto max-w-3xl space-y-3 pt-2 md:pt-8">
          <p className="text-center text-[15px] text-ink-2 text-pretty">
            Say what the job should do. {writer ? writer.name : "An agent"} writes its steps, and you check them here before it runs.
          </p>
          <JobPrompt
            members={members}
            settings={settings}
            onSettings={setSettings}
            writer={writer}
            program={program ?? null}
            onStarted={(agentId, sessionId) => setStarted({ agentId, sessionId, settings })}
          />
          <p className="text-center text-[12px] text-ink-3">
            Rather write the steps yourself?{" "}
            <button className="text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => showJob(owner, "new-steps")}>
              Set it up step by step
            </button>
          </p>
        </div>
      )}
    </div>
  );
}

/** One setting along the bottom of the message box: its words, with the browser's own list laid invisibly over them. */
function Chip({ label, words, icon, children, value, onChange, disabled }: {
  label: string;
  words: string;
  icon?: ReactNode;
  children: ReactNode;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <span className="relative inline-flex h-8 items-center gap-1.5 rounded-lg border border-line pr-7 pl-2 text-[13px] text-ink-2 hover:bg-hover pointer-coarse:h-11">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {icon}
      <span className="text-ink-3">{label}</span>
      <span className="max-w-44 truncate font-medium text-ink">{words}</span>
      <ChevronDown size={14} aria-hidden className="pointer-events-none absolute right-2 text-ink-3" />
      <select id={id} value={value} disabled={disabled} className="absolute inset-0 cursor-pointer opacity-0" onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </span>
  );
}

function JobPrompt({
  members,
  settings,
  onSettings,
  writer,
  program,
  onStarted,
}: {
  members: AgentView[];
  settings: JobChatSettings;
  onSettings: (settings: JobChatSettings) => void;
  writer: AgentView | null;
  program: { name: string; effort: { value: string; label: string }[] | null } | null;
  onStarted: (agentId: string, sessionId: string) => void;
}) {
  const { harnesses } = useCatervas();
  const boxId = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [ownDays, setOwnDays] = useState(false);
  const runner = members.find((agent) => agent.id === settings.runner)!;
  const models = modelChoices(null, runner);
  const efforts = program?.effort ?? null;
  const canSend = text.trim() !== "" && writer !== null && !sending && settings.days.length > 0;
  const programOf = (agent: AgentView) => harnesses.find((harness) => harness.id === agent.harness.id)?.name ?? agent.harness.id;

  const chooseRunner = (id: string) => {
    const agent = members.find((each) => each.id === id)!;
    const levels = harnesses.find((harness) => harness.id === agent.harness.id)?.effort ?? null;
    // Another program may not have the same levels or models: what it does not have goes back to its usual choice.
    const effort = levels && !levels.some((level) => level.value === settings.effort) ? "low" : settings.effort;
    const model = settings.model !== null && modelChoices(null, agent).some((each) => each.value === settings.model) ? settings.model : null;
    onSettings({ ...settings, runner: id, effort, model });
  };

  async function send() {
    if (!canSend || !writer) return;
    setSending(true);
    setProblem(null);
    const message = newJobMessage({
      description: text,
      settings,
      runnerName: runner.name,
      program: program?.name ?? null,
      hasEffort: efforts !== null && efforts.length > 0,
    });
    const answer = await store.startJobChat(writer.id, message);
    setSending(false);
    if ("problem" in answer) setProblem(answer.problem);
    else onStarted(writer.id, answer.sessionId);
  }

  const dayValue = ownDays ? "chosen" : dayChoice(settings.days);
  const dayWords = DAY_CHOICES.find((each) => each.value === dayValue)?.label ?? ([...settings.days].sort().map((day) => SHORT_DAYS[day]).join(", ") || "No days");

  return (
    <div className="rounded-[1.4rem] bg-sunken p-1.5">
      <form
        aria-label="Describe the new job"
        className="rounded-2xl border border-line-mid bg-surface px-4 pt-3.5 pb-2.5 transition-colors focus-within:border-line-strong"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor={boxId} className="sr-only">
          What the job should do
        </label>
        <textarea
          id={boxId}
          rows={3}
          autoFocus
          value={text}
          maxLength={20000}
          disabled={sending}
          placeholder="For example: read the cards added to the board since yesterday, and write a short summary page of them."
          className="bare block max-h-60 min-h-18 w-full resize-none bg-transparent text-[16px] leading-6 outline-none placeholder:text-ink-3 [field-sizing:content]"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="mt-2 flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="group" aria-label="The job's settings">
          <Chip
            label="Runs as"
            words={`${runner.name} · ${programOf(runner)}`}
            icon={<Seal agent={runner} size={18} />}
            value={runner.id}
            disabled={sending}
            onChange={chooseRunner}
          >
            {members.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} · {programOf(agent)}
              </option>
            ))}
          </Chip>
          <Chip
            label="Model"
            words={settings.model === null ? "Agent's own" : (models.find((each) => each.value === settings.model)?.label ?? settings.model)}
            value={settings.model ?? ""}
            disabled={sending}
            onChange={(value) => onSettings({ ...settings, model: value === "" ? null : value })}
          >
            <option value="">Agent's own</option>
            {models.map((each) => (
              <option key={each.value} value={each.value}>
                {each.label}
              </option>
            ))}
          </Chip>
          {efforts && efforts.length > 0 && (
            <Chip
              label="Effort"
              words={efforts.find((level) => level.value === settings.effort)?.label ?? settings.effort}
              value={settings.effort}
              disabled={sending}
              onChange={(value) => onSettings({ ...settings, effort: value })}
            >
              {efforts.map((level) => (
                <option key={level.value} value={level.value}>
                  {level.label}
                </option>
              ))}
            </Chip>
          )}
          <Chip
            label="Runs"
            icon={<CalendarClock size={14} aria-hidden className="text-ink-3" />}
            words={dayWords}
            value={dayValue}
            disabled={sending}
            onChange={(value) => {
              if (value === "chosen") {
                setOwnDays(true);
                return;
              }
              setOwnDays(false);
              onSettings({ ...settings, days: DAY_CHOICES.find((each) => each.value === value)!.days });
            }}
          >
            {DAY_CHOICES.map((each) => (
              <option key={each.value} value={each.value}>
                {each.label}
              </option>
            ))}
            <option value="chosen">Days I choose</option>
          </Chip>
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2 text-[13px] text-ink-2 pointer-coarse:h-11">
            <span className="text-ink-3">at</span>
            <input
              type="time"
              aria-label="At what time it runs"
              value={settings.time}
              disabled={sending}
              className="bare bg-transparent font-medium text-ink outline-none"
              onChange={(event) => event.target.value && onSettings({ ...settings, time: event.target.value })}
            />
          </span>
        </div>
          <Button type="submit" variant="primary" iconOnly className="shrink-0" aria-label="Send" title="Send, so the agent writes the job" disabled={!canSend}>
            <ArrowUp size={16} aria-hidden />
          </Button>
        </div>
        {ownDays && (
          <div className="flex flex-wrap gap-1 pt-2" role="group" aria-label="On which days">
            {SHORT_DAYS.map((label, day) => {
              const on = settings.days.includes(day);
              return (
                <label key={label} className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[12px] pointer-coarse:h-11 ${on ? "border-primary" : "border-line"}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={sending}
                    onChange={() => onSettings({ ...settings, days: on ? settings.days.filter((each) => each !== day) : [...settings.days, day].sort() })}
                  />
                  {label}
                </label>
              );
            })}
          </div>
        )}
        <p role="status" className="mt-1.5 min-h-4 text-[12px] text-ink-3">
          {sending
            ? `Sending to ${writer?.name ?? "the agent"}…`
            : writer === null
              ? "No agent of this workspace can chat, so it cannot write the job. Set it up step by step instead."
              : settings.days.length === 0
                ? "Choose at least one day."
                : [
                    "These settings decide when and how it runs, whatever the message says.",
                    writer.id !== runner.id ? `${writer.name} writes the job, and ${runner.name} runs it.` : "",
                    writer.state !== "running" ? (sleepsWhenIdle(writer) ? `${writer.name} is asleep. Your message wakes it.` : `${writer.name} is stopped. Sending starts it.`) : "",
                    efforts && EFFORT_HELP[settings.effort] ? `Effort: ${EFFORT_HELP[settings.effort]}` : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
        </p>
        {problem && (
          <p role="alert" className="text-[12px] text-fail-ink">
            {problem}
          </p>
        )}
      </form>
    </div>
  );
}

/**
 * After the message has gone: the conversation on the left, and on the right the job it made, as its steps. The
 * person's settings are put onto the job once, as soon as it appears, in case the agent did not use them all.
 */
function JobConversation({
  owner,
  members,
  started,
}: {
  owner: JobsOwner;
  members: AgentView[];
  started: { agentId: string; sessionId: string; settings: JobChatSettings };
}) {
  const state = useCatervas();
  const agent = state.agents.find((each) => each.id === started.agentId);
  const events = state.events[started.agentId] ?? [];
  const sessions = state.sessions[started.agentId] ?? [];
  const calls = finishedCalls(events, started.sessionId);
  const [jobIds, setJobIds] = useState<string[]>([]);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [fixProblem, setFixProblem] = useState<string | null>(null);
  const [fixedNote, setFixedNote] = useState(false);
  // A read never replaces a newer one, such as a read begun before the settings were saved.
  const keep = (read: JobDetail) => setDetail((before) => (before && before.id === read.id && before.version > read.version ? before : read));
  const fixed = useRef(false);
  // The owner is made afresh on each drawing of the page, so the reads below take it from here and do not run again for it.
  const ownerNow = useRef(owner);
  ownerNow.current = owner;

  // The workspace's jobs are read again whenever a call of the conversation goes through, or a job changes.
  useEffect(() => {
    let current = true;
    void store.groupJobs(owner.id).then(
      (list) => current && setJobIds(list.map((job) => job.id)),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [owner.id, calls, state.jobStatuses]);

  const jobId = useMemo(() => jobMadeIn(events, started.sessionId, jobIds), [events, started.sessionId, jobIds]);

  useEffect(() => {
    if (jobId === null) return;
    let current = true;
    void (async () => {
      let read: JobDetail;
      try {
        read = await store.readJob(jobId);
      } catch {
        return;
      }
      if (!current) return;
      if (!fixed.current) {
        fixed.current = true;
        const fix = settingsFix(read, started.settings);
        if (fix) {
          try {
            // Shown even when the page has moved on to a newer read meanwhile: this is the job as it now is.
            keep(await store.saveJob(jobId, ownerNow.current, fix));
            setFixedNote(true);
            return;
          } catch (error) {
            setFixProblem(`Your settings could not be put on the job: ${(error as Error).message}`);
          }
        }
      }
      if (current) keep(read);
    })();
    return () => {
      current = false;
    };
  }, [jobId, calls, state.jobStatuses, started.settings]);

  if (!agent) return <p className="text-[13px] text-ink-2">The agent this conversation was with is not here any more.</p>;
  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
      <section aria-label={`Conversation with ${agent.name}`} className="panel flex h-[calc(100dvh-18.5rem)] min-h-[26rem] min-w-0 flex-col overflow-hidden p-3">
        <Chat
          agent={agent}
          sessions={sessions}
          sessionId={started.sessionId}
          events={events}
          embedded
          onOpenSettings={(section) => store.openSettings(agent.id, section)}
        />
      </section>
      <JobSteps owner={owner} members={members} detail={detail} settings={started.settings} problem={fixProblem} fixed={fixedNote} />
    </div>
  );
}

/** The job the conversation made, as its steps, with its switch, Run now and a way into the step editor. */
function JobSteps({
  owner,
  members,
  detail,
  settings,
  problem,
  fixed,
}: {
  owner: JobsOwner;
  members: AgentView[];
  detail: JobDetail | null;
  settings: JobChatSettings;
  problem: string | null;
  /** Whether the page put the person's settings onto the job, because the agent had not used them all. */
  fixed: boolean;
}) {
  const runnerName = members.find((agent) => agent.id === settings.runner)?.name ?? "the agent";
  if (!detail) {
    return (
      <section aria-labelledby="new-job-steps" className="panel space-y-2 p-4 text-[13px]">
        <h3 id="new-job-steps" className="flex items-center gap-2 text-[14px] font-semibold">
          <ListOrdered size={15} aria-hidden className="text-ink-3" />
          The job
        </h3>
        <p className="text-ink-2">The agent is writing the job's steps. They show here as soon as it is made.</p>
        <p className="text-ink-3">
          When it runs: {wakesWords({ days: settings.days, time: settings.time })}, as {runnerName}.
        </p>
      </section>
    );
  }
  const draft = draftOf(detail);
  const number = numbers(draft);
  const going = detail.run ?? null;
  return (
    <section aria-labelledby="new-job-steps" className="panel space-y-3 p-4 text-[13px]">
      <div className="space-y-1">
        <h3 id="new-job-steps" className="text-[15px] font-semibold">
          {detail.name}
        </h3>
        <p className="text-ink-2">{jobLine(detail, wakesWords(detail.schedule, detail.card, detail.pullRequestComment))}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          on={detail.on}
          label={`${detail.name}, ${detail.on ? "switched on" : "switched off"}`}
          disabled={!detail.ready && !detail.on}
          onChange={(on) => void store.switchJobById(detail.id, on)}
        />
        <span className="text-ink-2">{detail.on ? "Switched on" : "Switched off"}</span>
        <span className="flex-1" />
        {going ? (
          <Button dense icon={<Square size={13} aria-hidden />} onClick={() => void store.stopRun(going.id)}>
            Stop the run
          </Button>
        ) : (
          <Button dense icon={<Play size={13} aria-hidden />} disabled={!detail.ready} onClick={() => void store.runJobById(detail.id)}>
            Run now
          </Button>
        )}
      </div>
      {!detail.on && <p className="text-[12px] text-ink-3">It stays switched off until you switch it on, so it does not run before you have checked its steps.</p>}
      {fixed && <p className="text-[12px] text-ink-3">The agent did not use all of your settings, so Catervas set the job to the ones you chose.</p>}
      {problem && <p className="text-[12px] text-fail-ink">{problem}</p>}
      {!detail.ready && detail.problems[0] && <p className="text-[12px] text-fail-ink">It cannot run until this is fixed: {detail.problems[0]}</p>}
      <ol aria-label="Steps" className="space-y-1.5">
        <li className="flex items-center gap-2 rounded-md bg-sunken px-3 py-2">
          <CalendarClock size={14} aria-hidden className="text-ink-3" />
          <span className="font-medium">Wakes up</span>
          <span className="text-ink-2">{wakesWords(detail.schedule, detail.card, detail.pullRequestComment)}</span>
        </li>
        {draft.steps.map((step) => (
          <li key={step.key} className="space-y-1 rounded-md border border-line px-3 py-2">
            <div className="flex items-center gap-2">
              {number.get(step.key) !== undefined && <span className="tabular w-5 shrink-0 text-ink-3">{number.get(step.key)}.</span>}
              <KindLabel kind={step.kind} />
              {step.title.trim() && <span className="min-w-0 truncate font-medium">{step.title}</span>}
            </div>
            {step.instructions.trim() && <p className="text-ink-2">{previewOf(step.instructions, 220)}</p>}
            {(step.kind === "check" || step.kind === "ask") && (
              <p className="flex flex-wrap gap-x-3 text-[12px] text-ink-3">
                {routeSummary(draft, step.key).map((route) => (
                  <span key={route.exit}>
                    {route.label}: {route.where}
                  </span>
                ))}
              </p>
            )}
          </li>
        ))}
        <li className="flex items-center gap-2 rounded-md bg-sunken px-3 py-2">
          <Flag size={14} aria-hidden className="text-ink-3" />
          <span className="font-medium">The run ends</span>
        </li>
      </ol>
      <p className="text-[12px] text-ink-3">Ask for changes in the chat, or open the job to change its steps yourself.</p>
      <Button className="w-full justify-center" onClick={() => showJob(owner, detail.id)}>
        Open the job
      </Button>
    </section>
  );
}
