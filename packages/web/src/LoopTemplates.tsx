import { ArrowLeft, ArrowRight, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { AgentView, LoopSymbol, LoopTemplateView } from "@catervas/daemon";
import { RowGrid, Shelf } from "./Directory";
import { answered, templateAnswers } from "./loops";
import { LOOP_SYMBOL_CHOICES, LOOP_SYMBOL_ICONS, loopSymbolIcon } from "./loopSymbols";
import { store } from "./store";
import { Button, ConfirmButton, EmptyNote, FIELD, SymbolTile } from "./ui";
import { useFocusOnOpen } from "./useFocusOnOpen";

/**
 * The templates a loop can start from, as in Linear's New loop: the workspace's own first, then the built-in ones,
 * each a row like a connector's in the directory.
 */
export function LoopTemplates({ agent, onTemplate }: { agent: AgentView; onTemplate: (template: LoopTemplateView) => void }) {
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
        <Shelf title={agent.group ? `${agent.group.name}'s templates` : "Your templates"} note="Loops that you saved as templates.">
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
            {template.needs && <span className="block text-[12px] leading-5 text-pretty text-ink-3">Needs {lowerFirst(template.needs)}</span>}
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
            <Button variant="quiet" iconOnly title="Edit details" aria-label={`Edit the details of the template “${template.name}”`} onClick={() => setEditing(true)}>
              <Pencil size={14} aria-hidden />
            </Button>
            <ConfirmButton
              dense
              confirmLabel="Delete the template"
              title="Delete"
              aria-label={`Delete the template “${template.name}”`}
              onConfirm={() =>
                void store.deleteLoopTemplate(agent.id, template.id).then(onChanged, (error: Error) => setProblem(error.message))
              }
            >
              <Trash2 size={14} aria-hidden />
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
export function TemplateSetup({ template, onBack, onDone }: { template: LoopTemplateView; onBack: () => void; onDone: (answers: Record<string, string>) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>(() => templateAnswers(template));
  const title = useFocusOnOpen<HTMLHeadingElement>();
  return (
    <section aria-labelledby="template-setup-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" iconOnly title="Back to the templates" aria-label="Back to the templates" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
        </Button>
        <SymbolTile icon={loopSymbolIcon(template.symbol)} size={28} />
        <h2 ref={title} tabIndex={-1} id="template-setup-title" className="outline-none min-w-0 flex-1 text-[15px] font-semibold">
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
export function TemplateDetailsForm({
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
