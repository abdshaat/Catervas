import { ConnectorsSymbol, SkillsSymbol } from "./placeSymbols";
import { BookOpen, Bot, Box, Check, ChevronDown, Circle, Download, FileText, Globe, LoaderCircle, Paperclip, Pencil, Sparkles, SquareTerminal, X } from "lucide-react";
import { otherAgentsOf, pointsOf, workSteps } from "./betweenAgentsLogic";
import { HandedLine, MissedPoints, WorkSteps } from "./BetweenAgents";
import { attachmentKind, attachmentSize, type ConversationOutput, type ConversationOverview, type StoredEvent } from "@catervas/core";
import type { AgentView, GroupView, SessionView, WorkspaceThread } from "@catervas/daemon";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { ChatItem } from "./chatLogic";
import { mergedOverview, replyCheckpoints, type CheckpointStep, type Step } from "./chatSteps";
import { Checkpoints, type Checkpoint } from "./Checkpoints";
import { FileCard, FileChanges } from "./FileChanges";
import { LOGOS } from "./logos";
import { goneWords, itemCardLook, KIND_WORD, leftCatervas, useItemNow } from "./ChangedItemCard";
import { ServiceLogo } from "./Catalog";
import { SkillCard } from "./SkillCard";
import { ChangesRows } from "./PullRequestChanges";
import { store, useCatervas } from "./store";
import { SubagentRows } from "./SubagentThread";
import type { Subagent } from "./subagents";
import { DetailPill, OtherPullRequests, RequestRow, SettleButton } from "./Threads";
import { canSettle, REASON_WORDS, type conversationPulls } from "./threadsLogic";
import { Button, SymbolTile } from "./ui";
import { guidesOf } from "./workspaceItems";
import { clampPanelWidth, KEY_STEP, PANEL_DEFAULT, PANEL_MIN, rememberedPanelWidth, roomForPanel, savePanelWidth } from "./chatPanelWidth";

/** At this width and wider the panel sits beside the chat (`xl` in Chat.tsx); narrower, it covers the chat. */
const BESIDE_CHAT = "(min-width: 1280px)";

function besideChat(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(BESIDE_CHAT).matches;
}

interface PanelSize {
  box: React.RefObject<HTMLElement | null>;
  /** The width shown: the chosen width, kept inside the room there is. */
  width: number;
  /** The widest the panel may be now. */
  room: number;
  /** Take a new width while the edge moves; `keep` also remembers it in the browser. */
  set: (width: number, keep: boolean) => void;
}

/**
 * The width of the panel, which the person changes by dragging its left edge (owner, 19 December 2026). The width
 * lives here and not in the chat, so that a drag draws only the panel again. The room is measured on the chat's
 * whole area, beside the panel, whenever that area or the window changes size, so that the chat keeps its least
 * width and a smaller window narrows the panel by itself.
 */
