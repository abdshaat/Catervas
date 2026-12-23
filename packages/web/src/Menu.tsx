import { isChanging } from "./agentState";
import {
  ArrowUpRight,
  Copy,
  Info,
  Cable,
  MessageSquare,
  Flag,
  MoreHorizontal,
  Play,
  RotateCw,
  Settings2,
  Square,
  SquarePen,
  SquareTerminal,
  Trash2,
  SlidersHorizontal,
  Repeat,
} from "lucide-react";
import { createPortal } from "react-dom";
import { AGENT_TAB_LABELS, agentTabsFor, wantAgentTab, type AgentTab } from "./agentTabs";
import { menuMove, rememberOpener } from "./menuKeys";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { inStoreApp } from "./desktopApp";
import { store } from "./store";
import { ConnectorsSymbol, ScheduleSymbol, SkillsSymbol } from "./placeSymbols";

/** Where a menu opened from a button sits: just below it, kept inside the window. */
export function anchorBelow(element: HTMLElement | null, width: number): { top: number; left: number } {
  const box = element?.getBoundingClientRect();
  if (!box) return { top: 0, left: 0 };
  const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8));
  return { top: box.bottom + 4, left: box.left + width <= window.innerWidth - 8 ? box.left : left };
}

/** Where a menu opened by a right-click sits: at the pointer, kept inside the window. */
function anchorAt(x: number, y: number, width: number): { top: number; left: number } {
  return {
    top: Math.min(y, window.innerHeight - 280),
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
  };
}

/** Whether a menu's button has moved on the screen, by more than a pixel, between two readings of its place. */
export function anchorMoved(before: { top: number; left: number }, after: { top: number; left: number }): boolean {
  return Math.abs(after.top - before.top) > 1 || Math.abs(after.left - before.left) > 1;
}

/**
 * Closes a menu on Escape, a click outside it and its button, or a scroll elsewhere that moves its button. `parts` is
 * the menu first and then its button, when it has one.
 */
