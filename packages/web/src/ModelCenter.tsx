import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  CircleAlert,
  CornerDownRight,
  Gauge,
  Info,
  KeyRound,
  Lock,
  LoaderCircle,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  MODEL_SOURCE_INFO,
  modelKindOfKey,
  modelKindsWords,
  modelKindWords,
  PLAN_WARNINGS,
  twicePlanned,
  type ModelCenterView,
  type ModelSource,
  type ModelSourceKind,
} from "@catervas/core";
import type { ModelSignIn } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { AutomaticSwitches } from "./AutomaticMessages";
import { PlanSignIn } from "./PlanSignIn";
import { PlanWarning } from "./PlanWarning";
import { ClaudeSignInState } from "./ClaudeSignIn";
import { store, useCatervas } from "./store";
import { Button, FIELD, Seal, Switch } from "./ui";

/*
 * The Model center (owner, 12 December 2026), in the workspace's Settings. It keeps any number of keys and
 * subscriptions of each kind, and one order of use of any length: number 1 is the main one, every number after it a
 * fallback. Symbols carry most of the meaning; each explanation sits behind an (i) button. The design is the mockup
 * "Model center in workspace Settings" in the Design System.
 *
 * Since 20 December 2026 (owner) each agent has a Model center of its own. A row of tabs at the top picks the agent,
 * and everything below belongs to that agent alone: its keys, its order and what it does at a limit. Kinds that the
 * agent's program cannot use are named, with the reason, instead of being saved and passed over in silence.
 */

/** The order in which the kinds are shown: API keys first, then subscriptions. */
const KINDS: ModelSourceKind[] = ["anthropic", "openai", "google", "xai", "openrouter", "claude", "chatgpt"];

/** Each kind's mark: the maker's logo on its colour. The Claude subscription is a drawn star in Anthropic's colour. */
const MARKS: Record<ModelSourceKind, { colour: string; ink: string; path: ReactNode }> = {
  anthropic: {
    colour: "#C96442",
    ink: "#fff",
    path: <path fill="currentColor" d="M17.304 3.541h-3.672l6.696 16.918H24Zm-10.608 0L0 20.459h3.744l1.37-3.553h7.005l1.369 3.553h3.744L10.536 3.541Zm-.371 10.223L8.616 7.82l2.291 5.945Z" />,
  },
  openai: {
    colour: "#14161A",
    ink: "#fff",
    path: (
      <path
        fill="currentColor"
        d="M22.282 9.821a6 6 0 0 0-.516-4.91a6.05 6.05 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a6 6 0 0 0-3.998 2.9a6.05 6.05 0 0 0 .743 7.097a5.98 5.98 0 0 0 .51 4.911a6.05 6.05 0 0 0 6.515 2.9A6 6 0 0 0 13.26 24a6.06 6.06 0 0 0 5.772-4.206a6 6 0 0 0 3.997-2.9a6.06 6.06 0 0 0-.747-7.073M13.26 22.43a4.48 4.48 0 0 1-2.876-1.04l.141-.081l4.779-2.758a.8.8 0 0 0 .392-.681v-6.737l2.02 1.168a.07.07 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494M3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085l4.783 2.759a.77.77 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646M2.34 7.896a4.5 4.5 0 0 1 2.366-1.973V11.6a.77.77 0 0 0 .388.677l5.815 3.354l-2.02 1.168a.08.08 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.08.08 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667m2.01-3.023l-.141-.085l-4.774-2.782a.78.78 0 0 0-.785 0L9.409 9.23V6.897a.07.07 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.8.8 0 0 0-.393.681zm1.097-2.365l2.602-1.5l2.607 1.5v2.999l-2.597 1.5l-2.607-1.5Z"
      />
    ),
  },
  google: {
    colour: "#3B6FE0",
    ink: "#fff",
    path: (
      <path
        fill="currentColor"
        d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68q.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58a12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68q-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96q2.19.93 3.81 2.55t2.55 3.81"
      />
    ),
  },
  xai: {
    colour: "#3A3E45",
    ink: "#fff",
    path: <path fill="currentColor" d="M14.234 10.162L22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299l-.929-1.329L3.076 1.56h3.182l5.965 8.532l.929 1.329l7.754 11.09h-3.182z" />,
  },
  // OpenRouter's mark from Simple Icons (CC0).
  openrouter: {
    colour: "#6467F2",
    ink: "#fff",
    path: (
      <path
        fill="currentColor"
        d="M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z"
      />
    ),
  },
  claude: {
    colour: "#C96442",
    ink: "#fff",
    path: (
      <path
        d="M12 1.8v20.4M1.8 12h20.4M4.8 4.8l14.4 14.4M19.2 4.8 4.8 19.2M7.2 2.6l9.6 18.8M16.8 2.6 7.2 21.4M2.6 7.2l18.8 9.6M21.4 7.2 2.6 16.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    ),
  },
  chatgpt: {
    colour: "#14161A",
    ink: "#fff",
    path: null,
  },
};
MARKS.chatgpt.path = MARKS.openai.path;

/** A kind's logo on its colour, in a rounded square. */
export function KindMark({ kind, size = 28, faded = false }: { kind: ModelSourceKind; size?: number; faded?: boolean }) {
  const mark = MARKS[kind];
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center ${faded ? "opacity-60 saturate-[.3]" : ""}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: mark.colour, color: mark.ink }}
    >
      <svg viewBox="0 0 24 24" width={Math.round(size * 0.55)} height={Math.round(size * 0.55)}>
        {mark.path}
      </svg>
    </span>
  );
}

