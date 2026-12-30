import { ArrowLeft, ChevronLeft, ChevronRight, Circle, Clock, LoaderCircle, Monitor, Moon, PanelLeftOpen, Sun, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { useSlidingPill } from "./motion";
import type { AgentView } from "@catervas/daemon";
import { agentColours, programOf, TUFT_PATH, type AgentColour, type CatoProgram } from "./cato";
import type { WorkspaceColour } from "@catervas/core";
import type { Page } from "./paging";
import { store, useCatervas } from "./store";
import { setThemeChoice, useThemeChoice, type ThemeChoice } from "./theme";

/* The mark's two fragments, the large cut one and the small square, as separate shapes. */
const MARK_LARGE =
  "M0 11Q0 0 11 0L83 0Q92 0 92 9L92 10Q92 14 89.17 16.83L23.24 82.76Q19 87 13 87L9 87Q0 87 0 78Z";
const MARK_SMALL = "M54 64Q54 54 64 54L90 54Q100 54 100 64L100 90Q100 100 90 100L64 100Q54 100 54 90Z";

/**
 * The Catervas logo mark: two separate flat fragments with a gap between them,
 * a large one whose lower-right corner is cut away on a diagonal and a small
 * rounded square in that corner. The large fragment takes the colour of the
 * text around it; the small square, which is Cato, is always Catervas yellow. `size` is the height in pixels; the mark is square.
 * On a light page the square has a thin dark amber edge, drawn inside it so the
 * gap stays the same, because yellow alone stands out only 1.5 to 1 from Paper.
 * On a dark page the edge is not drawn.
 * With `arrive`, the two fragments come in one after the other, each from its
 * own side, as the brand kit suggests for the first moments of a screen.
 */
export function LogoMark({
  size = 24,
  className = "",
  arrive = false,
}: {
  size?: number;
  className?: string;
  arrive?: boolean;
}) {
  const clip = `logo-square-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // Half the stroke is clipped away, so this draws an edge of 3 units, or about
  // 1.2 pixels at the smallest sizes.
  const edgeWidth = 2 * Math.max(3, (1.2 * 100) / size);
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      height={size}
      width={size}
      className={`shrink-0 ${className}`}
      fill="currentColor"
    >
      <clipPath id={clip}>
        <path d={MARK_SMALL} />
      </clipPath>
      <path d={MARK_LARGE} className={arrive ? "mark-fragment-a" : undefined} />
      <path
        d={MARK_SMALL}
        fill="var(--color-brand)"
        stroke="var(--color-brand-edge)"
        strokeWidth={edgeWidth}
        clipPath={`url(#${clip})`}
        className={arrive ? "mark-fragment-b" : undefined}
      />
    </svg>
  );
}

/**
 * The mark with "Catervas" beside it, as in the top bar of the brand kit. Its name
 * for screen readers and for a tooltip is the full product name.
 */
export function Logo({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} title="Catervas">
      <LogoMark size={size} className="text-ink" />
      <span aria-hidden className="font-display text-[19px] leading-none font-bold tracking-[-0.02em] text-ink">
        Catervas
      </span>
      <span className="sr-only">Catervas</span>
    </span>
  );
}

/**
 * The full lockup, as at the top of the brand kit: the mark, a thin divider
 * and "Catervas". The two pieces of the mark arrive one after the other.
 */
