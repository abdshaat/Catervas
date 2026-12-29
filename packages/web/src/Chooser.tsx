import { Check, ChevronDown } from "lucide-react";
import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cato, Seal } from "./ui";
import { programOf } from "./cato";
import { useDismiss } from "./Menu";

export interface ChooserChoice {
  value: string;
  name: string;
  description?: string | null;
  /** What the person has to know before they pick it. */
  warning?: string | undefined;
  group?: string;
  agent?: { id: string; name: string };
  program?: string;
}

function SymbolOf({ choice, size }: { choice?: ChooserChoice; size: number }) {
  if (choice?.agent) return <Seal agent={choice.agent} size={size} />;
  if (choice?.program) return <Cato program={programOf(choice.program)} size={size} />;
  return null;
}

const WIDTH = 264;
const GAP = 6;

/**
 * Where the list sits: below the button when it fits, above it otherwise (the
 * chat's choosers sit at the foot of the page), and always inside the window.
 */
function place(button: HTMLElement, list: HTMLElement, field: boolean) {
  const box = button.getBoundingClientRect();
  const width = Math.min(Math.max(WIDTH, field ? box.width : 0), window.innerWidth - 16);
  const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
  const below = window.innerHeight - box.bottom - GAP - 8;
  const above = box.top - GAP - 8;
  // Measure at the final width, before the entrance animation starts.
  list.style.width = width + "px";
  const height = Math.min(list.scrollHeight + 2, window.innerHeight * 0.6, 352);
  const up = below < height && above > below;
  const maxHeight = Math.min(height, Math.max(48, up ? above : below));
  const top = up ? box.top - GAP - maxHeight : box.bottom + GAP;
  return { left, width, maxHeight, top: Math.max(8, Math.min(top, window.innerHeight - maxHeight - 8)), up };
}

/**
 * A named choice that opens a list of its choices drawn in Catervas's own colours,
 * in place of the browser's drop-down, whose list the operating system draws
 * and which therefore ignores Catervas's light and dark themes.
 *
 * The chip shows a setting beside the job prompt. The quiet one, under the chat's message box, shows its name
 * beside its value. The field one, in forms, looks like a text field: its name
 * is read out but not shown, and it shows its placeholder until something is chosen.
 */