/**
 * A small (i) whose card holds an explanation, a few steps or both. It opens when pointed at, tapped or reached with
 * the keyboard, and Escape closes it.
 */
function Tip({ label, text, steps, side = "start" }: { label: string; text?: string; steps?: string[]; side?: "start" | "end" }) {
  const id = useId();
  const [closed, setClosed] = useState(false);
  return (
    <span className="group/tip relative inline-flex" onMouseLeave={() => setClosed(false)} onBlur={() => setClosed(false)}>
      <button
        type="button"
        aria-label={`About ${label}`}
        aria-describedby={id}
        onKeyDown={(event) => {
          if (event.key === "Escape") setClosed(true);
        }}
        className="inline-flex size-5 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:text-ink"
      >
        <Info size={13} aria-hidden />
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pop invisible absolute top-full z-30 mt-1 w-72 px-3 py-2 text-[12px] leading-relaxed font-normal text-ink-2 opacity-0 transition-opacity max-sm:w-[min(16rem,calc(100vw-4rem))] ${
          side === "end" ? "right-0" : "left-0"
        } ${closed ? "" : "group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100"}`}
      >
        <b className="block font-semibold text-ink">{label}</b>
        {text && <span className="block">{text}</span>}
        {steps && (
          <ol className="mt-1 list-decimal space-y-0.5 pl-4 marker:text-ink-3">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
      </span>
    </span>
  );
}

/** A time of day as the person's computer writes it, such as 14:30. */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function resting(source: ModelSource, now: number): boolean {
  return source.limitedUntil !== null && source.limitedUntil > now;
}

/** A source's state as a symbol with a word: ready, or resting at its limit until a time. */
function SourceState({ source, now, agentId }: { source: ModelSource; now: number; agentId: string }) {
  if (resting(source, now)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-wait-ink" title={source.lastProblem ?? undefined}>
        <Gauge size={14} aria-hidden />
        At limit until {clock(source.limitedUntil!)}
        <button
          type="button"
          onClick={() => void store.tryModelSourceAgain(agentId, source.id)}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-2 hover:bg-hover hover:text-ink"
          aria-label={`Try ${source.label} again now`}
        >
          <RotateCcw size={12} aria-hidden />
          Try now
        </button>
      </span>
    );
  }
  const found = source.capability;
  const tested = found !== undefined;
  const bad = source.keyState !== undefined || (tested && !found.usable);
  const maker = MODEL_SOURCE_INFO[source.kind].maker;
  const words = source.keyState === "refused"
    ? "Not signed in: check the key"
    : source.keyState === "unchecked"
      ? `Not checked with ${maker}`
      : !tested
    ? "Ready"
    : found.usable
      ? "Works: signed in and called a tool"
      : found.results.authentication.status === "failed"
        ? "Not signed in: check the key"
        : found.results.authentication.status === "unsupported"
          ? "No test for this kind yet"
          : "Signed in, but a tool call failed";
  // What to do next, in the maker's terms: the first result that did not pass says why.
  const why = source.keyState === "refused"
    ? `${maker} refused this key. Remove it and add a key that works.`
    : source.keyState === "unchecked"
      ? `Catervas could not check this key with ${maker}. Press Test to try again.`
      : tested && !found.usable ? Object.values(found.results).find((each) => each.status === "failed" || each.status === "unsupported")?.detail : undefined;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 text-[12px] font-medium ${bad ? "text-wait-ink" : "text-run-ink"}`} title={why}>
      {source.keyState ? <CircleAlert size={14} aria-hidden /> : <Check size={14} aria-hidden strokeWidth={2.4} />}
      {words}
      <button
        type="button"
        onClick={() => void store.testModelSource(agentId, source.id)}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-2 hover:bg-hover hover:text-ink"
        aria-label={`Test ${source.label}`}
      >
        <RotateCcw size={12} aria-hidden />
        {tested ? "Test again" : "Test"}
      </button>
    </span>
  );
}

/** The numbered badge of a place in the order: a yellow 1 for the main one, an Ink number for each fallback. */
function PlaceBadge({ at }: { at: number }) {
  return (
    <span
      className={`inline-grid size-[22px] shrink-0 place-items-center rounded-full text-[12px] font-bold ${
        at === 0 ? "bg-brand text-[#14161A]" : "bg-ink text-canvas"
      }`}
      aria-hidden
    >
      {at + 1}
    </span>
  );
}