export function LogoLockup({
  size = 64,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center ${className}`} style={{ fontSize: size }} title="Catervas">
      <LogoMark size={size} className="text-ink" arrive />
      <span aria-hidden className="mx-[0.3em] h-[1em] w-px bg-line-mid" />
      <span aria-hidden className="font-display text-[0.6em] leading-none font-bold tracking-[-0.02em] text-ink">
        Catervas
      </span>
      <span className="sr-only">Catervas</span>
    </span>
  );
}

/**
 * Cato: the small square of the logo with two eyes. Its body takes the colour
 * of the agent program (`program`), the tuft on its head the colour of the
 * agent's workspace (`workspaceColour`), or for an agent in no workspace its
 * own colour (`colour`); without either the tuft is the colour of the text. `size` is
 * the height in pixels. With `alive`, Cato breathes and blinks, for the few
 * places where it is shown large on its own.
 */
export function Cato({
  program,
  colour,
  workspaceColour,
  size = 28,
  alive = false,
  className = "",
}: {
  program: CatoProgram | "brand";
  colour?: AgentColour;
  workspaceColour?: WorkspaceColour;
  size?: number;
  alive?: boolean;
  className?: string;
}) {
  // The edge is 3 units of the 108 the drawing is wide, but never thinner
  // than about 1.2 pixels, so a small Cato beside a name keeps a visible edge.
  const edgeWidth = Math.max(3, (1.2 * 108) / size);
  return (
    <svg
      aria-hidden
      viewBox="-54 -66 108 108"
      width={size}
      height={size}
      className={`cato shrink-0 ${alive ? "cato-alive" : ""} ${className}`}
      data-program={program}
      data-colour={workspaceColour ? undefined : colour}
      data-workspace-colour={workspaceColour}
      style={{ "--cato-edge-width": edgeWidth } as CSSProperties}
    >
      <g className="cato-figure">
        <g transform="translate(-40 -66) scale(.36)">
          <path className="cato-tuft" d={TUFT_PATH} />
        </g>
        <rect className="cato-body" x="-40" y="-40" width="80" height="80" rx="22" />
        <g className="cato-eyes">
          <rect x="-15" y="-8" width="9" height="16" rx="4.5" />
          <rect x="6" y="-8" width="9" height="16" rx="4.5" />
        </g>
      </g>
    </svg>
  );
}

/**
 * An agent's own mark: its Cato. It appears wherever that agent's things
 * appear, beside the agent's name. The body shows which program the agent runs
 * on and the tuft shows which workspace it works in, so that a person sees at a
 * glance which project it belongs to.
 *
 * Colour alone never carries the meaning, because some people cannot tell the
 * colours apart. So the program's name is the Cato's label: it appears when
 * the pointer rests on it, and screen readers read it out.
 */
export function Seal({ agent, size = 28, alive = false }: { agent: Pick<AgentView, "id" | "name">; size?: number; alive?: boolean }) {
  const agents = useSyncExternalStore(store.subscribe, () => store.snapshot().agents, () => store.snapshot().agents);
  const harnesses = useSyncExternalStore(store.subscribe, () => store.snapshot().harnesses, () => store.snapshot().harnesses);
  const groups = useSyncExternalStore(store.subscribe, () => store.snapshot().groups, () => store.snapshot().groups);
  const colours = useMemo(() => agentColours(agents), [agents]);
  const full = agents.find((candidate) => candidate.id === agent.id);
  const workspaceColour = full?.group ? groups.find((group) => group.id === full.group!.id)?.colour : undefined;
  const programName = full ? (harnesses.find((harness) => harness.id === full.harness.id)?.name ?? full.retired?.program ?? full.harness.id) : undefined;
  return (
    <span className="inline-flex shrink-0" role={programName ? "img" : undefined} aria-label={programName} title={programName}>
      <Cato
        program={full ? programOf(full.harness.id) : "other"}
        colour={colours.get(agent.id)}
        workspaceColour={workspaceColour}
        size={size}
        alive={alive}
      />
    </span>
  );
}

export interface Status {
  label: string;
  tone: "run" | "work" | "wait" | "fail" | "idle";
  pulse: boolean;
}

/** What an agent is doing, in the words a person would use. */
export function statusOf(agent: AgentView): Status {
  if (agent.state === "error") return { label: "Stopped with a problem", tone: "fail", pulse: false };
  if (agent.state === "starting" || agent.state === "provisioning") {
    return { label: "Starting", tone: "idle", pulse: true };
  }
  if (agent.state === "stopping") return { label: "Stopping", tone: "idle", pulse: true };
  if (agent.state === "stopped") return { label: "Stopped", tone: "idle", pulse: false };
  if (agent.activity === "awaiting-approval") {
    return { label: "Waiting for you", tone: "wait", pulse: false };
  }
  if (agent.activity === "busy") {
    // Its reply has ended, but it waits on a result it asked for and carries on by itself when it comes.
    return { label: agent.waitingForResult ? "Working: waiting for a result" : "Working", tone: "work", pulse: true };
  }
  return { label: "Ready", tone: "run", pulse: false };
}

/**
 * A status as a small shape, so the state never rests on colour alone:
 * a filled circle is ready, a turning circle is working, a circle with a mark
 * is waiting, a triangle is a problem and an empty circle is stopped.
 */
export function StatusDot({ status }: { status: Status }) {
  const props = {
    size: 13,
    "aria-hidden": true,
    className: `shrink-0 transition-colors duration-300 ${DOT[status.tone]} ${status.pulse ? "pulse" : ""}`,
  };
  switch (status.tone) {
    case "run":
      return <Circle {...props} fill="currentColor" />;
    case "work":
      return <LoaderCircle {...props} />;
    case "wait":
      return <Clock {...props} />;
    case "fail":
      return <TriangleAlert {...props} />;
    default:
      return <Circle {...props} />;
  }
}

/*
 * The marks use each state's own colour rather than its text shade, which in
 * the light theme is dark enough to read as black at this size.
 */
const DOT: Record<Status["tone"], string> = {
  run: "text-run",
  work: "text-work",
  wait: "text-wait",
  fail: "text-fail",
  idle: "text-ink-3",
};

const PILL: Record<Status["tone"], string> = {
  run: "bg-run-soft text-run-ink",
  work: "bg-work-soft text-work-ink",
  wait: "bg-wait-soft text-wait-ink",
  fail: "bg-fail-soft text-fail-ink",
  idle: "bg-idle-soft text-idle-ink",
};

/** A status as a word on a soft tint. The word carries the meaning; the colour only helps. */
export function StatusPill({ status, label }: { status: Status; label?: string }) {
  return (
    <span
      className={`inline-flex h-5 max-w-full items-center rounded-[5px] px-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-300 ${PILL[status.tone]}`}
    >
      <span className="truncate">{label ?? status.label}</span>
    </span>
  );
}

/**
 * The button ladder, used the same way on every screen:
 * primary (the strongest contrast on the page) for the one main action of a view or panel, plain for
 * ordinary actions beside it, quiet for low-weight actions in rows and menus,
 * danger for actions that destroy something.
 */
type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "plain" | "quiet" | "danger";
  icon?: ReactNode;
  /** Dense rows use 28px instead of 32px. */
  dense?: boolean;
  /** Icon-only buttons need a name, shown as a tooltip and read aloud. */
  iconOnly?: boolean;
};

/** The room of a button with only an icon, also for what keeps its place before it is drawn. */
export const ICON_BUTTON_SIZE = "size-8 max-sm:size-11 pointer-coarse:size-11";

const VARIANT: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "bg-primary text-primary-ink hover:bg-primary-hover active:brightness-90",
  plain: "border border-line-mid bg-active text-ink hover:bg-hover active:bg-line-mid",
  quiet: "text-ink-2 hover:bg-hover hover:text-ink active:bg-active",
  danger: "border border-fail/50 bg-surface text-fail-ink hover:bg-fail-soft active:brightness-95",
};

/** The look of a button, for the few places where a link has to look like one. */
export function buttonClass({
  variant = "plain",
  dense,
  iconOnly,
}: Pick<ButtonProps, "variant" | "dense" | "iconOnly"> = {}): string {
  // Buttons keep a hit area of at least 32px with a mouse, and 44px wherever the
  // pointer is a finger (a phone or a tablet), as the design rules promise.
  const size = iconOnly
    ? `${ICON_BUTTON_SIZE} justify-center`
    : `${dense ? "h-7" : "h-8"} px-3 pointer-coarse:h-11`;
  // "press" fades the colours and pushes the button in a little while it is held (styles.css).
  return `press inline-flex items-center gap-1.5 rounded-md text-[13px] font-medium whitespace-nowrap disabled:opacity-50 aria-busy:opacity-70 ${size} ${VARIANT[variant]}`;
}

export function Button({
  variant = "plain",
  icon,
  dense,
  iconOnly,
  children,
  className = "",
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`${buttonClass({ variant, dense, iconOnly })} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

/** How long after a press the next click on the same place still belongs to it, as the second half of a double click. */
const PRESS_MS = 500;
let lastPress = Number.NEGATIVE_INFINITY;

/**
 * What a button does on a single press, for buttons in a list that moves up after an answer. The second click of a
 * double click would land on the next question, and answer that one too. A person who answers one question after the
 * other on the same place is only held back for half a second.
 */
export function onSinglePress(act: () => void): (event: { detail: number }) => void {
  return (event) => {
    const now = performance.now();
    if (event.detail > 1 && now - lastPress < PRESS_MS) return;
    lastPress = now;
    act();
  };
}

/**
 * A harness's own name, such as "Claude Code", for an agent that only carries
 * the harness's id. The id is shown only while the list of harnesses is loading.
 */
export function useHarnessName(): (id: string) => string {
  const { harnesses, agents } = useCatervas();
  // An agent whose program left Catervas carries the program's name itself.
  return (id) => harnesses.find((harness) => harness.id === id)?.name ?? agents.find((agent) => agent.harness.id === id)?.retired?.program ?? id;
}

/**
 * A button for an action that nobody can take back, such as one that throws something away. The first press only asks:
 * the button is replaced by the question, a button that does it (red, unless `confirmVariant` says otherwise) and a way out.
 * The question goes away by itself after a few seconds, or on Escape.
 */
export function ConfirmButton({
  children,
  ask = true,
  confirmLabel,
  question,
  onConfirm,
  variant = "quiet",
  confirmVariant = "danger",
  dense,
  "aria-label": ariaLabel,
  title,
}: {
  children: ReactNode;
  /** False does it on the first press, for an action whose question the person can switch off in Settings. */
  ask?: boolean;
  /** The words on the button that does it, such as "Remove notion". */
  confirmLabel: string;
  /** A short sentence saying what will be lost. */
  question?: string;
  onConfirm: () => void;
  variant?: ButtonProps["variant"];
  confirmVariant?: ButtonProps["variant"];
  dense?: boolean;
  "aria-label"?: string;
  title?: string;
}) {
  const [asking, setAsking] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!asking) return;
    yes.current?.focus();
    const timer = setTimeout(() => setAsking(false), 8000);
    return () => clearTimeout(timer);
  }, [asking]);
  const back = () => {
    setAsking(false);
    // Wait for the first button to be drawn again before giving it the keyboard.
    requestAnimationFrame(() => opener.current?.focus());
  };
  if (!asking || !ask) {
    return (
      <Button
        ref={opener}
        variant={variant}
        dense={dense}
        aria-label={ariaLabel}
        title={title}
        onClick={ask ? () => setAsking(true) : onSinglePress(onConfirm)}
      >
        {children}
      </Button>
    );
  }
  return (
    <span
      role="group"
      aria-label={confirmLabel}
      className="pop-in inline-flex flex-wrap items-center gap-1.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Escape ends only the question, not the view that it stands in.
        event.preventDefault();
        back();
      }}
    >
      {question && <span className="text-[12px] text-ink-2">{question}</span>}
      {/* On a narrow place the two buttons go under the question together. */}
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Button variant="quiet" dense={dense} onClick={back}>
          Cancel
        </Button>
        <Button
          ref={yes}
          variant={confirmVariant}
          dense={dense}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {confirmLabel}
        </Button>
      </span>
    </span>
  );
}

