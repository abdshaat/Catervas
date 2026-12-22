import { useState } from "react";
import type { AgentView, SkillCatalogEntry, SkillInfo } from "@catervas/daemon";
import { CatalogPicker } from "./Catalog";
import { CategoryMark, Directory, RowGrid, Shelf } from "./Directory";
import { DIRECTORY_CATEGORIES, directoryCategory } from "./directoryLogic";
import { pageOf } from "./paging";
import type { Holder } from "./Settings";
import { skillLibrary, type LibrarySkill } from "./skillLibrary";
import { store } from "./store";
import { Button, ConfirmButton, Pager, Switch } from "./ui";

/**
 * Every skill one agent or workspace could have, under its headings, each
 * with a switch. Switching one on gives the holder its own copy, putting a
 * ready-made skill on the shelf first when it is not there yet. Switching it
 * off takes the holder's copy away and touches no one else. A skill that an
 * agent has through its workspace shows as on, and is switched off on the
 * workspace's page.
 */
export function SkillLibrary({
  holder,
  shelf,
  catalog,
}: {
  holder: Holder;
  shelf: SkillInfo[];
  catalog: SkillCatalogEntry[];
}) {
  // A switch waits for its change to arrive before it can be pressed again.
  const [busy, setBusy] = useState<string[]>([]);
  // A skill whose only copy is the holder's own asks before it is switched off.
  const [confirming, setConfirming] = useState<string | null>(null);
  const entries = skillLibrary({
    catalog,
    shelf,
    own: holder.skills,
    inherited: holder.inheritedSkills ?? [],
  });

  async function change(skill: LibrarySkill, on: boolean) {
    setBusy((names) => [...names, skill.name]);
    try {
      if (!on) await store.detachSkill(holder.id, skill.name);
      else if (skill.readyMade) await store.giveCatalogSkill(holder.id, skill.name);
      else await store.attachSkill(holder.id, skill.name);
    } finally {
      setBusy((names) => names.filter((name) => name !== skill.name));
    }
  }

  return (
    <CatalogPicker<LibrarySkill & { note?: string }>
      alwaysOpen
      logos={false}
      kind="skills"
      entries={entries.map((entry) => ({
        ...entry,
        note:
          entry.state === "workspace" && holder.group
            ? `On for every agent in the workspace “${holder.group.name}”.`
            : undefined,
      }))}
      filter={{ label: "Switched on", test: (entry) => entry.state !== "off" }}
      renderAction={(entry) =>
        confirming === entry.name ? (
          <span role="group" aria-label={`Switch off ${entry.title}?`} className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="text-[12px] text-ink-2">This is its only copy. It goes for good.</span>
            <span className="flex gap-1.5">
              <Button dense onClick={() => setConfirming(null)}>
                Keep
              </Button>
              <Button
                dense
                variant="danger"
                onClick={() => {
                  setConfirming(null);
                  void change(entry, false);
                }}
              >
                Switch off and delete
              </Button>
            </span>
          </span>
        ) : (
        <Switch
          on={entry.state !== "off"}
          disabled={entry.state === "workspace" || busy.includes(entry.name)}
          label={
            entry.state === "workspace"
              ? `${entry.title}: on through the workspace`
              : `${entry.title}: ${entry.state === "on" ? "on" : "off"}`
          }
          onChange={(on) => (!on && entry.lastCopy ? setConfirming(entry.name) : void change(entry, on))}
        />
        )
      }
    />
  );
}

/**
 * The Skills tab of an agent, drawn like its Connectors tab (idea 13 on the page "Product Ideas", 25 November 2026):
 * first the skills the agent has, as rows with a way to switch each off, and below them the directory itself, only
 * its skills, adding to this agent alone.
 */
