import { Check, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AgentView, HomeSkill, SkillCatalogEntry, SkillInfo } from "@catervas/daemon";
import { CatalogPicker } from "./Catalog";
import { AgentMark, CategoryMark, Directory, RowGrid, Shelf } from "./Directory";
import { DIRECTORY_CATEGORIES, directoryCategory } from "./directoryLogic";
import { NewSkill } from "./NewSkill";
import { pageOf } from "./paging";
import type { Holder } from "./Settings";
import { skillLibrary, type LibrarySkill } from "./skillLibrary";
import { SkillCard } from "./SkillCard";
import { store, type SkillSource } from "./store";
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
  const [opened, setOpened] = useState<LibrarySkill | null>(null);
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
    <>
    {opened && <OpenedSkill key={opened.name} entry={opened} holderId={holder.id} shelf={shelf} onClose={() => setOpened(null)} />}
    <CatalogPicker<LibrarySkill & { note?: string }>
      onOpen={setOpened}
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
    </>
  );
}

/** A skill's category in the directory, and its name there. */
function placeOf(entry: LibrarySkill) {
  const category = directoryCategory({ name: entry.name, heading: entry.category, yours: !entry.readyMade });
  return { category, title: DIRECTORY_CATEGORIES.find((each) => each.id === category)!.title };
}

/** Where a skill's files are read from: whoever has it, or else the shelf or the ready-made ones. */
export function sourceOf(entry: Pick<LibrarySkill, "name" | "state" | "readyMade">, holderId: string, shelf: SkillInfo[]): SkillSource {
  if (entry.state !== "off") return { id: holderId };
  return entry.readyMade && !shelf.some((skill) => skill.name === entry.name) ? "catalog" : "shelf";
}

/** A skill of a list with a switch beside each, opened to be read. It is switched on and off in the list. */
export function OpenedSkill({ entry, holderId, shelf, onClose }: { entry: LibrarySkill; holderId: string; shelf: SkillInfo[]; onClose: () => void }) {
  const place = placeOf(entry);
  return (
    <SkillCard
      name={entry.name}
      title={entry.title}
      from={sourceOf(entry, holderId, shelf)}
      mark={<CategoryMark category={place.category} />}
      meta={["Skill", place.title]}
      description={entry.description}
      foot={entry.source && <SourceLink source={entry.source} />}
      onClose={onClose}
    />
  );
}

function SourceLink({ source }: { source: string }) {
  return (
    <a href={source} target="_blank" rel="noreferrer" className="block underline">
      Where it comes from
    </a>
  );
}

/**
 * The skills in an agent's own home folder. The agent can make one at any time, so they are read again when the person
 * comes back to the page, and when the agent starts, stops or gets another skill. An agent at work changes far more
 * often than that, and reading them compares each with the shared one.
 */
function useHomeSkills(agent: AgentView): [HomeSkill[], () => Promise<void>] {
  const [skills, setSkills] = useState<HomeSkill[]>([]);
  const again = useCallback(async () => setSkills(await store.homeSkills(agent.id)), [agent.id]);
  const given = agent.skills.join(" ");
  useEffect(() => {
    void again();
  }, [again, agent.state, given]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "visible") return;
      void again();
      void store.refreshShelf();
    };
    void store.refreshShelf();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [again]);
  return [skills, again];
}

