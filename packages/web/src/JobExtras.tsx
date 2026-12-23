import { Chooser } from "./Chooser";
import { BookOpen } from "lucide-react";
import { useState } from "react";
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

/** What the shelf offers a job that it does not have yet. A connector signed in through the browser cannot be given to a job. */
export function offered(
  shelf: { connectors: { name: string; signIn: boolean }[]; skills: { name: string }[] },
  draft: Pick<Draft, "connectors" | "skills">,
): { connectors: string[]; skills: string[] } {
  return {
    connectors: shelf.connectors.filter((each) => !each.signIn && !draft.connectors.includes(each.name)).map((each) => each.name),
    skills: shelf.skills.filter((each) => !draft.skills.includes(each.name)).map((each) => each.name),
  };
}

/**
 * The job's own model, and the connectors and skills it is given for its runs alone, in the job's settings. The agent's
 * ordinary chats never get them, so that a paid connector's cost stays with this job.
 */
export function JobExtrasSettings({
  draft,
  update,
  detail,
  jobId,
  runner,
  onDetail,
}: {
  draft: Draft;
  update: (next: Draft) => void;
  detail: JobDetail | null;
  jobId: string | null;
  runner: AgentView | undefined;
  onDetail: (detail: JobDetail) => void;
}) {
  const { connectors: library, skills: librarySkills } = useCatervas();
  /** The skill of the job whose card is open. */
  const [opened, setOpened] = useState<string | null>(null);
  const models = modelChoices(detail, runner);
  const shelf = detail?.shelf ?? {
    connectors: library.map(({ config }) => ({ name: config.name, signIn: config.kind === "http" && config.signIn })),
    skills: librarySkills.map(({ name }) => ({ name })),
  };
  const left = offered(shelf, draft);
  // Where the job came back with no shelf, a job cannot be given connectors or skills.
  const withShelf = detail === null || detail.shelf !== null;
  const saved = detail !== null && JSON.stringify(detail.connectors) === JSON.stringify(draft.connectors);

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
          Connectors and skills from Catervas Skills & Connectors, given to this job's runs and taken away when each run ends. The agent's ordinary chats never
          see them, so their cost stays with this job.
        </p>
        <ul className="space-y-2" aria-label="Connectors and skills for this job">
          {draft.connectors.map((name) => (
            <li key={`c-${name}`} className="rounded-md border border-line px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span>
                  <span className="font-medium">{name}</span> <span className="text-ink-3">· connector</span>
                </span>
                <Button onClick={() => update({ ...draft, connectors: draft.connectors.filter((each) => each !== name) })} aria-label={`Take ${name} away from this job`}>
                  Remove
                </Button>
              </div>
              {saved && jobId !== null && (detail?.missingKeys[name]?.length ?? 0) > 0 && (
                <KeysForm jobId={jobId} name={name} keys={detail!.missingKeys[name]!} onDetail={onDetail} />
              )}
              {!saved && <p className="mt-1 text-[12px] text-ink-3">Save the job to give this connector the keys it needs.</p>}
            </li>
          ))}
          {draft.skills.map((name) => (
            <li key={`s-${name}`} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
              <span>
                <button type="button" aria-haspopup="dialog" onClick={() => setOpened(name)} className="font-medium hover:underline">
                  {name}
                </button>{" "}
                <span className="text-ink-3">· skill</span>
              </span>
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
        {(left.connectors.length > 0 || left.skills.length > 0) && (
          <label className="block space-y-1">
            <span className="sr-only">Add a connector or skill to this job</span>
            <Chooser
              look="field"
              label="Add a connector or skill to this job"
              placeholder="Add a connector or skill…"
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              value=""
              onChange={(next) => {
                const [kind, name] = next.split(":", 2) as [string, string];
                if (kind === "c") update({ ...draft, connectors: [...draft.connectors, name] });
                if (kind === "s") update({ ...draft, skills: [...draft.skills, name] });
              }}
              choices={[
                ...left.connectors.map((name) => ({ value: `c:${name}`, name, group: "Connectors" })),
                ...left.skills.map((name) => ({ value: `s:${name}`, name, group: "Skills" })),
              ]}
            />
          </label>
        )}
        {shelf.connectors.length === 0 && shelf.skills.length === 0 && (
          <p className="text-[12px] text-ink-3">Nothing is in Catervas Skills & Connectors yet. Add a connector or skill there first.</p>
        )}
      </div>
      )}
    </div>
  );
}

/** The keys a job's connector still needs, kept by the job for its runs alone. */
function KeysForm({ jobId, name, keys, onDetail }: { jobId: string; name: string; keys: string[]; onDetail: (detail: JobDetail) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ready = keys.every((key) => (values[key] ?? "").trim() !== "");
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setProblem(null);
        try {
          onDetail(await store.setJobKeys(jobId, name, values));
          setValues({});
        } catch (error) {
          setProblem((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-[12px] text-wait-ink">This connector needs {keys.length === 1 ? "a key" : "keys"} before the job can use it.</p>
      {keys.map((key) => (
        <label key={key} className="block space-y-1">
          <span className="text-[12px] text-ink-2">{key}</span>
          <input
            type="password"
            autoComplete="off"
            className={`${FIELD} w-full`}
            value={values[key] ?? ""}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
        </label>
      ))}
      {problem && <p className="text-[12px] text-wait-ink">{problem}</p>}
      <Button type="submit" disabled={!ready || busy}>
        {busy ? "Keeping…" : "Keep for this job"}
      </Button>
    </form>
  );
}
