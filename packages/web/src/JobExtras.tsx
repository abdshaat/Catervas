import { Chooser } from "./Chooser";
import { BookOpen, Plus } from "lucide-react";
import { useRef, useState } from "react";
import type { AgentView, JobDetail } from "@catervas/daemon";
import type { Draft } from "./jobEdit";
import { SkillCard } from "./SkillCard";
import { store, useCatervas } from "./store";
import { Button, FIELD, SymbolTile } from "./ui";

/** The models a job can choose from: those its agent's program offers, as the job or the agent last heard them. */
export function modelChoices(detail: JobDetail | null, runner: AgentView | undefined): { value: string; label: string }[] {
  if (runner && detail?.agent?.id === runner.id && detail.models?.length) return detail.models;
  const option = runner?.options.find((each) => each.category === "model");
  return option ? option.choices.map((choice) => ({ value: choice.value, label: choice.name || choice.value })) : [];
}

/** The skills that a job does not have yet: those on the shelf, and then the ready-made ones. */
export function offered(shelf: { skills: { name: string }[] }, draft: Pick<Draft, "skills">, catalog: readonly { name: string }[] = []): string[] {
  const names = new Set([...shelf.skills, ...catalog].map((each) => each.name));
  return [...names].filter((name) => !draft.skills.includes(name));
}

/**
 * The job's own model, and the skills it is given for its runs alone, in the job's settings. The agent's ordinary chats
 * never get them.
 */
export function JobExtrasSettings({
  draft,
  update,
  detail,
  runner,
}: {
  draft: Draft;
  update: (next: Draft) => void;
  detail: JobDetail | null;
  runner: AgentView | undefined;
}) {
  const { skills: librarySkills, skillCatalog } = useCatervas();
  const aboutSkill = (name: string) => skillCatalog.find((entry) => entry.name === name)?.about ?? librarySkills.find((skill) => skill.name === name)?.description ?? "";
  /** The skill of the job whose card is open. */
  const [opened, setOpened] = useState<string | null>(null);
  const models = modelChoices(detail, runner);
  const shelf = detail?.shelf ?? {
    skills: librarySkills.map(({ name }) => ({ name })),
  };
  const left = offered(shelf, draft, skillCatalog);
  // A ready-made skill goes to the shelf first, which takes a moment. The person possibly changed the job since.
  const newest = useRef(draft);
  newest.current = draft;
  async function add(name: string) {
    if (skillCatalog.some((entry) => entry.name === name) && !(await store.shelveCatalogSkill(name))) return;
    if (!newest.current.skills.includes(name)) update({ ...newest.current, skills: [...newest.current.skills, name] });
  }
  // Where the job came back with no shelf, a job cannot be given skills.
  const withShelf = detail === null || detail.shelf !== null;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <label className="block space-y-1">
          <span className="font-medium">Model</span>
          <Chooser
            look="field"
            label="Model"
            className="w-full max-sm:h-11 pointer-coarse:h-11"
            value={draft.model ?? ""}
            onChange={(next) => update({ ...draft, model: next === "" ? null : next })}
            choices={[
              { value: "", name: "Same as the agent" },
              ...models.map(({ value, label }) => ({ value, name: label })),
              ...(draft.model !== null && !models.some((each) => each.value === draft.model)
                ? [{ value: draft.model, name: draft.model }] : []),
            ]}
          />
        </label>
        <p className="text-[12px] text-ink-2">
          {models.length === 0
            ? draft.model === null
              ? "The models appear here once the agent has had one conversation. Until then the job uses the agent's own."
              : "The agent's models appear here once it has had one conversation. A run uses this one where the agent's program offers it, and the agent's own where it does not."
            : "Only this job's runs use it. The agent's own conversations keep their model."}
        </p>
      </div>

      {withShelf && (
      <div className="space-y-2">
        <span className="block font-medium">Only for this job</span>
        <p className="text-[12px] text-ink-2">
          Skills from Catervas Skills, given to this job's runs and taken away when each run ends. The agent's ordinary chats never see them.
        </p>
        <ul className="space-y-2" aria-label="Skills for this job">
          {draft.skills.map((name) => (
            <li key={name} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
              <button type="button" aria-haspopup="dialog" onClick={() => setOpened(name)} className="font-medium hover:underline">
                {name}
              </button>
              <Button onClick={() => update({ ...draft, skills: draft.skills.filter((each) => each !== name) })} aria-label={`Take ${name} away from this job`}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {opened !== null && (
          <SkillCard
            key={opened}
            name={opened}
            from="shelf"
            mark={<SymbolTile icon={BookOpen} />}
            meta={["Skill", "Only for this job"]}
            description={aboutSkill(opened)}
            onClose={() => setOpened(null)}
          />
        )}
        {left.length > 0 && <AddSkill names={left} onPick={(name) => void add(name)} />}
      </div>
      )}
    </div>
  );
}

/** How many skills show under the search box at once. */
const SHOWN = 6;

/** A search box over every skill that the job can get, with the first ones that fit. */
function AddSkill({ names, onPick }: { names: string[]; onPick: (name: string) => void }) {
  const { skills, skillCatalog } = useCatervas();
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = names.map((name) => {
    const entry = skillCatalog.find((each) => each.name === name);
    const own = skills.find((each) => each.name === name)?.description ?? "";
    return { name, title: entry?.title ?? name, about: entry?.about ?? own, text: `${name} ${entry?.title ?? ""} ${entry?.about ?? ""} ${entry?.description ?? own}`.toLowerCase() };
  });
  const starts = (each: { title: string }) => (words[0] !== undefined && each.title.toLowerCase().includes(words[0]) ? 0 : 1);
  const found = all.filter((each) => words.every((word) => each.text.includes(word))).sort((a, b) => starts(a) - starts(b));
  return (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="font-medium">Add a skill</span>
        <input
          type="search"
          value={query}
          placeholder={`Search ${names.length} skills`}
          className={FIELD}
          onChange={(event) => setQuery(event.target.value)}
          // Enter in this box adds no skill and does not save the job.
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
      </label>
      {words.length > 0 && (
        <ul aria-label="Skills found">
          {found.slice(0, SHOWN).map((each) => (
            <li key={each.name}>
              <button type="button" aria-label={`Add ${each.title} to this job`} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover" onClick={() => { setQuery(""); onPick(each.name); }}>
                <Plus size={14} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                <span className="min-w-0">
                  <span className="block font-medium">{each.title}</span>
                  <span className="line-clamp-2 text-[12px] text-ink-2">{each.about}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {words.length > 0 && <p role="status" className="px-2 text-[12px] text-ink-3">{found.length === 0 ? "No skill has these words." : found.length > SHOWN ? `${found.length - SHOWN} more fit. Write another word to find them.` : ""}</p>}
    </div>
  );
}