/**
 * A line symbol on a small square tile: how the directory shows a skill's category and the Loops tab shows a loop
 * and its templates, so that both are drawn alike.
 */
export function SymbolTile({ icon: Icon, size = 36 }: { icon: LucideIcon; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-sunken text-ink-2"
      style={{ width: size, height: size }}
    >
      <Icon size={size * 0.46} />
    </span>
  );
}

/** Text fields, selects and text areas all share this one look. Styled in styles.css. */
export const FIELD = "field";

/** A row in a list of places or conversations: 32px, with the open one on a soft raised pill. */
export const ROW = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors pointer-coarse:h-11";
export const rowTone = (active: boolean) =>
  active ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink";

/** One plain sentence in a panel, shown where a list would be when it has nothing in it. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="panel px-4 py-5 text-[13px] text-ink-2">{children}</p>;
}

/**
 * The way from one page of a long list to the next: which things are shown,
 * out of how many, with Previous and Next. It shows nothing while the whole
 * list fits on one page.
 */
export function Pager({
  page,
  label,
  onPage,
  className = "",
}: {
  /** The page being shown, from pageOf. */
  page: Pick<Page<unknown>, "page" | "pages" | "first" | "last" | "total">;
  /** What the pages are of, for the name read aloud, such as "Well-known services". */
  label: string;
  onPage: (page: number) => void;
  className?: string;
}) {
  if (page.pages <= 1) return null;
  return (
    <nav aria-label={`Pages of ${label}`} className={`flex flex-wrap items-center gap-2 ${className}`}>
      {/* Read aloud when the page changes, so the change is not silent. */}
      <span role="status" className="mr-auto text-[12px] text-ink-2 tabular-nums">
        {page.first === page.last ? page.first : `${page.first} to ${page.last}`} of {page.total}
        <span className="sr-only">
          , page {page.page} of {page.pages}
        </span>
      </span>
      {/* The buttons stay on one line; on a narrow screen the count sits above them. */}
      <span className="flex items-center gap-2">
        <Button
          dense
          icon={<ChevronLeft size={14} aria-hidden />}
          disabled={page.page <= 1}
          onClick={() => onPage(page.page - 1)}
        >
          Previous
        </Button>
        <span aria-hidden className="text-[12px] whitespace-nowrap text-ink-2 tabular-nums">
          Page {page.page} of {page.pages}
        </span>
        <Button dense disabled={page.page >= page.pages} onClick={() => onPage(page.page + 1)}>
          Next
          <ChevronRight size={14} aria-hidden />
        </Button>
      </span>
    </nav>
  );
}

