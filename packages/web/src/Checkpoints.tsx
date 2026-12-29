import { Folder } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import "./checkpoints.css";

/**
 * The checkpoints of one piece of agent work, drawn as a timeline: each row is
 * a step the agent saved, with the service it used, how many files it changed
 * and when it happened, counted from the start of the work.
 *
 * When an attempt goes wrong, the agent throws its steps away and tries again
 * from the last good checkpoint. The thrown-away steps stay on the timeline,
 * dimmed, on a grey line with hollow dots, and the line of kept work bends
 * aside from the last good checkpoint and carries on beside them. Every
 * further retry moves the kept line one more lane to the right.
 *
 * Motion: when the timeline first shows, its rows arrive one after another
 * while the line draws itself down to each dot. A step added later slides in
 * and its line draws to it. When an attempt is thrown away, its line and dots
 * fade to grey and the new line bends out beside them. While the agent works,
 * a last row with shimmering words shows what it is doing now, joined by a
 * flowing dotted line. All of it stays still when the computer is set to
 * reduce motion (see checkpoints.css).
 *
 * Built only on the dashboard's colour tokens and lucide, so the two files can
 * be copied into packages/web/src unchanged.
 */

export interface Checkpoint {
  id: string;
  title: string;
  /** The mark of the service the step used, about 12 by 12. */
  icon?: ReactNode;
  /** When the step was saved, counted from the start of the work, such as "3:41". */
  at: string;
  /** How many files the step changed. Left out, no count is shown. */
  files?: number;
  /** Which attempt the step belongs to; 1 when left out. The first step of a later attempt is marked "Attempt n". */
  attempt?: number;
  /** There is more to see of it, so its row is a button when `onSelect` is given. */
  opens?: boolean;
  /** The step belongs to an attempt that was thrown away. */
  discarded?: boolean;
  /** The step itself failed, and is marked "Failed". */
  failed?: boolean;
  /** The person said no to the step, which is no failure. */
  refused?: boolean;
}

export interface CheckpointsProps {
  /** What the agent is working on, shown beside the heading. */
  task?: string;
  checkpoints: Checkpoint[];
  /** What the work has cost so far, already written out, such as "$0.61". Left out, no cost is shown. */
  cost?: string;
  /** The agent is still working, so the latest checkpoint pulses. */
  running?: boolean;
  /** While running, what the agent is doing right now, such as "Writing the tests". Shown as a last, unsaved row. */
  activity?: string;
  /** Makes each row that `opens` a button. */
  onSelect?: (checkpoint: Checkpoint) => void;
}

const ROW = 30;
const LANE = 15;
const DOT_INSET = 5;
/** Time between rows when the timeline first appears. */
const STAGGER = 70;
const KEPT_LINE = "color-mix(in srgb, var(--color-work) 45%, transparent)";
const KEPT_DOT = "color-mix(in srgb, var(--color-work) 55%, transparent)";
const DISCARDED_LINE = "var(--color-line-mid)";
const DISCARDED_DOT = "color-mix(in srgb, var(--color-line-strong) 70%, transparent)";

type Point = { x: number; y: number };

interface Rail {
  width: number;
  /** Each line is keyed by the row it leads to, so a new row brings a new line that draws itself. */
  lines: { to: string; d: string; kept: boolean; curve: boolean }[];
  dots: { id: string; x: number; y: number; kind: "kept" | "latest" | "discarded" }[];
  /** Where the row for the work in progress goes, and the line that leads to it. */
  next: { x: number; y: number; d: string | null };
}

const straight = (a: Point, b: Point) => `M${a.x} ${a.y}L${b.x} ${b.y}`;
const bend = (a: Point, b: Point) => `M${a.x} ${a.y}C${a.x} ${a.y + 12} ${b.x} ${a.y + 12} ${b.x} ${a.y + 26}L${b.x} ${b.y}`;

/** Works out where every line and dot of the timeline goes. */
function layRail(checkpoints: Checkpoint[], working: boolean): Rail {
  const lines: Rail["lines"] = [];
  const dots: Rail["dots"] = [];
  const laneX = (lane: number) => DOT_INSET + lane * LANE;
  let latest = -1;
  checkpoints.forEach((c, i) => {
    if (!c.discarded) latest = i;
  });

  let lane = 0;
  let lastKept: Point | null = null;
  let previousDiscarded = false;
  checkpoints.forEach((c, i) => {
    const y = i * ROW + ROW / 2;
    if (c.discarded) {
      const x = laneX(lane);
      const from = previousDiscarded ? { x, y: y - ROW } : lastKept;
      if (from) lines.push({ to: c.id, d: straight(from, { x, y }), kept: false, curve: false });
      dots.push({ id: c.id, x, y, kind: "discarded" });
      previousDiscarded = true;
      return;
    }
    if (previousDiscarded) lane += 1;
    const x = laneX(lane);
    if (lastKept) {
      // After thrown-away steps, a new attempt bends aside from the last good checkpoint and runs down beside them.
      const curve = previousDiscarded;
      lines.push({ to: c.id, d: curve ? bend(lastKept, { x, y }) : straight(lastKept, { x, y }), kept: true, curve });
    }
    dots.push({ id: c.id, x, y, kind: i === latest ? "latest" : "kept" });
    lastKept = { x, y };
    previousDiscarded = false;
  });

  const nextLane = previousDiscarded ? lane + 1 : lane;
  const next = { x: laneX(nextLane), y: checkpoints.length * ROW + ROW / 2 };
  const nextD = lastKept ? (previousDiscarded ? bend(lastKept, next) : straight(lastKept, next)) : null;

  // The row of work in progress counts too, so the rows do not jump sideways when a retry branches off.
  const xs = [...dots.map((d) => d.x), ...(working ? [next.x] : [])];
  const lanes = Math.max(1, ...xs.map((x) => Math.round((x - DOT_INSET) / LANE) + 1));
  return { width: DOT_INSET * 2 + (lanes - 1) * LANE, lines, dots, next: { ...next, d: nextD } };
}

