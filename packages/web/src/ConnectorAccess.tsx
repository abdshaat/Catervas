import { Ban, Check, ChevronRight, CircleHelp, Info, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  KIND_LABELS,
  KIND_MEANINGS,
  type AccessCategoryView,
  type AccessChange,
  type AccessConnectorView,
  type AccessLevel,
  type AccessView,
} from "@catervas/core";
import {
  FIRST_DAY_TITLE,
  FIRST_DAY_WORDS,
  LEVELS,
  LEVEL_WORDS,
  accessSentence,
  firstDayShown,
  markFirstDayShown,
  noteStorage,
  showsFirstDayNote,
  splitBySeen,
  toolWords,
  unseenWords,
  differentWords,
  loosenedBy,
  looseningQuestion,
  sharedLevel,
} from "./connectorAccess";
import { store } from "./store";
import { Button } from "./ui";

/**
 * The Access screen's levels: what an agent, or every agent of a workspace, may do with each connector's categories
 * of tools. A change counts at once, with no Save button and no restart. See the page "Levels of access to
 * connectors: the screen design".
 */
export function ConnectorAccess({
  holderId,
  holderName,
  forWorkspace = false,
  approvals,
  connectorNames,
  onOpenSafety,
}: {
  holderId: string;
  holderName: string;
  forWorkspace?: boolean;
  /** The agent's Safety setting, so that the screen reads again when it changes. */
  approvals?: string;
  /** The names of the holder's connectors, so that the screen reads again when one is added or taken away. */
  connectorNames: string;
  onOpenSafety?: () => void;
}) {
  const [view, setView] = useState<AccessView | null>(null);
  // The first-day note shows the first time a person opens Access with a connector there, and stays for that visit.
  const [firstDay, setFirstDay] = useState(false);
  const connectorCount = view?.connectors.length ?? 0;
  useEffect(() => {
    const storage = noteStorage();
    if (showsFirstDayNote({ offered: true, connectors: connectorCount, shown: firstDayShown(storage) })) {
      setFirstDay(true);
      markFirstDayShown(storage);
    }
  }, [connectorCount]);

  useEffect(() => {
    let current = true;
    void store.accessOf(holderId).then((found) => {
      if (current && found) setView(found);
    });
    return () => {
      current = false;
    };
  }, [holderId, approvals, connectorNames]);

  async function change(connector: string, what: AccessChange): Promise<boolean> {
    const changed = await store.setAccess(holderId, connector, what);
    if (changed) setView(changed);
    return changed !== undefined;
  }

  if (view === null) return <p className="text-[13px] text-ink-3">Reading the levels…</p>;
  if (view.connectors.length === 0) {
    return (
      <p className="max-w-prose text-[13px] text-ink-3">
        {forWorkspace ? "The workspace has no connectors yet." : `${holderName} has no connectors yet.`}
      </p>
    );
  }

  const { seen, unseen } = splitBySeen(view.connectors);
  return (
    <div className="space-y-3">
      {firstDay && <FirstDayNote />}
      <p className="max-w-prose text-[13px] text-ink-2">
        Each kind of tool has a level. <strong>Denied</strong> means never. <strong>Ask</strong> means{" "}
        {forWorkspace ? "an agent asks" : `${holderName} asks`} you first. <strong>Always allow</strong> means it goes ahead
        with no question. A change counts at once.
      </p>
      {view.allowsEverything && (
        <p className="max-w-prose rounded-md bg-sunken px-3 py-2 text-[13px] text-ink-2">
          {holderName} is set to Allow everything, so categories at Ask run without asking. Denied still refuses.{" "}
          {onOpenSafety && (
            <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={onOpenSafety}>
              Change in Safety
            </button>
          )}
        </p>
      )}
      {seen.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {seen.map((connector) => (
            <ConnectorRow
              key={connector.connector}
              connector={connector}
              holderName={holderName}
              forWorkspace={forWorkspace}
              allowsEverything={view.allowsEverything}
              onChange={(what) => change(connector.connector, what)}
            />
          ))}
        </ul>
      )}
      {/* A connector whose tools Catervas has not seen yet has nothing to set, so it gets no row of its own. */}
      {unseen.length > 0 && (
        <p className="max-w-prose text-[13px] text-ink-3">
          {unseenWords(
            unseen.map((connector) => connector.title),
            holderName,
            forWorkspace,
          )}
        </p>
      )}
    </div>
  );
}

/**
 * The blue first-day note: agents now ask before they send, change or delete with a connector. The Access screen
 * shows it once; the workspace's Home shows it with a link here and a button that closes it.
 */
