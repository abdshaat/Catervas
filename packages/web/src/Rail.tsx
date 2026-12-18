import type { WorkspaceColour } from "@catervas/core";
import { newAgentChoices } from "./cloudWords";
import { ArrowDown, ArrowUp, ArrowUpRight, FileText, FolderPlus, MoreHorizontal, Pencil, Plus, Presentation, Settings as SettingsIcon, Sheet, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AgentView, GroupBoard, GroupView, HarnessView } from "@catervas/daemon";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator, useDismiss } from "./Menu";
import { store, useCatervas } from "./store";
import { addAgentRefusal } from "./people";
import { WorkspaceDeleteQuestion } from "./WorkspaceDelete";
import { FOLDER_TONE, MAKE_TONE, WHITEBOARD_TONE } from "./itemIcon";
import { Button, Cato, FIELD } from "./ui";
import { HarnessLogo, ImportQuestion, WhereQuestion, type Where } from "./Welcome";
import { workspacePrograms } from "./workspaceProgram";
import { PROGRAM_WORDS } from "./WorkspaceProgram";
import { NameForm as RenameForm } from "./Folders";
import { itemsOf, MAKE_PLACEHOLDER, type Makeable } from "./workspaceItems";

/*
 * What the old side list beside the dark rail shared with the rest of the dashboard: a workspace's mark, the menus of
 * a workspace and a whiteboard, and the New agent menu. The side list itself gave way to Sidebar.tsx on 16 December 2026.
 */

/** Ctrl+K on Windows and Linux, ⌘K on a Mac. */
export const COMMAND_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

/** How many approvals and questions in a chat are waiting for the person, across all agents. */
export function waitingCount(agents: AgentView[]): number {
  return agents.reduce((total, agent) => total + agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0), 0);
}

/**
 * A workspace's mark: its logo, or its first letter in white on a tile of the workspace's colour. The same colour is
 * on the tufts of its agents' Cato, so that a person sees at a glance which project something belongs to. The name is
 * always beside the mark, so the colour never carries the meaning alone. A mark with no colour, such as for a
 * workspace the dashboard has not heard of yet, is a grey tile.
 */
