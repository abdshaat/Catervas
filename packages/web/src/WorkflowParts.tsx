import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  NodeResizer,
  Position,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react";
import {
  AlarmClock,
  CircleCheck,
  CircleDot,
  CircleHelp,
  ListChecks,
  Repeat,
  StickyNote,
  Trash2,
  TriangleAlert,
  UserRound,
  Workflow as WorkflowIcon,
  X,
  HeartPulse,
  SquareTerminal,
} from "lucide-react";
import { useContext, useEffect, useState, type ReactNode } from "react";
import {
  EXIT_LABELS,
  exitsOf,
  STEP_NAMES,
  type LinkExit,
  type StepKind,
  type Workflow,
  type WorkflowProblem,
  type WorkflowStep,
} from "@catervas/core";
import { linkLabel, scheduleWords, type FrameNode, type LinkEdge, type LinkData, type StepNode } from "./board";
import { BoardContext } from "./boardContext";
import { Button } from "./ui";
import { useCatervas } from "./store";

/**
 * The workflow parts of the whiteboard: the frame that holds a workflow, its
 * steps, the arrows between them, and the panel where a step is filled in.
 * Nothing runs workflows yet; a workflow shows whether it is ready to run.
 */

/** The dots on each side of a box, for drawing arrows from and to. */
export function Dots({ picture }: { picture?: { x: number; y: number; size: number } }) {
  const { readOnly } = useContext(BoardContext);
  // A box drawn as a picture with words under it is joined at its picture, as `sideMiddle` in core works out.
  const at = picture
    ? {
        top: { top: picture.y, left: "50%" },
        left: { top: picture.y + picture.size / 2, left: picture.x },
        // React Flow shifts a right-hand dot by half its width to the right, which centres it on the edge only when it
        // is placed from the right; placed from the left, it is shifted back so that its middle is on the edge.
        right: { top: picture.y + picture.size / 2, left: picture.x + picture.size, right: "auto", transform: "translate(-50%, -50%)" },
      }
    : null;
  // On a board that is only for reading, the dots are kept but hidden, because arrows are drawn to them.
  const hidden = readOnly ? " board-dot-hidden" : "";
  return (
    <>
      <Handle id="top" type="source" position={Position.Top} style={at?.top} className={hidden} />
      <Handle id="right" type="source" position={Position.Right} style={at?.right} className={hidden} />
      <Handle id="bottom" type="source" position={Position.Bottom} className={hidden} />
      <Handle id="left" type="source" position={Position.Left} style={at?.left} className={hidden} />
    </>
  );
}

/** Whether a workflow is ready to run, in words, with colour only as a second signal. */
export function Readiness({ problems }: { problems: WorkflowProblem[] }) {
  return problems.length === 0 ? (
    <span className="inline-flex items-center gap-1 rounded-[5px] bg-run-soft px-1.5 py-0.5 text-[11px] font-medium text-run-ink">
      <CircleCheck size={12} aria-hidden />
      Ready to run
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-[5px] bg-fail-soft px-1.5 py-0.5 text-[11px] font-medium text-fail-ink">
      <TriangleAlert size={12} aria-hidden />
      {problems.length === 1 ? "1 thing to fix" : `${problems.length} things to fix`}
    </span>
  );
}

// ---- the frame ----------------------------------------------------------------

export function FrameBox({ data, selected }: NodeProps<FrameNode>) {
  const { readOnly, workflowProblems } = useContext(BoardContext);
  const { workflow } = data;
  const wake = workflow.steps.find((step) => step.kind === "wake");
  const problems = workflowProblems.get(workflow.id) ?? [];
  return (
    <div
      className={`board-frame h-full w-full rounded-lg border ${selected ? "border-line-strong" : "border-line-mid"}`}
      aria-label={`Workflow ${workflow.name}`}
    >
      <NodeResizer isVisible={selected && !readOnly} minWidth={280} minHeight={200} />
      <div className="board-frame-head flex h-10 items-center gap-2 rounded-t-lg border-b border-line px-3">
        <WorkflowIcon size={14} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 truncate text-[13px] font-semibold">{workflow.name || "Unnamed workflow"}</span>
        <span className="min-w-0 truncate text-[12px] text-ink-3">{scheduleWords(wake?.schedule, wake?.card, wake?.pullRequestComment, wake?.email)}</span>
        <span className="ml-auto shrink-0">
          <Readiness problems={problems} />
        </span>
      </div>
    </div>
  );
}

