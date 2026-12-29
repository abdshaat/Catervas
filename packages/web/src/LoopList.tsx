import { ArrowUp, ChevronRight, Copy, LayoutTemplate, MessageSquare, MoreHorizontal, Pencil, Play, Plus, Repeat, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentView, LoopRunView, LoopTemplateView, LoopView } from "@catervas/daemon";
import { AsksFirstLine } from "./AsksFirstLine";
import { keepChatDraft, readChatDraft } from "./chatDrafts";
import { Shelf } from "./Directory";
import { isJobQuestion, jobQuestionParts } from "./jobAnswers";
import { JobQuestion } from "./JobQuestion";
import { loopWordsKey } from "./loopDrafts";
import { limitPart, loopOrder, loopRunLine, loopStateWords, loopWritingWords, roundLinks } from "./loops";
import { makingOf } from "./scheduleLogic";
import { LoopTemplates } from "./LoopTemplates";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator } from "./Menu";
import { StepQuestion } from "./StepQuestion";
import { store, useCatervas } from "./store";
import { Button, EmptyNote, SymbolTile } from "./ui";

/**
 * The first screen of the Loops tab. An agent's loops come first, with the one that runs or waits for the person at
 * the very top (owner, 25 December 2026: a loop that ran stood below the box for a new one, out of sight). The box to
 * describe a new loop and the templates follow, and "New loop" at the top goes to the box. An agent with no loops yet
 * opens on the box.
 */

/** How many loops that do not run the list shows before "Show all". */
const LOOPS_SHOWN = 6;
const LOOP_WORDS = "loop-words";
/** The id of the name of a loop in the list, where the keyboard goes when the person comes back from that loop. */
export const loopNameId = (loopId: string) => `loop-name-${loopId}`;

const TONE: Record<string, string> = {
  run: "bg-work-soft text-work-ink",
  wait: "bg-wait-soft text-wait-ink",
  fail: "bg-fail-soft text-fail-ink",
  done: "bg-run-soft text-run-ink",
  idle: "bg-idle-soft text-idle-ink",
};

