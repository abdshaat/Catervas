import { ArrowLeft, ArrowRight, ArrowUp, CornerLeftUp, MessageSquare, Pencil, Play, Repeat, Square } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AgentView, LoopSettings, LoopSymbol, LoopTemplateView, LoopView } from "@catervas/daemon";
import {
  answered,
  draftFromTemplate,
  draftOfLoop,
  effortChoices,
  CONVERSATION_CHOICES,
  roundLinks,
  emptyLoop,
  loopRunLine,
  loopStateWords,
  loopToSave,
  sameLoopDraft,
  templateAnswers,
  type LoopDraft,
} from "./loops";
import { store, useCatervas } from "./store";
import { RowGrid, Shelf } from "./Directory";
import { LOOP_SYMBOL_CHOICES, LOOP_SYMBOL_ICONS, loopSymbolIcon } from "./loopSymbols";
import { Button, ConfirmButton, EmptyNote, FIELD, SymbolTile } from "./ui";

/**
 * The Loops tab of an agent, beside Skills: work the agent repeats round after round until its yes-or-no question
 * is answered no, as "take the most urgent card and do it, as long as there are cards in To do". A loop is written
 * here by hand, as a small drawing of its two steps whose words are changed in place, or described in words for the
 * agent to write. It stops by itself at its limit and asks the person whether to go on. See loops.ts for the words.
 */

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