// ---- the steps ----------------------------------------------------------------

const STEP_ICONS: Record<StepKind, ReactNode> = {
  wake: <AlarmClock size={14} aria-hidden />,
  task: <ListChecks size={14} aria-hidden />,
  check: <CircleHelp size={14} aria-hidden />,
  ask: <UserRound size={14} aria-hidden />,
  end: <CircleDot size={14} aria-hidden />,
  note: <StickyNote size={14} aria-hidden />,
  code: <SquareTerminal size={14} aria-hidden />,
  health: <HeartPulse size={14} aria-hidden />,
};

export function StepBox({ data, selected }: NodeProps<StepNode>) {
  const { problemsAt } = useContext(BoardContext);
  const { step } = data;
  const problems = problemsAt.get(step.id) ?? [];
  const flagged = problems.length > 0;
  const words = step.kind === "wake" ? scheduleWords(step.schedule, step.card, step.pullRequestComment, step.email) : step.instructions;
  const outline = flagged ? "border-fail" : selected ? "border-line-strong" : "border-line-mid";
  const badge = flagged && (
    <span
      className="absolute -top-2 -right-2 z-10 flex size-5 items-center justify-center rounded-full bg-fail text-[11px] font-bold text-canvas"
      title={problems.join("\n")}
    >
      !<span className="sr-only">Needs fixing: {problems.join(" ")}</span>
    </span>
  );
  const label = (
    <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3">
      {STEP_ICONS[step.kind]}
      {STEP_NAMES[step.kind]}
    </span>
  );
  if (step.kind === "check") {
    return (
      <div className="board-box relative h-full w-full" aria-label={`Check: ${step.title || step.instructions}`}>
        <Dots />
        {badge}
        <svg className="absolute inset-0 h-full w-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden>
          <polygon
            points="50,0 100,50 50,100 0,50"
            className={`board-shape board-shape-plain ${flagged ? "board-shape-flagged" : ""}`}
            vectorEffect="non-scaling-stroke"
            strokeWidth={selected ? 2 : 1.25}
          />
        </svg>
        <div className="relative flex h-full w-full flex-col items-center justify-center px-10 text-center">
          <span className="line-clamp-2 text-[12px] leading-4 font-medium">{step.title || step.instructions || "Check"}</span>
        </div>
      </div>
    );
  }
  const round = step.kind === "wake" || step.kind === "end" ? "rounded-full" : "rounded-lg";
  const tone = step.kind === "note" ? "board-tone-dark" : "board-tone-plain";
  return (
    <div
      className={`board-box relative flex h-full w-full flex-col justify-center gap-0.5 border px-3 py-1.5 ${round} ${tone} ${outline}`}
      aria-label={`${STEP_NAMES[step.kind]}: ${step.title || words}`}
    >
      <Dots />
      {badge}
      {step.kind === "wake" || step.kind === "end" ? (
        <>
          <span className="flex min-w-0 items-center justify-center gap-1.5 text-[12px] font-medium">
            <span className="shrink-0 text-ink-3">{STEP_ICONS[step.kind]}</span>
            <span className="truncate">{step.title || STEP_NAMES[step.kind]}</span>
          </span>
          {step.kind === "wake" && <span className="truncate text-center text-[11px] text-ink-3">{words}</span>}
        </>
      ) : (
        <>
          {label}
          <span className="line-clamp-2 text-[12px] leading-4">
            {step.title || words || <span className="text-ink-3 italic">Click to fill in</span>}
          </span>
        </>
      )}
    </div>
  );
}

// ---- the arrows of a workflow ---------------------------------------------------