function Label({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium ${TONE[tone] ?? ""}`}>{children}</span>;
}

export function LoopList({
  agent,
  loops,
  problem,
  landed,
  onScratch,
  onTemplate,
  onCopy,
  onOpen,
  reload,
}: {
  agent: AgentView;
  loops: LoopView[] | null;
  problem: string | null;
  /** The loop the person has just saved, and why it could not start, if it could not. */
  landed: { id: string; problem: string | null } | null;
  onScratch: () => void;
  onTemplate: (template: LoopTemplateView) => void;
  onCopy: (loop: LoopView) => void;
  onOpen: (id: string, asTemplate?: boolean) => void;
  reload: () => void;
}) {
  const [all, setAll] = useState(false);
  const { going, others } = loopOrder(loops ?? []);
  // A loop that starts or ends moves to another part of the list, where its row is drawn again. The keyboard goes with
  // it, so that a person who starts a loop far down sees it run at the top.
  const held = useRef<string | null>(null);
  const goingIds = going.map((loop) => loop.id).join(" ");
  useEffect(() => {
    if (held.current && document.activeElement === document.body) document.getElementById(loopNameId(held.current))?.focus();
  }, [goingIds]);
  const some = going.length + others.length > 0;
  const holds = going[0];
  // The loop the person comes back from is always in sight.
  const shown = all ? others : others.filter((loop, index) => index < LOOPS_SHOWN || loop.id === landed?.id);
  const row = (loop: LoopView) => (
    <LoopRow
      key={loop.id}
      agent={agent}
      loop={loop}
      blocked={holds !== undefined && holds.id !== loop.id}
      refused={landed?.id === loop.id ? landed.problem : null}
      onOpen={(asTemplate) => onOpen(loop.id, asTemplate)}
      onCopy={() => onCopy(loop)}
      onHold={() => (held.current = loop.id)}
      reload={reload}
    />
  );
  return (
    <section
      aria-labelledby="loops-title"
      className="@container space-y-8"
      // The keyboard went elsewhere on the page by itself, so no row takes it back.
      onBlur={(event) => {
        if (event.relatedTarget) held.current = null;
      }}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="loops-title" className="text-[16px] font-semibold">
              Loops for {agent.name}
            </h2>
            <p className="mt-1 max-w-[68ch] text-[13px] text-pretty text-ink-2">
              A loop is work that {agent.name} repeats in rounds, as long as the answer to its question is yes.
              {!some && " It starts only when you press Start."}
            </p>
          </div>
          {some && (
            <Button
              icon={<Plus size={14} aria-hidden />}
              onClick={() => {
                const box = document.getElementById(LOOP_WORDS);
                box?.scrollIntoView({ block: "center" });
                box?.focus({ preventScroll: true });
              }}
            >
              New loop
            </Button>
          )}
        </div>
        {/* While a loop goes, no other can start, and that loop shows its own question. */}
        {!holds && <AsksFirstLine agents={[agent]} what="loop" />}
        {!some && loops !== null && <Describe agent={agent} loops={loops ?? []} onScratch={onScratch} reload={reload} />}
      </div>
      {problem && <EmptyNote>The loops could not be read: {problem}</EmptyNote>}
      {!problem && loops === null && <p className="text-[13px] text-ink-3">Reading the loops.</p>}
      {going.length > 0 && (
        <Shelf title={holds!.state === "asking" || holds!.run?.asks ? "Waiting for you" : "Running now"}>
          <ul className="panel divide-y divide-line border-line-mid">{going.map(row)}</ul>
        </Shelf>
      )}
      {others.length > 0 && (
        <Shelf
          title={going.length > 0 ? "Other loops" : `${agent.name}'s loops`}
          note={
            holds
              ? `${agent.name} runs one loop at a time. These can start after “${holds.name}” ends.`
              : others.length === 1
                ? "1 loop."
                : `${others.length} loops, the last used first. ${agent.name} runs one at a time.`
          }
        >
          <ul className="panel divide-y divide-line">{shown.map(row)}</ul>
          {(all || shown.length < others.length) && others.length > LOOPS_SHOWN && (
            <Button variant="quiet" dense aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${others.length} loops`}
            </Button>
          )}
        </Shelf>
      )}
      {some && (
        <Shelf title="New loop" note={`Describe it and ${agent.name} writes it, or start from a template below.`}>
          <Describe agent={agent} loops={loops ?? []} onScratch={onScratch} reload={reload} />
        </Shelf>
      )}
      {/* Said when it changes, for a person who does not see the row change. */}
      <p role="status" className="sr-only">
        {holds ? `${holds.name}: ${loopStateWords(holds).words}, round ${holds.run?.round ?? 1}.` : ""}
      </p>
      <LoopTemplates agent={agent} onTemplate={onTemplate} />
    </section>
  );
}

/**
 * The box for a new loop: describe a loop in a sentence, for the agent to write it, or write it yourself.
 * It is drawn like the message box of a chat, so that writing a loop starts with typing, not with a button.
 */
function Describe({ agent, loops, onScratch, reload }: { agent: AgentView; loops: LoopView[]; onScratch: () => void; reload: () => void }) {
  const key = loopWordsKey(agent.id);
  const [words, setWords] = useState(() => readChatDraft(key) ?? "");
  // Words not sent yet are kept, as those in a chat's message box are.
  const write = (next: string) => {
    setWords(next);
    keepChatDraft(key, next);
  };
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The conversation in which the agent writes a loop that is not saved yet. Catervas keeps it, so that it still shows
  // after the person left the tab. `sent` is what was sent from here, with the loops there were before it.
  const { sessions } = useCatervas();
  const writing = makingOf("loop", [agent], sessions)[0] ?? null;
  const [sent, setSent] = useState<{ sessionId: string; before: string[] } | null>(null);
  // A loop that was saved is in the list only after the list is read again.
  useEffect(() => {
    if (writing === null || (sent && writing.sessionId !== sent.sessionId)) reload();
    // `reload` is a new function in each drawing of the tab.
  }, [sent?.sessionId, writing?.sessionId]);
  const saved = sent !== null && writing?.sessionId !== sent.sessionId && loops.some((loop) => !sent.before.includes(loop.id));
  const from = saved ? sent.sessionId : writing?.sessionId;
  const said = problem !== null ? { text: problem, failed: true } : saved || writing ? loopWritingWords(agent.name, writing?.status ?? null, saved) : null;
  const canSend = !sending && words.trim() !== "" && agent.state !== "error";
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setProblem(null);
    setSent(null);
    try {
      const sessionId = await store.describeLoop(agent.id, words);
      write("");
      setSent({ sessionId, before: loops.map((loop) => loop.id) });
    } catch (error) {
      setProblem(`It could not be sent: ${(error as Error).message}`);
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      aria-label="Describe a loop"
      className="max-w-3xl rounded-2xl border border-line bg-surface px-4 pt-3 pb-2.5 transition-colors focus-within:border-line-strong"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={LOOP_WORDS} className="sr-only">
        Describe a loop for {agent.name} to write
      </label>
      <textarea
        id={LOOP_WORDS}
        rows={2}
        className="bare block max-h-60 min-h-12 w-full resize-none bg-transparent text-[15px] leading-6 outline-none placeholder:text-ink-3 [field-sizing:content]"
        placeholder={`Describe a loop for ${agent.name}, such as: fix the open issues, one each round, until none are left.`}
        value={words}
        maxLength={4000}
        disabled={sending}
        onChange={(event) => write(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button variant="quiet" dense icon={<Pencil size={13} aria-hidden />} onClick={onScratch}>
          Write it yourself
        </Button>
        <span className="min-w-0 flex-1" />
        <Button type="submit" variant="primary" icon={<ArrowUp size={15} aria-hidden />} disabled={!canSend}>
          {sending ? "Sending…" : `Ask ${agent.name} to write it`}
        </Button>
      </div>
      {said && (
        <p role={said.failed ? "alert" : "status"} className={`mt-1.5 flex flex-wrap items-center gap-x-2 text-[12px] ${said.failed ? "text-fail-ink" : "text-ink-2"}`}>
          {said.text}
          {from && (
            <Button variant="quiet" dense onClick={() => store.openConversation(agent.id, from)}>
              Open the conversation
            </Button>
          )}
          {writing && said.failed && problem === null && (
            <Button variant="quiet" dense onClick={() => void store.settleThread(agent.id, writing.sessionId)}>
              Dismiss
            </Button>
          )}
        </p>
      )}
    </form>
  );
}

function LoopRow({
  agent,
  loop,
  blocked,
  refused,
  onOpen,
  onCopy,
  onHold,
  reload,
}: {
  agent: AgentView;
  loop: LoopView;
  /** Whether another loop of the agent goes, so that this one cannot start. The list says which. */
  blocked: boolean;
  /** Why it could not start right after it was saved. */
  refused: string | null;
  onOpen: (asTemplate?: boolean) => void;
  onCopy: () => void;
  /** The keyboard came into this row. */
  onHold: () => void;
  reload: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(refused);
  const [busy, setBusy] = useState(false);
  const state = loopStateWords(loop);
  const run = loop.run ?? loop.last;
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      reload();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const goes = loop.state !== "stopped";
  // The question a loop asks at its limit, or after a round it could not do, is answered here as well as in Waiting on you.
  const question = loop.state === "asking" ? agent.pendingPermissions.find((each) => isJobQuestion(each.id) && jobQuestionParts(each.tool).loop) : undefined;
  // A step of the round that waits for the person's Yes, such as a command.
  const step = loop.run?.asks ? agent.pendingPermissions.find((each) => each.id === loop.run!.asks) : undefined;
  return (
    <li className="px-3.5 py-3" onFocus={onHold}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="pt-0.5 max-sm:hidden">
          <SymbolTile icon={Repeat} />
        </span>
        <div className="min-w-0 flex-1 basis-56 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <button id={loopNameId(loop.id)} className="text-left text-[14px] font-medium [overflow-wrap:anywhere] hover:underline" title="Read or change this loop" onClick={() => onOpen()}>
              {loop.name}
            </button>
            <Label tone={state.tone}>{state.words}</Label>
          </div>
          {!question && <p className="mt-0.5 text-pretty text-ink-2">{loopRunLine(loop)}</p>}
          {loop.state === "running" && loop.run && <LimitBar run={loop.run} />}
          {!question && run?.lastSummary && !run.reason?.includes(run.lastSummary) && <p className="mt-0.5 line-clamp-2 text-[12px] text-ink-3" title={run.lastSummary}>Last round: {run.lastSummary}</p>}
          {problem && (
            <p role="alert" className="mt-1 text-[12px] text-fail-ink">
              {problem}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {loop.state === "stopped" ? (
            <Button
              icon={<Play size={13} fill="currentColor" aria-hidden />}
              aria-label={`Start the loop “${loop.name}”`}
              disabled={busy || blocked}
              onClick={() => void act(() => store.startLoop(agent.id, loop.id))}
            >
              Start
            </Button>
          ) : question ? null : loop.state === "running" && !loop.run?.stopAfterRound ? (
            <Button
              icon={<Square size={11} fill="currentColor" aria-hidden />}
              disabled={busy}
              title="The round under way is finished first."
              onClick={() => void act(() => store.stopLoop(agent.id, loop.id))}
            >
              Stop after this round
            </Button>
          ) : loop.state === "running" ? (
            <Button disabled={busy} title="Take back the stop: the next round starts after this one." onClick={() => void act(() => store.keepLoopGoing(agent.id, loop.id))}>
              Keep going
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => void act(() => store.stopLoop(agent.id, loop.id, true))}>
              Stop
            </Button>
          )}
          {run?.sessionId && (
            <Button
              variant="quiet"
              iconOnly
              title={goes ? "Open the conversation of this round" : "Open the conversation of the last round"}
              aria-label={`Open the conversation of “${loop.name}”`}
              onClick={() => store.openConversation(agent.id, run.sessionId!)}
            >
              <MessageSquare size={15} aria-hidden />
            </Button>
          )}
          <LoopMenu loop={loop} act={act} agent={agent} onOpen={onOpen} onCopy={onCopy} />
        </div>
      </div>
      {question && (
        <div className="mt-2 rounded-lg border border-line bg-sunken/40 p-3 sm:ml-12">
          <JobQuestion agent={agent} question={question} />
        </div>
      )}
      {step && (
        <div className="mt-2 rounded-lg border border-line bg-sunken/40 p-3 sm:ml-12">
          <StepQuestion agent={agent} permission={step} />
        </div>
      )}
      <Rounds agent={agent} run={run} />
    </li>
  );
}

/** How near a running loop is to the point where it stops and asks. It is not how much of the work is done, which nobody knows. */
function LimitBar({ run }: { run: LoopRunView }) {
  const part = Math.round(limitPart(run) * 100);
  return (
    <div
      role="progressbar"
      aria-label="How near the loop is to its limit"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={part}
      title="How near the loop is to its limit, where it asks you"
      className="mt-1.5 h-1 max-w-80 overflow-hidden rounded-full bg-active"
    >
      <div className="h-full rounded-full bg-work transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.max(2, part)}%` }} />
    </div>
  );
}