/** Read an agent's loops, again whenever a run changes, and every few seconds while one of them is going. */
function useLoops(agentId: string): { loops: LoopView[] | null; problem: string | null; reload: () => void } {
  const { jobStatuses } = useCatervas();
  const [loops, setLoops] = useState<LoopView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let current = true;
    store.agentLoops(agentId).then(
      (list) => {
        if (!current) return;
        setLoops(list);
        setProblem(null);
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [agentId, jobStatuses, tick]);
  const going = loops?.some((loop) => loop.state !== "stopped") ?? false;
  useEffect(() => {
    if (!going) return;
    // The round and the time worked change without a run beginning or ending.
    const timer = setInterval(() => setTick((value) => value + 1), 3000);
    return () => clearInterval(timer);
  }, [going]);
  return { loops, problem, reload: () => setTick((value) => value + 1) };
}

/**
 * Where the tab is: the list, which also holds the box to describe a new loop and the templates (idea 13 on the
 * page "Product Ideas", 25 November 2026: no New loop to press before writing); answering a template's setup
 * questions; or a loop being written, new or saved.
 */
type Place =
  | { kind: "list" }
  | { kind: "setup"; template: LoopTemplateView }
  | { kind: "new"; draft: LoopDraft; from: string }
  | { kind: "edit"; id: string };

export function LoopsView({ agent }: { agent: AgentView }) {
  const { loops, problem, reload } = useLoops(agent.id);
  const [place, setPlace] = useState<Place>({ kind: "list" });
  const [settings, setSettings] = useState<LoopSettings | null>(null);
  useEffect(() => {
    store.loopSettings().then(setSettings, () => setSettings({ rounds: 20, minutes: 120 }));
  }, []);
  const editing = place.kind === "edit" ? (loops?.find((loop) => loop.id === place.id) ?? null) : null;
  const back = (saved = false) => {
    setPlace({ kind: "list" });
    if (saved) reload();
  };
  const defaults = settings ?? { rounds: 20, minutes: 120 };
  const fromTemplate = (template: LoopTemplateView, answers: Record<string, string>) =>
    setPlace({ kind: "new", draft: draftFromTemplate(template, answers, defaults), from: template.id });
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="max-w-5xl px-4 pt-5 pb-12 md:px-6">
        {place.kind === "setup" ? (
          <TemplateSetup template={place.template} onBack={() => back()} onDone={(answers) => fromTemplate(place.template, answers)} />
        ) : (place.kind === "new" || (place.kind === "edit" && editing)) && settings ? (
          <LoopEditor
            key={place.kind === "new" ? place.from : place.id}
            agent={agent}
            loop={editing}
            start={place.kind === "new" ? place.draft : undefined}
            settings={settings}
            onClose={(saved) => back(saved)}
          />
        ) : (
          <LoopList
            agent={agent}
            loops={loops}
            problem={problem}
            onScratch={() => setPlace({ kind: "new", draft: emptyLoop(defaults), from: "scratch" })}
            onTemplate={(template) => (template.questions.length > 0 ? setPlace({ kind: "setup", template }) : fromTemplate(template, {}))}
            onOpen={(id) => setPlace({ kind: "edit", id })}
            reload={reload}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The templates a loop can start from, as in Linear's New loop: the workspace's own first, then the built-in ones,
 * each a row like a connector's in the directory.
 */
function LoopTemplates({ agent, onTemplate }: { agent: AgentView; onTemplate: (template: LoopTemplateView) => void }) {
  const [templates, setTemplates] = useState<{ saved: LoopTemplateView[]; builtIn: LoopTemplateView[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    store.loopTemplates(agent.id).then(setTemplates, (error: Error) => setProblem(error.message));
  }, [agent.id, tick]);
  return (
    <>
      {problem && <EmptyNote>The templates could not be read: {problem}</EmptyNote>}
      {templates && templates.saved.length > 0 && (
        <Shelf title={agent.group ? `${agent.group.name}'s templates` : "Your templates"} note="Loops saved as templates in this workspace.">
          <RowGrid>
            {templates.saved.map((template) => (
              <TemplateCard key={template.id} agent={agent} template={template} onPick={() => onTemplate(template)} onChanged={() => setTick((value) => value + 1)} />
            ))}
          </RowGrid>
        </Shelf>
      )}
      <Shelf title="Start from a template" note="Pick one, answer its questions if it has any, and read the loop before it is saved.">
        {templates ? (
          <RowGrid>
            {templates.builtIn.map((template) => (
              <TemplateCard key={template.id} agent={agent} template={template} onPick={() => onTemplate(template)} onChanged={() => undefined} />
            ))}
          </RowGrid>
        ) : (
          !problem && <p className="text-[13px] text-ink-3">Reading the templates.</p>
        )}
      </Shelf>
    </>
  );
}

function TemplateCard({ agent, template, onPick, onChanged }: { agent: AgentView; template: LoopTemplateView; onPick: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (editing) {
    return (
      <li className="panel m-2 p-3">
        <TemplateDetailsForm
          start={{ name: template.name, symbol: template.symbol, description: template.description }}
          button="Save"
          onCancel={() => setEditing(false)}
          onSave={async (details) => {
            await store.editLoopTemplate(agent.id, template.id, details);
            setEditing(false);
            onChanged();
          }}
        />
      </li>
    );
  }
  // A saved template has its own buttons beside the row, so the row and the buttons share one line under them.
  const saved = template.kind === "saved";
  return (
    <li className={`group/row ${saved ? "rule flex items-start gap-2 border-b border-line" : ""}`}>
      <button
        className={`flex min-w-0 items-start gap-3.5 rounded-xl px-2 pt-3 text-left transition-colors hover:bg-hover focus-visible:bg-hover ${saved ? "flex-1 pb-3" : "w-full"}`}
        onClick={onPick}
      >
        <span className="pt-0.5">
          <SymbolTile icon={loopSymbolIcon(template.symbol)} />
        </span>
        <span className={`flex min-w-0 flex-1 items-start gap-3 ${saved ? "" : "rule border-b border-line pb-3"}`}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-5 font-medium">{template.name}</span>
            <span className="line-clamp-2 text-[13px] leading-5 text-ink-2">{template.description}</span>
            {template.needs && <span className="block truncate text-[12px] leading-5 text-ink-3" title={template.needs}>Needs {lowerFirst(template.needs)}</span>}
          </span>
          {!saved && (
            <span aria-hidden className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-lg bg-active text-ink group-hover/row:inline-flex">
              <ArrowRight size={16} />
            </span>
          )}
        </span>
      </button>
      {saved && (
        <span className="flex shrink-0 flex-col items-end gap-1 pt-3 pr-1">
          <span className="flex items-center gap-1">
            <Button variant="quiet" dense onClick={() => setEditing(true)}>
              Edit details
            </Button>
            <ConfirmButton
              dense
              confirmLabel="Delete the template"
              onConfirm={() =>
                void store.deleteLoopTemplate(agent.id, template.id).then(onChanged, (error: Error) => setProblem(error.message))
              }
            >
              Delete
            </ConfirmButton>
          </span>
          {problem && <span className="text-[12px] text-fail-ink">{problem}</span>}
        </span>
      )}
    </li>
  );
}

/** "An agent in a workspace" or "A GitHub account" with a small first letter, to follow "Needs". */
function lowerFirst(words: string): string {
  return /^(A|An) /.test(words) ? words[0]!.toLowerCase() + words.slice(1) : words;
}

/** A template's setup questions, answered before the loop is filled in, as Linear asks when a template is chosen. */
function TemplateSetup({ template, onBack, onDone }: { template: LoopTemplateView; onBack: () => void; onDone: (answers: Record<string, string>) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>(() => templateAnswers(template));
  return (
    <section aria-labelledby="template-setup-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" iconOnly title="Back to the templates" aria-label="Back to the templates" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <SymbolTile icon={loopSymbolIcon(template.symbol)} size={28} />
        <h2 id="template-setup-title" className="min-w-0 flex-1 text-[15px] font-semibold">
          {template.name}
        </h2>
      </div>
      <p className="text-[13px] text-ink-2">{template.description}</p>
      <form
        className="panel space-y-3 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (answered(template, answers)) onDone(answers);
        }}
      >
        {template.questions.map((question) => (
          <label key={question.key} className="block space-y-1 text-[13px]">
            <span className="block font-medium">{question.label}</span>
            <input
              className={`${FIELD} w-full sm:w-80`}
              value={answers[question.key] ?? ""}
              onChange={(event) => setAnswers((current) => ({ ...current, [question.key]: event.target.value }))}
            />
          </label>
        ))}
        <p className="text-[12px] text-ink-3">You read and change the whole loop on the next screen before it is saved.</p>
        <Button type="submit" variant="primary" disabled={!answered(template, answers)}>
          Continue
        </Button>
      </form>
    </section>
  );
}

/** A template's name, symbol and description, for saving a loop as a template or changing a saved one. */
function TemplateDetailsForm({
  start,
  button,
  onSave,
  onCancel,
}: {
  start: { name: string; symbol: LoopSymbol; description: string };
  button: string;
  onSave: (details: { name: string; symbol: LoopSymbol; description: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [details, setDetails] = useState(start);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="space-y-2 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        setProblem(null);
        onSave({ name: details.name.trim(), symbol: details.symbol, description: details.description.trim() }).catch((error: Error) => {
          setProblem(error.message);
          setSaving(false);
        });
      }}
    >
      <label className="block space-y-1">
        <span className="block font-medium">Template name</span>
        <input className={`${FIELD} w-full`} maxLength={64} value={details.name} onChange={(event) => setDetails({ ...details, name: event.target.value })} />
      </label>
      <label className="block space-y-1">
        <span className="block font-medium">Description</span>
        <input className={`${FIELD} w-full`} maxLength={255} placeholder="What it is for, in one line" value={details.description} onChange={(event) => setDetails({ ...details, description: event.target.value })} />
      </label>
      <SymbolChooser chosen={details.symbol} onChoose={(symbol) => setDetails({ ...details, symbol })} />
      {problem && (
        <p role="alert" className="text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" dense disabled={saving || details.name.trim() === ""}>
          {button}
        </Button>
        <Button variant="quiet" dense onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The symbols a template can carry, as a row of small tiles to pick one from; the arrow keys move between them. */
function SymbolChooser({ chosen, onChoose }: { chosen: LoopSymbol; onChoose: (symbol: LoopSymbol) => void }) {
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (from + step + LOOP_SYMBOL_CHOICES.length) % LOOP_SYMBOL_CHOICES.length;
    onChoose(LOOP_SYMBOL_CHOICES[next]!);
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="space-y-1">
      <span id="template-symbol" className="block font-medium">
        Symbol
      </span>
      <div role="radiogroup" aria-labelledby="template-symbol" className="flex flex-wrap gap-1">
        {LOOP_SYMBOL_CHOICES.map((symbol, index) => {
          const { icon: Icon, words } = LOOP_SYMBOL_ICONS[symbol];
          const on = symbol === chosen;
          return (
            <button
              key={symbol}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={words}
              title={words}
              tabIndex={on ? 0 : -1}
              onClick={() => onChoose(symbol)}
              onKeyDown={(event) => move(event, index)}
              className={`inline-flex size-8 items-center justify-center rounded-md border transition-colors ${
                on ? "border-ink bg-active text-ink" : "border-line bg-sunken text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              <Icon size={15} aria-hidden />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LoopList({
  agent,
  loops,
  problem,
  onScratch,
  onTemplate,
  onOpen,
  reload,
}: {
  agent: AgentView;
  loops: LoopView[] | null;
  problem: string | null;
  onScratch: () => void;
  onTemplate: (template: LoopTemplateView) => void;
  onOpen: (id: string) => void;
  reload: () => void;
}) {
  return (
    <section aria-labelledby="loops-title" className="@container space-y-10">
      <div className="space-y-4">
        <div className="min-w-0">
          <h2 id="loops-title" className="text-[16px] font-semibold">
            Loops for {agent.name}
          </h2>
          <p className="mt-1 max-w-[68ch] text-[13px] text-ink-2">
            A loop is work that {agent.name} repeats, round after round, as long as its question is answered yes. Describe one below and {agent.name}{" "}
            writes it, or start from a template. A loop starts only when you press Start.
          </p>
        </div>
        <Describe agent={agent} onScratch={onScratch} />
      </div>
      {problem && <EmptyNote>The loops could not be read: {problem}</EmptyNote>}
      {!problem && loops === null && <p className="text-[13px] text-ink-3">Reading the loops.</p>}
      {loops !== null && loops.length > 0 && (
        <Shelf title={`${agent.name}'s loops`} note={loops.length === 1 ? "1 loop." : `${loops.length} loops. ${agent.name} runs one at a time.`}>
          <ul className="panel divide-y divide-line">
            {loops.map((loop) => (
              <LoopRow key={loop.id} agent={agent} loop={loop} others={loops} onOpen={() => onOpen(loop.id)} reload={reload} />
            ))}
          </ul>
        </Shelf>
      )}
      <LoopTemplates agent={agent} onTemplate={onTemplate} />
    </section>
  );
}

/**
 * The box at the top of the tab: describe a loop in a sentence, for the agent to write it, or write it yourself.
 * It is drawn like the message box of a chat, so that writing a loop starts with typing, not with a button.
 */
function Describe({ agent, onScratch }: { agent: AgentView; onScratch: () => void }) {
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  const canSend = !sending && words.trim() !== "" && agent.state !== "error";
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setSaid(null);
    try {
      await store.describeLoop(agent.id, words);
      setWords("");
      setSaid({ text: `${agent.name} is writing the loop in a new conversation, “Writing a loop”. It appears here, stopped, once it is saved.`, failed: false });
    } catch (error) {
      setSaid({ text: `It could not be sent: ${(error as Error).message}`, failed: true });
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
      <label htmlFor="loop-words" className="sr-only">
        Describe a loop for {agent.name} to write
      </label>
      <textarea
        id="loop-words"
        rows={2}
        className="bare block max-h-60 min-h-12 w-full resize-none bg-transparent text-[15px] leading-6 outline-none placeholder:text-ink-3 [field-sizing:content]"
        placeholder={`Describe a loop for ${agent.name}, such as: do the cards in To do by urgency until none are left.`}
        value={words}
        maxLength={4000}
        disabled={sending}
        onChange={(event) => setWords(event.target.value)}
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
        <p role={said.failed ? "alert" : "status"} className={`mt-1.5 text-[12px] ${said.failed ? "text-fail-ink" : "text-ink-2"}`}>
          {said.text}
        </p>
      )}
    </form>
  );
}

function LoopRow({ agent, loop, others, onOpen, reload }: { agent: AgentView; loop: LoopView; others: LoopView[]; onOpen: () => void; reload: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const state = loopStateWords(loop);
  const otherGoing = others.find((each) => each.id !== loop.id && each.state !== "stopped");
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
  const sessionId = (loop.run ?? loop.last)?.sessionId ?? null;
  const summary = loop.run?.lastSummary ?? loop.last?.lastSummary ?? "";
  const rounds = roundLinks(loop.run ?? loop.last);
  return (
    <li className="px-3.5 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <span className="pt-0.5">
          <SymbolTile icon={Repeat} />
        </span>
        <div className="min-w-0 flex-1 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <button className="text-left text-[14px] font-medium hover:underline" onClick={onOpen}>
              {loop.name}
            </button>
            <Label tone={state.tone}>{state.words}</Label>
          </div>
          <p className="mt-0.5 text-ink-2">{loopRunLine(loop)}</p>
          {summary && <p className="mt-0.5 truncate text-[12px] text-ink-3" title={summary}>Last round: {summary}</p>}
          {rounds.shown.length > 1 && (
            <p className="mt-1 flex flex-wrap items-center gap-1 text-[12px] text-ink-3">
              <span>Each round's conversation:</span>
              {rounds.hidden > 0 && <span>…</span>}
              {rounds.shown.map((each) => (
                <button
                  key={each.round}
                  className="rounded px-1.5 py-0.5 tabular-nums text-ink-2 hover:bg-hover hover:text-ink"
                  title={`Open the conversation of round ${each.round}`}
                  onClick={() => store.openConversation(agent.id, each.sessionId)}
                >
                  {each.round}
                </button>
              ))}
            </p>
          )}
          {problem && (
            <p role="alert" className="mt-1 text-[12px] text-fail-ink">
              {problem}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 max-sm:w-full">
          {sessionId && (
            <Button variant="quiet" icon={<MessageSquare size={14} aria-hidden />} onClick={() => store.openConversation(agent.id, sessionId)}>
              Conversation
            </Button>
          )}
          {loop.state === "stopped" ? (
            <>
              <Button variant="quiet" icon={<Pencil size={13} aria-hidden />} onClick={onOpen}>
                Change
              </Button>
              <Button
                variant="primary"
                icon={<Play size={13} fill="currentColor" aria-hidden />}
                disabled={busy || otherGoing !== undefined}
                title={otherGoing ? `${agent.name} is running the loop “${otherGoing.name}”. An agent runs one loop at a time.` : undefined}
                onClick={() => void act(() => store.startLoop(agent.id, loop.id))}
              >
                Start
              </Button>
            </>
          ) : loop.state === "running" && !loop.run?.stopAfterRound ? (
            <Button
              icon={<Square size={11} fill="currentColor" aria-hidden />}
              disabled={busy}
              title="The round under way is finished first."
              onClick={() => void act(() => store.stopLoop(agent.id, loop.id))}
            >
              Stop after this round
            </Button>
          ) : (
            <ConfirmButton
              confirmLabel="Stop now"
              question={loop.state === "running" ? "The round under way is cut short." : undefined}
              onConfirm={() => void act(() => store.stopLoop(agent.id, loop.id, true))}
            >
              Stop now
            </ConfirmButton>
          )}
          {/* Removes the loop from the list for good, as Delete on its Change screen does. */}
          <ConfirmButton
            confirmLabel="Delete the loop"
            question={loop.state === "stopped" ? undefined : "It is stopped first."}
            aria-label={`Delete the loop “${loop.name}”`}
            onConfirm={() => void act(() => store.deleteLoop(agent.id, loop.id))}
          >
            Delete
          </ConfirmButton>
        </div>
      </div>
    </li>
  );
}

/** One loop, made or changed: its two steps drawn as a circle, with the words in the boxes, then its limits. */
function LoopEditor({
  agent,
  loop,
  start,
  settings,
  onClose,
}: {
  agent: AgentView;
  loop: LoopView | null;
  /** Where a new loop starts: a template's draft, or empty. */
  start?: LoopDraft;
  settings: LoopSettings;
  onClose: (saved: boolean) => void;
}) {
  const [base] = useState<LoopDraft>(() => (loop ? draftOfLoop(loop) : (start ?? emptyLoop(settings))));
  const [draft, setDraft] = useState<LoopDraft>(base);
  const [templating, setTemplating] = useState(false);
  const [templated, setTemplated] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const change = (patch: Partial<LoopDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const going = loop !== null && loop.state !== "stopped";
  const save = async () => {
    const made = loopToSave(draft);
    if ("problem" in made) return setRefused(made.problem);
    setSaving(true);
    setRefused(null);
    try {
      await store.saveLoop(agent.id, loop?.id ?? null, { ...made.save, ...(loop && { version: loop.version }) });
      onClose(true);
    } catch (error) {
      setRefused((error as Error).message);
      setSaving(false);
    }
  };
  const remove = async () => {
    try {
      await store.deleteLoop(agent.id, loop!.id);
      onClose(true);
    } catch (error) {
      setRefused((error as Error).message);
    }
  };
  return (
    <section aria-labelledby="loop-editor-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" iconOnly title="Back to the loops" aria-label="Back to the loops" onClick={() => onClose(false)}>
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <h2 id="loop-editor-title" className="min-w-0 flex-1 text-[15px] font-semibold">
          {loop ? `Change “${loop.name}”` : "New loop"}
        </h2>
      </div>
      {going && <p className="panel px-3 py-2 text-[12px] text-ink-2">This loop is going. A change is used from the next time it starts.</p>}

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">Name</span>
        <input className={`${FIELD} w-full`} value={draft.name} maxLength={80} placeholder="Clear the board" onChange={(event) => change({ name: event.target.value })} />
      </label>

      <figure aria-label="The loop, drawn as its two steps" className="panel p-4">
        <figcaption className="mb-3 text-[12px] text-ink-3">
          Each round, {agent.name} does the work, then answers the question. Yes starts the next round; no finishes the loop. Press a box to change its words.
        </figcaption>
        <div className="flex items-stretch gap-2 max-md:flex-col">
          <Box number={1} title="Do the work">
            <textarea
              aria-label="What the agent does each round"
              className={`${FIELD} min-h-36 w-full`}
              placeholder="Take the most urgent card in To do, move it to Doing, do it, and move it to Done."
              value={draft.work}
              onChange={(event) => change({ work: event.target.value })}
            />
          </Box>
          <span aria-hidden className="flex items-center justify-center text-ink-3 max-md:rotate-90">
            <ArrowRight size={18} />
          </span>
          <Box number={2} title="Go on?" shape="question">
            <textarea
              aria-label="The yes-or-no question the agent answers after each round"
              className={`${FIELD} min-h-36 w-full`}
              placeholder="Are there still cards in To do?"
              value={draft.goOn}
              onChange={(event) => change({ goOn: event.target.value })}
            />
          </Box>
          <span aria-hidden className="flex flex-col items-center justify-center gap-0.5 text-[11px] text-ink-3 max-md:flex-row">
            no
            <ArrowRight size={18} className="max-md:rotate-90" />
          </span>
          <div className="flex items-center justify-center">
            <span className="rounded-full border border-line-mid px-3 py-1.5 text-[12px] font-medium text-ink-2">Finished</span>
          </div>
        </div>
        {/* The way back: from under "Go on?" to under "Do the work", drawn on a wide screen. */}
        <div aria-hidden className="relative h-6 max-md:hidden">
          <div className="absolute top-0 right-[38%] left-[20%] h-4 rounded-b-lg border-x-2 border-b-2 border-dashed border-line-strong" />
          <ArrowUp size={14} className="absolute -top-1.5 left-[20%] -translate-x-[calc(50%-1px)] text-ink-3" />
        </div>
        <p className="flex items-center gap-1.5 text-[12px] text-ink-3 md:justify-center">
          <CornerLeftUp size={14} aria-hidden className="md:hidden" />
          Yes: back to “Do the work” for the next round.
        </p>
      </figure>

      <fieldset className="panel space-y-2 p-3 text-[13px]">
        <legend className="px-1 font-medium">When it stops to ask you</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="loop-limits" checked={!draft.ownLimits} onChange={() => change({ ownLimits: false })} />
          As in Settings: after {settings.rounds} rounds or {settings.minutes % 60 === 0 ? `${settings.minutes / 60} hours` : `${settings.minutes} minutes`} of work, whichever comes first
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="loop-limits" checked={draft.ownLimits} onChange={() => change({ ownLimits: true })} />
          Its own limits
        </label>
        {draft.ownLimits && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <label className="flex items-center gap-1.5">
              After
              <input className={`${FIELD} w-20`} inputMode="numeric" aria-label="Rounds" value={draft.rounds} onChange={(event) => change({ rounds: event.target.value })} />
              rounds
            </label>
            <label className="flex items-center gap-1.5">
              or
              <input className={`${FIELD} w-20`} inputMode="decimal" aria-label="Hours of work" value={draft.hours} onChange={(event) => change({ hours: event.target.value })} />
              hours of work
            </label>
          </div>
        )}
        <p className="text-[12px] text-ink-3">At the limit, the loop waits in Waiting on you, where you let it go on as long again or stop it.</p>
      </fieldset>

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">Conversations</span>
        <select
          className={`${FIELD} w-full sm:w-72`}
          value={draft.conversations}
          onChange={(event) => change({ conversations: event.target.value === "one" ? "one" : "each" })}
        >
          {CONVERSATION_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        <span className="block text-[12px] text-ink-3">
          {draft.conversations === "each"
            ? "Each round starts clean, without the words of earlier rounds. What carries between rounds goes on the board, in pages or in git."
            : "Every round goes on in one conversation, so the agent reads what earlier rounds did. A long loop fills it up."}
        </span>
      </label>

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">How hard it thinks</span>
        <select className={`${FIELD} w-full sm:w-72`} value={draft.effort} onChange={(event) => change({ effort: event.target.value })}>
          {effortChoices(loop).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>

      {refused && (
        <p role="alert" className="text-[13px] text-fail-ink">
          {refused}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={saving || (loop !== null && sameLoopDraft(base, draft))} onClick={() => void save()}>
          {saving ? "Saving…" : loop ? "Save" : "Save the loop"}
        </Button>
        <Button variant="quiet" onClick={() => onClose(false)}>
          Cancel
        </Button>
        {loop && (
          <Button
            variant="quiet"
            className="ml-auto"
            disabled={!sameLoopDraft(base, draft)}
            title={sameLoopDraft(base, draft) ? "Keep this loop as a template the agents of this workspace can start from" : "Save your changes first"}
            onClick={() => {
              setTemplated(null);
              setTemplating(true);
            }}
          >
            Save as template
          </Button>
        )}
        {loop && (
          <span>
            <ConfirmButton confirmLabel="Delete the loop" question={going ? "It is stopped first." : undefined} onConfirm={() => void remove()}>
              Delete
            </ConfirmButton>
          </span>
        )}
      </div>
      {loop && templating && (
        <div className="panel p-3">
          <p className="mb-2 text-[12px] text-ink-2">
            The template keeps this loop's work, question, limits and effort, for {agent.group ? `every agent of ${agent.group.name}` : "every agent in no workspace"} to start from. It does not keep whether the loop is going, or its rounds.
          </p>
          <TemplateDetailsForm
            start={{ name: loop.name, symbol: "loop", description: "" }}
            button="Save the template"
            onCancel={() => setTemplating(false)}
            onSave={async (details) => {
              const made = await store.saveLoopAsTemplate(agent.id, loop.id, details);
              setTemplating(false);
              setTemplated(`Saved the template “${made.name}”. It is offered first under the loop templates.`);
            }}
          />
        </div>
      )}
      {templated && (
        <p role="status" className="text-[12px] text-ink-2">
          {templated}
        </p>
      )}
    </section>
  );
}

function Box({ number, title, shape = "step", children }: { number: number; title: string; shape?: "step" | "question"; children: ReactNode }) {
  return (
    <div className={`min-w-0 flex-1 rounded-lg border p-2.5 ${shape === "question" ? "border-dashed border-line-mid" : "border-line-mid"}`}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
        <span className="flex size-5 items-center justify-center rounded-full bg-hover text-[11px]">{number}</span>
        {title}
      </div>
      {children}
    </div>
  );
}
