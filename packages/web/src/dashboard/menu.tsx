import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, keepsKeyboard } from "./parts";

/**
 * A menu that opens from the button that was pressed (mobile/src/Menu.tsx). It leaves the keyboard where it is, so that
 * a person who writes can change the agent and go on.
 */
export interface MenuItem {
  key: string;
  title: string;
  detail?: string;
  mark?: ReactNode;
  /** Something at the end of the row, such as a count. */
  end?: ReactNode;
  /** Left out for a row that does something. True or false for one of several to choose from. */
  chosen?: boolean;
  onPress: () => void;
}
interface Opened {
  label: string;
  items: MenuItem[];
  at: DOMRect;
  width: number;
  end: boolean;
  from: HTMLElement;
}

const GAP = 6;
const EDGE = 12;

/** A function that opens a menu from the pressed button, and the menu to put on the page. */
export function useMenu(): { menu: ReactNode; opened: boolean; openMenu: (from: HTMLElement, label: string, items: MenuItem[], options?: { width?: number; end?: boolean }) => void } {
  const [opened, setOpened] = useState<Opened | null>(null);
  return {
    opened: opened !== null,
    openMenu: (from, label, items, { width = 280, end = false } = {}) => setOpened({ label, items, at: from.getBoundingClientRect(), width, end, from }),
    menu: opened && createPortal(<Menu {...opened} onGone={() => setOpened(null)} />, document.querySelector(".desk") ?? document.body),
  };
}

function Menu({ label, items, at, width, end, from, onGone }: Opened & { onGone: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  // It opens to the side with more room, and grows out of the button. The page can be moved under a keyboard.
  const page = document.querySelector(".desk")!.getBoundingClientRect();
  const above = at.top - page.top + at.height / 2 > page.height / 2;
  const room = above ? at.top - page.top - GAP - EDGE : page.bottom - at.bottom - GAP - EDGE;
  const wide = Math.min(width, page.width - 2 * EDGE);
  const left = Math.min(Math.max(end ? at.right - wide : at.left, EDGE), page.width - wide - EDGE);
  const writes = useRef(document.activeElement);

  useLayoutEffect(() => {
    const rows = list.current!;
    // A person who writes keeps the keyboard. All others go into the menu, where the arrow keys work.
    if (!(writes.current instanceof HTMLTextAreaElement)) (rows.querySelector<HTMLElement>('[aria-checked="true"]') ?? rows.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    rows.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onGone();
      from.focus({ preventScroll: true });
    };
    addEventListener("keydown", close, true);
    addEventListener("resize", onGone);
    addEventListener("popstate", onGone);
    return () => {
      removeEventListener("keydown", close, true);
      removeEventListener("resize", onGone);
      removeEventListener("popstate", onGone);
    };
  }, []);

  return (
    <div className="d-menu-layer">
      <button type="button" className="d-menu-veil" aria-label="Close the menu" tabIndex={-1} {...keepsKeyboard} onClick={onGone} />
      <div
        ref={list}
        role="menu"
        aria-label={label}
        className="d-menu"
        style={{ left, width: wide, maxHeight: Math.min(room, 440), transformOrigin: `${end ? "right" : "left"} ${above ? "bottom" : "top"}`, ...(above ? { bottom: page.bottom - at.top + GAP } : { top: at.bottom - page.top + GAP }) }}
        onKeyDown={(event) => {
          const rows = [...list.current!.querySelectorAll<HTMLElement>("button")];
          const here = rows.indexOf(document.activeElement as HTMLElement);
          const to = { ArrowDown: here + 1, ArrowUp: here - 1, Home: 0, End: rows.length - 1 }[event.key];
          if (event.key === "Tab") return void (event.preventDefault(), onGone(), from.focus({ preventScroll: true }));
          if (to === undefined) return;
          event.preventDefault();
          rows[(to + rows.length) % rows.length]?.focus();
        }}
      >
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            role={item.chosen === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={item.chosen}
            {...keepsKeyboard}
            onClick={() => {
              onGone();
              if (!(writes.current instanceof HTMLTextAreaElement)) from.focus({ preventScroll: true });
              item.onPress();
            }}
          >
            {item.mark && <span className="d-menu-mark">{item.mark}</span>}
            <span className="d-menu-words">
              <span data-chosen={item.chosen || undefined}>{item.title}</span>
              {item.detail && <small>{item.detail}</small>}
            </span>
            {item.end}
            {item.chosen && <Icon name="tick" size={20} />}
          </button>
        ))}
      </div>
    </div>
  );
}
