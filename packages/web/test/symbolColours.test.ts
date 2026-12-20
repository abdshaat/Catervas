import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Every symbol of the dashboard is a plain line in the colour of the words beside it (owner, 20 December 2026: "Option
 * B: all plain grey"). It replaced the owner's rule of 2026-12-06, "no 2 symbols that refer to the same thing should
 * have different colors", under which each place and each kind of thing had a colour of its own. These tests read the
 * dashboard's source: no symbol of a place or a kind of thing may take a colour again, and each place keeps its own
 * symbol from src/placeSymbols.tsx.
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

/** src/placeSymbols.tsx makes the place symbols from the shared line drawings, so it may name them. */
const MAKER = "placeSymbols.tsx";

/** Every `<Symbol … />` in a file, across lines, with the text of its attributes. */
function uses(text: string, symbol: string): string[] {
  return [...text.matchAll(new RegExp(`<${symbol}(?=[\\s/>])([\\s\\S]*?)/>`, "g"))].map((match) => match[1]!);
}

describe("plain symbols", () => {
  it("gives no symbol of a kind of thing a colour of its own", () => {
    // Pages were blue (text-kind-page) until 20 December 2026. JobParts.tsx lends the folder amber to the label of a
    // check step, as text on a soft tint, not to a symbol.
    const coloured = FILES.filter(({ file, text }) => file !== "JobParts.tsx" && /\btext-kind-|\bMAKE_TONE\b|\btoneFor\(/.test(text)).map(({ file }) => file);
    expect(coloured).toEqual([]);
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

  it("shows a place with its own symbol, never a stand-in", () => {
    // Blocks stood for Library on Home, SquareKanban for the board and Timer for jobs. Each place has its symbol.
    const standIns = ["Blocks", "SquareKanban", "KanbanSquare", "Timer"];
    const found = FILES.filter(({ file }) => file !== MAKER).flatMap(({ file, text }) => standIns.filter((symbol) => uses(text, symbol).length > 0).map((symbol) => `${file}: <${symbol}>`));
    expect(found).toEqual([]);
  });

  it("never keeps a kind or a place symbol as a bare value, where its colour cannot be checked", () => {
    // HomePrompt.tsx kept a grey page, a timer and a board in a table of symbols, so the search for tags missed them.
    // The tables of itemIcon.ts give the colour beside the symbol. FileChip.tsx draws attached files, Directory.tsx
    // and loopSymbols.ts draw pictures a person chooses, and ChatPanel.tsx marks a file an agent read.
    const bare = /[:?]\s*(FileText|Sheet|GalleryVerticalEnd|Presentation|ImageIcon|SquareKanban|KanbanSquare|Timer|Blocks)\b(?![.=<(\w])/;
    const kept = [MAKER, "itemIcon.ts", "FileChip.tsx", "Directory.tsx", "loopSymbols.ts", "ChatPanel.tsx"];
    const found = FILES.filter(({ file, text }) => !kept.includes(file) && text.split("\n").some((line) => !/^\s*(import|\})/.test(line) && bare.test(line))).map(({ file }) => file);
    expect(found).toEqual([]);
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
