import type { KeyboardEvent } from "react";
import { CircleQuestionMark, Hand } from "lucide-react";
import { RUN_QUESTIONS, type QuestionSettings as Settings, type RunQuestions } from "@catervas/core";
import { Section } from "./Settings";
import { store, useCatervas } from "./store";
import { Switch } from "./ui";

const RUNS: Record<RunQuestions, { label: string; words: string }> = {
  never: { label: "Never", words: "They do each step by themselves, also a dangerous one." },
  dangerous: { label: "Only before a dangerous step", words: "Such as a command that deletes files or replaces work on GitHub." },
  always: { label: "Each time the agent's mode asks", words: "The work waits until you answer, also at night." },
};

const QUESTIONS: { id: Exclude<keyof Settings, "runs">; label: string; words: string }[] = [
  { id: "dangers", label: "Ask again each time a dangerous step comes", words: "Off, you can also answer “Yes, and don't ask again”. The warning shows in both cases." },
  { id: "modePerThread", label: "Choose the mode again in each new thread", words: "Off, a new thread opens in the mode that you chose last. Plan is for one thread only." },
  { id: "restart", label: "Ask before a restart in the middle of work", words: "The question names the threads whose work stops." },
  { id: "closeRequest", label: "Ask before a request is closed", words: "Off, one press on Close closes it." },
  { id: "merge", label: "Ask before a merge", words: "Off, one press on Merge merges the pull request on GitHub." },
  { id: "unseenPullRequests", label: "Keep a thread open for a pull request that Catervas cannot see", words: "The thread then waits until you press Settle." },
];

/** The part "Questions" of the settings: each question that Catervas adds to those of an agent's own mode, with its switch. */
export function QuestionSettings() {
  const { questions } = useCatervas();
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (from + step + RUN_QUESTIONS.length) % RUN_QUESTIONS.length;
    void store.changeQuestions({ runs: RUN_QUESTIONS[next]! });
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <>
      <Section title="Jobs and loops" icon={<Hand size={15} aria-hidden />} hint="When a job or a loop stops and waits for your yes.">
        <div role="radiogroup" aria-label="When a job or a loop waits for your yes" className="max-w-xl space-y-1.5 pt-2">
          {RUN_QUESTIONS.map((each, index) => {
            const on = questions.runs === each;
            return (
              <button
                key={each}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => void store.changeQuestions({ runs: each })}
                onKeyDown={(event) => move(event, index)}
                className={`flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left text-[13px] transition-colors ${on ? "border-line-strong bg-active" : "border-line hover:bg-hover"}`}
              >
                <span aria-hidden className={`mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border ${on ? "border-primary" : "border-line-strong"}`}>
                  {on && <span className="size-1.5 rounded-full bg-primary" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-ink">{RUNS[each].label}</span>
                  <span className="block text-[12px] text-ink-2">{RUNS[each].words}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 max-w-xl text-[12px] text-ink-3">A job that starts from a comment on a pull request always asks, because other people write the comments. A step of a job that you marked for your approval still waits too.</p>
      </Section>
      <Section title="Your own work" icon={<CircleQuestionMark size={15} aria-hidden />} hint="Each question is one more step for you.">
        <div className="max-w-xl divide-y divide-line pt-1">
          {QUESTIONS.map(({ id, label, words }) => (
            <div key={id} className="flex items-center justify-between gap-4 py-2.5">
              <span className="min-w-0 text-[13px]">
                <span className="block text-ink">{label}</span>
                <span className="block text-[12px] text-ink-2">{words}</span>
              </span>
              <Switch label={label} on={questions[id]} onChange={(on) => void store.changeQuestions({ [id]: on })} />
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