function usePanelWidth(): PanelSize {
  const box = useRef<HTMLElement>(null);
  const [chosen, setChosen] = useState(rememberedPanelWidth);
  const [room, setRoom] = useState(() => roomForPanel(typeof window === "undefined" ? 1440 : window.innerWidth, besideChat()));
  useLayoutEffect(() => {
    // The panel sits in a wrapper inside the chat's area (Chat.tsx); that area keeps its width while the panel changes.
    const area = box.current?.parentElement?.parentElement;
    if (!area) return;
    const measure = () => setRoom(roomForPanel(area.getBoundingClientRect().width, besideChat()));
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(area);
    window.addEventListener("resize", measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  const width = clampPanelWidth(chosen, room);
  return {
    box,
    width,
    room,
    set: (next, keep) => {
      const kept = clampPanelWidth(next, room);
      setChosen(kept);
      if (keep) savePanelWidth(kept);
    },
  };
}

/**
 * The left edge of the panel, which changes its width: drag it, or reach it with Tab and press the arrow keys
 * (Shift moves further, Home and End go to the narrowest and the widest). A double press gives back the first width.
 */
function ResizeEdge({ size }: { size: PanelSize }) {
  const [dragging, setDragging] = useState(false);
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const from = event.clientX;
    const was = size.width;
    let last = was;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    setDragging(true);
    // The whole page shows the resize pointer and selects no text while the edge moves.
    document.body.classList.add("resizing-panel");
    const moved = (move: PointerEvent) => {
      // The edge is on the left, so moving it to the left widens the panel.
      last = was + (from - move.clientX);
      size.set(last, false);
    };
    const done = () => {
      target.removeEventListener("pointermove", moved);
      target.removeEventListener("pointerup", done);
      target.removeEventListener("pointercancel", done);
      document.body.classList.remove("resizing-panel");
      setDragging(false);
      size.set(last, true);
    };
    target.addEventListener("pointermove", moved);
    target.addEventListener("pointerup", done);
    target.addEventListener("pointercancel", done);
  };
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const next =
      event.key === "ArrowLeft" ? size.width + step
      : event.key === "ArrowRight" ? size.width - step
      : event.key === "Home" ? PANEL_MIN
      : event.key === "End" ? size.room
      : null;
    if (next === null) return;
    event.preventDefault();
    size.set(next, true);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the progress panel"
      aria-valuemin={PANEL_MIN}
      aria-valuemax={size.room}
      aria-valuenow={size.width}
      tabIndex={0}
      title="Drag to change the width. Double-click to go back to the first width."
      onPointerDown={start}
      onKeyDown={keys}
      onDoubleClick={() => size.set(PANEL_DEFAULT, true)}
      className="group/edge absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none max-md:hidden"
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors duration-150 ${
          dragging ? "bg-focus" : "bg-transparent group-hover/edge:bg-line-mid group-focus-visible/edge:bg-focus"
        }`}
      />
    </div>
  );
}

/** How many of the latest steps show before the earlier ones fold away. */
const STEPS_SHOWN = 3;

/**
 * Whether the panel has anything to show for a conversation: a step, something made, or something used. An empty
 * conversation keeps the whole width for its welcome.
 */
export function panelHasContent(items: ChatItem[], overview: ConversationOverview): boolean {
  return (
    items.some((item) => item.kind === "tool" || item.kind === "plan") ||
    overview.outputs.length > 0 ||
    overview.uploads.length > 0
  );
}

/** The overview without the guides of the Context center, which older conversations still name among what they made. */
export function withoutGuides(overview: ConversationOverview, groups: GroupView[]): ConversationOverview {
  const guides = new Set(groups.flatMap((group) => guidesOf(group).map((guide) => guide.id)));
  const outputs = overview.outputs.filter((output) => output.kind !== "item" || !guides.has(output.itemId));
  return outputs.length === overview.outputs.length ? overview : { ...overview, outputs };
}

/**
 * What a conversation made and used, worked out by Catervas over all of it and brought up to date with the turns
 * held. It is fetched again when the conversation changes and whenever a reply ends.
 */
export function useConversationOverview(agentId: string, sessionId: string | null, busy: boolean, events: StoredEvent[]): ConversationOverview {
  const [fetched, setFetched] = useState<{ sessionId: string; overview: ConversationOverview | null } | null>(null);
  useEffect(() => {
    if (sessionId === null || busy) return;
    let current = true;
    void store.conversationOverview(agentId, sessionId).then((overview) => {
      if (current) setFetched({ sessionId, overview });
    });
    return () => {
      current = false;
    };
  }, [agentId, sessionId, busy]);
  const { groups } = useCatervas();
  return useMemo(
    () => withoutGuides(mergedOverview(fetched?.sessionId === sessionId ? fetched.overview : null, events, sessionId ?? ""), groups),
    [fetched, events, sessionId, groups],
  );
}

/**
 * The panel beside the chat (owner, 26 November 2026): the steps of the agent's latest reply, everything the
 * conversation made or changed with a way to open each, and what the agent used.
 */
export function ChatPanel({
  agent,
  items,
  events,
  sessionId,
  overview,
  subagents = [],
  thread = null,
  pulls = [],
  branch,
  openChanges = null,
  onOpenChanges,
  openSubagent = null,
  onOpenSubagent,
  onClose,
}: {
  agent: AgentView;
  items: ChatItem[];
  events: StoredEvent[];
  sessionId: string;
  overview: ConversationOverview;
  /** The subagents the conversation's agent started, listed at the top (owner, 15 December 2026). */
  subagents?: Subagent[];
  /**
   * The conversation's thread, with the person's requests and whether it is settled (threads, owner, 19 December
   * 2026), or null while it is not known, as for an agent in no workspace.
   */
  thread?: WorkspaceThread | null;
  /** The pull requests of the conversation, and the branch it pushed that has none yet. */
  pulls?: ReturnType<typeof conversationPulls>;
  branch?: SessionView["branch"];
  /** The address of the pull request whose changes are open beside the chat. */
  openChanges?: string | null;
  onOpenChanges?: (url: string) => void;
  /** The one whose thread is open beside the chat. */
  openSubagent?: string | null;
  onOpenSubagent?: (id: string) => void;
  onClose: () => void;
}) {
  // The agent's own to-do list, when it keeps one; the steps it took are on the checkpoints card below.
  const plan = [...items].reverse().find((item) => item.kind === "plan");
  const todo: Step[] =
    plan?.kind === "plan"
      ? plan.steps.map((step, at) => ({ key: at, words: step.text, detail: step.text, state: step.status === "done" ? "done" : step.status === "in_progress" ? "running" : "waiting" }))
      : [];
  const reply = useMemo(() => replyCheckpoints(events, sessionId, agent.workspacePath), [events, sessionId, agent.workspacePath]);
  // The person's last message as a list, and how many requests the agent recorded since it.
  const asked = [...items].reverse().find((item) => item.kind === "user" && !item.automatic && !item.fromCatervas);
  const points = asked?.kind === "user" && !reply.running && thread ? pointsOf(asked.text) : [];
  const askedAt = points.length > 0 ? (events.find((stored) => stored.seq === asked!.key)?.ts ?? 0) : 0;
  const recorded = points.length > 0 ? thread!.requests.filter((request) => request.createdAt >= askedAt).length : 0;
  const work = thread && workSteps(thread, branch ? { ...overview.work, branch: true } : overview.work);
  const { agents } = useCatervas();
  const connectors = overview.connectors;
  const web = [
    overview.searches > 0 && `${overview.searches} ${overview.searches === 1 ? "search" : "searches"}`,
    overview.pagesRead > 0 && `${overview.pagesRead} ${overview.pagesRead === 1 ? "page" : "pages"}`,
  ].filter(Boolean).join(", ");
  const used = overview.uploads.length > 0 || connectors.length > 0 || web !== "" || overview.skills.length > 0;
  /** The skill of the conversation whose card is open. */
  const [skill, setSkill] = useState<string | null>(null);
  const size = usePanelWidth();
  return (
    <aside
      ref={size.box}
      aria-label="Progress of this conversation"
      style={{ width: size.width }}
      className="relative flex h-full max-w-[100vw] shrink-0 flex-col border-l border-line bg-surface text-[13px]"
    >
      <ResizeEdge size={size} />
      {/* What the conversation made and used scrolls; the checkpoints card stays at the bottom, in sight. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3">
      <div className="flex items-center gap-1 pb-1">
        <h2 className="flex-1 text-[14px] font-semibold text-ink">Progress</h2>
        <Button dense iconOnly variant="quiet" aria-label="Close the panel" title="Close the panel" icon={<X size={15} aria-hidden />} onClick={onClose} />
      </div>
      {thread && (
        <Section title={`Requests · ${thread.requests.length}`}>
          {thread.requests.length > 0 ? (
            <ul aria-label="Requests" className="space-y-1">
              {thread.requests.map((request) => (
                <RequestRow key={request.id} request={request} />
              ))}
            </ul>
          ) : thread.state.settled || !thread.state.detail ? (
            // An idle thread with no request already says so in its sentence below.
            <p className="text-ink-3">No request yet.</p>
          ) : null}
          <OtherPullRequests thread={thread} />
          {recorded < points.length && <MissedPoints points={points} recorded={recorded} />}
          {!thread.state.settled && (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className={`font-medium ${thread.state.reason === "needs-you" ? "text-wait-ink" : "text-ink-2"}`}>{REASON_WORDS[thread.state.reason]}</span>
              {thread.state.detail && <DetailPill detail={thread.state.detail} needsYou={thread.state.reason === "needs-you"} />}
              {canSettle(thread.state) && <SettleButton thread={thread} />}
            </p>
          )}
        </Section>
      )}
      {work && (
        <Section title="Steps of the code work">
          <WorkSteps steps={work} />
        </Section>
      )}
      {thread?.handed && (
        <Section title={`Work for other agents · ${thread.handed.length}`}>
          {thread.handed.map((each) => (
            <HandedLine key={each.sessionId} work={each} />
          ))}
        </Section>
      )}
      {(pulls.length > 0 || branch) && onOpenChanges && (
        <Section title={pulls.length > 0 ? "Changed files" : "On GitHub"}>
          <ChangesRows pulls={pulls} branch={branch} openUrl={openChanges} onOpen={onOpenChanges} />
        </Section>
      )}
      {subagents.length > 0 && onOpenSubagent && (
        <Section title={`Subagents · ${subagents.length}`}>
          {otherAgentsOf(agents, agent).length > 0 && <p className="mb-1.5 text-[12px] text-pretty text-ink-3">These are helpers inside this thread, not other agents of the workspace.</p>}
          <SubagentRows subagents={subagents} openId={openSubagent} onOpen={onOpenSubagent} agentName={agent.name} />
        </Section>
      )}
      {todo.length > 0 && (
        <Section title="To do">
          <Steps steps={todo} />
        </Section>
      )}
      {overview.outputs.length > 0 && (
        <Section title="Outputs">
          <div className="space-y-1">
            {overview.outputs.map((output, at) => (
              <Output key={`${output.kind}:${output.seq}`} output={output} large={at === 0} />
            ))}
          </div>
        </Section>
      )}
      {used && (
        <Section title="Used in this conversation">
          <dl className="space-y-0.5">
            {overview.uploads.length > 0 && <Used icon={<Paperclip size={15} aria-hidden />} label="Uploads" value={more(overview.uploads)} />}
            {connectors.length > 0 && (
              <Used
                icon={<ConnectorsSymbol size={17} />}
                label="Connectors"
                value={
                  <span className="flex items-center gap-1" title={connectors.join(", ")}>
                    {connectors.slice(0, 4).map((name) => (
                      // A connection of the person's Claude or ChatGPT account is named after the account too, such as "claude-gmail".
                      <ServiceLogo key={name} name={name.replace(/^(claude|chatgpt)-/, "")} size={20} />
                    ))}
                    {connectors.length > 4 && <span>+{connectors.length - 4}</span>}
                    <span className="sr-only">{connectors.join(", ")}</span>
                  </span>
                }
              />
            )}
            {web !== "" && <Used icon={<Globe size={15} aria-hidden />} label="Web" value={web} />}
            {overview.skills.length > 0 && <Used icon={<SkillsSymbol size={17} />} label="Skills" value={<UsedSkills names={overview.skills} onOpen={setSkill} />} />}
          </dl>
          {skill !== null && (
            <SkillCard
              key={skill}
              name={skill}
              from={{ id: agent.id }}
              mark={<SymbolTile icon={BookOpen} />}
              meta={["Skill", "Used in this conversation"]}
              description=""
              missing={`Catervas has no files of this skill. It comes with ${agent.name}'s program, or ${agent.name} no longer has it.`}
              onClose={() => setSkill(null)}
            />
          )}
        </Section>
      )}
      </div>
      {(reply.steps.length > 0 || reply.running) && <ReplyCard reply={reply} agent={agent} sessionId={sessionId} />}
    </aside>
  );
}