export function ModelCenterSection({ group }: { group: GroupView }) {
  const { agents, modelCenterAgents } = useCatervas();
  const members = agents.filter((agent) => agent.group?.id === group.id);
  const agent = members.find((each) => each.id === modelCenterAgents[group.id]) ?? members[0] ?? null;
  return (
    <section className="border-b border-line pt-1 pb-6" aria-labelledby={`model-center-${group.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className="inline-flex size-4 items-center justify-center text-ink-3">
          <KeyRound size={15} />
        </span>
        <h3 id={`model-center-${group.id}`} className="text-[13px] font-semibold">
          Model center
        </h3>
        <Tip
          label="Model center"
          text={`Each agent of ${group.name} has its own keys and subscriptions. Choose an agent, then add the keys it thinks with. Other agents do not get them. Catervas includes no AI model: each use is paid to its maker.`}
        />
      </div>
      <div className="mt-3 max-w-sm rounded-lg border border-line md:ml-[26px]">
        <AutomaticSwitches group={group} />
      </div>
      <p className="mt-1 text-xs text-ink-3 md:pl-[26px]">After a reset, only agents that allow continuation can resume. If you disable resets, paused threads will wait for you.</p>
      {members.length === 0 || agent === null ? (
        <p className="mt-3 text-[13px] text-ink-3 md:pl-[26px]">This workspace has no agent yet. Each agent gets its own Model center here.</p>
      ) : (
        <div className="mt-3 space-y-4 md:pl-[26px]">
          <AgentTabs group={group} members={members} chosen={agent.id} />
          <AgentCenter key={agent.id} agent={agent} />
        </div>
      )}
    </section>
  );
}

/** One tab for each agent of the workspace. The arrow keys move between them, as in any row of tabs. */
function AgentTabs({ group, members, chosen }: { group: GroupView; members: AgentView[]; chosen: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  const choose = (at: number) => {
    const next = members[(at + members.length) % members.length]!;
    store.chooseModelCenterAgent(group.id, next.id);
    setTimeout(() => listRef.current?.querySelector<HTMLElement>(`[data-agent="${next.id}"]`)?.focus(), 0);
  };
  return (
    <div ref={listRef} role="tablist" aria-label="Agents" className="flex flex-wrap gap-1.5">
      {members.map((member, at) => {
        const on = member.id === chosen;
        return (
          <button
            key={member.id}
            type="button"
            role="tab"
            id={`model-center-tab-${member.id}`}
            data-agent={member.id}
            aria-selected={on}
            aria-controls={`model-center-panel-${member.id}`}
            tabIndex={on ? 0 : -1}
            onClick={() => store.chooseModelCenterAgent(group.id, member.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") choose(at + 1);
              else if (event.key === "ArrowLeft") choose(at - 1);
              else if (event.key === "Home") choose(0);
              else if (event.key === "End") choose(members.length - 1);
              else return;
              event.preventDefault();
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-full border py-0 pr-3 pl-1 text-[13px] font-medium ${
              on ? "border-ink bg-canvas text-ink shadow-sm" : "border-line-mid bg-sunken text-ink-2 hover:border-ink hover:text-ink"
            }`}
          >
            <Seal agent={member} size={24} />
            {member.name}
          </button>
        );
      })}
    </div>
  );
}