const delayed = (ms: number, extra: CSSProperties = {}): CSSProperties => ({ "--cp-delay": `${ms}ms`, ...extra }) as CSSProperties;

function Chip({ tone, delay, children }: { tone: "fail" | "idle"; delay: number; children: ReactNode }) {
  const look = tone === "fail" ? "bg-fail-soft text-fail-ink cp-shake" : "bg-idle-soft text-idle-ink cp-chip";
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center rounded-[5px] px-1.5 text-[12px] font-medium leading-none ${look}`}
      style={delayed(delay)}
    >
      {children}
    </span>
  );
}

function HeadingMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" className="shrink-0 text-ink-3">
      <path d="M4 3.5v7M4 7c0 2 1.5 3.5 4.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="4" cy="3" r="1.75" fill="currentColor" />
      <circle cx="10.5" cy="10.5" r="1.75" fill="currentColor" />
    </svg>
  );
}

export function Checkpoints({ task, checkpoints, cost, running, activity, onSelect }: CheckpointsProps) {
  const working = Boolean(running && activity);
  const rail = layRail(checkpoints, working);
  const [hovered, setHovered] = useState<string | null>(null);
  // Rows in the first render arrive one after another; rows added later arrive at once.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);
  const indexOf = new Map(checkpoints.map((c, i) => [c.id, i]));
  const rowDelay = (id: string) => (shown.current ? 0 : (indexOf.get(id) ?? 0) * STAGGER);

  const attempts = Math.max(1, ...checkpoints.map((c) => c.attempt ?? 1));
  const summary = [
    `${checkpoints.length} ${checkpoints.length === 1 ? "checkpoint" : "checkpoints"}`,
    attempts > 1 ? `${attempts} attempts` : null,
    cost ?? null,
  ]
    .filter(Boolean)
    .join(" · ");
  const firstOfAttempt = new Set<string>();
  const seen = new Set<number>();
  for (const c of checkpoints) {
    const a = c.attempt ?? 1;
    if (!seen.has(a)) {
      seen.add(a);
      if (a > 1) firstOfAttempt.add(c.id);
    }
  }
  const rows = checkpoints.length + (working ? 1 : 0);

  return (
    <section className="rounded-lg border border-line bg-panel" aria-label={task ? `Checkpoints: ${task}` : "Checkpoints"}>
      <header className="flex h-11 items-center gap-2 px-4">
        <HeadingMark />
        <h3 className="shrink-0 text-[13px] font-semibold text-ink">Checkpoints</h3>
        {task && <span className="min-w-0 truncate text-[13px] text-ink-3">{task}</span>}
        <span key={summary} className="cp-fade ml-auto shrink-0 pl-3 text-[12px] tabular-nums text-ink-3">
          {summary}
        </span>
      </header>

      <div className="relative px-4 pb-3">
        <svg aria-hidden="true" className="pointer-events-none absolute top-0 left-4 overflow-visible" width={rail.width} height={rows * ROW}>
          {rail.lines.map((l) => (
            <path
              key={l.to}
              d={l.d}
              pathLength={1}
              fill="none"
              stroke={l.kept ? KEPT_LINE : DISCARDED_LINE}
              strokeWidth="2"
              strokeLinecap="round"
              className="cp-draw cp-ease"
              style={delayed(rowDelay(l.to) - (shown.current ? 0 : STAGGER * 0.4), { "--cp-dur": l.curve ? "440ms" : "260ms" } as CSSProperties)}
            />
          ))}

          {working && rail.next.d && (
            <path
              key={`next-${checkpoints.length}`}
              d={rail.next.d}
              fill="none"
              stroke={KEPT_LINE}
              strokeWidth="2"
              strokeLinecap="round"
              className="cp-flow"
            />
          )}

          {rail.dots.map((d) => {
            const grow = hovered === d.id ? 1.35 : 1;
            const popAt = rowDelay(d.id) + (shown.current ? 180 : STAGGER * 0.6);
            return (
              <g key={d.id} className="cp-pop" style={delayed(popAt)}>
                {d.kind === "discarded" ? (
                  <circle
                    cx={d.x}
                    cy={d.y}
                    r="3.25"
                    fill="var(--color-panel)"
                    stroke={DISCARDED_DOT}
                    strokeWidth="1.25"
                    className="cp-ease"
                    style={{ transformBox: "fill-box", transformOrigin: "center", transform: `scale(${grow})` }}
                  />
                ) : (
                  <>
                    {d.kind === "latest" && running && !working && (
                      <circle
                        cx={d.x}
                        cy={d.y}
                        r="4.5"
                        fill="var(--color-work)"
                        className="motion-safe:animate-ping"
                        style={{ transformBox: "fill-box", transformOrigin: "center", opacity: 0.35 }}
                      />
                    )}
                    <circle
                      cx={d.x}
                      cy={d.y}
                      r="4.5"
                      fill={d.kind === "latest" ? "var(--color-work)" : KEPT_DOT}
                      stroke="var(--color-panel)"
                      strokeWidth="0"
                      className="cp-ease"
                      style={{
                        transformBox: "fill-box",
                        transformOrigin: "center",
                        transform: `scale(${(d.kind === "latest" ? 1 : 0.667) * grow})`,
                      }}
                    />
                  </>
                )}
              </g>
            );
          })}

          {working && (
            <g key={`next-dot-${checkpoints.length}`} className="cp-pop" style={delayed(shown.current ? 150 : checkpoints.length * STAGGER)}>
              <circle
                cx={rail.next.x}
                cy={rail.next.y}
                r="4"
                fill="var(--color-panel)"
                stroke="var(--color-work)"
                strokeWidth="1.5"
                className="cp-breathe"
              />
            </g>
          )}
        </svg>

        <ol className="relative motion-safe:transition-[padding] motion-safe:duration-300" style={{ paddingLeft: rail.width + 11 }}>
          {checkpoints.map((c) => {
            const delay = rowDelay(c.id);
            const row = (
              <>
                <span
                  className={`cp-ease flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border border-line bg-panel group-hover:scale-110 ${c.discarded ? "opacity-50" : ""}`}
                  aria-hidden="true"
                >
                  {c.icon}
                </span>
                <span className={`cp-ease min-w-0 truncate text-[13px] ${c.discarded ? "text-ink-3" : "text-ink"}`} title={c.title}>
                  {c.title}
                </span>
                {c.discarded && <span className="sr-only">(thrown away)</span>}
                {c.failed && (
                  <Chip tone="fail" delay={delay + 120}>
                    Failed
                  </Chip>
                )}
                {c.refused && (
                  <Chip tone="idle" delay={delay + 120}>
                    You said no
                  </Chip>
                )}
                {firstOfAttempt.has(c.id) && (
                  <Chip tone="idle" delay={delay + 120}>
                    Attempt {c.attempt}
                  </Chip>
                )}
                {c.files != null && (
                  <span className="ml-auto flex w-[64px] shrink-0 items-center gap-1 pl-1.5 text-[12px] text-ink-3">
                    <Folder
                      size={12}
                      fill="currentColor"
                      strokeWidth={0}
                      className={`cp-ease ${c.discarded ? "opacity-40" : "opacity-60"}`}
                      aria-hidden="true"
                    />
                    {c.files} {c.files === 1 ? "file" : "files"}
                  </span>
                )}
                <span className={`cp-ease w-10 shrink-0 text-right text-[12px] tabular-nums text-ink-3 group-hover:text-ink ${c.files == null ? "ml-auto" : ""}`}>{c.at}</span>
              </>
            );
            const look = "group flex h-[30px] w-full items-center gap-2 rounded-md text-left";
            return (
              <li
                key={c.id}
                className="cp-row"
                style={delayed(delay)}
                onMouseEnter={() => setHovered(c.id)}
                onMouseLeave={() => setHovered((h) => (h === c.id ? null : h))}
              >
                {onSelect && c.opens ? (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => onSelect(c)}
                    onFocus={() => setHovered(c.id)}
                    onBlur={() => setHovered((h) => (h === c.id ? null : h))}
                    className={`${look} -mx-1.5 w-[calc(100%+12px)] px-1.5 transition-colors duration-150 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus active:scale-[0.99]`}
                  >
                    {row}
                  </button>
                ) : (
                  <div className={look}>{row}</div>
                )}
              </li>
            );
          })}

          {working && (
            <li
              key={`working-${checkpoints.length}`}
              className="cp-row"
              style={delayed(shown.current ? 120 : checkpoints.length * STAGGER)}
              role="status"
            >
              <div className="flex h-[30px] items-center gap-2">
                <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border border-dashed border-line-mid" aria-hidden="true" />
                <span className="cp-shimmer min-w-0 truncate text-[13px] text-ink-3">{activity}…</span>
              </div>
            </li>
          )}
        </ol>
      </div>
    </section>
  );
}