/** The skills the conversation used. Each opens on its card; more than one show when the count is pressed. */
function UsedSkills({ names, onOpen }: { names: string[]; onOpen: (name: string) => void }) {
  const [all, setAll] = useState(false);
  return (
    <span className="flex flex-col items-end gap-1">
      {(all ? names : names.slice(0, 1)).map((name, at) => (
        <span key={name} className="flex max-w-full items-center gap-1.5">
          <button type="button" aria-haspopup="dialog" title={`Open ${name}`} onClick={() => onOpen(name)} className="min-w-0 truncate hover:text-ink hover:underline">
            {name}
          </button>
          {at === 0 && names.length > 1 && (
            <button type="button" aria-expanded={all} aria-label={all ? "Show one skill" : `Show all ${names.length} skills`} onClick={() => setAll(!all)} className="shrink-0 rounded px-1 hover:bg-hover hover:text-ink">
              {all ? "Less" : `+${names.length - 1}`}
            </button>
          )}
        </span>
      ))}
    </span>
  );
}

/** The first name, and how many more: "call-screenshot.png +1". */
function more(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names[0]} +${names.length - 1}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="border-b border-line py-3 first:pt-0 last:border-b-0">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-ml-1 flex min-h-8 flex-1 items-center gap-1 rounded-md px-1 text-left text-[14px] font-medium text-ink hover:bg-hover"
        >
          {title}
          <ChevronDown size={14} aria-hidden className={`text-ink-3 transition-transform ${open ? "" : "-rotate-90"}`} />
        </button>
      </div>
      {open && <div className="mt-2">{children}</div>}
    </section>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const [all, setAll] = useState(false);
  if (steps.length === 0) return <p className="text-ink-3">No steps yet in this reply.</p>;
  const hidden = all ? 0 : Math.max(0, steps.length - STEPS_SHOWN);
  return (
    <ol className="relative space-y-1.5">
      {hidden > 0 && (
        <li>
          <button type="button" className="flex min-h-7 items-center gap-2 rounded-md text-ink-3 hover:text-ink" onClick={() => setAll(true)}>
            <span className="flex w-4 justify-center" aria-hidden>
              <span className="h-4 border-l border-dashed border-line-strong" />
            </span>
            {hidden} earlier {hidden === 1 ? "step" : "steps"}
          </button>
        </li>
      )}
      {steps.slice(hidden).map((step) => (
        <li key={step.key} className="flex items-start gap-2" title={step.detail}>
          <StepMark state={step.state} />
          <span className={`min-w-0 [overflow-wrap:anywhere] ${step.state === "running" ? "text-ink" : "text-ink-2"}`}>{step.words}</span>
        </li>
      ))}
    </ol>
  );
}

