import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { hideSide, showSide, usePlace } from "./route";

/** From this width on the sidebar stands beside the page all the time. */
const WIDE = "(min-width: 900px)";
const wide = () => matchMedia(WIDE).matches;
export function useWide(): boolean {
  return useSyncExternalStore((listener) => {
    const media = matchMedia(WIDE);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, wide);
}

/** How far a finger goes before the page follows it, how far up or down ends that, and how fast finishes the way. */
const FOLLOWS_AT = 12;
const FAILS_AT = 14;
const FLICK = 0.45;
/** The browser's own Back begins at the edge of the screen. */
const EDGE = 18;

/** Whether something under the finger moves sideways by itself, such as a table or a block of code. */
function movesSideways(from: EventTarget | null, root: HTMLElement): boolean {
  for (let each = from instanceof Element ? from : null; each && each !== root; each = each.parentElement) {
    if (each.matches("input, textarea") && each === document.activeElement) return true;
    if (each instanceof HTMLElement && each.dataset.sideways !== undefined && each.scrollWidth > each.clientWidth + 1) return true;
  }
  return false;
}

/**
 * The page with the sidebar behind its left edge, as in the phone app (mobile/src/Shell.tsx). The page follows the
 * finger from left to right, from anywhere on it, and shows the sidebar. The movement is written straight to the page,
 * so that a thread that is written meanwhile does not slow it down.
 */
export function Shell({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  const { side } = usePlace();
  const always = useWide();
  const shown = side && !always;
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const veil = useRef<HTMLButtonElement>(null);
  const x = useRef(0);

  /** Put the page `at` pixels to the right. `moves` lets it glide there. */
  const put = useCallback((at: number, moves: boolean) => {
    if (!page.current || !aside.current || !veil.current) return;
    x.current = at;
    const width = aside.current.offsetWidth;
    const part = width > 0 ? at / width : 0;
    for (const each of [page.current, aside.current, veil.current]) each.style.transition = moves ? "" : "none";
    const round = Math.min(at, 32);
    page.current.style.transform = at > 0 ? `translate3d(${at}px,0,0)` : "";
    page.current.style.borderRadius = round > 0 ? `${round}px 0 0 ${round}px` : "";
    aside.current.style.transform = `translate3d(${(1 - part) * -22}%,0,0)`;
    aside.current.style.opacity = String(Math.min(1, 0.4 + part));
    veil.current.style.opacity = String(part);
  }, []);

  useLayoutEffect(() => {
    if (always) {
      for (const each of [page.current, aside.current, veil.current]) each?.removeAttribute("style");
      return;
    }
    put(shown ? aside.current!.offsetWidth : 0, true);
  }, [shown, always, put]);
  useEffect(() => {
    if (always && side) hideSide();
  }, [always, side]);

  // The screen was turned while the sidebar was open.
  useEffect(() => {
    const turned = () => !wide() && put(shown ? aside.current!.offsetWidth : 0, false);
    addEventListener("resize", turned);
    return () => removeEventListener("resize", turned);
  }, [shown, put]);

  // The focus follows what is on the screen, and Escape closes the sidebar.
  const before = useRef(shown);
  useEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    if (shown) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      aside.current?.focus({ preventScroll: true });
    }
    const key = (event: KeyboardEvent) => event.key === "Escape" && hideSide();
    if (shown) addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [shown]);

  useEffect(() => {
    const field = root.current!;
    let finger: { id: number; x: number; y: number; from: number | null; at: number; time: number; speed: number } | null = null;
    /** The page goes the rest of its way, to one side or the other. */
    const finish = (open: boolean) => {
      put(open ? aside.current!.offsetWidth : 0, true);
      if (open) showSide();
      else hideSide();
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType === "mouse" || wide()) return;
      // A second finger makes the page larger, which is not this movement.
      if (!event.isPrimary) {
        if (finger && finger.from !== null) finish(x.current > aside.current!.offsetWidth / 2);
        return void (finger = null);
      }
      if (document.querySelector(".d-menu-layer") || (x.current === 0 && event.clientX < EDGE) || movesSideways(event.target, field)) return;
      finger = { id: event.pointerId, x: event.clientX, y: event.clientY, from: null, at: event.clientX, time: event.timeStamp, speed: 0 };
    };
    const move = (event: PointerEvent) => {
      if (!finger || event.pointerId !== finger.id) return;
      const far = event.clientX - finger.x;
      if (finger.from === null) {
        const open = x.current > 0;
        if (Math.abs(event.clientY - finger.y) > FAILS_AT || (open ? far > FOLLOWS_AT : far < -FOLLOWS_AT)) return void (finger = null);
        if (open ? far > -FOLLOWS_AT : far < FOLLOWS_AT) return;
        // From where the finger is now, so that the page does not jump when it begins to follow.
        finger.from = x.current - far;
        field.setPointerCapture(event.pointerId);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        getSelection()?.removeAllRanges();
      }
      const time = event.timeStamp - finger.time;
      if (time > 0) finger.speed = 0.6 * ((event.clientX - finger.at) / time) + 0.4 * finger.speed;
      finger.at = event.clientX;
      finger.time = event.timeStamp;
      put(Math.min(Math.max(finger.from + far, 0), aside.current!.offsetWidth), false);
    };
    const up = (event: PointerEvent) => {
      if (!finger || event.pointerId !== finger.id) return;
      const { from, speed, time } = finger;
      finger = null;
      if (from === null) return;
      // A finger that rested before it left the screen is not fast any more.
      const fast = event.type === "pointerup" && Math.abs(speed) > FLICK && event.timeStamp - time < 80;
      finish(fast ? speed > 0 : x.current > aside.current!.offsetWidth / 2);
      // The press that ends the movement opens nothing under it.
      const swallow = (click: Event) => (click.stopPropagation(), click.preventDefault());
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }), 60);
    };
    field.addEventListener("pointerdown", down);
    field.addEventListener("pointermove", move);
    field.addEventListener("pointerup", up);
    field.addEventListener("pointercancel", up);
    return () => {
      field.removeEventListener("pointerdown", down);
      field.removeEventListener("pointermove", move);
      field.removeEventListener("pointerup", up);
      field.removeEventListener("pointercancel", up);
    };
  }, [put]);

  return (
    <div ref={root} className="d-shell">
      <aside ref={aside} className="d-side" aria-label="Sidebar" tabIndex={-1} inert={!shown && !always}>
        {sidebar}
      </aside>
      <div ref={page} className="d-page">
        <main className="d-main" inert={shown}>
          {children}
        </main>
        <button ref={veil} type="button" className="d-veil" aria-label="Close the sidebar" tabIndex={shown ? 0 : -1} aria-hidden={!shown} data-shown={shown || undefined} onClick={hideSide} />
      </div>
    </div>
  );
}
