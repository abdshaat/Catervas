import { useSyncExternalStore } from "react";
import { prefersLessMotion } from "./motion";

/** What the person chose. "system" follows the computer's own light or dark setting. */
export type ThemeChoice = "dark" | "light" | "system";

const KEY = "catervas-theme";
const listeners = new Set<() => void>();
const computer = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;

/** Light is what Catervas opens with until the person chooses otherwise. A choice made before stays. */
export function savedChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY);
    if (value === "dark" || value === "light" || value === "system") return value;
  } catch {
    // Storage can be blocked; the default then applies.
  }
  return "light";
}

let current = savedChoice();

/** Puts the chosen look on the page. The same rule runs in index.html before the first paint. */
function apply(choice: ThemeChoice) {
  const light = choice === "light" || (choice === "system" && computer?.matches === true);
  document.documentElement.dataset.theme = light ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#FFFFFF" : "#14161A");
}

/** The look a page opens with, where that is not the light one, until the person chooses. The choice is not saved. */
export function openWith(choice: ThemeChoice) {
  try {
    if (localStorage.getItem(KEY) !== null) choice = savedChoice();
  } catch {
    // Storage can be blocked. The page then opens with the given look.
  }
  current = choice;
  apply(choice);
}

export function setThemeChoice(choice: ThemeChoice) {
  current = choice;
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // The choice still applies for this visit.
  }
  // The page fades from the old look to the new one where the browser can do
  // that (styles.css sets how long); elsewhere, and for people who ask for
  // less motion, it changes at once.
  const swap = document as Document & { startViewTransition?: (update: () => void) => unknown };
  if (typeof swap.startViewTransition === "function" && !prefersLessMotion()) {
    swap.startViewTransition(() => apply(choice));
  } else {
    apply(choice);
  }
  listeners.forEach((listener) => listener());
}

// While "Match my computer" is chosen, follow the computer when it changes.
computer?.addEventListener("change", () => {
  if (current === "system") apply("system");
});

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
