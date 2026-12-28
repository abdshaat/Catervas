import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./parts";
import { coverPlace } from "./route";

/** How far down a finger pulls the sheet before it closes, and how fast closes it at once. */
const CLOSES_AT = 110;
const FLICK = 0.5;

/**
 * A sheet that comes up from the bottom of the screen, near the thumb. It closes with its button, with a press beside
 * it, with the browser's Back, with Escape, and when a finger pulls it down.
 */
export function Sheet({ title, below, onGone, foot, children }: { title: string; below?: ReactNode; onGone: () => void; /** Stays at the bottom while the rest scrolls. */ foot?: ReactNode; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  const from = useRef(document.activeElement);

  useEffect(() => coverPlace(() => gone.current()), []);
  useEffect(() => {
    // The keyboard goes, because the sheet needs the room.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    panel.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") return void (event.stopPropagation(), gone.current());
      if (event.key !== "Tab") return;
      // The focus stays in the sheet, because the page under it is covered.
      const all = [...panel.current!.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input, textarea, [tabindex='0']")];
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (all.length === 0 || (at !== -1 && at !== (event.shiftKey ? 0 : all.length - 1))) return;
      event.preventDefault();
      all.at(event.shiftKey ? -1 : 0)?.focus();
    };
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("keydown", key, true);
      // Not into the message box, which would open the keyboard again.
      if (from.current instanceof HTMLElement && from.current.isConnected && !from.current.matches("textarea, input")) from.current.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const sheet = panel.current!;
    const field = sheet.querySelector<HTMLElement>(".d-sheet-body")!;
    let finger: { x: number; y: number; at: number; time: number; speed: number; pulls: boolean } | null = null;
    const start = (event: TouchEvent) => {
      const { clientX: x, clientY: y } = event.touches[0]!;
      const inside = field.contains(event.target as Node);
      // What the finger is on scrolls first. Only from its top on does the sheet follow.
      finger = event.touches.length === 1 && !(inside && field.scrollTop > 0) ? { x, y, at: y, time: event.timeStamp, speed: 0, pulls: false } : null;
    };
    const move = (event: TouchEvent) => {
      if (!finger) return;
      const { clientX, clientY } = event.touches[0]!;
      const far = clientY - finger.y;
      if (!finger.pulls) {
        if (far < -4 || Math.abs(clientX - finger.x) > Math.max(10, far)) return void (finger = null);
        if (far < 8) return;
        finger.pulls = true;
      }
      event.preventDefault();
      const time = event.timeStamp - finger.time;
      if (time > 0) finger.speed = (clientY - finger.at) / time;
      finger.at = clientY;
      finger.time = event.timeStamp;
      sheet.style.transition = "none";
      sheet.style.transform = `translate3d(0,${Math.max(0, far)}px,0)`;
    };
    const end = () => {
      if (!finger?.pulls) return void (finger = null);
      const far = finger.at - finger.y;
      const closes = far > CLOSES_AT || finger.speed > FLICK;
      finger = null;
      sheet.style.transition = "";
      sheet.style.transform = "";
      if (closes) gone.current();
    };
    sheet.addEventListener("touchstart", start, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
    return () => {
      sheet.removeEventListener("touchstart", start);
      sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", end);
      sheet.removeEventListener("touchcancel", end);
    };
  }, []);

  return createPortal(
    <div className="d-sheet-layer">
      <button type="button" className="d-sheet-veil" aria-label="Close" tabIndex={-1} onClick={onGone} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="d-sheet">
        <header>
          <div>
            <h2>{title}</h2>
            {below && <p>{below}</p>}
          </div>
          <IconButton icon="close" size={20} label="Close" onClick={onGone} />
        </header>
        <div className="d-sheet-body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>,
    document.querySelector(".desk") ?? document.body,
  );
}

/** What was read of the main computer for a sheet: nothing yet, the answer, or the words of what went wrong. */
export function useRead<T>(read: () => Promise<T>, on: readonly unknown[]): { value: T | null; problem: string | null; again: () => void } {
  const [state, setState] = useState<{ value: T | null; problem: string | null }>({ value: null, problem: null });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let here = true;
    read().then(
      (value) => here && setState({ value, problem: null }),
      (error: unknown) => here && setState((before) => ({ ...before, problem: error instanceof Error ? error.message : "That did not work. Try again." })),
    );
    return () => void (here = false);
  }, [...on, tries]);
  return {
    ...state,
    again: () => {
      setState((before) => ({ ...before, problem: null }));
      setTries((count) => count + 1);
    },
  };
}
