import { SkillsSymbol } from "./placeSymbols";
import { MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import type {
  AgentView,
  GroupView,
  SkillCatalogEntry,
  SkillInfo,
} from "@catervas/daemon";
import { AgentMark, Directory, EcosystemsSection, ItemDialog, ListRow, Modal, Shelf } from "./Directory";
import { directoryItems } from "./directoryLogic";
import { store } from "./store";
import { Button, ConfirmButton, FIELD, PageHeader } from "./ui";

/** One skill on the shelf, as the page lists it. */
interface ShelfEntry {
  name: string;
  title: string;
  description: string;
  /** For a skill that came from an agent: that agent. */
  by?: SkillInfo["by"];
  /** True when it is one that ships with Catervas. */
  readyMade: boolean;
}

/**
 * The page Catervas Skills: every skill, laid out as Claude's directory of plugins is. At the top are a search box
 * and a button to write a skill. Then come what is on this Catervas's shelf, the ready-made sets, and the directory's
 * rows and categories. Where this Catervas has no shelf, the shelf and the button are left out.
 */
export function Library({
  workspaceTargets,
  agents,
  groups,
  skills,
  skillCatalog,
  onBack,
  alwaysBack = false,
  shelf = true,
}: {
  /** Ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  skills: SkillInfo[];
  /** Those a skill can be given to. */
  workspaceTargets: ReadonlySet<string>;
  agents: AgentView[];
  groups: GroupView[];
  onBack: () => void;
  /** Show the way back on wide screens too, for when there is no left column. */
  alwaysBack?: boolean;
  /** Whether this Catervas has a shelf. Without one, the shelf and the button to write a skill are left out. */
  shelf?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const [allYours, setAllYours] = useState(false);
  const everyone = [
    ...agents.map((agent) => ({ id: agent.id, name: agent.name, skills: agent.skills })),
    ...groups.map((group) => ({ id: group.id, name: `${group.name} (workspace)`, skills: group.skills })),
  ];
  const recipients = everyone.filter((one) => workspaceTargets.has(one.id));
  const holders = (entry: ShelfEntry) => recipients.filter((one) => one.skills.includes(entry.name));

  const mine: ShelfEntry[] = shelf
    ? skills.map((skill) => ({
        name: skill.name,
        title: skillCatalog.find((entry) => entry.name === skill.name)?.title ?? skill.name,
        readyMade: skillCatalog.some((entry) => entry.name === skill.name),
        description: skill.description,
        by: skill.by,
      }))
    : [];
  // A skill opens on the same card as in every other list, read from the shelf.
  const managed = mine.some((entry) => entry.name === managing) ? directoryItems({ skillCatalog, skills }).find((item) => item.name === managing) : undefined;

  return (
    <main className="fade-in min-h-0 flex-1 overflow-y-auto">
      {/* The thin header of the redesign of 16 December 2026, as every other screen has. */}
      <PageHeader title="Catervas Skills" onBack={onBack} alwaysBack={alwaysBack} />
      <div className={`w-full max-w-[1120px] px-4 pt-6 pb-12 md:px-10 md:pt-8 mx-auto`}>
        <Directory
          headingLevel={1}
          title="Catervas Skills"
          intro={
            agents.length === 0
              ? "Make an agent to give these to. Each agent gets its own copy."
              : "A skill is a set of instructions that an agent reads when it needs them."
          }
          actions={
            shelf ? (
              <Button variant="primary" className="!h-10" icon={<Plus size={15} aria-hidden />} onClick={() => setAdding(true)}>
                Write a skill
              </Button>
            ) : undefined
          }
          lead={
            <>
              {mine.length > 0 && (
                <Shelf
                  title="Yours"
                  note="Not used until you give it to an agent."
                  onShowAll={!allYours && mine.length > YOURS_SHOWN ? () => setAllYours(true) : undefined}
                >
                  <ul className="-mx-2 [&>li:last-child_.rule]:border-transparent">
                    {(allYours ? mine : mine.slice(0, YOURS_SHOWN)).map((entry) => {
                      const given = holders(entry);
                      const maker = entry.by && agents.find((agent) => agent.id === entry.by!.id);
                      return (
                        <ListRow
                          key={entry.name}
                          mark={maker ? <AgentMark agent={maker} /> : <SkillMark />}
                          title={entry.title}
                          description={entry.description}
                          meta={[
                            entry.by ? `Made by ${entry.by.name}` : entry.readyMade ? "Ready-made" : "Written here",
                            given.length === 0 ? (entry.by ? "Not given to another agent yet" : "Not given to an agent here yet") : `Given to ${given.map((one) => one.name).join(", ")}`,
                          ]}
                          onOpen={() => setManaging(entry.name)}
                          end={
                            <Button
                              variant="quiet"
                              iconOnly
                              aria-label={`Give or remove ${entry.title}`}
                              onClick={() => setManaging(entry.name)}
                            >
                              <MoreHorizontal size={16} aria-hidden />
                            </Button>
                          }
                        />
                      );
                    })}
                  </ul>
                  {!allYours && mine.length > YOURS_SHOWN && (
                    <p className="pl-[52px] pt-2 text-[13px] text-ink-3">
                      {mine
                        .slice(YOURS_SHOWN, YOURS_SHOWN + 3)
                        .map((entry) => entry.title)
                        .join(", ")}
                      {mine.length > YOURS_SHOWN + 3 ? ` and ${mine.length - YOURS_SHOWN - 3} more` : ""}
                    </p>
                  )}
                </Shelf>
              )}
              <EcosystemsSection />
            </>
          }
          footer={
            shelf ? (
              <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface px-6 py-5">
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-semibold">Not in this list?</h3>
                  <p className="text-[13px] text-ink-2">
                    Write your own skill.
                  </p>
                </div>
                <Button onClick={() => setAdding(true)}>Write a skill</Button>
              </section>
            ) : undefined
          }
        />
      </div>
      {adding && (
        <Modal label="Write a skill" onClose={() => setAdding(false)}>
          <h2 className="pr-8 text-[16px] font-semibold">Write a skill</h2>
          <p className="mt-1 pr-8 text-[13px] text-ink-2">Instructions an agent reads when a task needs them.</p>
          <div className="mt-4">
            <NewSkill onClose={() => setAdding(false)} />
          </div>
        </Modal>
      )}
      {managed && (
        <ItemDialog
          key={managed.name}
          item={managed}
          foot={
            <ConfirmButton
              dense
              aria-label={`Remove ${managed.title}`}
              question="Agents that have it keep their copy."
              confirmLabel="Remove"
              onConfirm={() => {
                setManaging(null);
                void store.removeSkill(managed.name);
              }}
            >
              Remove from Catervas
            </ConfirmButton>
          }
          onClose={() => setManaging(null)}
        />
      )}
    </main>
  );
}

/** How many of the shelf's entries show before its "Show all". */
const YOURS_SHOWN = 4;

/** The mark of a skill written here. */
function SkillMark({ size = 36 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-sunken text-ink-2"
      style={{ width: size, height: size }}
    >
      <SkillsSymbol size={size * 0.6} />
    </span>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {hint && <p className="text-[12px] text-ink-2">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

function NewSkill({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");

  const close = onClose;

  async function submit() {
    if (await store.addSkill({ name, description, body })) close();
  }

  // A box of spaces passes the browser's "required", so the trimmed text is what counts.
  const ready = name.trim() !== "" && description.trim() !== "" && body.trim() !== "";

  return (
    <form
      className="space-y-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field
        id="skill-name"
        label="Name"
        hint="Lowercase letters, digits and dashes."
      >
        <input
          id="skill-name"
          value={name}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="code-review"
          className={FIELD}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field
        id="skill-description"
        label="When to use it"
        hint="One sentence. The agent reads this to decide whether the skill applies."
      >
        <input
          id="skill-description"
          value={description}
          required
          className={FIELD}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <Field id="skill-body" label="Instructions">
        <textarea
          id="skill-body"
          value={body}
          required
          rows={8}
          className={`${FIELD} font-mono text-[12px]`}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          Add skill
        </Button>
      </div>
    </form>
  );
}