export function WorkspaceMark({
  name,
  logo,
  colour,
  size = 20,
}: {
  name: string;
  logo: string | null;
  colour?: WorkspaceColour;
  size?: number;
}) {
  // A workspace with a logo shows it; one without shows its first letter.
  if (logo) {
    return (
      <img
        aria-hidden
        alt=""
        src={logo}
        draggable={false}
        className="inline-block shrink-0 rounded-[5px] object-contain"
        style={{ width: size, height: size }}
      />
    );
  }
  if (colour) {
    return (
      <span
        aria-hidden
        data-workspace-colour={colour}
        className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold text-white"
        style={{ width: size, height: size, fontSize: size * 0.5, background: `var(--color-ws-${colour})` }}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[5px] border border-line-mid bg-active font-semibold text-ink-2"
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The menu of one of a workspace's whiteboards: rename it, or delete it for good. */
export function BoardMenu({
  board,
  contextAt = null,
  onContextClose,
  size = "row",
}: {
  board: GroupBoard;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  size?: "row" | "header";
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "delete">("menu");
  const [name, setName] = useState(board.name);
  const opener = useRef<HTMLButtonElement>(null);
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (contextAt) setName(board.name);
  }, [contextAt, board.name]);
  const workflows = board.workflows;
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for the ${board.name} whiteboard`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11 pointer-coarse:size-11" : "size-6 max-sm:size-9 pointer-coarse:size-11"
        }`}
        onClick={() => {
          if (where) return close(false);
          setName(board.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for the ${board.name} whiteboard`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                Delete…
              </MenuItem>
            </>
          )}
          {mode === "rename" && (
            <RenameForm
              id={`rename-${board.id}`}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== "" && name.trim() !== board.name) void store.renameBoard(board.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              <p>
                Delete {board.name}? Everything drawn on it goes for good
                {workflows > 0 ? `, including ${workflows === 1 ? "its workflow" : `its ${workflows} workflows`}` : ""}.
              </p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => close(true)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  onClick={() => {
                    close(false);
                    void store.deleteBoard(board.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * The "⋯" on a workspace's row, also opened by right-clicking the row: open
 * it, rename it, or delete it once it is empty.
 */
export function WorkspaceMenu({
  group,
  memberCount,
  contextAt = null,
  onContextClose,
  size = "row",
  moveUp,
  moveDown,
}: {
  group: GroupView;
  memberCount: number;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  size?: "row" | "header";
  /** Moves the workspace one place up in the sidebar; missing at the top, or outside the sidebar. */
  moveUp?: () => void;
  /** Moves the workspace one place down in the sidebar; missing at the bottom, or outside the sidebar. */
  moveDown?: () => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "delete">("menu");
  const [name, setName] = useState(group.name);
  const opener = useRef<HTMLButtonElement>(null);
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (contextAt) setName(group.name);
  }, [contextAt, group.name]);
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${group.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11 pointer-coarse:size-11" : "size-6 max-sm:size-9 pointer-coarse:size-11"
        }`}
        onClick={() => {
          if (where) return close(false);
          setName(group.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for ${group.name}`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<ArrowUpRight size={14} />} onSelect={() => { close(false); store.showGroup(group.id); }}>
                Open
              </MenuItem>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              <MenuItem icon={<SettingsIcon size={14} />} onSelect={() => { close(false); store.showGroup(group.id, "settings"); }}>
                Settings
              </MenuItem>
              <MenuItem
                icon={<Presentation size={14} className={WHITEBOARD_TONE} />}
                onSelect={() => {
                  close(false);
                  void store.createBoard(group.id);
                }}
              >
                New whiteboard
              </MenuItem>
              {(moveUp || moveDown) && <MenuSeparator />}
              {moveUp && (
                <MenuItem icon={<ArrowUp size={14} />} onSelect={() => { close(true); moveUp(); }}>
                  Move up
                </MenuItem>
              )}
              {moveDown && (
                <MenuItem icon={<ArrowDown size={14} />} onSelect={() => { close(true); moveDown(); }}>
                  Move down
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                Delete…
              </MenuItem>
            </>
          )}
          {mode === "rename" && (
            <RenameForm
              id={`rename-${group.id}`}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== "" && name.trim() !== group.name) void store.renameGroup(group.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              {memberCount > 0 ? (
                <>
                  <p>
                    {group.name} still has {memberCount === 1 ? "an agent" : `${memberCount} agents`}. Delete{" "}
                    {memberCount === 1 ? "it" : "them"} first.
                  </p>
                  <div className="flex justify-end">
                    <Button variant="quiet" dense onClick={() => close(true)}>
                      Close
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <WorkspaceDeleteQuestion group={group} dense onCancel={() => close(true)} onDelete={() => close(false)} />
                </>
              )}
            </div>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * The way to start an agent. A popover attached to its button: it closes on
 * Escape or a click outside, and gives focus back to the button.
 */
const CHOICE =
  "flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left text-[13px] transition-colors hover:bg-hover";

/** The width of a workspace's New agent menu, w-72, in pixels. */
const GROUP_MENU_WIDTH = 288;

/** Whether a menu opened from a button's left edge would run past the window's right edge, so it opens from its right edge instead. */
export function opensToLeft(button: { left: number; right: number } | null, windowWidth: number): boolean {
  if (!button) return false;
  return button.left + GROUP_MENU_WIDTH > windowWidth - 8 && button.right - GROUP_MENU_WIDTH >= 8;
}

export function NewAgent({
  harnesses,
  containers,
  variant,
  groups = [],
  group,
  agentOnly = false,
}: {
  /** Makes only an agent, as the "+" beside the sidebar's Agents heading does, never a page or a spreadsheet. */
  agentOnly?: boolean;
  harnesses: HarnessView[];
  containers: boolean;
  /**
   * "button" is the main button on Home; "group" is the button on a workspace's
   * page and "row" the small "+" on a workspace's row in the sidebar, both of
   * which make the agent in that workspace. The sidebar's heading had a "+" of
   * its own until 2026-11-26; it opened nothing, and the owner had it removed.
   */
  variant: "button" | "group" | "row";
  /** The groups a new agent can be made in. */
  groups?: GroupView[];
  /** With variant "group": the group the new agent is made in. */
  group?: GroupView;
}) {
  const [open, setOpen] = useState(false);
  const { offers, people, agents } = useCatervas();
  // A workspace's "+" first asks what to make once Catervas keeps pages and spreadsheets.
  const offersItems = !agentOnly && variant === "row" && group !== undefined && itemsOf(group) !== null;
  const firstStep = offersItems ? "choose" : "agent";
  const [making, setMaking] = useState<"choose" | "agent" | "folder" | Makeable>(firstStep);
  const [workspaceName, setWorkspaceName] = useState("");
  const [fixedAt, setFixedAt] = useState({ top: 0, left: 0 });
  // An agent's group is chosen here, when it is made, and at no later time.
  const [chosenGroup, setChosenGroup] = useState("");
  const choices = newAgentChoices(offers);
  // Where every agent must be in a workspace, the first one is chosen until the person picks another.
  const groupId =
    group?.id ?? (groups.some((each) => each.id === chosenGroup) ? chosenGroup : choices.noWorkspace ? null : (groups[0]?.id ?? null));
  // Only an Owner makes agents in a workspace of several people; anyone else is told so before choosing a program.
  const chosen = group ?? groups.find((each) => each.id === groupId);
  const refusedHere = chosen ? addAgentRefusal(people[chosen.id], chosen.name) : null;
  const [asking, setAsking] = useState<HarnessView | null>(null);
  // Cato is offered before it is installed, because Catervas installs it when the agent is made (Cato build 3). The
  // menu listed only installed programs until 13 December 2026, so Cato was missing on a computer without it.
  const usable = workspacePrograms(harnesses);
  const [where, setWhere] = useState<Where | null>(null);
  /** Whether the agent being made only runs jobs. */
  const [jobsOnly, setJobsOnly] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Whether a workspace's menu opens towards the left of its button, because there is no room on the right. */
  const [toLeft, setToLeft] = useState(false);

  const close = (refocus: boolean) => {
    setOpen(false);
    setAsking(null);
    setWhere(null);
    setJobsOnly(false);
    setMaking(firstStep);
    setWorkspaceName("");
    if (refocus) opener.current?.focus();
  };
  const create = (harnessId: string, place: Where, importContext: boolean) => {
    close(false);
    void store.createAgent(harnessId, place, importContext, groupId, undefined, jobsOnly);
  };

  useDismiss(open, close, [menu, opener]);

  // Put the keyboard inside the list of choices as soon as it opens.
  useEffect(() => {
    if (open && !asking) menu.current?.querySelector<HTMLElement>("input, button, select, label")?.focus();
  }, [open, asking, making]);

  const toggle = () => {
    if (open) return close(false);
    // The row's menu is placed against the window, so the sidebar's scrolling cannot cut it off.
    if (variant === "row") setFixedAt(anchorBelow(opener.current, 320));
    // A workspace's menu opens from its button's left edge, unless that would run past the window's right edge, as
    // it did from the button at the top right of a workspace's Home: the page became wider than its area and
    // scrolled sideways when the "Where should this agent run?" question opened, which closed the menu (27 November
    // 2026). It then opens from the button's right edge instead.
    if (variant === "group") setToLeft(opensToLeft(opener.current?.getBoundingClientRect() ?? null, window.innerWidth));
    setOpen(true);
  };
  const place =
    variant === "button"
      ? "absolute right-0 top-full mt-1 w-72"
      : variant === "group"
        ? `absolute ${toLeft ? "right-0" : "left-0"} top-full mt-1 w-72`
        : "fixed z-30 w-80 max-w-[calc(100vw-1rem)]";
  // Where agents are not offered, the buttons that only make an agent are not shown.
  if (!offers.agents && (variant === "group" || variant === "button")) return null;
  if (!offers.agents && variant === "row" && !offersItems) return null;
  return (
    <div className={variant === "row" ? "inline-flex" : "relative inline-block"}>
      {variant === "row" ? (
        <button
          ref={opener}
          title={offersItems ? `Add to ${group?.name}` : `New agent in ${group?.name ?? "this workspace"}`}
          aria-label={offersItems ? `Add to ${group?.name}` : `New agent in ${group?.name ?? "this workspace"}`}
          aria-expanded={open}
          aria-haspopup="menu"
          className="flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink max-sm:size-9 pointer-coarse:size-11"
          onClick={toggle}
        >
          <Plus size={15} aria-hidden />
        </button>
      ) : variant === "group" ? (
        <Button
          ref={opener}
          icon={<Plus size={14} aria-hidden />}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggle}
        >
          New agent
        </Button>
      ) : (
        <Button
          ref={opener}
          variant="primary"
          icon={<Plus size={14} aria-hidden />}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggle}
        >
          New agent
        </Button>
      )}
      {open && (
        <div ref={menu} className={`pop z-20 ${place}`} style={variant === "row" ? fixedAt : undefined}>
          {making === "choose" && offersItems ? (
            <div className="p-1" role="menu">
              {offers.agents && <button role="menuitem" className={CHOICE} onClick={() => setMaking("agent")}>
                <Cato program="brand" size={16} className="mt-0.5 shrink-0" />
                <span>
                  <span className="block font-medium">New agent</span>
                </span>
              </button>}
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("page")}>
                <FileText size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.page}`} />
                <span className="font-medium">New page</span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("spreadsheet")}>
                <Sheet size={16} aria-hidden className={`mt-0.5 ${MAKE_TONE.spreadsheet}`} />
                <span className="font-medium">New spreadsheet</span>
              </button>
              <button role="menuitem" className={CHOICE} onClick={() => setMaking("folder")}>
                <FolderPlus size={16} aria-hidden className={`mt-0.5 ${FOLDER_TONE}`} />
                <span className="font-medium">New folder</span>
              </button>
            </div>
          ) : (making === "page" || making === "spreadsheet" || making === "folder") && group ? (
            <form
              className="pop-in space-y-2 px-4 py-3"
              onSubmit={async (event) => {
                event.preventDefault();
                if (workspaceName.trim() === "") return;
                const made =
                  making === "folder"
                    ? (await store.createFolder(group.id, workspaceName.trim())) !== null
                    : await store.createItem(group.id, making, workspaceName.trim(), null);
                if (made) close(false);
              }}
            >
              <label htmlFor="new-item-name" className="block text-[13px] font-medium">
                Name the {making}
              </label>
              <input
                id="new-item-name"
                value={workspaceName}
                maxLength={120}
                autoComplete="off"
                placeholder={MAKE_PLACEHOLDER[making]}
                className={FIELD}
                onChange={(event) => setWorkspaceName(event.target.value)}
              />
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => setMaking("choose")}>
                  Back
                </Button>
                <Button type="submit" variant="primary" dense disabled={workspaceName.trim() === ""}>
                  Make {making}
                </Button>
              </div>
            </form>
          ) : asking ? (
            <div>
              {where === null ? (
                <WhereQuestion
                  harness={asking}
                  containers={containers}
                  onCancel={() => setAsking(null)}
                  onAnswer={(choice) =>
                    asking.context.length > 0 ? setWhere(choice) : create(asking.id, choice, false)
                  }
                />
              ) : (
                <ImportQuestion
                  harness={asking}
                  onCancel={() => setWhere(null)}
                  onAnswer={(yes) => create(asking.id, where, yes)}
                />
              )}
            </div>
          ) : (
            <div className="p-1">
              {refusedHere && <p className="px-3 py-2 text-[13px] text-ink-2">{refusedHere}</p>}
              {!refusedHere && usable.length === 0 && (
                <p className="px-3 py-2 text-[13px] text-ink-2">
                  No agent program that Catervas can run was found on this machine. Install Claude Code, Codex
                  or Hermes, then try again.
                </p>
              )}
              {!refusedHere && usable.length > 0 && (
                <p className="px-3 pt-1.5 pb-1 text-[12px] text-ink-3">Choose an agent program</p>
              )}
              {!refusedHere && usable.map((harness) => (
                <button
                  key={harness.id}
                  className="flex min-h-8 py-1 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors hover:bg-hover"
                  onClick={() => (choices.askWhere ? setAsking(harness) : create(harness.id, "docker", false))}
                >
                  <HarnessLogo harness={harness} size={22} />
                  <span>
                    <span className="block font-medium">{harness.name}</span>
                    {!harness.installed && <span className="block text-[12px] leading-snug text-ink-3">{PROGRAM_WORDS.install}</span>}
                  </span>
                </button>
              ))}
              {!refusedHere && usable.length > 0 && (
                <label className="mx-1 my-1 flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-[12px] text-ink-2 hover:bg-hover">
                  <input type="checkbox" className="mt-0.5" checked={jobsOnly} onChange={(event) => setJobsOnly(event.target.checked)} />
                  <span>
                    <span className="font-medium text-ink">Runs jobs only</span>
                    <span className="block">No chat of its own. It starts for a run of its jobs and stops when the run ends.</span>
                  </span>
                </label>
              )}
              {!group && groups.length > 0 && (
                <div className="my-1 border-y border-line px-3 py-2">
                  <label htmlFor={`new-agent-group-${variant}`} className="block text-[12px] text-ink-2">
                    Workspace
                  </label>
                  <select
                    id={`new-agent-group-${variant}`}
                    value={groupId ?? ""}
                    className={`${FIELD} mt-1 w-full`}
                    onChange={(event) => setChosenGroup(event.target.value)}
                  >
                    {choices.noWorkspace && <option value="">None</option>}
                    {groups.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[12px] text-ink-3">This cannot be changed after the agent is made.</p>
                </div>
              )}
              {group && !refusedHere && (
                <p className="px-3 pt-2 pb-1 text-[12px] text-ink-3">
                  It stays in “{group.name}”.
                </p>
              )}
              {!group && choices.fromFile && (
              <label className="flex w-full cursor-pointer rounded-md px-3 py-2 text-[13px] text-ink-2 hover:bg-hover hover:text-ink focus-within:bg-hover">
                <span>
                  From a saved file…
                  <span className="block text-[12px] text-ink-3">
                    Only open a file you trust: it can make the agent run programs.
                  </span>
                </span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    close(false);
                    if (file) void store.importAgent(file);
                  }}
                />
              </label>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