export function SkillsPage({
  agent,
  shelf,
  catalog,
  restartWaiting,
}: {
  agent: AgentView;
  shelf: SkillInfo[];
  catalog: SkillCatalogEntry[];
  restartWaiting: boolean;
}) {
  const held = skillLibrary({ catalog, shelf, own: agent.skills, inherited: agent.inheritedSkills }).filter((entry) => entry.state !== "off");
  const [pageNumber, setPageNumber] = useState(1);
  const [showAll, setShowAll] = useState(false);
  const page = pageOf(held, pageNumber, 6);
  const fromWorkspace = held.filter((entry) => entry.state === "workspace").length;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container max-w-5xl space-y-10 px-4 pt-5 pb-12 md:px-6">
        {restartWaiting && agent.state === "running" && (
          <div className="sticky top-0 z-10 -mt-5 bg-canvas pt-5 pb-2">
            <div role="status" className="notice flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1">
                Changes are waiting. They take effect when the agent restarts.
              </span>
              <Button variant="primary" onClick={() => void store.lifecycle(agent.id, "restart")}>
                Restart now
              </Button>
            </div>
          </div>
        )}
        <Shelf
          title={`Switched on for ${agent.name}`}
          note={
            held.length === 0
              ? "Nothing yet."
              : `Changes apply on the next start.${
                  fromWorkspace > 0 && agent.group ? ` The ones from “${agent.group.name}” are switched off on the workspace's screen.` : ""
                }`
          }
        >
          {page.pages > 1 && (
            <div className="flex flex-col gap-2 py-1 @2xl:flex-row @2xl:items-center @2xl:gap-4">
              <Button dense variant="primary" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Back to pages" : "View all included skills"}
              </Button>
              {showAll ? (
                <span role="status" className="text-[12px] text-ink-2">All {held.length} skills</span>
              ) : (
                <Pager page={page} label="included skills" onPage={setPageNumber} className="flex-1" />
              )}
            </div>
          )}
          {held.length > 0 && (
            <RowGrid>
              {(showAll ? held : page.items).map((entry) => (
                <HeldSkill key={entry.name} agent={agent} entry={entry} />
              ))}
            </RowGrid>
          )}
        </Shelf>
        <Directory
          only="skill"
          forAgent={agent}
          title="Add a skill"
          intro="A skill is a set of instructions the agent reads only when a task calls for it, so many skills do not slow it down."
        />
      </div>
    </div>
  );
}

/** One skill the agent has: its mark, name and what it does, where it comes from, and a way to switch it off. */
function HeldSkill({ agent, entry }: { agent: AgentView; entry: LibrarySkill }) {
  const [busy, setBusy] = useState(false);
  const category = directoryCategory({ kind: "skill", name: entry.name, heading: entry.category, yours: !entry.readyMade });
  const where = DIRECTORY_CATEGORIES.find((each) => each.id === category)!.title;
  const off = async () => {
    setBusy(true);
    try {
      await store.detachSkill(agent.id, entry.name);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="px-2 pt-3">
      <div className="rule flex items-start gap-3.5 border-b border-line pb-3">
        <span className="pt-0.5">
          <CategoryMark category={category} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-5 font-medium" title={entry.title}>
            {entry.title}
          </span>
          <span className="block truncate text-[13px] leading-5 text-ink-2" title={entry.description}>
            {entry.description || "A skill you added."}
          </span>
          <span className="block truncate text-[12px] leading-5 text-ink-3">
            {where}
            {"  ·  "}
            {entry.state === "workspace" && agent.group ? `From the workspace “${agent.group.name}”` : "On for this agent"}
          </span>
        </span>
        {entry.state === "on" && (
          <span className="flex shrink-0 items-center">
            {entry.lastCopy ? (
              <ConfirmButton
                dense
                aria-label={`Switch off ${entry.title}`}
                question="This is its only copy. It goes for good."
                confirmLabel="Switch off and delete"
                onConfirm={() => void off()}
              >
                Switch off
              </ConfirmButton>
            ) : (
              <Button dense variant="quiet" disabled={busy} aria-label={`Switch off ${entry.title}`} onClick={() => void off()}>
                {busy ? "Switching off…" : "Switch off"}
              </Button>
            )}
          </span>
        )}
      </div>
    </li>
  );
}