export function LinkLine(props: EdgeProps<LinkEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, selected, data } = props;
  const { problemsAt } = useContext(BoardContext);
  // Right-angled lines read like a flowchart, and an arrow back up runs in a channel down the left side.
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 10,
    offset: 28,
  });
  const label = data ? linkLabel(data) : "";
  const flagged = (problemsAt.get(id) ?? []).length > 0;
  const classes = [selected ? "board-arrow-selected" : "", data?.repeat ? "board-link-repeat" : "", flagged ? "board-link-flagged" : ""];
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={16} className={classes.join(" ")} />
      {label !== "" && (
        <EdgeLabelRenderer>
          <div
            className={`nodrag nopan absolute flex items-center gap-1 rounded-md border bg-canvas px-1.5 py-0.5 text-[11px] font-medium ${
              flagged ? "border-fail text-fail-ink" : "border-line text-ink-2"
            }`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: "all" }}
            title={(problemsAt.get(id) ?? []).join("\n") || undefined}
          >
            {data?.repeat && <Repeat size={11} aria-hidden />}
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

// ---- the bars for adding steps and for a selected workflow arrow ----------------

const ADDABLE: StepKind[] = ["task", "check", "ask", "code", "end", "note"];

export function StepPalette({ onAdd, after }: { onAdd: (kind: StepKind) => void; after: boolean }) {
  // Run code is offered only where Catervas can run code (HostOffers.codeJobs).
  const { offers } = useCatervas();
  return (
    <div role="group" aria-label="Add a step" className="flex items-center gap-0.5">
      <span className="px-1.5 text-[12px] text-ink-3">{after ? "Add after:" : "Add:"}</span>
      {ADDABLE.filter((kind) => kind !== "code" || offers.codeJobs).map((kind) => (
        <Button key={kind} variant="quiet" dense icon={STEP_ICONS[kind]} onClick={() => onAdd(kind)}>
          {STEP_NAMES[kind]}
        </Button>
      ))}
    </div>
  );
}

export function LinkChoices({
  link,
  from,
  onExit,
  onRepeat,
}: {
  link: LinkData;
  from: WorkflowStep;
  onExit: (exit: LinkExit) => void;
  onRepeat: (repeat: boolean) => void;
}) {
  const exits = exitsOf(from);
  return (
    <>
      {exits.length > 1 && (
        <div role="group" aria-label="Which way out this arrow is" className="flex items-center gap-0.5">
          {exits.map((exit) => (
            <button
              key={exit}
              type="button"
              aria-pressed={link.exit === exit}
              onClick={() => onExit(exit)}
              className={`h-7 rounded-md px-2 text-[12px] font-medium hover:bg-hover ${link.exit === exit ? "bg-active text-ink" : "text-ink-2"}`}
            >
              {EXIT_LABELS[exit]}
            </button>
          ))}
        </div>
      )}
      {link.exit !== "changes" && (
        <button
          type="button"
          aria-pressed={link.repeat}
          title="A Repeat arrow ends this pass and starts the next one at the step it points to."
          onClick={() => onRepeat(!link.repeat)}
          className={`ml-1 flex h-7 items-center gap-1 rounded-md border-l border-line px-2 text-[12px] font-medium hover:bg-hover ${
            link.repeat ? "bg-active text-ink" : "text-ink-2"
          }`}
        >
          <Repeat size={13} aria-hidden />
          Repeat
        </button>
      )}
    </>
  );
}

// ---- the panel for a selected workflow or step -----------------------------------

const DAYS = [
  { day: 1, short: "Mon" },
  { day: 2, short: "Tue" },
  { day: 3, short: "Wed" },
  { day: 4, short: "Thu" },
  { day: 5, short: "Fri" },
  { day: 6, short: "Sat" },
  { day: 0, short: "Sun" },
];

const INSTRUCTION_LABELS: Partial<Record<StepKind, { label: string; hint: string }>> = {
  task: { label: "What the agent should do", hint: "For example: Fix the ticket on a new branch, push it and open a pull request. Do not merge." },
  check: { label: "The yes-or-no question", hint: "For example: Is there an open ticket assigned to you that has not been handled in this run?" },
  ask: { label: "What the person is asked", hint: "For example: Please review the pull request. Approve to merge it." },
  note: { label: "Note", hint: "A comment for people reading the board. Catervas never runs a note." },
  code: { label: "The code Catervas runs", hint: "For example: python3 scripts/backup.py. It runs in the agent's project folder with no AI model." },
};

export function WorkflowPanel({
  workflow,
  step,
  problems,
  members,
  agentName,
  onWorkflow,
  onStep,
  onShowStep,
  onDelete,
  onClose,
}: {
  workflow: Workflow;
  step: WorkflowStep | null;
  problems: WorkflowProblem[];
  /** The workspace's agents, for a workspace's workflow; null for an agent's own. */
  members: { id: string; name: string }[] | null;
  /** The agent whose board this is, for an agent's own workflow. */
  agentName: string;
  onWorkflow: (patch: Partial<Workflow>) => void;
  onStep: (patch: Partial<WorkflowStep>) => void;
  onShowStep: (stepId: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { readOnly, timeZone } = useContext(BoardContext);
  const mine = step ? problems.filter((problem) => problem.at === step.id) : problems;
  return (
    <aside
      aria-label={step ? `${STEP_NAMES[step.kind]} step` : `Workflow ${workflow.name}`}
      className="nowheel absolute z-10 flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-pop max-md:inset-x-3 max-md:bottom-3 max-md:max-h-[55%] md:top-3 md:right-3 md:bottom-16 md:w-[320px]"
    >
      <header className="flex items-center gap-2 border-b border-line py-2 pr-1.5 pl-3">
        <span className="text-ink-3">{step ? STEP_ICONS[step.kind] : <WorkflowIcon size={14} aria-hidden />}</span>
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {step ? STEP_NAMES[step.kind] : "Workflow"}
          {step && <span className="font-normal text-ink-3"> · in {workflow.name || "this workflow"}</span>}
        </h2>
        {!readOnly && (
          <Button variant="quiet" dense iconOnly aria-label={step ? "Delete this step" : "Delete this workflow"} title="Delete" onClick={onDelete}>
            <Trash2 size={14} aria-hidden />
          </Button>
        )}
        <Button variant="quiet" dense iconOnly aria-label="Close" title="Close" onClick={onClose}>
          <X size={15} aria-hidden />
        </Button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-[13px]">
        {step === null ? (
          <>
            <Field label="Name">
              <TextInput key={`${workflow.id}-name`} value={workflow.name} readOnly={readOnly} maxLength={80} onDone={(name) => onWorkflow({ name })} />
            </Field>
            <Field label="Who runs it">
              {members === null ? (
                <p className="text-ink-2">{agentName}, whose board this is.</p>
              ) : (
                <select
                  className="h-8 w-full rounded-md border border-line-mid bg-input px-2 disabled:opacity-70"
                  value={workflow.runnerId ?? ""}
                  disabled={readOnly}
                  onChange={(event) => onWorkflow({ runnerId: event.target.value || null })}
                >
                  <option value="">Choose an agent of the workspace</option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                  {workflow.runnerId !== null && !members.some((member) => member.id === workflow.runnerId) && (
                    <option value={workflow.runnerId}>An agent that is no longer here</option>
                  )}
                </select>
              )}
            </Field>
            <Field label="Ready to run?">
              <Readiness problems={problems} />
              <p className="mt-1.5 text-[12px] text-ink-3">
                Workflows cannot be switched on yet. That comes with the next part of this work.
              </p>
            </Field>
          </>
        ) : (
          <>
            {step.kind !== "note" && (
              <Field label="Short name" hint="Shown in the box. Leave it empty to show the words below.">
                <TextInput key={`${step.id}-title`} value={step.title} readOnly={readOnly} maxLength={200} onDone={(title) => onStep({ title })} />
              </Field>
            )}
            {INSTRUCTION_LABELS[step.kind] && (
              <Field label={INSTRUCTION_LABELS[step.kind]!.label}>
                <TextArea
                  key={`${step.id}-words`}
                  value={step.instructions}
                  readOnly={readOnly}
                  placeholder={INSTRUCTION_LABELS[step.kind]!.hint}
                  onDone={(instructions) => onStep({ instructions })}
                />
              </Field>
            )}
            {step.kind === "ask" && (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={step.allowChanges}
                  disabled={readOnly}
                  onChange={(event) => onStep({ allowChanges: event.target.checked })}
                />
                <span>
                  The person can ask for changes
                  <span className="block text-[12px] text-ink-3">Adds a third way out, which must point back to an earlier step.</span>
                </span>
              </label>
            )}
            {step.kind === "wake" && (
              <Schedule
                schedule={step.schedule ?? { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" }}
                readOnly={readOnly}
                timeZone={timeZone}
                onChange={(schedule) => onStep({ schedule })}
              />
            )}
            {step.kind === "end" && <p className="text-ink-2">The run finishes here. A workflow can have several Ends.</p>}
          </>
        )}
        {mine.length > 0 && (
          <Field label={step ? "To fix in this step" : "To fix before it can run"}>
            <ul className="space-y-1.5">
              {mine.map((problem, index) => (
                <li key={index} className="flex items-start gap-1.5 text-fail-ink">
                  <TriangleAlert size={13} aria-hidden className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {problem.message}
                    {!step && problem.at && workflow.steps.some((each) => each.id === problem.at) && (
                      <button className="ml-1 text-ink-2 underline hover:text-ink" onClick={() => onShowStep(problem.at!)}>
                        Show
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Field>
        )}
      </div>
    </aside>
  );
}

/**
 * A field of the workflow panel. Its words are a real label around the box, so
 * a screen reader names the box by them; until 2026-11-17 they were plain text
 * beside it, and the boxes had no names.
 */
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-ink-3">{hint}</span>}
    </label>
  );
}

/** A box of words that is saved when it is left, so that each finished edit is one change to undo. */
function TextInput({ value, readOnly, maxLength, onDone }: { value: string; readOnly: boolean; maxLength: number; onDone: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className="h-8 w-full rounded-md border border-line-mid bg-input px-2 read-only:opacity-80"
      value={text}
      readOnly={readOnly}
      maxLength={maxLength}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text !== value && onDone(text)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

function TextArea({ value, readOnly, placeholder, onDone }: { value: string; readOnly: boolean; placeholder: string; onDone: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <textarea
      className="min-h-28 w-full resize-y rounded-md border border-line-mid bg-input px-2 py-1.5 leading-5 read-only:opacity-90"
      value={text}
      readOnly={readOnly}
      placeholder={readOnly ? "" : placeholder}
      maxLength={10_000}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text !== value && onDone(text)}
    />
  );
}

function Schedule({
  schedule,
  readOnly,
  timeZone,
  onChange,
}: {
  schedule: { days: number[]; time: string };
  readOnly: boolean;
  timeZone: string;
  onChange: (schedule: { days: number[]; time: string }) => void;
}) {
  const [time, setTime] = useState(schedule.time);
  useEffect(() => setTime(schedule.time), [schedule.time]);
  return (
    <>
      <Field label="Days">
        <div role="group" aria-label="Days to wake up on" className="flex flex-wrap gap-1">
          {DAYS.map(({ day, short }) => {
            const on = schedule.days.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                disabled={readOnly}
                onClick={() =>
                  onChange({ ...schedule, days: on ? schedule.days.filter((each) => each !== day) : [...schedule.days, day].sort() })
                }
                className={`h-7 w-11 rounded-md border text-[12px] font-medium ${
                  on ? "border-line-strong bg-active text-ink" : "border-line-mid text-ink-3 hover:bg-hover"
                }`}
              >
                {short}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="Time" hint={timeZone ? `On the clock of the computer Catervas runs on (${timeZone}).` : undefined}>
        <input
          type="time"
          className="h-8 rounded-md border border-line-mid bg-input px-2"
          value={time}
          readOnly={readOnly}
          onChange={(event) => setTime(event.target.value)}
          onBlur={() => /^\d\d:\d\d$/.test(time) && time !== schedule.time && onChange({ ...schedule, time })}
        />
      </Field>
      <p className="text-[12px] text-ink-3">Nothing runs on this schedule yet; that comes with the next part of this work.</p>
    </>
  );
}