function StepMark({ state }: { state: Step["state"] }) {
  const box = "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full";
  if (state === "done") {
    return (
      <span className={`${box} bg-ink-3 text-surface`} aria-label="Done">
        <Check size={10} strokeWidth={3} aria-hidden />
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span className={`${box} bg-fail-soft text-fail-ink`} aria-label="Did not succeed">
        <X size={10} strokeWidth={3} aria-hidden />
      </span>
    );
  }
  if (state === "running") return <LoaderCircle size={16} aria-label="Working" className="mt-0.5 shrink-0 animate-spin text-ink-2" />;
  return <Circle size={16} aria-label="Not started" className="mt-0.5 shrink-0 text-line-strong" />;
}

function Used({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex min-h-8 items-start gap-2 py-1.5">
      <dt className="flex items-center gap-2 text-ink-2">
        <span className="text-ink-3">{icon}</span>
        {label}
      </dt>
      <dd className="ml-auto min-w-0 truncate text-right text-ink-3">{value}</dd>
    </div>
  );
}

/** One thing the conversation made or changed. The newest is a larger card. */
function Output({ output, large }: { output: ConversationOutput; large: boolean }) {
  if (output.kind === "item") return <ItemOutput output={output} large={large} />;
  if (output.kind === "outside") {
    return (
      <a href={output.link.url} target="_blank" rel="noopener noreferrer" className={rowClass(large)} title={`Open ${output.link.title} in Notion`}>
        <ServiceLogo name="notion" size={large ? 32 : 20} />
        <Words name={output.link.title} what="Notion" large={large} />
      </a>
    );
  }
  const label = attachmentKind(output.name)?.label;
  return (
    <a href={store.fileUrl(output.groupId, output.fileId, true)} download={output.name} className={rowClass(large)} title={`Download ${output.name}`}>
      <span className={`flex shrink-0 items-center justify-center rounded-md bg-sunken text-ink-3 ${large ? "size-8" : "size-5"}`} aria-hidden>
        <Download size={large ? 16 : 13} />
      </span>
      <Words name={output.name} what={large ? `File, ${attachmentSize(output.bytes)}` : (label ?? "File")} large={large} />
    </a>
  );
}

