import { useInsertionEffect, useState } from "react";

/** The place and the size of the visible part of the page, in the variables and the words of the editor's library. */
function visiblePart(): [name: string, value: string][] {
  const { visualViewport: visible, innerWidth, innerHeight } = window;
  return [
    ["--bn-vv-top", `${visible?.offsetTop ?? 0}px`],
    ["--bn-vv-left", `${visible?.offsetLeft ?? 0}px`],
    ["--bn-vv-width", `${visible?.width ?? innerWidth}px`],
    ["--bn-vv-height", `${visible?.height ?? innerHeight}px`],
    ["--bn-vv-scale", `${visible?.scale ?? 1}`],
  ];
}

const write = (values: [name: string, value: string][]) => {
  for (const [name, value] of values) document.documentElement.style.setProperty(name, value);
};

/**
 * Keeps the visible part of the page in the variables that the editor's library uses for its toolbar on a phone
 * (`useVirtualKeyboard` of @blocknote/react 0.57, and 0.59 is the same). The library writes them by itself, but it
 * reads the next value after each write. Every read makes the browser work out the look of every element again, so a
 * document with 12,000 elements opened 300 ms later. This reads all five first and writes them together, before the
 * library does. The library then writes the values that are there already, which costs nothing.
 *
 * It must run before the editor's own effects and before its text is on the page: therefore an insertion effect, with
 * the values from the drawing. The library takes the variables away when the last editor closes.
 */
export function useViewportForEditor(): void {
  const [first] = useState(visiblePart);
  useInsertionEffect(() => {
    write(first);
    const again = () => write(visiblePart());
    const { visualViewport: visible } = window;
    // Heard before the library hears the same, because it listens later.
    visible?.addEventListener("resize", again);
    visible?.addEventListener("scroll", again);
    window.addEventListener("resize", again);
    return () => {
      visible?.removeEventListener("resize", again);
      visible?.removeEventListener("scroll", again);
      window.removeEventListener("resize", again);
    };
  }, [first]);
}
