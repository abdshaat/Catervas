/**
 * What the person types right after they make a page, while the page is still on its way. Catervas takes a moment to
 * make the page and to load its editor. The title and a plain text box take the typing in that moment, and the page
 * takes it over when it shows. So the cursor never stays on the button that made the page, where each space would
 * press it again (27 December 2026). Only a page the person makes here has such an entry; a page an agent makes, or
 * one that is only opened, never takes the cursor.
 */

/** The name of a page that has none yet. Its title shows it as a placeholder, over an empty title. */
export const UNNAMED = "Untitled";

export interface NewPage {
  title: string;
  body: string;
  /** Where the cursor belongs, or null when the person put it somewhere else. */
  at: "title" | "body" | null;
}

const waiting = new Map<string, NewPage>();

/** A page the person just asked for. One that already has a name starts in its text. */
export function startNewPage(id: string, name: string): void {
  waiting.set(id, name === UNNAMED ? { title: "", body: "", at: "title" } : { title: name, body: "", at: "body" });
}

/** The page has its saved id now, or with null it could not be made. */
export function moveNewPage(from: string, to: string | null): void {
  const found = waiting.get(from);
  waiting.delete(from);
  if (found && to !== null) waiting.set(to, found);
}

/** What waits for this page, if the person just made it. The object is changed as they type. */
export function newPage(id: string): NewPage | undefined {
  return waiting.get(id);
}

/** The page shows and holds what was typed. */
export function newPageShown(id: string): void {
  waiting.delete(id);
}

/** Put the cursor after the last character of an element's text. */
export function cursorToEnd(element: HTMLElement): void {
  element.focus();
  const selection = window.getSelection?.();
  if (!selection) return;
  selection.selectAllChildren(element);
  selection.collapseToEnd();
}
