import { useState } from "react";
import { useCatervas } from "./store";
import { programOf } from "./cato";
import { Cato, FIELD } from "./ui";
import { NO_AGENT, catoProgram, defaultWorkspaceProgram, workspacePrograms } from "./workspaceProgram";

/**
 * The choice of agent program for a new workspace's agent, beside the workspace's name (owner, 27 November 2026). An
 * agent's program cannot be changed afterwards, so it is asked here. `value` is a program's id, or `NO_AGENT`; Cato is
 * offered first (Cato build 3), or, where Cato cannot be offered, the most recent agent's program.
 */
export function useWorkspaceProgram(): [string, (value: string) => void] {
  const { agents, harnesses } = useCatervas();
  const [chosen, setChosen] = useState<string | null>(null);
  return [chosen ?? defaultWorkspaceProgram(agents, harnesses) ?? NO_AGENT, setChosen];
}

/** Words of the program choice, kept together so that the tests can read them. */
export const PROGRAM_WORDS = {
  others: "Other agent programs",
  /** Under Cato when it is not on this computer yet. */
  install: "Catervas installs Cato for you, a download of about 11 MB.",
};

/**
 * The agent of the new workspace: Cato, with its one line, and the other programs behind "Other agent programs"
 * (Cato build 3, 12 December 2026). Where Cato cannot be offered, a plain list of the programs, as before.
 */
export function WorkspaceProgram({ value, onChange, className = "" }: { value: string; onChange: (value: string) => void; className?: string }) {
  const { harnesses, offers } = useCatervas();
  const [open, setOpen] = useState(false);
  // Only where Catervas makes a new workspace's agent itself.
  if (!offers.workspaceStarter || !offers.agents) return null;
  const programs = workspacePrograms(harnesses);
  const cato = catoProgram(harnesses);
  const list = (label: string) => (
    <select aria-label={label} className={`${FIELD} h-9 w-auto min-w-0`} value={value} onChange={(event) => onChange(event.target.value)}>
      {programs.map((harness) => (
        <option key={harness.id} value={harness.id}>
          {harness.name}
        </option>
      ))}
      <option value={NO_AGENT}>No agent for now</option>
    </select>
  );
  if (cato === null) {
    return (
      <label className={`flex items-center gap-1.5 text-[13px] text-ink-2 ${className}`}>
        {/* Cato stands for the words "Its agent", which stay as its tooltip and as the dropdown's label. */}
        <span className="inline-flex shrink-0" title="Its agent">
          <Cato program={value === NO_AGENT ? "other" : programOf(value)} size={22} />
        </span>
        {list("The agent program of the workspace's agent")}
      </label>
    );
  }
  const onCato = value === cato.id;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] ${className}`}>
      <span className="inline-flex min-w-0 items-center gap-2" title="Its agent">
        <Cato program={value === NO_AGENT ? "other" : programOf(value)} size={26} />
        {onCato ? (
          <span className="min-w-0">
            <span className="font-semibold">{cato.name}</span>
            {cato.description && <span className="text-ink-2"> · {cato.description}</span>}
            {!cato.installed && <span className="block text-[12px] text-ink-3">{PROGRAM_WORDS.install}</span>}
          </span>
        ) : (
          <span className="text-ink-2">Its agent</span>
        )}
      </span>
      {open || !onCato ? (
        list(PROGRAM_WORDS.others)
      ) : (
        <button type="button" className="text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => setOpen(true)}>
          {PROGRAM_WORDS.others}
        </button>
      )}
    </div>
  );
}

/** What `store.createGroup` is given for the choice: whether to make an agent, and with which program. */
export function programFor(value: string): { withAgent: boolean; program?: string } {
  return value === NO_AGENT ? { withAgent: false } : { withAgent: true, program: value };
}
