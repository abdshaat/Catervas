import { useEffect, useRef, type RefObject } from "react";

/**
 * Gives the keyboard to a screen's heading when the screen opens in place of another one. The button that opened it
 * is gone by then, so without this the keyboard starts again at the top of the page, and a screen reader says nothing.
 */
export function useFocusOnOpen<T extends HTMLElement>(): RefObject<T | null> {
  const target = useRef<T>(null);
  useEffect(() => target.current?.focus(), []);
  return target;
}
