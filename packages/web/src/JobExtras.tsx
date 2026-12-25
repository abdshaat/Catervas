import { Chooser } from "./Chooser";
import { BookOpen } from "lucide-react";
import { useState } from "react";
import type { AgentView, JobDetail } from "@catervas/daemon";
import type { Draft } from "./jobEdit";
import { SkillCard } from "./SkillCard";
import { useCatervas } from "./store";
import { Button, SymbolTile } from "./ui";

/** The models a job can choose from: those its agent's program offers, as the job or the agent last heard them. */
export function modelChoices(detail: JobDetail | null, runner: AgentView | undefined): { value: string; label: string }[] {
  if (runner && detail?.agent?.id === runner.id && detail.models?.length) return detail.models;
  const option = runner?.options.find((each) => each.category === "model");
  return option ? option.choices.map((choice) => ({ value: choice.value, label: choice.name || choice.value })) : [];
}

/** The skills on the shelf that a job does not have yet. */
export function offered(shelf: { skills: { name: string }[] }, draft: Pick<Draft, "skills">): string[] {
  return shelf.skills.filter((each) => !draft.skills.includes(each.name)).map((each) => each.name);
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
  const { skills: librarySkills } = useCatervas();
  /** The skill of the job whose card is open. */
  const [opened, setOpened] = useState<string | null>(null);
  const models = modelChoices(detail, runner);
  const shelf = detail?.shelf ?? {
    skills: librarySkills.map(({ name }) => ({ name })),
  };
  const left = offered(shelf, draft);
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
            description={librarySkills.find((skill) => skill.name === opened)?.description ?? ""}
            onClose={() => setOpened(null)}
          />
        )}
        {left.length > 0 && (
          <label className="block space-y-1">
            <span className="sr-only">Add a skill to this job</span>
            <Chooser
              look="field"
              label="Add a skill to this job"
              placeholder="Add a skill…"
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              value=""
              onChange={(name) => update({ ...draft, skills: [...draft.skills, name] })}
              choices={left.map((name) => ({ value: name, name }))}
            />
          </label>
        )}
        {shelf.skills.length === 0 && (
          <p className="text-[12px] text-ink-3">Nothing is in Catervas Skills yet. Add a skill there first.</p>
        )}
      </div>
      )}
    </div>
  );
}
