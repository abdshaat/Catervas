import type { Obstacle } from "../runtime.js";

/** What the app does before the dashboard shows. */
export type Progress =
  | { at: "linux"; host: string }
  | { at: "copy"; host: string; part: number }
  | { at: "start"; first: boolean }
  | { at: "backup" }
  | { at: "update" }
  | { at: "problem"; title: string; text: string; help: Obstacle["help"] };

export interface Shown {
  title: string;
  text: string;
  /** From 0 to 1, null for a bar with no end, and "none" for no bar. */
  bar: number | null | "none";
  buttons: { id: "again" | "install-wsl" | "upgrade-wsl" | "quit"; label: string; main: boolean }[];
}

const HELP: Record<Obstacle["help"], string> = {
  again: "Try again",
  "install-wsl": "Install Linux for Windows",
  "upgrade-wsl": "Change to WSL 2",
};

/** What the first page shows for each moment, in few and plain words. */
export function shown(progress: Progress): Shown {
  if (progress.at === "linux") return { title: "Starting Catervas", text: `Opening ${progress.host}…`, bar: null, buttons: [] };
  if (progress.at === "copy") return { title: "Getting Catervas ready", text: "This happens once and takes a few seconds.", bar: progress.part, buttons: [] };
  if (progress.at === "backup") return { title: "Updating Catervas", text: "First, a backup of your work. This can take a minute.", bar: null, buttons: [] };
  if (progress.at === "update") return { title: "Updating Catervas", text: "Catervas opens when the update is finished. This can take some minutes.", bar: null, buttons: [] };
  if (progress.at === "start") return { title: progress.first ? "Getting Catervas ready" : "Starting Catervas", text: progress.first ? "Almost there…" : "", bar: null, buttons: [] };
  return {
    title: progress.title,
    text: progress.text,
    bar: "none",
    buttons: [
      { id: progress.help, label: HELP[progress.help], main: true },
      { id: "quit", label: "Quit", main: false },
    ],
  };
}
