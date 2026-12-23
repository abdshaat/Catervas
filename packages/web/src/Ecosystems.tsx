import { Chooser } from "./Chooser";
import { BookOpen } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { AgentView, CatalogEntry, EcosystemAdded, EcosystemOffer, SkillCatalogEntry } from "@catervas/daemon";
import { SkillCard } from "./SkillCard";
import { store } from "./store";
import { Button, SymbolTile } from "./ui";

/**
 * The ready-made bundles of connectors and skills, one for each kind of work.
 * Pressing Add on one asks which agent it is for and which of its parts to
 * give, with the core part ticked, and then gives them all in one step.
 * The section is left out where this Catervas does not offer bundles.
 */
export function Ecosystems({
  agents,
  catalog,
  skillCatalog,
}: {
  agents: AgentView[];
  catalog: CatalogEntry[];
  skillCatalog: SkillCatalogEntry[];
}) {
  const [ecosystems, setEcosystems] = useState<EcosystemOffer[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void store.ecosystems().then((listed) => {
      if (current) setEcosystems(listed ?? []);
    });
    return () => {
      current = false;
    };
  }, []);
  if (!ecosystems || ecosystems.length === 0) return null;

  return (
    <section className="panel p-4">
      <h2 className="text-[13px] font-semibold">Ready-made sets</h2>
      <p className="mt-0.5 mb-3 max-w-prose text-[12px] text-ink-2">
        Sets of connectors and skills for one kind of work. Adding one gives an agent its own
        copy of each part you tick, and a few lines in its instructions that say what it is for. Everything ticked
        at first works straight away, with no account. Services that need your own account are left for you to
        tick, and you sign in to them on the agent's Connectors tab.
      </p>
      <ul className="space-y-2">
        {ecosystems.map((ecosystem) => (
          <li key={ecosystem.id} className="rounded-md border border-line px-3 py-2">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{ecosystem.title}</span>
                <span className="block text-[12px] text-ink-2">{ecosystem.description}</span>
                <span className="block text-[12px] text-ink-2">
                  {ecosystem.connectors.core.length} connectors and {ecosystem.skills.core.length} skills, with{" "}
                  {ecosystem.connectors.optional.length + ecosystem.skills.optional.length} more to choose from.
                </span>
              </span>
              <Button
                dense
                aria-label={`Add the ${ecosystem.title} ready-made set to an agent`}
                aria-expanded={open === ecosystem.id}
                onClick={() => setOpen(open === ecosystem.id ? null : ecosystem.id)}
              >
                Add to an agent
              </Button>
            </div>
            {open === ecosystem.id && (
              <div className="mt-3 border-t border-line pt-3">
                <AddEcosystem
                  ecosystem={ecosystem}
                  agents={agents}
                  catalog={catalog}
                  skillCatalog={skillCatalog}
                  onClose={() => setOpen(null)}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AddEcosystem({
  ecosystem,
  agents,
  catalog,
  skillCatalog,
  onClose,
}: {
  ecosystem: EcosystemOffer;
  agents: AgentView[];
  catalog: CatalogEntry[];
  skillCatalog: SkillCatalogEntry[];
  onClose: () => void;
}) {
  const id = useId();
  const [agentId, setAgentId] = useState(agents.length === 1 ? agents[0]!.id : "");
  // A part this Catervas cannot give yet is never ticked.
  const notHere = ecosystem.notHere ?? { connectors: {}, skills: {} };
  const [connectors, setConnectors] = useState<string[]>(ecosystem.connectors.core.filter((name) => !notHere.connectors[name]));
  /** The skill of the set whose card is open. */
  const [reading, setReading] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[]>(ecosystem.skills.core.filter((name) => !notHere.skills[name]));
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<EcosystemAdded | null>(null);
  const entryOf = (name: string) => catalog.find((entry) => entry.name === name);
  const needsKey = (name: string) => (entryOf(name)?.connector.secrets.length ?? 0) > 0;
  const agent = agents.find((each) => each.id === agentId);
  // What the agent can already use, as its own or from its workspace, is shown as had and never sent.
  const hasConnectors = agent?.connectors.map((each) => each.name) ?? [];
  const hasSkills = [...(agent?.skills ?? []), ...(agent?.inheritedSkills ?? [])];

  if (agents.length === 0) {
    return <p className="text-[12px] text-ink-2">There is no agent to give this to yet. Make an agent first.</p>;
  }
  if (added) {
    const toSignIn = added.connectors
      .map((name) => entryOf(name))
      .filter((entry) => entry?.connector.kind === "http" && entry.connector.signIn)
      .map((entry) => entry!.title);
    return (
      <div className="space-y-2 text-[12px]">
        <p>
          {agent?.name ?? "The agent"} now has the {ecosystem.title} ready-made set.
          {toSignIn.length > 0 && ` To use ${toSignIn.join(", ")}, sign in to each one on the agent's Connectors tab.`}
        </p>
        {added.nextWaking && (
          <p>
            {agent?.name ?? "The agent"} is awake now and carries on as it was. It sleeps after a few minutes without
            work, and uses all of this from the next time it wakes.
          </p>
        )}
        {added.instructions === "no-room" && (
          <p>
            Its instructions file has no room left, so the ready-made set's lines were not added to it. You can add them
            yourself on the agent's Files tab.
          </p>
        )}
        {added.instructions === "no-file" && <p>This agent's program has no instructions file, so no lines were added.</p>}
        <Button dense onClick={onClose}>
          Close
        </Button>
      </div>
    );
  }

  const toggle = (list: string[], set: (next: string[]) => void, name: string) =>
    set(list.includes(name) ? list.filter((each) => each !== name) : [...list, name]);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!agent || busy) return;
        setBusy(true);
        const chosen = {
          connectors: connectors.filter((name) => !hasConnectors.includes(name) && !needsKey(name) && !notHere.connectors[name]),
          skills: skills.filter((name) => !hasSkills.includes(name) && !notHere.skills[name]),
        };
        void store.addEcosystem(agent.id, ecosystem.id, chosen).then((result) => {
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
        legend="Connectors"
        names={[...ecosystem.connectors.core, ...ecosystem.connectors.optional]}
        core={ecosystem.connectors.core}
        chosen={connectors}
        has={hasConnectors}
        label={(name) => entryOf(name)?.title ?? name}
        hint={(name) => {
          const entry = entryOf(name);
          if (!entry) return "";
          const needsAccount = entry.connector.kind === "http" && entry.connector.signIn;
          return needsAccount ? `${entry.description} Needs your own ${entry.title} account.` : entry.description;
        }}
        disabledWhy={(name) =>
          notHere.connectors[name] ?? (needsKey(name) ? "Needs a key, so add it from its own card in Catervas Skills & Connectors." : null)
        }
        onToggle={(name) => toggle(connectors, setConnectors, name)}
      />
      <Choices
        legend="Skills"
        names={[...ecosystem.skills.core, ...ecosystem.skills.optional]}
        core={ecosystem.skills.core}
        chosen={skills}
        has={hasSkills}
        label={(name) => skillCatalog.find((entry) => entry.name === name)?.title ?? name}
        hint={(name) => skillCatalog.find((entry) => entry.name === name)?.description ?? ""}
        disabledWhy={(name) => notHere.skills[name] ?? null}
        onToggle={(name) => toggle(skills, setSkills, name)}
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
          description={skillCatalog.find((entry) => entry.name === reading)?.description ?? ""}
          onClose={() => setReading(null)}
        />
      )}
      <p className="text-[12px] text-ink-2">
        These lines go at the end of the agent's instructions, where you can change them later:
      </p>
      <pre className="whitespace-pre-wrap rounded-md bg-sunken px-3 py-2 text-[12px]">{ecosystem.instructions}</pre>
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

/** One list of tick boxes: the core part first and ticked, then the optional part. */
function Choices({
  legend,
  names,
  core,
  chosen,
  has,
  label,
  hint,
  disabledWhy,
  onToggle,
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
  disabledWhy: (name: string) => string | null;
  onToggle: (name: string) => void;
  /** Opens one to be read before it is ticked, where there is something to read. */
  onRead?: (name: string) => void;
}) {
  return (
    <fieldset>
      <legend className="text-[12px] font-medium">{legend}</legend>
      <ul className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {names.map((name) => {
          const why = disabledWhy(name);
          const had = has.includes(name);
          return (
            <li key={name} className="flex items-start gap-2">
              <label className={`flex min-w-0 flex-1 items-start gap-2 text-[12px] ${why || had ? "text-ink-2" : "cursor-pointer"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={had || chosen.includes(name)}
                  disabled={why !== null || had}
                  onChange={() => onToggle(name)}
                />
                <span>
                  {label(name)}
                  {had ? " (already has it)" : !core.includes(name) && " (optional)"}
                  {hint(name) && <span className="block text-[11px] text-ink-2">{hint(name)}</span>}
                  {why && <span className="block">{why}</span>}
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