/**
 * The Skills tab of an agent, drawn like the directory (idea 13 on the page "Product Ideas", 25 November 2026):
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
  const [homeSkills, readAgain] = useHomeSkills(agent);
  const library = skillLibrary({ catalog, shelf, own: agent.skills, inherited: agent.inheritedSkills, made: homeSkills }).filter((entry) => entry.state !== "off");
  const made = library.filter((entry) => entry.state === "made");
  const held = library.filter((entry) => entry.state !== "made");
  const [opened, setOpened] = useState<string | null>(null);
  const openedEntry = library.find((entry) => entry.name === opened);
  const [pageNumber, setPageNumber] = useState(1);
  const [showAll, setShowAll] = useState(false);
  const [writing, setWriting] = useState(false);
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
        {made.length > 0 && (
          <Shelf title={`${agent.name}'s own skills`} note="In its home folder, where the agent or its program put them. They are always on.">
            <RowGrid>
              {made.map((entry) => (
                <HeldSkill
                  key={entry.name}
                  agent={agent}
                  entry={entry}
                  home={homeSkills.find((skill) => skill.name === entry.name)}
                  onOpen={() => setOpened(entry.name)}
                  onChanged={readAgain}
                />
              ))}
            </RowGrid>
          </Shelf>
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
                <HeldSkill key={entry.name} agent={agent} entry={entry} onOpen={() => setOpened(entry.name)} onChanged={readAgain} />
              ))}
            </RowGrid>
          )}
        </Shelf>
        <Directory
          forAgent={agent}
          own={made.map((entry) => entry.name)}
          title="Add a skill"
          intro="A skill is a set of instructions the agent reads only when a task calls for it, so many skills do not slow it down."
          actions={
            <Button variant="primary" className="!h-10" icon={<Plus size={15} aria-hidden />} onClick={() => setWriting(true)}>
              Write your own skill
            </Button>
          }
        />
      </div>
      {writing && (
        <NewSkill
          intro={`Instructions ${agent.name} reads when a task needs them. You can give the skill to other agents in Catervas Skills.`}
          onAdded={(name) => void store.attachSkill(agent.id, name)}
          onClose={() => setWriting(false)}
        />
      )}
      {openedEntry && (
        <HeldSkillCard
          key={openedEntry.name}
          agent={agent}
          entry={openedEntry}
          home={homeSkills.find((skill) => skill.name === openedEntry.name)}
          onChanged={readAgain}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

/** What the agent's own skill is to Catervas Skills, in a few words. */
export function shelfWords(home: HomeSkill): string {
  if (home.changed) return "Newer than the shared one";
  if (home.onShelf) return "Shared in Catervas Skills";
  return "Only this agent has it";
}