export function FirstDayNote({ action, onClose }: { action?: React.ReactNode; onClose?: () => void }) {
  return (
    <div role="note" className="flex max-w-prose items-start gap-2 rounded-md bg-work-soft px-3 py-2 text-[13px] text-work-ink">
      <Info size={15} aria-hidden className="mt-0.5 shrink-0" />
      <p className="min-w-0 flex-1">
        <strong className="font-semibold">{FIRST_DAY_TITLE}</strong> {FIRST_DAY_WORDS}
        {action && <> {action}</>}
      </p>
      {onClose && (
        <button type="button" aria-label="Close the note about levels of access" onClick={onClose} className="shrink-0 rounded p-0.5 hover:bg-hover">
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * The first-day note on a workspace's Home, with a link to the levels: the workspace's own when it has connectors,
 * otherwise those of its first agent that has some. It shows until it is closed here or shown on an Access screen.
 */
export function FirstDayHomeNote({
  offered,
  workspaceConnectors,
  members,
  onOpenWorkspaceAccess,
}: {
  offered: boolean;
  workspaceConnectors: number;
  members: { id: string; connectors: unknown[] }[];
  onOpenWorkspaceAccess: () => void;
}) {
  const [closed, setClosed] = useState(false);
  const withOwn = members.find((member) => member.connectors.length > 0);
  const connectors = workspaceConnectors + (withOwn ? 1 : 0);
  if (closed || !showsFirstDayNote({ offered, connectors, shown: firstDayShown(noteStorage()) })) return null;
  const open = () => {
    if (workspaceConnectors > 0 || !withOwn) onOpenWorkspaceAccess();
    else store.openSettings(withOwn.id, "access");
  };
  return (
    <FirstDayNote
      action={
        <button type="button" className="font-medium underline underline-offset-2" onClick={open}>
          Open the levels
        </button>
      }
      onClose={() => {
        markFirstDayShown(noteStorage());
        setClosed(true);
      }}
    />
  );
}

function ConnectorRow({
  connector,
  holderName,
  forWorkspace,
  allowsEverything,
  onChange,
}: {
  connector: AccessConnectorView;
  holderName: string;
  forWorkspace: boolean;
  allowsEverything: boolean;
  onChange: (what: AccessChange) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-hover"
      >
        <ChevronRight size={15} aria-hidden className={`mt-0.5 shrink-0 text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-[13px] font-medium">
            {connector.title}
            {connector.inherited && <span className="font-normal text-[12px] text-ink-3">Given to the workspace</span>}
            {connector.newTools > 0 && (
              <span className="rounded-full bg-work-soft px-1.5 text-[11px] font-medium text-work-ink">
                {connector.newTools} new {connector.newTools === 1 ? "tool" : "tools"}
              </span>
            )}
          </span>
          <span className="block text-[12px] text-ink-2">{accessSentence(connector, allowsEverything)}</span>
        </span>
      </button>
      {open && (
        <div id={panel} className="space-y-3 border-t border-line px-3 py-3">
          <AllAtOnce connector={connector} holderName={forWorkspace ? "every agent of the workspace" : holderName} onChange={onChange} />
          <ul className="space-y-3">
            {connector.categories.map((category) => (
              <CategoryRow
                key={category.name}
                connector={connector}
                category={category}
                forWorkspace={forWorkspace}
                allowsEverything={allowsEverything}
                onChange={onChange}
              />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/** "Set every category at once": stricter happens at once, looser asks first and names what would change. */
function AllAtOnce({
  connector,
  holderName,
  onChange,
}: {
  connector: AccessConnectorView;
  holderName: string;
  onChange: (what: AccessChange) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState<AccessLevel | null>(null);
  if (connector.categories.length === 0) return null;
  const shared = sharedLevel(connector);
  const setAll = (level: AccessLevel) =>
    onChange({ levels: Object.fromEntries(connector.categories.map((category) => [category.name, level])) });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] text-ink-2">
          Set every category of {connector.title} at once{shared === null && <span className="text-ink-3"> · Now mixed</span>}
        </span>
        <LevelControl
          label={`Every category of ${connector.title}`}
          level={shared}
          onChoose={(level) => {
            if (loosenedBy(connector, level).length > 0) setAsking(level);
            else void setAll(level);
          }}
        />
      </div>
      {asking !== null && (
        <div role="alertdialog" aria-label="Make it looser?" className="rounded-md border border-line bg-raised p-3">
          <p className="text-[13px]">{looseningQuestion(connector, asking, holderName)}</p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="primary"
              onClick={() => {
                void setAll(asking);
                setAsking(null);
              }}
            >
              Yes, set every category
            </Button>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function CategoryRow({
  connector,
  category,
  forWorkspace,
  allowsEverything,
  onChange,
}: {
  connector: AccessConnectorView;
  category: AccessCategoryView;
  forWorkspace: boolean;
  allowsEverything: boolean;
  onChange: (what: AccessChange) => Promise<boolean>;
}) {
  const [saved, setSaved] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [said, setSaid] = useState("");
  const newTools = category.tools.filter((tool) => tool.isNew);
  const different = differentWords(category);

  async function choose(level: AccessLevel) {
    if (await onChange({ levels: { [category.name]: level } })) {
      setSaved(true);
      setSaid(`${category.name} is now ${LEVEL_WORDS[level]}`);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  function openTools() {
    setShowTools(!showTools);
    // Opening the list clears the mark for new tools.
    if (!showTools && newTools.length > 0) void onChange({ looked: newTools.map((tool) => tool.name) });
  }

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1.5">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-[13px] font-medium">
          {category.name}
          {/* A category sorted by its tools' own hints is named by its kind, so the kind is shown only when it adds something. */}
          {category.name !== KIND_LABELS[category.kind] && (
            <span className="ml-2 text-[11px] font-normal uppercase tracking-wide text-ink-3">{KIND_LABELS[category.kind]}</span>
          )}
        </div>
        <div className="text-[12px] text-ink-3">{category.meaning ?? KIND_MEANINGS[category.kind]}</div>
        <button type="button" aria-expanded={showTools} onClick={openTools} className="text-[12px] text-ink-2 underline-offset-2 hover:underline">
          {category.tools.length} {category.tools.length === 1 ? "tool" : "tools"}
          {newTools.length > 0 && <span className="ml-1 text-work-ink">· {newTools.length} new to look at</span>}
        </button>
        {different && (
          <div className="text-[12px] text-ink-2">
            {different}{" "}
            <button
              type="button"
              className="font-medium text-ink underline underline-offset-2"
              onClick={() => void onChange({ levels: { [category.name]: null } })}
            >
              Use the workspace's level
            </button>
          </div>
        )}
        {forWorkspace && category.agentsWithOwn > 0 && (
          <div className="text-[12px] text-ink-3">
            {category.agentsWithOwn} {category.agentsWithOwn === 1 ? "agent has its" : "agents have their"} own level
          </div>
        )}
        {showTools && <ToolList connector={connector} category={category} onChange={onChange} />}
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        {saved && <span className="text-[12px] text-run-ink">Saved</span>}
        {allowsEverything && category.level === "ask" && <span className="text-[12px] text-ink-3">Runs without asking</span>}
        <LevelControl label={category.name} level={category.level} onChoose={(level) => void choose(level)} />
        <span className="sr-only" aria-live="polite">
          {said}
        </span>
      </div>
    </li>
  );
}

function ToolList({
  connector,
  category,
  onChange,
}: {
  connector: AccessConnectorView;
  category: AccessCategoryView;
  onChange: (what: AccessChange) => Promise<boolean>;
}) {
  const others = connector.categories.filter((each) => each.name !== category.name);
  return (
    <div className="mt-1.5 space-y-1 rounded-md bg-sunken p-2">
      <ul className="space-y-1">
        {category.tools.map((tool) => (
          <li key={tool.name} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
            {/* The name as words first, then the tool's own name, and what the service says it does. */}
            <span className="min-w-0">
              <span className="text-ink">{toolWords(tool.name)}</span>{" "}
              <code className="font-mono text-[11px] text-ink-3">{tool.name}</code>
              {tool.description && <span className="block max-w-prose text-ink-3 line-clamp-2">{tool.description}</span>}
            </span>
            {tool.isNew && <span className="text-work-ink">new</span>}
            {tool.moved && <span className="text-ink-3">moved by you</span>}
            {connector.movesHere && others.length > 0 && (
              <select
                aria-label={`Move ${tool.name} to another category`}
                className="ml-auto rounded border border-line bg-surface px-1 py-0.5 text-[12px]"
                value=""
                onChange={(event) => {
                  const to = event.target.value;
                  if (to) void onChange({ moves: { [tool.name]: to } });
                }}
              >
                <option value="">Move to…</option>
                {others.map((each) => (
                  <option key={each.name} value={each.name}>
                    {each.name}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
      </ul>
      {connector.movesHere ? (
        <p className="text-[11px] text-ink-3">A tool you move stays where you put it when Catervas is updated.</p>
      ) : (
        <p className="text-[11px] text-ink-3">This connector's tools are moved in the workspace's settings.</p>
      )}
    </div>
  );
}

const LEVEL_TONE: Record<AccessLevel, string> = {
  denied: "bg-idle-soft text-idle-ink",
  ask: "bg-wait-soft text-wait-ink",
  allow: "bg-run-soft text-run-ink",
};

function LevelIcon({ level }: { level: AccessLevel }) {
  if (level === "allow") return <Check size={13} aria-hidden />;
  if (level === "ask") return <CircleHelp size={13} aria-hidden />;
  return <Ban size={13} aria-hidden />;
}

/**
 * Three joined buttons, Denied, Ask and Always allow, always in that order. It is a group of radio choices, so the
 * arrow keys move between them and a screen reader reads "Send mail, level, Ask, 2 of 3". `level` null chooses none.
 */
function LevelControl({ label, level, onChoose }: { label: string; level: AccessLevel | null; onChoose: (level: AccessLevel) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={`${label}, level`} className="inline-flex shrink-0 rounded-lg border border-line p-0.5 max-sm:w-full">
      {LEVELS.map((each) => (
        <label
          key={each}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus max-sm:min-h-11 max-sm:flex-1 max-sm:justify-center ${
            level === each ? `${LEVEL_TONE[each]} font-medium` : "text-ink-3 hover:bg-hover hover:text-ink"
          }`}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={level === each}
            onChange={() => onChoose(each)}
          />
          <LevelIcon level={each} />
          {LEVEL_WORDS[each]}
        </label>
      ))}
    </div>
  );
}
