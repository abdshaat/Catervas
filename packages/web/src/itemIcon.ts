import { FileText, Table2, type LucideIcon } from "lucide-react";
import { itemWord, type Makeable, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * The symbol of each kind of thing a workspace keeps. Like every symbol of the dashboard it is a plain line in the
 * colour of the words beside it (owner, 20 December 2026: "Option B: all plain grey"). Until then pages were blue and
 * each place had a colour of its own; test/symbolColours.test.ts refuses a coloured one now.
 */

/** The icon for each thing a workspace keeps. */
export const MAKE_ICON: Record<Makeable, LucideIcon> = {
  page: FileText,
  sheet: Table2,
};

export function iconFor(item: Pick<WorkspaceItemSummary, "kind">): LucideIcon {
  return MAKE_ICON[itemWord(item)];
}
