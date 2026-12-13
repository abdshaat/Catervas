import { FileText, GalleryVerticalEnd, Image, Sheet, type LucideIcon } from "lucide-react";
import { itemWord, type Makeable, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * One thing, one colour (owner, 2026-12-06). A symbol that stands for one of these things takes its colour from here
 * or from src/placeSymbols.tsx, everywhere: sidebar rows, panel headings, menus, search results, pickers and empty
 * states. test/symbolColours.test.ts refuses a grey one.
 *
 *   a page                    FileText in MAKE_TONE.page (blue)
 *   a spreadsheet             Sheet in MAKE_TONE.spreadsheet (green)
 *   slides                    GalleryVerticalEnd in MAKE_TONE.slides (orange)
 *   a creative                Image in MAKE_TONE.creative (orange)
 *   a whiteboard              Presentation in WHITEBOARD_TONE (orange, as the Whiteboards place on the rail; owner 2026-12-07)
 *   a folder                  Folder in FOLDER_TONE (amber)
 *   a card on the board       BoardSymbol
 *   a job, or the schedule    ScheduleSymbol
 *   Home, Waiting on you, Pages, Sheets and slides, Whiteboards, Library, Apps: the place's own symbol
 *
 *   a connector               ConnectorsSymbol (a magenta plug; owner 2026-12-07)
 *   a skill                   SkillsSymbol (a teal open book; owner 2026-12-07)
 *   GitHub                    GitHubMark, the GitHub logo, wherever a control or heading names GitHub
 *
 * Actions (Plus, Trash, Search, Pencil), agents (Cato) and workspaces (Layers) have no colour of their own and stay
 * neutral.
 */

/** The icon for each thing a workspace keeps. Slides are a stack of pages; a creative is a picture. */
export const MAKE_ICON: Record<Makeable, LucideIcon> = {
  page: FileText,
  spreadsheet: Sheet,
  slides: GalleryVerticalEnd,
  creative: Image,
};

export function iconFor(item: Pick<WorkspaceItemSummary, "kind" | "madeAs">): LucideIcon {
  return MAKE_ICON[itemWord(item)];
}

/**
 * The colour of each kind's symbol, as on the website: pages blue,
 * spreadsheets green, slides and creatives orange. Whiteboards are orange too, as their place on the rail, and
 * folders amber. The colours are in styles.css (--color-kind-…).
 */
export const MAKE_TONE: Record<Makeable, string> = {
  page: "text-kind-page",
  spreadsheet: "text-kind-spreadsheet",
  slides: "text-kind-design",
  creative: "text-kind-design",
};
export const WHITEBOARD_TONE = "text-kind-whiteboard";
export const FOLDER_TONE = "text-kind-folder";

export function toneFor(item: Pick<WorkspaceItemSummary, "kind" | "madeAs">): string {
  return MAKE_TONE[itemWord(item)];
}
