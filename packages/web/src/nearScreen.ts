import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

/*
 * For a list that can grow to thousands of entries: an entry far from the screen is drawn small, and whole once the
 * person comes near it. Settled and the Artifacts place use it.
 */

/** How far outside the screen an entry is drawn whole, so that a person who scrolls meets it finished. */
const NEAR_PX = 1200;

export type WhenNear = (card: Element, draw: () => void) => () => void;

/** Says when a card comes near the part of the page that is on the screen, with one watcher for all of them. */
export function watchNear(scroller: () => Element | null): WhenNear {
  const waiting = new Map<Element, () => void>();
  let watcher: IntersectionObserver | null = null;
  return (card, draw) => {
    // A browser that cannot say what is near gets every card whole.
    if (typeof IntersectionObserver === "undefined") {
      draw();
      return () => {};
    }
    // The distance counts from the edge of what scrolls.
    const at = (watcher ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) waiting.get(entry.target)?.();
      },
      { root: scroller(), rootMargin: `${NEAR_PX}px 0px` },
    ));
    waiting.set(card, draw);
    at.observe(card);
    return () => {
      waiting.delete(card);
      at.unobserve(card);
    };
  };
}

/** True once the person looks for words with the browser's own find, or prints: both need every card whole. */
export function useWholePage(): boolean {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    // Drawn before this moment ends, because the browser reads the page right after it.
    const draw = () => flushSync(() => setWhole(true));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F3" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f")) draw();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeprint", draw);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeprint", draw);
    };
  }, []);
  return whole;
}
