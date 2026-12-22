import { Chooser } from "./Chooser";
import { useState } from "react";
import { useCatervas } from "./store";
import { InstallPrograms } from "./InstallPrograms";
import { programOf } from "./cato";
import { Cato } from "./ui";
import { NO_AGENT, defaultWorkspaceProgram, workspacePrograms } from "./workspaceProgramLogic";

/**
 * The choice of agent program for a new workspace's agent, beside the workspace's name (owner, 27 November 2026). An
 * agent's program cannot be changed afterwards, so it is asked here. `value` is a program's id, or `NO_AGENT`; the
 * most recent agent's program is offered first.
 */
export function useWorkspaceProgram(): [string, (value: string) => void] {
  const { agents, harnesses } = useCatervas();
  const [chosen, setChosen] = useState<string | null>(null);
  return [chosen ?? defaultWorkspaceProgram(agents, harnesses) ?? NO_AGENT, setChosen];
}

/** The program of the new workspace's agent, from a list of those installed here, or the programs to install. */
export function WorkspaceProgram({ value, onChange, className = "" }: { value: string; onChange: (value: string) => void; className?: string }) {
  const { harnesses, offers } = useCatervas();
  // Only where Catervas makes a new workspace's agent itself.
  if (!offers.workspaceStarter || !offers.agents) return null;
  const programs = workspacePrograms(harnesses);
  if (programs.length === 0) return <InstallPrograms className={className} />;
  return (
    <div className={`flex items-center gap-2 text-[13px] text-ink-2 ${className}`}>
      <span title="Its agent" className="inline-flex shrink-0 items-center gap-2">
        <Cato program={value === NO_AGENT ? "other" : programOf(value)} size={26} />
        Its agent
      </span>
      <Chooser
        look="field"
        label="The agent program of the workspace's agent"
        className="h-9 w-auto min-w-0"
        value={value}
        onChange={onChange}
        choices={[...programs.map(({ id, name }) => ({ value: id, name, program: id })), { value: NO_AGENT, name: "No agent for now" }]}
      />
    </div>
  );
}

/** What `store.createGroup` is given for the choice: whether to make an agent, and with which program. */
export function programFor(value: string): { withAgent: boolean; program?: string } {
  return value === NO_AGENT ? { withAgent: false } : { withAgent: true, program: value };
}