export function useDismiss(
  open: boolean,
  close: (refocus: boolean) => void,
  parts: React.RefObject<HTMLElement | null>[],
) {
  useEffect(() => {
    if (!open) return;
    // A field in a menu (for example New agent) opens its list outside the
    // menu so it can escape clipping. Treat that list as part of its parent.
    const inside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (parts.some((part) => part.current?.contains(target))) return true;
      const list = target instanceof Element && target.closest('[role="listbox"]');
      return !!list && parts.some((part) =>
        part.current?.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')?.getAttribute("aria-controls") === list.id,
      );
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    const onPointer = (event: PointerEvent) => {
      if (!inside(event.target)) close(false);
    };
    // A scroll would leave a menu placed against the window behind its button. A page also announces a scroll that
    // moves nothing, as the workspace's Home did when the New agent menu grew into its "Where should this agent run?"
    // question, which closed the menu before it could be answered (27 November 2026). So a menu with a button closes
    // only when the button really moved; one without a button closes on any scroll, as before.
    const anchor = parts.length > 1 ? parts[parts.length - 1]! : null;
    const placed = anchor?.current?.getBoundingClientRect() ?? null;
    const onScroll = (event: Event) => {
      if (inside(event.target)) return;
      const now = anchor?.current?.getBoundingClientRect();
      if (placed && now && !anchorMoved(placed, now)) return;
      close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("scroll", onScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export const MENU_ITEM =
  "flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-ink transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-50 disabled:hover:bg-transparent";

export function MenuItem({
  icon,
  children,
  onSelect,
  danger = false,
  disabled = false,
  shortcut,
  title,
  about,
}: {
  icon: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  /** Said when the pointer rests on it, such as why it cannot be chosen. */
  title?: string;
  /** A short line under the item's name that says what it makes, as in the menu "New artifact". */
  about?: string;
}) {
  return (
    <button
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      title={title}
      className={`${MENU_ITEM} ${about ? "!h-auto min-h-8 py-1.5" : ""} ${danger ? "!text-fail-ink" : ""}`}
      onClick={onSelect}
    >
      <span aria-hidden className={`flex items-center justify-center ${about ? "size-5" : "size-4"} ${danger ? "" : "text-ink-3"}`}>
        {icon}
      </span>
      {about ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{children}</span>
          <span className="text-[12px] leading-[1.35] text-ink-3">{about}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{children}</span>
      )}
      {shortcut && <kbd className="font-sans text-[11px] text-ink-3">{shortcut}</kbd>}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="mx-1 my-1 border-t border-line" />;
}

/**
 * A menu floating over the page. It takes the keyboard when it opens, moves
 * between its items with the arrow keys, and closes on Escape or a click outside.
 */
export function FloatingMenu({
  at,
  label,
  width = 224,
  onClose,
  opener,
  children,
}: {
  at: { top: number; left: number };
  label: string;
  width?: number;
  onClose: (refocus: boolean) => void;
  opener?: React.RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, opener ? [menu, opener] : [menu]);
  // A menu near the bottom of the window opens upward, above what opened it, so that every entry
  // can be reached; until 2026-11-17 the lower entries, often "Delete…", were cut off.
  const [place, setPlace] = useState(at);
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.left, window.innerWidth - box.width - 8));
    if (box.bottom <= window.innerHeight - 8) {
      if (left !== at.left) setPlace({ ...at, left });
      return;
    }
    const above = opener?.current?.getBoundingClientRect();
    const top = above ? above.top - 4 - box.height : window.innerHeight - 8 - box.height;
    setPlace({ left, top: Math.max(8, top) });
  }, [at, opener]);
  useEffect(() => {
    // What had the keyboard before the menu opened is remembered, so a panel opened from it can give it back.
    rememberOpener(opener?.current ?? (document.activeElement as HTMLElement | null));
    menu.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled), input, button")?.focus();
  }, []);
  // Drawn at the end of the page, not inside the row that opened it. A row hides its buttons
  // when the pointer leaves it, and a menu inside it vanished with them, along with a delete
  // question it was showing.
  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className="pop fixed z-50 max-h-[calc(100vh-16px)] overflow-y-auto overscroll-contain p-1.5"
      style={{ ...place, width, maxWidth: "calc(100vw - 16px)" }}
      // The menu sits inside the row that opened it, so its clicks must not open the row.
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        // Tab leaves the menu, which closes, and the keyboard goes on to the next thing on the page.
        if (event.key === "Tab") {
          onClose(false);
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        // Only entries that are shown: some are only shown on a phone.
        const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])].filter(
          (item) => item.offsetParent !== null,
        );
        const target = event.target as HTMLElement;
        // Typing into a box inside the menu is typing, not moving.
        if (target.tagName === "INPUT" && event.key.length === 1) return;
        const next = menuMove(event.key, items.indexOf(document.activeElement as HTMLElement), items.map((item) => item.textContent ?? ""));
        if (next === null) return;
        event.preventDefault();
        items[next]!.focus();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * The menu shared by every place an agent appears: its row in the sidebar, its
 * row on Home or a workspace, and its own header.
 */
const TAB_ICONS: Record<AgentTab, ReactNode> = {
  chat: <MessageSquare size={14} />,
  connectors: <ConnectorsSymbol size={16} />,
  "claude-connectors": <Cable size={14} />,
  "chatgpt-connectors": <Cable size={14} />,
  skills: <SkillsSymbol size={16} />,
  loops: <Repeat size={14} />,
  terminal: <SquareTerminal size={14} />,
  customize: <SlidersHorizontal size={14} />,
  jobs: <ScheduleSymbol size={14} />,
};

/**
 * Opens a new conversation with an agent, from the sidebar's New thread buttons and from the agent's menu. A stopped
 * agent is started first (owner, 19 December 2026), so one press always gives a new conversation, and a double click
 * gives one too.
 */
export function newChatWith(agent: AgentView): void {
  void store.newChat(agent.id);
}