function ItemOutput({ output, large }: { output: Extract<ConversationOutput, { kind: "item" }>; large: boolean }) {
  const now = useItemNow(output.groupId, output.itemId, output.name);
  const { Icon, tone } = itemCardLook(output.itemKind);
  const what = KIND_WORD[output.itemKind];
  const mark = (
    <span className={`flex shrink-0 items-center justify-center rounded-md bg-sunken ${tone} ${large ? "size-8" : "size-5"}`} aria-hidden>
      {now.emoji ? <span className={large ? "text-[16px] leading-none" : "text-[11px] leading-none"}>{now.emoji}</span> : <Icon size={large ? 16 : 13} />}
    </span>
  );
  if (now.gone || leftCatervas(output.itemKind)) {
    return (
      <div className={`${rowClass(large)} opacity-60`}>
        {mark}
        <Words name={now.name} what={goneWords(output.itemKind, what, false)} large={large} />
      </div>
    );
  }
  return (
    <button type="button" className={`${rowClass(large)} w-full text-left`} title={`Open ${now.name}`} onClick={() => store.showItem(output.groupId, output.itemId)}>
      {mark}
      <Words name={now.name} what={large ? `${what} ${output.made ? "made" : "changed"}` : what} large={large} />
    </button>
  );
}

function rowClass(large: boolean): string {
  return large
    ? "panel mb-2 flex items-center gap-3 px-3 py-3 transition-colors hover:bg-hover"
    : "flex min-h-8 items-center gap-2 rounded-md px-1 transition-colors hover:bg-hover";
}

