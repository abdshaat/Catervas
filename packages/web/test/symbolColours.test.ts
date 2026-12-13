import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The owner's rule of 2026-12-06: "no 2 symbols that refer to the same thing should have different colors". The
 * Sheets symbol had turned green, and yet a grey spreadsheet symbol still showed in the sidebar and on the Sheets and
 * slides page. These tests read the dashboard's source and refuse a symbol of a kind of thing, or of a place, that
 * leaves out the colour given to it in src/itemIcon.ts and src/placeSymbols.tsx.
 */

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const FILES = sources(SRC).map((path) => ({ file: relative(SRC, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }));

/** Each lucide symbol of a kind of thing, with the shared colours that may stand beside it. */
const KIND_SYMBOLS: Record<string, string[]> = {
  FileText: ["MAKE_TONE.page", "toneFor("],
  Sheet: ["MAKE_TONE.spreadsheet", "toneFor("],
  GalleryVerticalEnd: ["MAKE_TONE.slides", "toneFor("],
  ImageIcon: ["MAKE_TONE.creative", "toneFor("],
  Presentation: ["WHITEBOARD_TONE"],
  Folder: ["FOLDER_TONE"],
  FolderPlus: ["FOLDER_TONE"],
  FolderOpen: ["FOLDER_TONE"],
};

/**
 * The few uses of those symbols that do not mean the kind of thing, and so stay neutral. A new use is refused until
 * it is coloured or listed here with its reason.
 */
const NEUTRAL: { file: string; symbol: string; uses: number; why: string }[] = [
  { file: "Settings.tsx", symbol: "FileText", uses: 1, why: "an agent's instruction files, not workspace pages" },
  { file: "Email.tsx", symbol: "Folder", uses: 2, why: "folders of a mailbox, not workspace folders" },
  { file: "Checkpoints.tsx", symbol: "Folder", uses: 1, why: "the files a checkpoint changed, not a workspace folder" },
  { file: "WorkspaceSettings.tsx", symbol: "ImageIcon", uses: 1, why: "a workspace's logo, not a creative" },
  { file: "DesignEditor.tsx", symbol: "ImageIcon", uses: 3, why: "a picture to add and picture files to save, not a creative" },
];

/** Every `<Symbol … />` in a file, across lines, with the text of its attributes. */
function uses(text: string, symbol: string): string[] {
  return [...text.matchAll(new RegExp(`<${symbol}(?=[\\s/>])([\\s\\S]*?)/>`, "g"))].map((match) => match[1]!);
}

describe("one colour for one thing", () => {
  it("colours every symbol of a page, spreadsheet, slides, creative, whiteboard or folder with its shared colour", () => {
    const grey: string[] = [];
    for (const { file, text } of FILES) {
      for (const [symbol, tones] of Object.entries(KIND_SYMBOLS)) {
        const plain = uses(text, symbol).filter((attributes) => !tones.some((tone) => attributes.includes(tone)));
        const allowed = NEUTRAL.find((each) => each.file === file && each.symbol === symbol)?.uses ?? 0;
        if (plain.length !== allowed) grey.push(`${file}: ${plain.length} <${symbol}> without its colour (${allowed} allowed)`);
      }
    }
    expect(grey).toEqual([]);
  });

  it("keeps the colours of kinds in src/itemIcon.ts, so no file writes its own", () => {
    // JobParts.tsx lends the folder amber to the label of a check step, as text on a soft tint, not to a symbol.
    const own = FILES.filter(({ file, text }) => !["itemIcon.ts", "JobParts.tsx"].includes(file) && /\btext-kind-/.test(text)).map(({ file }) => file);
    expect(own).toEqual([]);
  });

  it("gives skills one symbol, the open book, wherever they are listed", () => {
    const sparkles = FILES.flatMap(({ file, text }) =>
      text
        .split("\n")
        .filter((line) => line.includes("<Sparkles") && /"(Skills|Add a skill)"/.test(line))
        .map(() => file),
    );
    expect(sparkles).toEqual([]);
  });

  it("shows a place with its coloured symbol, never a grey stand-in", () => {
    // Blocks stood for Library on Home, SquareKanban for the board and Timer for jobs. Each place has its symbol.
    const standIns = ["Blocks", "SquareKanban", "KanbanSquare", "Timer"];
    const found = FILES.flatMap(({ file, text }) => standIns.filter((symbol) => uses(text, symbol).length > 0).map((symbol) => `${file}: <${symbol}>`));
    expect(found).toEqual([]);
  });

  it("never keeps a kind or a place symbol as a bare value, where its colour cannot be checked", () => {
    // HomePrompt.tsx kept a grey page, a timer and a board in a table of symbols, so the search for tags missed them.
    // The tables of itemIcon.ts give the colour beside the symbol. FileChip.tsx draws attached files, Directory.tsx
    // and loopSymbols.ts draw pictures a person chooses, and ChatPanel.tsx marks a file an agent read.
    const bare = /[:?]\s*(FileText|Sheet|GalleryVerticalEnd|Presentation|ImageIcon|SquareKanban|KanbanSquare|Timer|Blocks)\b(?![.=<(\w])/;
    const kept = ["itemIcon.ts", "FileChip.tsx", "Directory.tsx", "loopSymbols.ts", "ChatPanel.tsx"];
    const found = FILES.filter(({ file, text }) => !kept.includes(file) && text.split("\n").some((line) => !/^\s*(import|\})/.test(line) && bare.test(line))).map(({ file }) => file);
    expect(found).toEqual([]);
  });

  it("shows the Email symbol on the empty Email place", () => {
    const email = FILES.find(({ file }) => file === "Email.tsx")!.text;
    expect(email).not.toMatch(/<Mail\b/);
  });

  it("marks a job with the Schedule symbol, and keeps the plain clock only for times", () => {
    // The time of day a job runs is a setting, not the job, so its clock stays neutral there, as does the clock of
    // "Today in this workspace" in the Home preview, which stands for the day, not for one job.
    const clocks = FILES.flatMap(({ file, text }) => (uses(text, "CalendarClock").length > 0 ? [file] : []));
    expect(clocks.sort()).toEqual(["JobsView.tsx", "NewJobChat.tsx", "preview/HomePreview.tsx"]);
    const home = FILES.find(({ file }) => file === "Home.tsx")!.text;
    expect(home).toMatch(/title="Schedule"\s+icon=\{<ScheduleSymbol/);
  });
});