type Option = { id: string; label: string; kind: string };

/**
 * The answers to a question from an agent, in the order they are always shown:
 * the one-time yes first, then the "always" answers, then the refusals last.
 * Only the one-time yes is the main button. "Always" must never look like the default.
 */
export function orderedAnswers<T extends Option>(options: T[]): { option: T; variant: "primary" | "plain" }[] {
  const rank = (kind: string) =>
    kind === "allow_once" ? 0 : kind.startsWith("allow") ? 1 : kind === "reject_once" ? 2 : 3;
  return options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => rank(a.option.kind) - rank(b.option.kind) || a.index - b.index)
    .map(({ option }) => ({ option, variant: option.kind === "allow_once" ? "primary" : "plain" }));
}

/** The title row every top-level page shares: a way back on a phone, a title, one main action. */
export function PageHeader({
  title,
  subtitle,
  onBack,
  action,
  alwaysBack = false,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  action?: ReactNode;
  /** Show the way back on wide screens too, for when there is no sidebar. */
  alwaysBack?: boolean;
}) {
  return (
    <>
      {/* The thin header of the redesign of 16 December 2026: the page's name and its actions in one 48 px bar. */}
      <header className="page-bar flex h-12 shrink-0 items-center gap-2 border-b border-line pr-3 pl-4 md:pl-5">
        <Button
          variant="quiet"
          iconOnly
          className={alwaysBack ? "" : "md:hidden"}
          aria-label={alwaysBack ? "Back" : "Open the sidebar"}
          title={alwaysBack ? "Back" : "Open the sidebar"}
          onClick={onBack}
        >
          {/* On a phone a top-level page has nothing to go back to, only the sidebar to open. */}
          {alwaysBack ? <ArrowLeft size={16} aria-hidden /> : <PanelLeftOpen size={16} aria-hidden />}
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-sans text-[14px] font-semibold tracking-[-0.01em]">{title}</h1>
        {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
      </header>
      {subtitle && <p className="shrink-0 max-w-prose px-4 pt-4 text-[13px] text-pretty text-ink-3 md:px-5">{subtitle}</p>}
    </>
  );
}

const THEMES: { id: ThemeChoice; label: string; icon: ReactNode }[] = [
  { id: "dark", label: "Dark", icon: <Moon size={14} aria-hidden /> },
  { id: "light", label: "Light", icon: <Sun size={14} aria-hidden /> },
  { id: "system", label: "Match my computer", icon: <Monitor size={14} aria-hidden /> },
];

/** The three looks to pick from. The choice is remembered in this browser. */
export function ThemeChoiceControl({ className = "" }: { className?: string }) {
  const choice = useThemeChoice();
  const name = THEMES.find((theme) => theme.id === choice)!.label;
  const row = useRef<HTMLDivElement>(null);
  const pill = useSlidingPill(row, choice);
  return (
    <div className={`flex items-center justify-between gap-2 ${className}`}>
      <span className="min-w-0 truncate text-[12px] text-ink-3">
        Theme: <span className="text-ink-2">{name}</span>
      </span>
      <div ref={row} role="radiogroup" aria-label="Theme" className="relative flex shrink-0 gap-0.5 rounded-lg border border-line p-0.5">
        <span ref={pill} aria-hidden className="slide-pill" />
        {THEMES.map((theme) => (
          <label
            key={theme.id}
            title={theme.label}
            data-chosen={choice === theme.id ? "" : undefined}
            className={`relative flex size-7 cursor-pointer items-center justify-center rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus max-sm:size-9 ${
              choice === theme.id ? "text-ink" : "text-ink-3 hover:bg-hover hover:text-ink"
            }`}
          >
            <input
              type="radio"
              name="theme"
              className="sr-only"
              checked={choice === theme.id}
              onChange={() => setThemeChoice(theme.id)}
              aria-label={theme.label}
            />
            {theme.icon}
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * An on and off switch. It is a button that says whether it is pressed, so a
 * screen reader reads it as a switch with its state.
 */
export function Switch({
  on,
  disabled,
  label,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
        on ? "border-primary bg-primary" : "border-line-mid bg-sunken hover:border-line-strong"
      }`}
    >
      <span
        aria-hidden
        className={`inline-block size-3.5 rounded-full transition-transform motion-reduce:transition-none ${
          on ? "translate-x-[18px] bg-primary-ink" : "translate-x-[3px] bg-ink-3"
        }`}
      />
    </button>
  );
}

