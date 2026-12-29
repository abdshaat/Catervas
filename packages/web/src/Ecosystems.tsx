import { Chooser } from "./Chooser";
import { BookOpen } from "lucide-react";
import { useId, useState } from "react";
import { readyMadeSetLines } from "@catervas/core";
import type { AgentView, Ecosystem, EcosystemAdded, SkillCatalogEntry } from "@catervas/daemon";
import { SkillCard } from "./SkillCard";
import { store } from "./store";
import { Button, SymbolTile } from "./ui";

/**
 * Adding a ready-made set of skills to an agent. It asks which agent the set is for and which of its skills to give,
 * with the core part ticked, and then gives them all in one step.
 */
export function AddEcosystem({
  ecosystem,
  agents,
  skillCatalog,
  onClose,
}: {
  ecosystem: Ecosystem;
  agents: AgentView[];
  skillCatalog: SkillCatalogEntry[];
  onClose: () => void;
}) {
  const id = useId();
  const [agentId, setAgentId] = useState(agents.length === 1 ? agents[0]!.id : "");
  /** The skill of the set whose card is open. */
  const [reading, setReading] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[]>(ecosystem.skills.core);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<EcosystemAdded | null>(null);
  const agent = agents.find((each) => each.id === agentId);
  // What the agent can already use, as its own or from its workspace, is shown as had and never sent.
  const hasSkills = [...(agent?.skills ?? []), ...(agent?.inheritedSkills ?? [])];

  if (agents.length === 0) {
    return <p className="text-[12px] text-ink-2">There is no agent to give this to yet. Make an agent first.</p>;
  }
  if (added && agent) return <SetAdded agent={agent} title={ecosystem.title} instructions={added.instructions} onClose={onClose} />;

  const toggle = (list: string[], set: (next: string[]) => void, name: string) =>
    set(list.includes(name) ? list.filter((each) => each !== name) : [...list, name]);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!agent || busy) return;
        setBusy(true);
        void store.addEcosystem(agent.id, ecosystem.id, skills.filter((name) => !hasSkills.includes(name))).then((result) => {
          setBusy(false);
          if (result) setAdded(result);
        });
      }}
    >
      <div>
        <label htmlFor={`${id}-agent`} className="block text-[12px] font-medium">
          Which agent is the {ecosystem.title} ready-made set for?
        </label>
        <Chooser
          look="field"
          label={`Which agent is the ${ecosystem.title} ready-made set for?`}
          placeholder="Choose an agent…"
          id={`${id}-agent`}
          value={agent?.id ?? ""}
          className="mt-1 w-full"
          onChange={setAgentId}
          choices={agents.map((agent) => ({ value: agent.id, name: agent.name, agent }))}
        />
      </div>
      <Choices
        legend="Skills"
        names={[...ecosystem.skills.core, ...ecosystem.skills.optional]}
        core={ecosystem.skills.core}
        chosen={skills}
        has={hasSkills}
        label={(name) => skillCatalog.find((entry) => entry.name === name)?.title ?? name}
        hint={(name) => skillCatalog.find((entry) => entry.name === name)?.about ?? ""}
        onToggle={(name) => toggle(skills, setSkills, name)}
        onAll={setSkills}
        onRead={setReading}
      />
      {reading !== null && (
        <SkillCard
          key={reading}
          name={reading}
          title={skillCatalog.find((entry) => entry.name === reading)?.title}
          from="catalog"
          mark={<SymbolTile icon={BookOpen} />}
          meta={["Skill", `In the ${ecosystem.title} ready-made set`]}
          description={skillCatalog.find((entry) => entry.name === reading)?.about ?? ""}
          onClose={() => setReading(null)}
        />
      )}
      <p className="text-[12px] text-ink-2">
        These lines go at the end of the agent's instructions, where you can change them later:
      </p>
      <pre className="whitespace-pre-wrap rounded-md bg-sunken px-3 py-2 text-[12px]">{readyMadeSetLines(ecosystem, [...skills, ...hasSkills])}</pre>
      <div className="flex gap-2">
        <Button type="submit" variant={agent && !busy ? "primary" : "plain"} disabled={!agent || busy}>
          {busy ? "Adding…" : `Add the ${ecosystem.title} ready-made set`}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What the person reads once the set is added. A program lists its skills when it starts, so a running agent needs a restart. */
export function SetAdded({ agent, title, instructions, onClose }: { agent: AgentView; title: string; instructions: EcosystemAdded["instructions"]; onClose: () => void }) {
  const [restarted, setRestarted] = useState(false);
  const running = agent.state === "running" && !restarted;
  return (
    <div className="space-y-2 text-[12px]">
      <p role="status">
        {agent.name} now has the {title} ready-made set.{running && ` ${agent.name} is running and sees it only after a restart.`}
        {restarted && ` ${agent.name} starts again now.`}
      </p>
      {instructions === "no-room" && (
        <p>
          Its instructions file has no room left, so the ready-made set's lines were not added to it. You can add them
          yourself on the agent's Files tab.
        </p>
      )}
      {instructions === "no-file" && <p>This agent's program has no instructions file, so no lines were added.</p>}
      <div className="flex gap-2">
        {running && (
          <Button
            dense
            variant="primary"
            onClick={() => {
              setRestarted(true);
              void store.lifecycle(agent.id, "restart");
            }}
          >
            Restart now
          </Button>
        )}
        <Button dense onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

/** One list of tick boxes: the core part first and ticked, then the optional part. */
function Choices({
  legend,
  names,
  core,
  chosen,
  has,
  label,
  hint,
  onToggle,
  onAll,
  onRead,
}: {
  legend: string;
  names: string[];
  core: string[];
  chosen: string[];
  /** What the agent can already use, own or from its workspace, which is shown as had and left as it is. */
  has: string[];
  label: (name: string) => string;
  hint: (name: string) => string;
  onToggle: (name: string) => void;
  onAll: (names: string[]) => void;
  /** Opens one to be read before it is ticked, where there is something to read. */
  onRead?: (name: string) => void;
}) {
  const open = names.filter((name) => !has.includes(name));
  const picked = open.filter((name) => chosen.includes(name)).length;
  const all = "text-ink-2 underline underline-offset-2 hover:text-ink disabled:text-ink-3 disabled:no-underline";
  return (
    <fieldset>
      <legend className="text-[12px] font-medium">{legend}</legend>
      <div className="mt-1 flex items-center gap-3 text-[12px]">
        <span className="text-ink-2">{picked} of {open.length} ticked</span>
        <button type="button" className={all} disabled={picked === 0} onClick={() => onAll([])}>Select none</button>
        <button type="button" className={all} disabled={picked === open.length} onClick={() => onAll(open)}>Select all</button>
      </div>
      <ul className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {names.map((name) => {
          const had = has.includes(name);
          return (
            <li key={name} className="flex items-start gap-2">
              <label className={`flex min-w-0 flex-1 items-start gap-2 text-[12px] ${had ? "text-ink-2" : "cursor-pointer"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={had || chosen.includes(name)}
                  disabled={had}
                  onChange={() => onToggle(name)}
                />
                <span>
                  {label(name)}
                  {had ? " (already has it)" : !core.includes(name) && " (optional)"}
                  {hint(name) && <span className="block text-[11px] text-ink-2">{hint(name)}</span>}
                </span>
              </label>
              {onRead && (
                <button type="button" aria-haspopup="dialog" aria-label={`Read ${label(name)}`} onClick={() => onRead(name)} className="shrink-0 text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink">
                  Read
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
