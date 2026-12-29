import { Chooser } from "./Chooser";
import type { WorkspaceColour } from "@catervas/core";
import { ArrowDown, ArrowUp, ArrowUpRight, MoreHorizontal, Pencil, Plus, Settings as SettingsIcon, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GroupView, HarnessView } from "@catervas/daemon";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator, useDismiss } from "./Menu";
import { store, useCatervas } from "./store";
import { suggestedAgentName } from "./startWords";
import { WorkspaceDeleteQuestion } from "./WorkspaceDelete";
import { Button, FIELD } from "./ui";
import { HarnessLogo, InstallPrograms } from "./InstallPrograms";
import { ImportQuestion, WhereQuestion, type Where } from "./Welcome";
import { workspacePrograms } from "./workspaceProgramLogic";
import { NameForm as RenameForm } from "./ItemMenu";

/*
 * What the old side list beside the dark rail shared with the rest of the dashboard: a workspace's mark, the menu of
 * a workspace, and the New agent menu. The side list itself gave way to Sidebar.tsx on 16 December 2026.
 */

/** Ctrl+K on Windows and Linux, ⌘K on a Mac. */
export const COMMAND_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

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

/**
 * The "⋯" at the top of a workspace's page: open the workspace, rename it, move it in the sidebar, or delete it once
 * it is empty.
 */
export function WorkspaceMenu({
  group,
  memberCount,
  moveUp,
  moveDown,
}: {
  group: GroupView;
  memberCount: number;
  /** Moves the workspace one place up in the sidebar; missing at the top, or outside the sidebar. */
  moveUp?: () => void;
  /** Moves the workspace one place down in the sidebar; missing at the bottom, or outside the sidebar. */
  moveDown?: () => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "delete">("menu");
  const [name, setName] = useState(group.name);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${group.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className="flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink size-8 max-sm:size-11 pointer-coarse:size-11"
        onClick={() => {
          if (at) return close(false);
          setName(group.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} width={240} label={`More for ${group.name}`} onClose={close} opener={opener}>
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

/** The width of a workspace's New agent menu, w-72, in pixels. */
const GROUP_MENU_WIDTH = 288;

/** Whether a menu opened from a button's left edge would run past the window's right edge, so it opens from its right edge instead. */
export function opensToLeft(button: { left: number; right: number } | null, windowWidth: number): boolean {
  if (!button) return false;
  return button.left + GROUP_MENU_WIDTH > windowWidth - 8 && button.right - GROUP_MENU_WIDTH >= 8;
}

/**
 * The way to start an agent. A popover attached to its button: it closes on
 * Escape or a click outside, and gives focus back to the button.
 */
export function NewAgent({
  harnesses,
  containers,
  variant,
  groups = [],
  group,
}: {
  harnesses: HarnessView[];
  containers: boolean;
  /**
   * "button" is the main button on Home; "group" is the button on a workspace's
   * page and "row" the small "+" beside the sidebar's Agents heading, both of
   * which make the agent in that workspace.
   */
  variant: "button" | "group" | "row";
  /** The groups a new agent can be made in. */
  groups?: GroupView[];
  /** With variant "group": the group the new agent is made in. */
  group?: GroupView;
}) {
  const [open, setOpen] = useState(false);
  const [fixedAt, setFixedAt] = useState({ top: 0, left: 0 });
  // An agent's group is chosen here, when it is made, and at no later time.
  const [chosenGroup, setChosenGroup] = useState("");
  // Where every agent must be in a workspace, the first one is chosen until the person picks another.
  const groupId =
    group?.id ?? (groups.some((each) => each.id === chosenGroup) ? chosenGroup : null);
  const [asking, setAsking] = useState<HarnessView | null>(null);
  const usable = workspacePrograms(harnesses);
  const [where, setWhere] = useState<Where | null>(null);
  /** Whether the agent being made only runs jobs. */
  const [jobsOnly, setJobsOnly] = useState(false);
  /** The name as the person typed it. Until then, the suggested one of the chosen workspace. */
  const [typedName, setTypedName] = useState<string | null>(null);
  const { agents } = useCatervas();
  const workspace = group ?? groups.find((each) => each.id === groupId);
  const name = typedName ?? suggestedAgentName(workspace?.name ?? null, agents.map((agent) => agent.name));
  const opener = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Whether a workspace's menu opens towards the left of its button, because there is no room on the right. */
  const [toLeft, setToLeft] = useState(false);

  const close = (refocus: boolean) => {
    setOpen(false);
    setAsking(null);
    setWhere(null);
    setJobsOnly(false);
    setTypedName(null);
    if (refocus) opener.current?.focus();
  };
  const create = (harnessId: string, place: Where, importContext: boolean) => {
    close(false);
    void store.createAgent(harnessId, place, importContext, groupId, name.trim() || undefined, jobsOnly);
  };

  useDismiss(open, close, [menu, opener]);

  // Put the keyboard inside the list of choices as soon as it opens.
  useEffect(() => {
    if (open && !asking) menu.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [open, asking]);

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
  return (
    <div className={variant === "row" ? "inline-flex" : "relative inline-block"}>
      {variant === "row" ? (
        <button
          ref={opener}
          title={`New agent in ${group?.name ?? "this workspace"}`}
          aria-label={`New agent in ${group?.name ?? "this workspace"}`}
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
        <div ref={menu} className={`pop z-20 font-normal text-ink ${place}`} style={variant === "row" ? fixedAt : undefined}>
          {asking ? (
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
              {usable.length === 0 && (
                <InstallPrograms className="p-2" />
              )}
              {usable.length > 0 && (
                <div className="px-3 pt-2 pb-1.5">
                  <label htmlFor={`new-agent-name-${variant}`} className="block text-[12px] text-ink-2">
                    Name
                  </label>
                  <input
                    id={`new-agent-name-${variant}`}
                    value={name}
                    maxLength={64}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Catervas gives it a name"
                    onChange={(event) => setTypedName(event.target.value)}
                    className={`${FIELD} mt-1 w-full`}
                  />
                </div>
              )}
              {usable.length > 0 && (
                <p className="px-3 pt-1.5 pb-1 text-[12px] text-ink-3">Choose an agent program</p>
              )}
              {usable.map((harness) => (
                <button
                  key={harness.id}
                  className="flex min-h-8 py-1 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors hover:bg-hover"
                  onClick={() => setAsking(harness)}
                >
                  <HarnessLogo harness={harness} size={22} />
                  <span className="font-medium">{harness.name}</span>
                </button>
              ))}
              {usable.length > 0 && (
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
                  <Chooser
                    look="field"
                    label="Workspace"
                    id={`new-agent-group-${variant}`}
                    value={groupId ?? ""}
                    className="mt-1 w-full"
                    onChange={setChosenGroup}
                    choices={[{ value: "", name: "None" }, ...groups.map(({ id, name }) => ({ value: id, name }))]}
                  />
                  <p className="mt-1 text-[12px] text-ink-3">This cannot be changed after the agent is made.</p>
                </div>
              )}
              {group && (
                <p className="px-3 pt-2 pb-1 text-[12px] text-ink-3">
                  It stays in “{group.name}”.
                </p>
              )}
              {!group && (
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