/** Take a skill away from the agent: switch off its copy, or delete its own. */
function TakeAway({ agent, entry, onChanged, onDone }: { agent: AgentView; entry: LibrarySkill; onChanged: () => Promise<void>; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const off = async () => {
    setBusy(true);
    try {
      await store.detachSkill(agent.id, entry.name);
      await onChanged();
      onDone?.();
    } finally {
      setBusy(false);
    }
  };
  const words = entry.state === "made" ? "Delete" : "Switch off";
  if (entry.state === "made" || entry.lastCopy) {
    return (
      <ConfirmButton
        dense
        aria-label={`${words} ${entry.title}`}
        question={entry.lastCopy ? "This is its only copy. It goes for good." : "The shared copy stays."}
        confirmLabel={entry.state === "made" ? "Delete" : "Switch off and delete"}
        onConfirm={() => void off()}
      >
        {words}
      </ConfirmButton>
    );
  }
  return (
    <Button dense variant="quiet" disabled={busy} aria-label={`Switch off ${entry.title}`} onClick={() => void off()}>
      {busy ? "Switching off…" : "Switch off"}
    </Button>
  );
}

/**
 * One skill the agent has: its mark, name and what it does, and where it comes from. Pressing it opens its card. At its
 * end is the one thing to do with it: switch it off, or, for the agent's own, share it.
 */
function HeldSkill({
  agent,
  entry,
  home,
  onOpen,
  onChanged,
}: {
  agent: AgentView;
  entry: LibrarySkill;
  home?: HomeSkill;
  onOpen: () => void;
  onChanged: () => Promise<void>;
}) {
  const place = placeOf(entry);
  return (
    <li className="relative rounded-xl px-2 transition-colors hover:bg-hover">
      <div className="rule flex items-start gap-3 border-b border-line">
      {/* The button covers the whole row, and what stands at the row's end lies above it. */}
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3.5 py-3 text-left before:absolute before:inset-0 before:rounded-xl focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-[var(--color-focus)]">
        <span className="pt-0.5">{home ? <AgentMark agent={agent} /> : <CategoryMark category={place.category} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-5 font-medium" title={entry.title}>
            {entry.title}
          </span>
          <span className="block truncate text-[13px] leading-5 text-ink-2" title={entry.description}>
            {entry.description || "A skill you added."}
          </span>
          <span className="block truncate text-[12px] leading-5 text-ink-3">
            {home ? shelfWords(home) : `${place.title}  ·  ${entry.state === "workspace" && agent.group ? `From the workspace “${agent.group.name}”` : "On for this agent"}`}
          </span>
        </span>
      </button>
      {entry.state === "on" && (
        <span className="relative flex shrink-0 items-center pt-3">
          <TakeAway agent={agent} entry={entry} onChanged={onChanged} />
        </span>
      )}
      {home && (!home.onShelf || home.changed) && home.cannot === null && (
        <span className="relative flex shrink-0 items-center pt-3">
          <ShareButton agent={agent} home={home} onChanged={onChanged} dense />
        </span>
      )}
      </div>
    </li>
  );
}

/** Puts the agent's own skill in Catervas Skills, or its newer one in place of its older. */
function ShareButton({ agent, home, onChanged, onShared, dense }: { agent: AgentView; home: HomeSkill; onChanged: () => Promise<void>; onShared?: () => void; dense?: boolean }) {
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    try {
      const shared = await store.shelveSkill(agent.id, home.name, home.changed);
      await onChanged();
      if (shared) onShared?.();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      dense={dense}
      variant={dense ? "plain" : "primary"}
      disabled={busy}
      aria-label={home.changed ? `Update the shared ${home.name}` : `Share ${home.name} with other agents`}
      title={home.changed ? "Put this newer one in place of the shared one" : "Put it in Catervas Skills, where you can give it to other agents"}
      onClick={() => void share()}
    >
      {busy ? (home.changed ? "Updating…" : "Sharing…") : home.changed ? "Update" : dense ? "Share" : "Share with other agents"}
    </Button>
  );
}

/** A skill the agent has, opened from its row. */
function HeldSkillCard({
  agent,
  entry,
  home,
  onChanged,
  onClose,
}: {
  agent: AgentView;
  entry: LibrarySkill;
  home?: HomeSkill;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const place = placeOf(entry);
  const [shared, setShared] = useState(false);
  const canShare = home !== undefined && home.cannot === null && (!home.onShelf || home.changed);
  return (
    <SkillCard
      name={entry.name}
      title={entry.title}
      from={{ id: agent.id }}
      mark={home ? <AgentMark agent={agent} /> : <CategoryMark category={place.category} />}
      meta={["Skill", home ? shelfWords(home) : entry.state === "workspace" && agent.group ? `From the workspace “${agent.group.name}”` : `On for ${agent.name}`]}
      description={entry.description}
      action={
        canShare ? (
          <ShareButton agent={agent} home={home} onChanged={onChanged} onShared={() => setShared(true)} />
        ) : home?.onShelf ? (
          <span className="flex h-8 items-center gap-1.5 px-2 text-[13px] text-ink-2">
            <Check size={15} aria-hidden />
            Shared
          </span>
        ) : undefined
      }
      notice={
        home?.cannot ??
        (shared ? (
          <>
            It is in Catervas Skills now.{" "}
            <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={() => store.showPage("library")}>
              Give it to other agents
            </button>
          </>
        ) : undefined)
      }
      foot={
        <>
          {entry.source && <SourceLink source={entry.source} />}
          {entry.state === "workspace" ? <p>It is switched off on the workspace's page.</p> : <TakeAway agent={agent} entry={entry} onChanged={onChanged} onDone={onClose} />}
        </>
      }
      onClose={onClose}
    />
  );
}
