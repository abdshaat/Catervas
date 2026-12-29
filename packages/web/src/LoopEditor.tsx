import { ArrowLeft, ArrowRight, ArrowUp, CornerLeftUp, Play } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AgentView, LoopSettings, LoopView } from "@catervas/daemon";
import { AsksFirstLine } from "./AsksFirstLine";
import { Chooser } from "./Chooser";
import { forgetLoop, keepLoop, readKeptLoop } from "./loopDrafts";
import { TemplateDetailsForm } from "./LoopTemplates";
import { CONVERSATION_CHOICES, draftOfLoop, effortChoices, emptyLoop, loopToSave, sameLoopDraft, type LoopDraft, type LoopField } from "./loops";
import { HttpError, store } from "./store";
import { Button, FIELD } from "./ui";
import { useFocusOnOpen } from "./useFocusOnOpen";

/** One loop, made or changed: its two steps drawn as a circle, with the words in the boxes, then its limits. */
export function LoopEditor({
  agent,
  loop,
  start,
  draftKey,
  asTemplate = false,
  canStart,
  settings,
  onClose,
}: {
  agent: AgentView;
  loop: LoopView | null;
  /** Where a new loop starts: a template's draft, a copy of a loop, or empty. */
  start?: LoopDraft;
  /** Where its unsaved words are kept: see loopDrafts.ts. */
  draftKey: string;
  /** Whether it opens with the box that saves the loop as a template. */
  asTemplate?: boolean;
  /** Whether the agent can start it now: it runs one loop at a time. */
  canStart: boolean;
  settings: LoopSettings;
  /** Closes the screen. Says the loop that was saved, if one was, and why it could not start, if it could not. */
  onClose: (saved?: { id: string; problem: string | null }) => void;
}) {
  const [base, setBase] = useState<LoopDraft>(() => (loop ? draftOfLoop(loop) : (start ?? emptyLoop(settings))));
  // The version that the words on the screen come from. The list is read again while a loop runs, so the loop given
  // here can be newer than those words: a save with its version would undo a change made somewhere else.
  const [version, setVersion] = useState<number | null>(loop?.version ?? null);
  const [draft, setDraft] = useState<LoopDraft>(base);
  const [restored, setRestored] = useState(false);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [wrong, setWrong] = useState<LoopField | null>(null);
  const [templating, setTemplating] = useState(asTemplate);
  const title = useFocusOnOpen<HTMLHeadingElement>();
  const templateBox = useRef<HTMLDivElement>(null);
  // The box opens under the long form, so the screen goes to it.
  useEffect(() => {
    if (!templating) return;
    templateBox.current?.scrollIntoView({ block: "nearest" });
    templateBox.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [templating]);
  const ids = useId();
  // Words that the person left here without saving are put back.
  useEffect(() => {
    const kept = readKeptLoop(draftKey);
    if (!kept || sameLoopDraft(base, kept.draft)) return;
    setDraft(kept.draft);
    setVersion(kept.version);
    setRestored(true);
    // Only when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const show = (next: LoopDraft, of: number | null) => {
    setBase(next);
    setDraft(next);
    setVersion(of);
    setRestored(false);
    setChangedElsewhere(false);
    setRefused(null);
    setWrong(null);
    forgetLoop(draftKey);
  };
  const [templated, setTemplated] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const change = (patch: Partial<LoopDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setWrong(null);
    keepLoop(draftKey, base, { draft: next, version });
  };
  const unchanged = loop !== null && sameLoopDraft(base, draft);
  const offerStart = canStart && (loop === null || loop.state === "stopped");
  const going = loop !== null && loop.state !== "stopped";
  const save = async (andStart = false) => {
    const made = loopToSave(draft);
    if ("problem" in made) {
      setRefused(made.problem);
      setWrong(made.field);
      document.getElementById(`${ids}-${made.field}`)?.focus();
      return;
    }
    setSaving(true);
    setRefused(null);
    try {
      const saved = await store.saveLoop(agent.id, loop?.id ?? null, { ...made.save, ...(version !== null && { version }) });
      forgetLoop(draftKey);
      // The loop is saved now, so a start that is refused is said on its row in the list, not here.
      const problem = andStart ? await store.startLoop(agent.id, saved.id).then(() => null, (error: Error) => error.message) : null;
      onClose({ id: saved.id, problem });
    } catch (error) {
      setRefused((error as Error).message);
      setChangedElsewhere(loop !== null && error instanceof HttpError && error.status === 409);
      setSaving(false);
    }
  };
  const showNewest = async () => {
    try {
      const newest = (await store.agentLoops(agent.id)).find((each) => each.id === loop?.id);
      if (!newest) return setRefused("This loop was deleted somewhere else.");
      show(draftOfLoop(newest), newest.version);
    } catch (error) {
      setRefused((error as Error).message);
    }
  };
  /** What a field says about itself to a screen reader when it holds the mistake. */
  const field = (name: LoopField) => ({ id: `${ids}-${name}`, "aria-invalid": wrong === name || undefined, "aria-describedby": wrong === name ? `${ids}-problem` : undefined });
  return (
    <section aria-labelledby="loop-editor-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" iconOnly title="Back to the loops" aria-label="Back to the loops" onClick={() => onClose()}>
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <h2 ref={title} tabIndex={-1} id="loop-editor-title" className="outline-none min-w-0 flex-1 text-[15px] font-semibold">
          {loop ? `Change “${loop.name}”` : "New loop"}
        </h2>
      </div>
      {going && <p className="panel px-3 py-2 text-[12px] text-ink-2">This loop is going. A change is used from the next time it starts.</p>}
      {restored && (
        <p role="status" className="panel flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[12px] text-ink-2">
          <span className="min-w-0 flex-1">You left this loop without saving it. Your words are here again.</span>
          <Button variant="quiet" dense onClick={() => show(base, loop?.version ?? null)}>
            Discard them
          </Button>
        </p>
      )}

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">Name</span>
        <input {...field("name")} className={`${FIELD} w-full`} value={draft.name} maxLength={80} placeholder="Fix the open issues" onChange={(event) => change({ name: event.target.value })} />
      </label>

      <figure aria-label="The loop, drawn as its two steps" className="panel p-4">
        <figcaption className="mb-3 text-[12px] text-ink-3">
          Each round, {agent.name} does the work, then answers the question. Yes starts the next round. No finishes the loop. Press a box to change its words.
        </figcaption>
        <div className="flex items-stretch gap-2 max-md:flex-col">
          <Box number={1} title="Do the work">
            <textarea
              {...field("work")}
              aria-label="What the agent does each round"
              className={`${FIELD} min-h-36 w-full`}
              placeholder="Take the oldest open issue on GitHub, fix it, and open a pull request."
              value={draft.work}
              onChange={(event) => change({ work: event.target.value })}
            />
          </Box>
          <span aria-hidden className="flex items-center justify-center text-ink-3 max-md:rotate-90">
            <ArrowRight size={18} />
          </span>
          <Box number={2} title="Go on?" shape="question">
            <textarea
              {...field("goOn")}
              aria-label="The yes-or-no question the agent answers after each round"
              className={`${FIELD} min-h-36 w-full`}
              placeholder="Is there still an open issue without a pull request?"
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
              <input {...field("rounds")} className={`${FIELD} w-20`} inputMode="numeric" aria-label="Rounds" value={draft.rounds} onChange={(event) => change({ rounds: event.target.value })} />
              rounds
            </label>
            <label className="flex items-center gap-1.5">
              or
              <input {...field("hours")} className={`${FIELD} w-20`} inputMode="decimal" aria-label="Hours of work" value={draft.hours} onChange={(event) => change({ hours: event.target.value })} />
              hours of work
            </label>
          </div>
        )}
        <p className="text-[12px] text-ink-3">At the limit, the loop asks you here and in Waiting on you. You let it go on as long again, or you stop it.</p>
      </fieldset>

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">Conversations</span>
        <Chooser
          look="field"
          label="Conversations"
          className="w-full sm:w-72"
          value={draft.conversations}
          onChange={(next) => change({ conversations: next === "one" ? "one" : "each" })}
          choices={CONVERSATION_CHOICES.map(({ value, label }) => ({ value, name: label }))}
        />
        <span className="block text-[12px] text-ink-3">
          {draft.conversations === "each"
            ? "Each round starts clean, without the words of earlier rounds. A round leaves what the next one needs in pages, on GitHub or in git."
            : "Every round goes on in one conversation, so the agent reads what earlier rounds did. A long loop fills it up."}
        </span>
      </label>

      <label className="block space-y-1 text-[13px]">
        <span className="block font-medium">How hard it thinks</span>
        <Chooser
          look="field"
          label="How hard it thinks"
          className="w-full sm:w-72"
          value={draft.effort}
          onChange={(next) => change({ effort: next })}
          choices={effortChoices(loop).map(({ value, label }) => ({ value, name: label }))}
        />
      </label>

      {refused && (
        <p role="alert" id={`${ids}-problem`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-fail-ink">
          {refused}
          {changedElsewhere && (
            <Button dense onClick={() => void showNewest()}>
              Show the newest version
            </Button>
          )}
        </p>
      )}
      {loop && templating && (
        <div ref={templateBox} className="panel scroll-mb-20 p-3">
          <p className="mb-2 text-[12px] text-ink-2">
            The template keeps this loop's work, question, limits and effort, for {agent.group ? `every agent of ${agent.group.name}` : "every agent in no workspace"} to start from. It does not keep the rounds of the loop.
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
      {offerStart && <AsksFirstLine agents={[agent]} what="loop" />}
      {/* Always on screen, so that a long loop is saved without a scroll to its end. */}
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3 md:-mx-6 md:px-6">
        <Button variant={offerStart ? "plain" : "primary"} disabled={saving || unchanged} onClick={() => void save()}>
          {saving ? "Saving…" : loop ? "Save" : "Save the loop"}
        </Button>
        {offerStart && (
          <Button variant="primary" icon={<Play size={13} fill="currentColor" aria-hidden />} disabled={saving} onClick={() => void save(true)}>
            {unchanged ? "Start" : "Save and start"}
          </Button>
        )}
        <Button
          variant="quiet"
          title="Close without saving"
          onClick={() => {
            forgetLoop(draftKey);
            onClose();
          }}
        >
          Cancel
        </Button>
        {loop && (
          <Button
            variant="quiet"
            className="ml-auto"
            disabled={!unchanged}
            title={unchanged ? "Keep this loop as a template the agents of this workspace can start from" : "Save your changes first"}
            onClick={() => {
              setTemplated(null);
              setTemplating(true);
            }}
          >
            Save as template
          </Button>
        )}
      </div>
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
