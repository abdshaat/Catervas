import type { Obstacle } from "../runtime.js";

/** What the app does before the dashboard shows. */
export type Progress =
  | { at: "linux"; host: string }
  | { at: "copy"; host: string; part: number }
  | { at: "start"; first: boolean }
  | { at: "backup" }
  /** Windows asks for the permission to install the part of it that runs Linux. */
  | { at: "permission" }
  /** Ubuntu is on its way. `part` is null while Windows does not say how far it is. */
  | { at: "ubuntu"; part: number | null }
  | { at: "update" }
  | { at: "problem"; title: string; text: string; help: Obstacle["help"] };

/** How far a bar is, from 0 to 1. It creeps on towards `to` by itself, so that it never stands still. */
export interface Bar {
  at: number;
  to: number;
}

export interface Shown {
  title: string;
  text: string;
  /** Null for a bar with no end, and "none" for no bar. */
  bar: Bar | null | "none";
  /** Whether something stands in the way, which Cato shows on its face. */
  stuck: boolean;
  /** True for a usual start, which is over in a second: the page shows only the logo, and words when it takes longer. */
  quiet: boolean;
  buttons: { id: "again" | "install-wsl" | "install-linux" | "upgrade-wsl" | "restart" | "quit"; label: string; main: boolean }[];
}

const HELP: Record<Obstacle["help"], string> = {
  again: "Try again",
  "install-wsl": "Install Linux for Windows",
  "install-linux": "Install Ubuntu",
  "upgrade-wsl": "Change to WSL 2",
  restart: "Restart now",
};

/** What the first page shows for each moment, in few and plain words. `used` says that the dashboard was open before. */
export function shown(progress: Progress, used = false): Shown {
  const going = (title: string, text: string, bar: Bar | null, quiet = false): Shown => ({ title, text, bar, stuck: false, quiet, buttons: [] });
  const title = used ? "Opening Catervas" : "Getting Catervas ready";
  // The three parts of a first start are one line that only goes forward.
  if (progress.at === "linux") return going(title, `Opening ${progress.host}…`, { at: 0.04, to: 0.3 }, used);
  if (progress.at === "copy") return going("Getting Catervas ready", `Copying Catervas to ${progress.host}…`, { at: 0.3 + 0.45 * progress.part, to: 0.3 + 0.45 * Math.min(1, progress.part + 0.05) });
  if (progress.at === "start") return going(progress.first ? "Getting Catervas ready" : title, "Starting Catervas…", { at: 0.76, to: 0.98 }, used && !progress.first);
  if (progress.at === "backup") return going("Updating Catervas", "Catervas prepares your data for the new version. This can take a minute.", null);
  if (progress.at === "update") return going("Updating Catervas", "Catervas opens when the update is finished. This can take some minutes.", null);
  if (progress.at === "permission") return going("Installing Linux for Windows", "Windows asks for your permission. Choose Yes. Then it can take a few minutes.", null);
  if (progress.at === "ubuntu") return going("Installing Ubuntu", "Catervas runs in it. This happens once and can take a few minutes.", progress.part === null ? null : { at: progress.part, to: Math.min(1, progress.part + 0.03) });
  return {
    title: progress.title,
    text: progress.text,
    bar: "none",
    stuck: progress.help === "again" || progress.help === "upgrade-wsl",
    quiet: false,
    buttons: [
      { id: progress.help, label: HELP[progress.help], main: true },
      { id: "quit", label: progress.help === "restart" ? "Later" : "Quit", main: false },
    ],
  };
}