function Words({ name, what, large }: { name: string; what: string; large: boolean }) {
  if (large) {
    return (
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-ink">{name}</span>
        <span className="block text-[12px] text-ink-3">{what}</span>
      </span>
    );
  }
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-ink">{name}</span>
      <span className="shrink-0 text-[12px] text-ink-3">{what}</span>
    </>
  );
}

/** How many of the latest checkpoints the card shows before the earlier ones fold away. */
const CHECKPOINTS_SHOWN = 8;

/**
 * The checkpoints of the agent's latest reply, at the bottom of the panel (owner, 26 November 2026): each step with
 * the mark of what it used and when it finished, and while the agent works, what it is doing now.
 */
function ReplyCard({ reply, agent, sessionId }: { reply: ReturnType<typeof replyCheckpoints>; agent: AgentView; sessionId: string }) {
  /** The step whose changed files are open. */
  const [opened, setOpened] = useState<CheckpointStep | null>(null);
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, reply.steps.length - CHECKPOINTS_SHOWN);
  // The newest step stays in sight as steps arrive, unless the reader has scrolled up in the card.
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    const element = box.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [reply.steps.length, reply.activity]);
  const checkpoints: Checkpoint[] = reply.steps.slice(hidden).map((step) => ({
    id: step.id,
    title: step.title,
    icon: <CheckpointMark mark={step.mark} />,
    at: step.at,
    ...(step.files !== undefined && { files: step.files }),
    failed: step.failed,
    refused: step.refused === true,
    opens: step.changes !== undefined,
  }));
  return (
    <div
      ref={box}
      className="max-h-[55%] shrink-0 overflow-y-auto border-t border-line px-4 pt-3 pb-3"
      onScroll={(event) => {
        const element = event.currentTarget;
        atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      }}
    >
      {hidden > 0 && (
        <button type="button" className="mb-1.5 flex min-h-7 items-center rounded-md px-1 text-[12px] text-ink-3 hover:text-ink" onClick={() => setAll(true)}>
          {hidden} earlier {hidden === 1 ? "step" : "steps"}
        </button>
      )}
      <Checkpoints
        task={reply.task ?? undefined}
        checkpoints={checkpoints}
        cost={reply.cost ?? undefined}
        running={reply.running}
        activity={reply.activity ?? undefined}
        onSelect={({ id }) => setOpened(reply.steps.find((step) => step.id === id) ?? null)}
      />
      {opened?.changes && (
        <FileCard title={opened.title} onClose={() => setOpened(null)}>
          <FileChanges agent={agent} sessionId={sessionId} changes={opened.changes} stage={opened.failed ? "not-done" : "done"} tall />
        </FileCard>
      )}
    </div>
  );
}

/** The small mark on a checkpoint: the connector's logo, or what kind of step it was. */
function CheckpointMark({ mark }: { mark: CheckpointStep["mark"] }) {
  if ("connector" in mark) {
    const outline = LOGOS[mark.connector];
    if (outline) {
      return (
        <svg viewBox="0 0 24 24" width={12} height={12} fill="currentColor" className="text-ink" aria-hidden>
          <path d={outline} />
        </svg>
      );
    }
    return <span className="text-[10px] font-medium text-ink-2">{mark.connector.slice(0, 1).toUpperCase()}</span>;
  }
  const Icon =
    mark.tool !== undefined
      ? Box
      : mark.kind === "read"
        ? FileText
        : mark.kind === "edit"
          ? Pencil
          : mark.kind === "execute"
            ? SquareTerminal
            : mark.kind === "fetch"
              ? Globe
              : mark.kind === "think"
                ? Bot
                : Sparkles;
  return <Icon size={12} className="text-ink-2" aria-hidden />;
}
