import { FileText, Table2, type LucideIcon } from "lucide-react";
import { itemWord, type Makeable, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * One thing, one colour (owner, 2026-12-06). A symbol that stands for one of these things takes its colour from here
 * or from src/placeSymbols.tsx, everywhere: sidebar rows, panel headings, menus, search results, pickers and empty
 * states. test/symbolColours.test.ts refuses a grey one.
 *
 *   a page                    FileText in MAKE_TONE.page (blue)
 *   a card on the board       BoardSymbol
 *   a job, or the schedule    ScheduleSymbol
 *   Home, Waiting on you, Pages, Library, Apps: the place's own symbol
 *
 * Spreadsheets, whiteboards and folders, with their own colours, left Catervas in December 2026.
 *
 *   a connector               ConnectorsSymbol (a magenta plug; owner 2026-12-07)
 *   a skill                   SkillsSymbol (a teal open book; owner 2026-12-07)
 *   GitHub                    GitHubMark, the GitHub logo, wherever a control or heading names GitHub
 *
 * Actions (Plus, Trash, Search, Pencil), agents (Cato) and workspaces (Layers) have no colour of their own and stay
 * neutral.
 */

/** The icon for each thing a workspace keeps. */
export const MAKE_ICON: Record<Makeable, LucideIcon> = {
  page: FileText,
  sheet: Table2,
};

export function iconFor(item: Pick<WorkspaceItemSummary, "kind">): LucideIcon {
  return MAKE_ICON[itemWord(item)];
}

/** The colour of each kind's symbol, as on the website: pages blue, sheets green. The colours are in styles.css (--color-kind-…). */
export const MAKE_TONE: Record<Makeable, string> = {
  page: "text-kind-page",
  sheet: "text-kind-sheet",
};

export function toneFor(item: Pick<WorkspaceItemSummary, "kind">): string {
  return MAKE_TONE[itemWord(item)];
}