/** What a run did, round by round, the newest first. Each line opens the conversation of its round. */
function Rounds({ agent, run }: { agent: AgentView; run: LoopRunView | null }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const rounds = roundLinks(run, all ? Number.MAX_SAFE_INTEGER : undefined);
  const count = rounds.shown.length + rounds.hidden;
  if (count < 2) return null;
  return (
    <div className="mt-1 sm:ml-10">
      <button
        className="inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink pointer-coarse:min-h-11"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={13} aria-hidden className={`transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        {count} rounds
      </button>
      {open && (
        <ol className="mt-0.5">
          {rounds.shown.map((each) => (
            <li key={each.round}>
              <button
                className="flex min-h-7 w-full items-baseline gap-3 rounded-md px-2 py-1 text-left text-[12px] text-ink-2 hover:bg-hover hover:text-ink pointer-coarse:min-h-11"
                title={`Open the conversation of round ${each.round}`}
                onClick={() => store.openConversation(agent.id, each.sessionId)}
              >
                <span className="shrink-0 font-medium tabular-nums">Round {each.round}</span>
                <span className="min-w-0 flex-1 truncate">{each.summary || (run?.endedAt === null && each.round === run.round ? "Under way" : "No report")}</span>
              </button>
            </li>
          ))}
          {rounds.hidden > 0 && (
            <li>
              <Button variant="quiet" dense onClick={() => setAll(true)}>
                Show all {count} rounds
              </Button>
            </li>
          )}
        </ol>
      )}
    </div>
  );
}

/** What else can be done with a loop, behind "⋯", so that a row shows only what is used each day. */
function LoopMenu({
  agent,
  loop,
  act,
  onOpen,
  onCopy,
}: {
  agent: AgentView;
  loop: LoopView;
  act: (work: () => Promise<unknown>) => Promise<void>;
  onOpen: (asTemplate?: boolean) => void;
  onCopy: () => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [asking, setAsking] = useState<"stop" | "delete" | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    setAsking(null);
    if (refocus) opener.current?.focus();
  };
  const choose = (work: () => void) => () => {
    close(false);
    work();
  };
  return (
    <>
      <Button
        ref={opener}
        variant="quiet"
        iconOnly
        title="More"
        aria-label={`More for the loop “${loop.name}”`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 240)))}
      >
        <MoreHorizontal size={16} aria-hidden />
      </Button>
      {at && (
        <FloatingMenu at={at} label={`More for the loop “${loop.name}”`} width={240} opener={opener} onClose={close}>
          {asking ? (
            <div
              role="group"
              aria-label={asking === "stop" ? "Stop now" : "Delete the loop"}
              className="space-y-1.5 px-2 py-1.5"
              onKeyDown={(event) => {
                // Escape takes back the question first; the menu stays open.
                if (event.key !== "Escape") return;
                event.stopPropagation();
                setAsking(null);
              }}
            >
              <p className="text-[12px] text-pretty text-ink-2">
                {asking === "stop"
                  ? "Stop now? The round under way is cut short."
                  : `Delete “${loop.name}”?${loop.state === "stopped" ? "" : " It stops first."} The conversations of its rounds stay.`}
              </p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => setAsking(null)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  autoFocus
                  onClick={choose(() => void act(() => (asking === "stop" ? store.stopLoop(agent.id, loop.id, true) : store.deleteLoop(agent.id, loop.id))))}
                >
                  {asking === "stop" ? "Stop now" : "Delete"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <MenuItem icon={<Pencil size={14} />} onSelect={choose(() => onOpen())}>
                Change
              </MenuItem>
              <MenuItem icon={<Copy size={14} />} onSelect={choose(onCopy)}>
                Make a copy
              </MenuItem>
              <MenuItem icon={<LayoutTemplate size={14} />} onSelect={choose(() => onOpen(true))}>
                Save as template
              </MenuItem>
              <MenuSeparator />
              {loop.state === "running" && (
                <MenuItem danger icon={<Square size={12} />} onSelect={() => setAsking("stop")}>
                  Stop now…
                </MenuItem>
              )}
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setAsking("delete")}>
                Delete…
              </MenuItem>
            </>
          )}
        </FloatingMenu>
      )}
    </>
  );
}