function AgentMenuItems({ agent, close, withOpen }: { agent: AgentView; close: () => void; withOpen: boolean }) {
  const running = agent.state === "running";
  const changing = isChanging(agent);
  const act = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <>
      {withOpen && (
        <MenuItem icon={<ArrowUpRight size={14} />} onSelect={act(() => void store.selectAgent(agent.id))}>
          Open
        </MenuItem>
      )}
      {/* An agent that only runs jobs has no chat, and one whose program left Catervas cannot start. */}
      {!agent.jobsOnly && agent.retired === undefined && (
        <MenuItem icon={<SquarePen size={14} />} onSelect={act(() => newChatWith(agent))}>
          New thread
        </MenuItem>
      )}
      {running ? (
        <>
          <MenuItem
            icon={<Square size={12} fill="currentColor" />}
            disabled={changing}
            onSelect={act(() => void store.lifecycle(agent.id, "stop"))}
          >
            Stop
          </MenuItem>
          <MenuItem
            icon={<RotateCw size={14} />}
            disabled={changing}
            onSelect={act(() => void store.lifecycle(agent.id, "restart"))}
          >
            Restart
          </MenuItem>
        </>
      ) : agent.retired !== undefined ? null : (
        <MenuItem
          icon={<Play size={13} fill="currentColor" />}
          disabled={changing}
          onSelect={act(() => void store.lifecycle(agent.id, "start"))}
        >
          Start
        </MenuItem>
      )}
      {/* On a phone the agent page has no room for its tab row, so its views are offered here. */}
      <div className="contents sm:hidden">
        <MenuSeparator />
        {agentTabsFor(agent, store.snapshot().offers).map((tab) => (
          <MenuItem
            key={tab}
            icon={TAB_ICONS[tab]}
            onSelect={act(() => {
              wantAgentTab(tab);
              void store.selectAgent(agent.id, tab);
            })}
          >
            {AGENT_TAB_LABELS[tab]}
          </MenuItem>
        ))}
      </div>
      {/* The Terminal left the agent's tab row with the redesign of 16 December 2026; on a wide screen it opens from here. */}
      {agentTabsFor(agent, store.snapshot().offers).includes("terminal") && (
        <div className="contents max-sm:hidden">
          <MenuSeparator />
          <MenuItem
            icon={TAB_ICONS.terminal}
            onSelect={act(() => {
              wantAgentTab("terminal");
              void store.selectAgent(agent.id, "terminal");
            })}
          >
            {AGENT_TAB_LABELS.terminal}
          </MenuItem>
        </div>
      )}
      <MenuSeparator />
      <MenuItem icon={<Info size={14} />} onSelect={act(() => store.openSettings(agent.id, "details"))}>
        Details
      </MenuItem>
      <MenuItem icon={<Settings2 size={14} />} onSelect={act(() => store.openSettings(agent.id, "general"))}>
        Settings
      </MenuItem>
      {agent.retired === undefined && (
        <MenuItem icon={<Copy size={14} />} onSelect={act(() => void store.duplicate(agent.id))}>
          Duplicate
        </MenuItem>
      )}
      {/* The Microsoft Store asks for a way to report what an AI model wrote. */}
      {inStoreApp() && (
        <MenuItem icon={<Flag size={14} />} onSelect={act(() => void window.open("https://catervas.com/report", "_blank"))}>
          Report an answer
        </MenuItem>
      )}
      <MenuSeparator />
      {/* Opens Manage with the delete question already showing: one choice, not three clicks on two screens. */}
      <MenuItem danger icon={<Trash2 size={14} />} onSelect={act(() => store.openSettings(agent.id, "manage", { confirmDelete: true }))}>
        Delete…
      </MenuItem>
    </>
  );
}

/** Opens a menu at the pointer on right-click, and closes it again. */
export function useContextMenu(width = 224) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  return {
    at,
    close: () => setAt(null),
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      setAt(anchorAt(event.clientX, event.clientY, width));
    },
  };
}

/** The agent menu opened by right-clicking an agent's row. */
export function AgentContextMenu({
  agent,
  at,
  onClose,
}: {
  agent: AgentView;
  at: { top: number; left: number };
  onClose: () => void;
}) {
  return (
    <FloatingMenu at={at} label={`More for ${agent.name}`} onClose={onClose}>
      <AgentMenuItems agent={agent} close={onClose} withOpen />
    </FloatingMenu>
  );
}

/** The "⋯" button that opens an agent's menu. */
export function AgentMenuButton({
  agent,
  withOpen = true,
  size = "row",
  className = "",
}: {
  agent: AgentView;
  withOpen?: boolean;
  /** "row" is the small button on a list row; "header" matches the buttons in the agent's header. */
  size?: "row" | "header";
  className?: string;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${agent.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className={`flex shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11 pointer-coarse:size-11" : "size-6 max-sm:size-9 pointer-coarse:size-11"
        } ${className}`}
        onClick={(event) => {
          event.stopPropagation();
          if (at) return close(false);
          setAt(anchorBelow(opener.current, 224));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} label={`More for ${agent.name}`} onClose={close} opener={opener}>
          <AgentMenuItems agent={agent} close={() => close(false)} withOpen={withOpen} />
        </FloatingMenu>
      )}
    </>
  );
}

/** The symbol of each tab of an agent's page, the same in its tab row as in its menu. */
export const AGENT_TAB_ICONS = TAB_ICONS;