/** One agent's own Model center: what it uses now, its order and its keys. */
function AgentCenter({ agent }: { agent: AgentView }) {
  const view = useCatervas().modelCenters[agent.id];
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  // Read again when the agent starts or stops, because the key it uses is chosen at its start.
  useEffect(() => {
    setFailed(false);
    void store.loadModelCenter(agent.id).then((ok) => setFailed(!ok));
  }, [agent.id, agent.state]);
  // A source resting at its limit comes back by itself; the screen checks the clock each minute.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const pasteRef = useRef<HTMLInputElement>(null);
  const [preset, setPreset] = useState<ModelSourceKind | null>(null);
  return (
    <div role="tabpanel" id={`model-center-panel-${agent.id}`} aria-labelledby={`model-center-tab-${agent.id}`} className="space-y-6">
      {!view ? (
        <p className="text-[13px] text-ink-3">
          {failed ? "Catervas could not read this agent's Model center." : "Reading the Model center…"}
          {failed && (
            <Button dense className="ml-2" onClick={() => void store.loadModelCenter(agent.id).then((ok) => setFailed(!ok))}>
              Try again
            </Button>
          )}
        </p>
      ) : (
        <>
          <InUse view={view} />
          {view.agent.kinds.length > 0 && (
            <>
              <OrderPart agentId={agent.id} view={view} now={now} />
              <SourcesPart
                agentId={agent.id}
                view={view}
                now={now}
                pasteRef={pasteRef}
                preset={preset}
                onPreset={(kind) => {
                  setPreset(kind);
                  pasteRef.current?.focus();
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The order of use: number 1 is the main one, and every number after it is a fallback. Any length. */
function OrderPart({ agentId, view, now }: { agentId: string; view: ModelCenterView; now: number }) {
  const listRef = useRef<HTMLDivElement>(null);
  /** Where keyboard focus goes once the list is drawn again, so that a keyboard user keeps their place. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    const target = listRef.current?.querySelector<HTMLElement>(focusNext.current);
    focusNext.current = null;
    target?.focus();
  });
  const byId = new Map(view.sources.map((source) => [source.id, source]));
  const order = view.order.filter((id) => byId.has(id));
  const unused = view.sources.filter((source) => !order.includes(source.id));
  const move = (from: number, to: number) => {
    const next = [...order];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id!);
    // Focus follows the key it moved, on the same button where that is still there.
    focusNext.current = `[data-source="${id}"] [data-act="${to < from ? (to === 0 ? "down" : "up") : to === next.length - 1 ? "up" : "down"}"]`;
    void store.setModelOrder(agentId, next);
  };
  return (
    <div className="space-y-2" ref={listRef}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-semibold">Order</h4>
        <span className="text-[12px] text-ink-3">{order.length === 0 ? "empty" : order.length === 1 ? "main only" : `main + ${order.length - 1} fallback${order.length === 2 ? "" : "s"}`}</span>
        <Tip
          label="Order"
          steps={[
            `${view.agent.name} uses number 1, the main one, first.`,
            "When it reaches a limit, it moves to number 2, then 3, and so on.",
            "Move a key with the arrows. Take it out with the minus. It stays saved below.",
          ]}
        />
        <span className="flex-1" />
        <AtLimitSwitch agentId={agentId} view={view} />
        <span className="inline-flex items-center gap-1.5">
          <span className="text-[12px] text-ink-2">Continue after a limit</span>
          <Switch label="Continue after a limit" on={view.continueAfterLimit} onChange={(on) => void store.setContinueAfterLimit(agentId, on)} />
          <Tip label="Continue after a limit" side="end" steps={[
            "When a conversation pauses at a model limit, Catervas continues it once a suitable key is ready.",
            "If you switch this off, paused conversations wait for your next message.",
          ]} />
        </span>
      </div>
      {order.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-line-mid bg-sunken px-3 py-3 text-[13px] text-ink-3">
          <CornerDownRight size={15} aria-hidden />
          {view.sources.length === 0 ? "Add a key or subscription below. The first one becomes the main one." : "Add a saved key to the order below."}
        </div>
      ) : (
        <>
        {view.atLimit === "stop" && order.length > 1 && (
          <p className="flex items-center gap-1.5 text-[12px] text-fail-ink">
            <Square size={11} aria-hidden />
            Stops after number 1. The fallbacks wait.
          </p>
        )}
        {view.atLimit === "fallback" && twicePlanned(view).map((kind) => <PlanWarning key={kind} warning={PLAN_WARNINGS.secondPlan[kind]} />)}
        <ol className="overflow-hidden rounded-xl border border-line" aria-label="Order of use">
          {order.map((id, at) => {
            const source = byId.get(id)!;
            const stopsHere = view.atLimit === "stop" && at > 0;
            return (
              <li key={id} data-source={id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-canvas px-3 py-2.5 last:border-b-0 ${stopsHere ? "opacity-50" : ""}`}>
                <PlaceBadge at={at} />
                <KindMark kind={source.kind} size={26} />
                <span className="min-w-0 flex-1 basis-32">
                  <span className="block text-[13px] font-medium break-words">{source.label}</span>
                  <span className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
                    {at === 0 ? "Main" : `Fallback ${at}`}
                    {source.end && <span className="font-mono">•••• {source.end}</span>}
                  </span>
                </span>
                <SourceState source={source} now={now} agentId={agentId} />
                <span className="ml-auto flex items-center">
                  {at > 1 && (
                    <Button variant="quiet" iconOnly dense data-act="main" aria-label={`Make ${source.label} the main one`} title="Make main" onClick={() => move(at, 0)}>
                      <ArrowUpToLine size={14} aria-hidden />
                    </Button>
                  )}
                  <Button variant="quiet" iconOnly dense data-act="up" aria-label={`Move ${source.label} up`} title="Move up" disabled={at === 0} onClick={() => move(at, at - 1)}>
                    <ArrowUp size={14} aria-hidden />
                  </Button>
                  <Button variant="quiet" iconOnly dense data-act="down" aria-label={`Move ${source.label} down`} title="Move down" disabled={at === order.length - 1} onClick={() => move(at, at + 1)}>
                    <ArrowDown size={14} aria-hidden />
                  </Button>
                  <Button
                    variant="quiet"
                    iconOnly
                    dense
                    aria-label={`Take ${source.label} out of the order`}
                    title="Take out of the order"
                    data-act="out"
                    onClick={() => {
                      const rest = order.filter((each) => each !== id);
                      // Focus goes to the same button of the row that takes this one's place, or to the chip of this key below.
                      const after = rest[at] ?? rest[at - 1];
                      focusNext.current = after ? `[data-source="${after}"] [data-act="out"]` : `[data-chip="${id}"]`;
                      void store.setModelOrder(agentId, rest);
                    }}
                  >
                    <Minus size={14} aria-hidden />
                  </Button>
                </span>
              </li>
            );
          })}
        </ol>
        </>
      )}
      {unused.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-ink-3">Not in the order:</span>
          {unused.map((source) => (
            <button
              key={source.id}
              type="button"
              data-chip={source.id}
              onClick={() => {
                focusNext.current = `[data-source="${source.id}"] [data-act="out"]`;
                void store.setModelOrder(agentId, [...order, source.id]);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line-mid bg-canvas py-0 pr-2.5 pl-1 text-[12px] font-medium hover:border-ink"
              aria-label={`Add ${source.label} to the end of the order`}
            >
              <KindMark kind={source.kind} size={20} />
              {source.label}
              <Plus size={12} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What happens at a limit: move to the next in the order, or stop. */
function AtLimitSwitch({ agentId, view }: { agentId: string; view: ModelCenterView }) {
  const choices = [
    { value: "fallback" as const, label: "Next in order", icon: <CornerDownRight size={14} aria-hidden /> },
    { value: "stop" as const, label: "Stop", icon: <Square size={12} aria-hidden /> },
  ];
  return (
    <span className="flex items-center gap-1.5">
      <Gauge size={14} aria-hidden className="text-ink-3" />
      <span className="text-[12px] text-ink-2">At a limit</span>
      <span role="radiogroup" aria-label="At a limit" className="flex gap-0.5 rounded-lg bg-active p-0.5">
        {choices.map((choice) => {
          const on = view.atLimit === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => void store.setModelAtLimit(agentId, choice.value)}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium ${
                on ? `bg-canvas shadow-sm ${choice.value === "stop" ? "text-fail-ink" : "text-ink"}` : "text-ink-3 hover:text-ink"
              }`}
            >
              {choice.icon}
              {choice.label}
            </button>
          );
        })}
      </span>
      <Tip
        label="At a limit"
        side="end"
        steps={[
          `Next in order: ${view.agent.name} moves to the next key and sends your message again.`,
          `Stop: ${view.agent.name} pauses instead of trying another key.`,
        ]}
      />
    </span>
  );
}

/** The paste box and each kind's saved keys and subscriptions. */
function SourcesPart({
  agentId,
  view,
  now,
  pasteRef,
  preset,
  onPreset,
}: {
  agentId: string;
  view: ModelCenterView;
  now: number;
  pasteRef: React.RefObject<HTMLInputElement | null>;
  preset: ModelSourceKind | null;
  onPreset: (kind: ModelSourceKind | null) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-semibold">Keys and subscriptions</h4>
        <span className="text-[12px] text-ink-3">{view.sources.length} saved</span>
        <Tip
          label="Keys and subscriptions"
          steps={[
            `Copy a key that ${view.agent.program} can use: ${keyMakers(view)}.`,
            "Paste it in the box. Catervas finds its maker by itself.",
            `Add as many as you like. Each new one joins the end of ${view.agent.name}'s order. Other agents do not get it.`,
          ]}
        />
        <span className="flex-1" />
        <span className="inline-flex items-center gap-1 text-[12px] text-ink-3">
          <Lock size={12} aria-hidden />
          Kept on this computer
        </span>
      </div>
      <PasteBox agentId={agentId} view={view} inputRef={pasteRef} preset={preset} onPreset={onPreset} />
      {view.signingIn && <PlanUnderWay agentId={agentId} signingIn={view.signingIn} />}
      {view.agent.claudeSignIn && <ClaudeSignInPart agentId={agentId} />}
      <div className="grid gap-3 sm:grid-cols-2">
        {KINDS.filter((kind) => view.agent.kinds.includes(kind)).map((kind) => (
          <KindCard
            key={kind}
            kind={kind}
            agentId={agentId}
            view={view}
            now={now}
            onAdd={() => {
              if (kind === "chatgpt") void store.addChatGptPlan(agentId);
              else if (kind === "claude" && view.agent.claudeSignIn) void store.signInClaude(agentId);
              else onPreset(kind);
            }}
          />
        ))}
      </div>
      <CannotUse view={view} />
    </div>
  );
}

/** One box for every key: Catervas reads its start, shows the maker, and saves it in the maker's place. */
export function PasteBox({
  agentId,
  view,
  inputRef,
  preset,
  onPreset,
}: {
  agentId: string;
  view: ModelCenterView;
  inputRef: React.RefObject<HTMLInputElement | null>;
  preset: ModelSourceKind | null;
  onPreset: (kind: ModelSourceKind | null) => void;
}) {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const found = key.trim().length > 3 ? modelKindOfKey(key) : null;
  const unknown = key.trim().length > 6 && found === null;
  const mismatch = preset !== null && found !== null && found !== preset;
  const unusable = found !== null && !view.agent.kinds.includes(found);
  // The box still takes a Claude token, and says the risk before the person saves it (owner, 25 December 2026).
  const token = !unusable && (preset === "claude" || found === "claude");
  const problemId = useId();
  const save = async () => {
    if (!found || unusable || saving) return;
    setSaving(true);
    const refused = await store.addModelKey(agentId, key.trim(), preset ?? undefined);
    setSaving(false);
    if (refused) setProblem(refused);
    else {
      setKey("");
      setProblem(null);
      onPreset(null);
    }
  };
  const shown = problem ?? (unknown ? `Catervas does not know this kind of key. ${view.agent.program} can use ${keyMakers(view)}.` : mismatch ? `This is ${MODEL_SOURCE_INFO[found].name}, not ${MODEL_SOURCE_INFO[preset].name}.` : unusable ? `${view.agent.program} cannot use ${modelKindWords(found)}. It can use ${keyMakers(view)}.` : null);
  return (
    <div className="space-y-1.5">
      <div aria-live="polite">
        {token && (
          <PlanWarning warning={view.agent.claudeSignIn ? PLAN_WARNINGS.claudeToken : PLAN_WARNINGS.claudeTokenOnly}>
            {view.agent.claudeSignIn && !view.sources.some((source) => source.signIn) && (
              <Button
                dense
                className="mt-1.5"
                onClick={() => {
                  setKey("");
                  setProblem(null);
                  onPreset(null);
                  void store.signInClaude(agentId);
                }}
              >
                Sign in to Claude
              </Button>
            )}
          </PlanWarning>
        )}
      </div>
      <form
        className={`flex h-11 items-center gap-2 rounded-xl border bg-input pr-1.5 pl-3 transition-colors focus-within:border-focus ${
          shown ? "border-fail" : found ? "border-ink" : "border-line-mid"
        }`}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <span className="inline-grid w-6 place-items-center text-ink-3">{found ? <KindMark kind={found} size={22} /> : <KeyRound size={16} aria-hidden />}</span>
        <label className="sr-only" htmlFor={`${problemId}-key`}>
          Paste any key
        </label>
        <input
          id={`${problemId}-key`}
          ref={inputRef}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          aria-invalid={shown !== null}
          aria-describedby={shown ? problemId : undefined}
          placeholder={preset ? `Paste ${MODEL_SOURCE_INFO[preset].subscription ? "a token from claude setup-token" : `${MODEL_SOURCE_INFO[preset].name === "OpenAI" || MODEL_SOURCE_INFO[preset].name === "xAI" ? "an" : "a"} ${MODEL_SOURCE_INFO[preset].name} key`}` : "Paste any key"}
          onChange={(event) => {
            setKey(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setKey("");
              setProblem(null);
              onPreset(null);
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-3 focus-visible:outline-none"
        />
        {found && !mismatch && !unusable && (
          <span className="hidden items-center gap-1 text-[13px] font-semibold whitespace-nowrap sm:inline-flex">
            <CornerDownRight size={13} aria-hidden className="text-ink-3" />
            {MODEL_SOURCE_INFO[found].name}
          </span>
        )}
        <Button type="submit" variant="primary" dense disabled={!found || mismatch || unusable || saving} aria-busy={saving}>
          Save
        </Button>
      </form>
      {shown && (
        <p id={problemId} role="alert" className="flex items-start gap-1.5 text-[12px] text-fail-ink">
          <CircleAlert size={13} aria-hidden className="mt-0.5 shrink-0" />
          {shown}
        </p>
      )}
    </div>
  );
}

/** A sign-in to a ChatGPT plan while it waits for the person. */
function PlanUnderWay({ agentId, signingIn }: { agentId: string; signingIn: ModelSignIn }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-sunken px-3 py-2.5 text-[13px]">
      <KindMark kind="chatgpt" size={24} />
      <div className="min-w-0 flex-1">
        <PlanSignIn
          agentId={agentId}
          name="ChatGPT"
          signingIn={signingIn}
          {...(signingIn.kind === "chatgpt" && { onUseCode: () => void store.stopPlanSignIn(agentId).then(() => store.addChatGptPlan(agentId, "code")) })}
        />
        {signingIn.kind && (
          <Button variant="quiet" dense className="mt-2 -ml-2" onClick={() => void store.stopPlanSignIn(agentId)}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

/** The agent's own sign-in to Claude while it waits, or what went wrong with it. */
function ClaudeSignInPart({ agentId }: { agentId: string }) {
  const claude = useCatervas().claudeConnectors[agentId];
  if (!claude?.signingIn && (!claude?.problem || claude.account !== null)) return null;
  return (
    <div className="rounded-xl border border-line bg-sunken px-3 py-2.5">
      <ClaudeSignInState agentId={agentId} />
    </div>
  );
}

/** One kind's place: its saved keys or subscriptions, any number, and a button that adds one more. */
function KindCard({ kind, agentId, view, now, onAdd }: { kind: ModelSourceKind; agentId: string; view: ModelCenterView; now: number; onAdd: () => void }) {
  const info = MODEL_SOURCE_INFO[kind];
  const sources = view.sources.filter((source) => source.kind === kind);
  // An agent on this computer signs in to one Claude account itself, and no screen asks it for a token.
  const signsIn = kind === "claude" && view.agent.claudeSignIn === true;
  const claude = useCatervas().claudeConnectors[agentId];
  const busy = (kind === "chatgpt" && view.signingIn !== null) || (signsIn && claude?.signingIn != null);
  const full = signsIn && sources.some((source) => source.signIn);
  // A second ChatGPT plan is added only after the person read its risk.
  const [asking, setAsking] = useState(false);
  return (
    <div className={`flex flex-col gap-2 rounded-xl border p-3 ${sources.length === 0 ? "border-dashed border-line-mid bg-sunken" : "border-line bg-canvas"}`}>
      <div className="flex items-center gap-2.5">
        <KindMark kind={kind} faded={sources.length === 0} />
        <span className={`text-[13.5px] font-semibold ${sources.length === 0 ? "text-ink-2" : ""}`}>{info.name}</span>
        {sources.length > 0 && <span className="rounded-full bg-active px-1.5 text-[11px] font-semibold text-ink-2">{sources.length}</span>}
        <span className="flex-1" />
        {!full && <Button dense variant="quiet" icon={busy ? <LoaderCircle size={13} aria-hidden className="animate-spin" /> : <Plus size={14} aria-hidden />} onClick={() => (kind === "chatgpt" && sources.length > 0 ? setAsking(true) : onAdd())} disabled={busy || asking} aria-label={`Add ${info.subscription ? "a" : "a key for"} ${info.name}`}>
          {signsIn ? "Sign in" : "Add"}
        </Button>}
        <Tip label={info.name} side="end" steps={signsIn ? CLAUDE_SIGN_IN_STEPS : kindSteps(kind)} />
      </div>
      {asking && (
        <AddPlanAsk
          onContinue={() => {
            setAsking(false);
            onAdd();
          }}
          onCancel={() => setAsking(false)}
        />
      )}
      {kind === "claude" && sources.some((source) => !source.signIn) && <PlanWarning warning={signsIn ? PLAN_WARNINGS.claudeToken : PLAN_WARNINGS.claudeTokenOnly} />}
      {sources.length > 0 && (
        <ul className="divide-y divide-line">
          {sources.map((source) => (
            <SourceRow key={source.id} source={source} agentId={agentId} view={view} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** What a person reads before one more ChatGPT plan is added to an agent that has one. */
export function AddPlanAsk({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  return (
    <div
      className="space-y-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
      }}
    >
      <PlanWarning warning={PLAN_WARNINGS.secondPlan.chatgpt} />
      <div className="flex justify-end gap-1.5">
        <Button dense variant="quiet" autoFocus onClick={onCancel}>
          Cancel
        </Button>
        <Button dense onClick={onContinue}>
          Continue
        </Button>
      </div>
    </div>
  );
}

const CLAUDE_SIGN_IN_STEPS = [
  "Click Sign in, then sign in on Anthropic's page. You do not need an API key or a token.",
  "Claude Code keeps the sign-in on this computer. Catervas does not read it.",
  "Each sign-in belongs to this agent only. For another agent, sign in again on its tab.",
];

function kindSteps(kind: ModelSourceKind): string[] {
  switch (kind) {
    case "anthropic":
      return ["Make an API key at platform.claude.com.", "Paste it here. It starts with sk-ant-."];
    case "openai":
      return ["Make an API key at platform.openai.com.", "Paste it here. It starts with sk-."];
    case "google":
      return ["Make an API key at aistudio.google.com.", "Paste it here. It starts with AIza or AQ."];
    case "xai":
      return ["Make an API key at console.x.ai.", "Paste it here. It starts with xai-."];
    case "openrouter":
      return ["Make a key at openrouter.ai/keys.", "Paste it here. It starts with sk-or-."];
    case "claude":
      return ["Run claude setup-token in a terminal, and sign in.", "Paste the token it prints. It starts with sk-ant-oat."];
    case "chatgpt":
      return [
        "Click Add. Your browser opens, and you approve on the OpenAI page. You do not need an API key.",
        "If a code appears, enter it only on the OpenAI page.",
        "Each sign-in belongs to this agent only. For another agent, sign in again on its tab.",
      ];
  }
}

/** One saved key or subscription: its name, the end of the key, its place in the order and its state. */
function SourceRow({ source, agentId, view, now }: { source: ModelSource; agentId: string; view: ModelCenterView; now: number }) {
  const at = view.order.indexOf(source.id);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [name, setName] = useState(source.label);
  const pencil = useRef<HTMLButtonElement>(null);
  const bin = useRef<HTMLButtonElement>(null);
  const back = (to: React.RefObject<HTMLButtonElement | null>) => setTimeout(() => to.current?.focus(), 0);
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-[13px]">
      {at === -1 ? (
        <span className="inline-grid size-[22px] place-items-center rounded-full border border-dashed border-line-strong text-[11px] text-ink-3" title="Not in the order" aria-label="Not in the order">
          –
        </span>
      ) : (
        <span title={at === 0 ? "Main" : `Fallback ${at}`}>
          <PlaceBadge at={at} />
        </span>
      )}
      {renaming ? (
        <form
          className="flex min-w-0 flex-1 gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim())
              void store.renameModelSource(agentId, source.id, name.trim()).then(() => {
                setRenaming(false);
                back(pencil);
              });
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={60}
            aria-label="Name"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setRenaming(false);
                setName(source.label);
                back(pencil);
              }
            }}
            className={`${FIELD} h-7 min-w-0 flex-1`}
          />
          <Button type="submit" dense variant="primary">
            Save
          </Button>
        </form>
      ) : (
        <span className="min-w-0 flex-1 basis-28">
          <span className="block font-medium break-words">{source.label}</span>
          <span className="flex items-center gap-1 text-[12px] text-ink-3">
            {source.kind === "chatgpt" || source.signIn ? <UserRound size={12} aria-hidden /> : <Lock size={12} aria-hidden />}
            {source.end ? <span className="font-mono">•••• {source.end}</span> : source.kind === "chatgpt" || source.signIn ? "Signed in" : "Saved"}
          </span>
        </span>
      )}
      {!renaming && !removing && <SourceState source={source} now={now} agentId={agentId} />}
      {!renaming && !removing && (
        <span className="flex items-center">
          <Button ref={pencil} variant="quiet" iconOnly dense aria-label={`Rename ${source.label}`} title="Rename" onClick={() => setRenaming(true)}>
            <Pencil size={13} aria-hidden />
          </Button>
          <Button ref={bin} variant="quiet" iconOnly dense aria-label={`Remove ${source.label}`} title="Remove" onClick={() => setRemoving(true)}>
            <Trash2 size={13} aria-hidden />
          </Button>
        </span>
      )}
      {removing && (
        <span
          className="flex basis-full items-center justify-end gap-1.5 text-[12px] text-ink-2"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setRemoving(false);
              back(bin);
            }
          }}
        >
          <Trash2 size={13} aria-hidden className="text-fail-ink" />
          {source.signIn ? "Remove? This agent signs out of Claude." : "Remove? Catervas forgets it."}
          <Button dense variant="danger" autoFocus onClick={() => void store.removeModelSource(agentId, source.id)}>
            Remove
          </Button>
          <Button
            dense
            variant="quiet"
            iconOnly
            aria-label="Keep it"
            title="Keep it"
            onClick={() => {
              setRemoving(false);
              back(bin);
            }}
          >
            <X size={13} aria-hidden />
          </Button>
        </span>
      )}
    </li>
  );
}

/** The kinds this agent's program can use, as a person lists them. */
function keyMakers(view: ModelCenterView): string {
  return modelKindsWords(view.agent.kinds);
}

/** The agent's program, what it can use, and the key it uses now or why it uses none. */
function InUse({ view }: { view: ModelCenterView }) {
  const source = view.agent.sourceId ? view.sources.find((each) => each.id === view.agent.sourceId) : undefined;
  if (view.agent.kinds.length === 0) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-dashed border-line-mid bg-sunken px-3 py-3 text-[13px] text-ink-2">
        <Info size={15} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
        {view.agent.retired
          ? view.agent.why
          : `${view.agent.name} runs on ${view.agent.program}, which cannot use the Model center yet. It keeps its model in a setup of its own.`}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <span className="text-ink-2">
        {view.agent.name} runs on {view.agent.program}, which can use {keyMakers(view)}.
      </span>
      <span className={`inline-flex min-h-8 items-center gap-2 rounded-full border px-2.5 text-[12px] ${view.agent.why && source ? "border-wait" : "border-line"}`}>
        <CornerDownRight size={12} aria-hidden className="text-ink-3" />
        {source ? (
          <>
            <KindMark kind={source.kind} size={18} />
            Uses {source.label}
            {view.agent.why && <Tip label={view.agent.name} text={view.agent.why} side="end" />}
          </>
        ) : (
          <span className="text-ink-3">{view.agent.why ?? "No key"}</span>
        )}
      </span>
    </div>
  );
}

/** The kinds that only another agent program can use, each with its mark, so that nobody adds one and wonders why it is passed over. */
function CannotUse({ view }: { view: ModelCenterView }) {
  const others = KINDS.filter((kind) => view.agent.otherKinds?.includes(kind));
  if (others.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
      <span>{view.agent.program} cannot use:</span>
      {others.map((kind) => (
        <span key={kind} className="inline-flex items-center gap-1">
          <KindMark kind={kind} size={16} faded />
          {MODEL_SOURCE_INFO[kind].name}
        </span>
      ))}
    </p>
  );
}
