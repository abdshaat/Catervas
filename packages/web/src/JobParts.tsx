import { Bot, CircleHelp, HeartPulse, StickyNote, UserRound, ArrowLeft, SquareTerminal } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { JobDetail, JobSummary } from "@catervas/daemon";
import { Switch } from "./ui";
import { DAY_CHOICES, dayChoice, KIND_WORDS, SHORT_DAYS, type EditKind } from "./jobEdit";
import { pullRequestCommentWords } from "./board";
import { store } from "./store";

/** Small parts shared by the Schedule page's screens: the list and one job (JobsView.tsx), and New job (NewJobChat.tsx). */

/** The colour of each kind of step's label, from the dashboard's own families, always with words. */
export const KIND_TONE: Record<EditKind, string> = {
  task: "bg-work-soft text-work-ink",
  check: "bg-idle-soft text-kind-folder",
  ask: "bg-wait-soft text-wait-ink",
  note: "bg-sunken text-ink-2",
  code: "bg-run-soft text-run-ink",
  health: "bg-run-soft text-run-ink",
};

/** The picture beside each kind of step's label. */
export const KIND_ICON: Record<EditKind, typeof Bot> = { task: Bot, check: CircleHelp, ask: UserRound, note: StickyNote, code: SquareTerminal, health: HeartPulse };

/** What each effort level means, in the words the person reads under the drop-down. */
export const EFFORT_HELP: Record<string, string> = {
  low: "Quick and the cheapest, right for most jobs.",
  medium: "Thinks a little longer on each step.",
  high: "Thinks carefully, so each run takes longer and costs more.",
  xhigh: "The most careful, the slowest and the most costly.",
};

export function Label({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium ${tone}`}>{children}</span>;
}

/** A step's kind, as a label with its picture. */
export function KindLabel({ kind }: { kind: EditKind }) {
  const Icon = KIND_ICON[kind];
  return (
    <Label tone={KIND_TONE[kind]}>
      <Icon size={12} aria-hidden />
      {KIND_WORDS[kind]}
    </Label>
  );
}

/** A schedule in words with a capital, such as "Weekdays at 10:00". */
export function wakesWords(
  schedule: { days: number[]; time: string; everyMinutes?: number | null } | null,
  card?: { column: string } | null,
  pullRequestComment?: { repository: string | null } | null,
): string {
  // A job that wakes each time a card lands in a column, or each time someone comments on a pull request (card kcard_716c18fa97).
  if (card) return `When a card lands in ${card.column}`;
  if (pullRequestComment) return pullRequestCommentWords(pullRequestComment);
  if (!schedule) return "No schedule";
  const choice = DAY_CHOICES.find((each) => each.value === dayChoice(schedule.days));
  const days = choice ? choice.label : [...schedule.days].sort().map((day) => SHORT_DAYS[day]).join(", ");
  if (schedule.everyMinutes) return `${everyWords(schedule.everyMinutes)}, ${days.toLowerCase()}`;
  return `${days} at ${schedule.time}`;
}

/** How often a job that wakes every few minutes wakes, such as "Every 5 minutes" or "Every hour". */
export function everyWords(minutes: number): string {
  if (minutes === 1) return "Every minute";
  if (minutes === 60) return "Every hour";
  if (minutes % 60 === 0) return `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

/**
 * Whose jobs a Jobs screen shows: a workspace's, run by its agents, or the
 * own jobs of an agent in no workspace, which that agent runs.
 */
export interface JobsOwner {
  kind: "group" | "agent";
  id: string;
  name: string;
  /** The agents that may run its jobs. */
  members: string[];
}

/** Show the list of an owner's jobs, one job, "new" to make one in a chat, or "new-steps" to make one step by step. */
export function showJob(owner: JobsOwner, jobId: string | null): void {
  if (owner.kind === "group") store.showJob(owner.id, jobId);
  else store.showAgentJob(owner.id, jobId);
}

export function BackToJobs({ owner }: { owner: JobsOwner }) {
  return (
    <nav aria-label="Where this job is" className="flex items-center gap-1.5 text-[12px] text-ink-3">
      <button className="flex items-center gap-1 hover:text-ink" onClick={() => showJob(owner, null)}>
        <ArrowLeft size={13} aria-hidden />
        {owner.name} / Schedule
      </button>
    </nav>
  );
}

/** The same pending choice in Schedule, the editor and the new-job chat.
 * Keep the confirmed choice until the list refresh catches up to its version. */
export function JobSwitch({ job, onDetail, compact }: {
  job: JobSummary;
  onDetail?: (detail: JobDetail) => void;
  compact?: boolean;
}) {
  const [saving, setSaving] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<Pick<JobDetail, "id" | "version" | "on"> | null>(null);
  const on = saving ?? (saved?.id === job.id && saved.version > job.version ? saved.on : job.on);
  const label = saving !== null ? "Saving…" : on ? "Switched on" : "Switched off";
  return (
    <>
      <Switch
        on={on}
        label={`${job.name}, ${label.toLowerCase()}`}
        disabled={saving !== null || (!job.ready && !on)}
        onChange={(next) => {
          setSaving(next);
          void store.switchJobById(job.id, next).then(read => {
            if (read) {
              setSaved({ id: read.id, version: read.version, on: read.on });
              onDetail?.(read);
            }
            setSaving(null);
          });
        }}
      />
      {!compact && <span className="w-[5.5rem] text-[13px] text-ink-2">{label}</span>}
    </>
  );
}