export function Chooser({
  id: buttonId,
  label,
  title,
  summary,
  icon,
  size = 18,
  cell,
  value,
  choices,
  onChange,
  look = "quiet",
  placeholder,
  disabled = false,
  className = "",
}: {
  id?: string;
  title?: string;
  summary?: string;
  icon?: React.ReactNode;
  size?: 16 | 18 | 20;
  /** A sheet editor opens immediately and returns keyboard navigation to its grid. */
  cell?: (key: string, shift: boolean) => void;
  label: string;
  value: string;
  choices: ChooserChoice[];
  onChange: (value: string) => void;
  look?: "quiet" | "field" | "chip";
  /** What the field look shows while no choice is made. */
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<ReturnType<typeof place> | null>(null);
  const [active, setActive] = useState(0);
  // A panel that slides over the page, such as Settings, is drawn above everything
  // in the page, so a list opened from inside one has to be drawn inside it too.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const id = useId();
  const current = choices.find((choice) => choice.value === value);
  const displayed = summary ?? current?.name ?? placeholder ?? value;

  const close = (refocus: boolean, selected = false) => {
    setOpen(false);
    setAt(null);
    if (refocus) button.current?.focus({ preventScroll: true });
    if (!selected) cell?.(refocus ? "Escape" : "", false);
  };
  useDismiss(open, close, [list, button]);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (button.current && list.current) setAt(place(button.current, list.current, look === "field"));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [open, look, choices]);

  useLayoutEffect(() => {
    if (!open || !at || !list.current) return;
    const panel = list.current;
    panel.focus({ preventScroll: true });
    const row = panel.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!row) return;
    if (row.offsetTop < panel.scrollTop) panel.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = row.offsetTop + row.offsetHeight - panel.clientHeight;
  }, [open, active, at]);

  const show = () => {
    typed.current.text = "";
    setActive(Math.max(0, choices.findIndex((choice) => choice.value === value)));
    setHost(button.current?.closest("dialog") ?? document.body);
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (cell) show();
  }, []);
  const choose = (index: number) => {
    const choice = choices[index];
    if (!choice) return;
    close(true, true);
    if (cell || choice.value !== value) onChange(choice.value);
  };

  const onListKey = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const last = choices.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(last, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: last,
    };
    if (event.key in moves) {
      event.preventDefault();
      setActive(moves[event.key]!);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      // Escape closes only the list. Stopping it here keeps a panel the list was
      // opened in, such as Settings, from closing along with it.
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") {
      if (cell) {
        event.preventDefault();
        cell("Tab", event.shiftKey);
      } else {
        // Restore the starting point for the browser's normal Tab order.
        close(true);
      }
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1 && /\S/.test(event.key)) {
      // Typing the start of a name jumps to it, as in the browser's own list.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + event.key.toLowerCase(), at: now };
      const found = choices.findIndex((choice) => choice.name.toLowerCase().startsWith(typed.current.text));
      if (found >= 0) setActive(found);
    }
  };

  return (
    <>
      <button
        ref={button}
        id={buttonId}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={look === "field" ? `${label}: ${displayed || "nothing chosen"}` : undefined}
        disabled={disabled || !choices.length}
        title={title ?? current?.description ?? displayed}
        className={
          look === "field"
            ? `field inline-flex max-w-full min-w-0 cursor-pointer items-center gap-2 text-left transition-colors hover:border-ink-3 aria-expanded:border-focus pointer-coarse:min-h-11 ${className}`
            : look === "chip"
              ? `inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-line px-2 text-[13px] text-ink-2 hover:bg-hover aria-expanded:bg-hover pointer-coarse:h-11 ${className}`
              : `group inline-flex h-7 min-w-0 pointer-coarse:min-h-11 cursor-pointer items-center gap-1 rounded-md border border-transparent pr-1.5 pl-2 text-[12px] text-ink-3 transition-colors hover:border-line hover:bg-hover focus-visible:border-focus focus-visible:outline-none aria-expanded:border-line aria-expanded:bg-hover ${className}`
        }
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
      >
        {icon}
        <SymbolOf choice={current} size={size} />
        {look === "field" ? (
          <span className={`min-w-0 flex-1 truncate ${current ? "" : "text-ink-3"}`}>
            {displayed}
          </span>
        ) : (
          <>
            <span className="shrink-0 text-ink-3">{label}</span>
            <span className="min-w-0 max-w-48 truncate font-medium text-ink-2 group-hover:text-ink">{displayed}</span>
          </>
        )}
        <ChevronDown
          size={look === "field" ? 14 : 12}
          aria-hidden
          className={`shrink-0 text-ink-3 motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open &&
        createPortal(
          <div
            ref={list}
            id={`${id}-list`}
            role="listbox"
            tabIndex={-1}
            aria-label={label}
            aria-activedescendant={`${id}-${active}`}
            className="pop fixed z-50 text-left font-normal overflow-y-auto overscroll-contain p-1.5 outline-none"
            onClick={(event) => event.stopPropagation()}
            // Drawn out of sight for one frame, until its height is known and it can be placed.
            style={{
              maxHeight: at?.maxHeight,
              width: at?.width ?? WIDTH,
              left: at?.left ?? 0,
              top: at?.top ?? 0,
              visibility: at ? "visible" : "hidden",
              ...(at?.up ? { "--pop-shift": "3px" } : {}),
            }}
            onKeyDown={onListKey}
          >
            {choices.map((choice, index) => {
              const chosen = choice.value === value;
              return (
                <Fragment key={choice.value}>
                  {choice.group && choices[index - 1]?.group !== choice.group && (
                    <div aria-hidden className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-ink-3">{choice.group}</div>
                  )}
                  <div
                    aria-label={choice.group ? `${choice.group}: ${choice.name}` : undefined}
                    id={`${id}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={chosen}
                    className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-ink transition-colors duration-100 pointer-coarse:min-h-11 ${index === active ? "bg-active" : chosen ? "bg-hover" : ""}`}
                    onPointerMove={(event) => { if (event.pointerType === "mouse") setActive(index); }}
                    onClick={() => choose(index)}
                  >
                    <SymbolOf choice={choice} size={size} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {/* In a form a long name, such as a repository's, runs onto a second line, because its end is what tells it apart. */}
                      <span
                        className={`block ${look === "quiet" ? "truncate" : ""} ${chosen ? "font-medium" : ""}`}
                      >
                        {choice.name}
                      </span>
                      {choice.description && (
                        <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{choice.description}</span>
                      )}
                      {choice.warning && <span className="mt-0.5 block text-[12px] leading-snug text-wait-ink">{choice.warning}</span>}
                    </span>
                    {chosen && <Check size={15} aria-hidden className="shrink-0 text-ink-2" />}
                  </div>
                </Fragment>
              );
            })}
          </div>,
          host ?? document.body,
        )}
    </>
  );
}
