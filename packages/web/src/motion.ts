import { useLayoutEffect, useRef, type RefObject } from "react";

/*
 * The few movements that CSS cannot play by itself, because they depend on
 * something changing rather than something appearing. The speeds and curves
 * match the ones in styles.css, and every one of them is skipped for people
 * who ask their computer for less motion.
 */

const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";

/** True when the person has asked their computer for less motion. */
export function prefersLessMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Fades the element in whenever `key` changes, such as when another page or
 * tab is opened inside it. The element itself stays on the page, so nothing
 * inside it loses what it was showing. Only the opacity changes, never the
 * position: the terminal measures where it sits, and must not be moving while
 * it does.
 */
export function useFadeOnChange<T extends HTMLElement>(key: unknown): RefObject<T | null> {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const element = ref.current;
    if (!element || prefersLessMotion() || typeof element.animate !== "function") return;
    element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT });
  }, [key]);
  return ref;
}

/**
 * Keeps a pill behind the chosen item of a row of tabs or choices, and slides
 * it across when another is chosen. The row needs `relative`, the pill is the
 * element given the returned ref (with the class `slide-pill`), and the chosen
 * item is the one marked `data-chosen`. The pill takes its place without moving
 * when the page first opens or the row changes size.
 */
export function useSlidingPill<T extends HTMLElement>(
  row: RefObject<T | null>,
  chosen: unknown,
): RefObject<HTMLSpanElement | null> {
  const pill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const container = row.current;
    const marker = pill.current;
    if (!container || !marker) return;
    const place = (instant: boolean) => {
      const target = container.querySelector<HTMLElement>("[data-chosen]");
      if (!target) {
        marker.removeAttribute("data-ready");
        return;
      }
      if (instant || !marker.hasAttribute("data-ready")) marker.setAttribute("data-instant", "");
      marker.style.width = `${target.offsetWidth}px`;
      marker.style.height = `${target.offsetHeight}px`;
      // The pill takes the chosen item's own rounded corners.
      marker.style.borderRadius = getComputedStyle(target).borderRadius;
      marker.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
      marker.setAttribute("data-ready", "");
      if (marker.hasAttribute("data-instant")) {
        // Let the browser draw the new place first, then allow sliding again.
        void marker.offsetWidth;
        marker.removeAttribute("data-instant");
      }
    };
    place(false);
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => place(true));
    observer.observe(container);
    // A neighbour growing, such as a count beside a tab's name, moves the chosen item too.
    for (const item of container.children) if (item !== marker) observer.observe(item);
    return () => observer.disconnect();
  }, [row, chosen]);
  return pill;
}

/*
 * Some entrances mean "this is new": a waiting mark growing in, a message
 * rising into the chat, a question arriving, a folded list unrolling. The
 * browser plays an entrance again whenever a hidden part of the page is shown
 * again, which on
 * a phone happens at every step between the sidebar and a page, and then
 * every old mark and message would look new. So once one of these has
 * played, its element is marked, and styles.css does not play it again.
 */
const ONCE = new Set(["badge-in", "rise-in", "unfold", "pop-in"]);

/** Starts marking entrances that should play only once. Called once, when the page loads. */
export function rememberPlayedEntrances(): void {
  document.addEventListener("animationend", (event) => {
    if (ONCE.has(event.animationName) && event.target instanceof Element) event.target.setAttribute("data-played", "");
  });
}

/**
 * Plays an element's way out before it is taken off the page, then calls
 * `done`. Without motion, or in a browser that cannot animate, `done` runs
 * at once. `backdrop` also fades a dialog's darkened background.
 */
export function playOut(
  element: HTMLElement | null,
  keyframes: Keyframe[],
  done: () => void,
  { duration = 160, backdrop = false }: { duration?: number; backdrop?: boolean } = {},
): void {
  if (!element || prefersLessMotion() || typeof element.animate !== "function") {
    done();
    return;
  }
  const options: KeyframeAnimationOptions = { duration, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" };
  const animation = element.animate(keyframes, options);
  if (backdrop) {
    try {
      element.animate([{ opacity: 1 }, { opacity: 0 }], { ...options, pseudoElement: "::backdrop" });
    } catch {
      // A browser that cannot animate the backdrop closes it with the dialog.
    }
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  animation.finished.then(finish, finish);
}
