import fs from "node:fs";
import path from "node:path";

/** The few things the app remembers. Everything else belongs to Catervas itself. */
export interface Settings {
  /** The Linux system the person chose, when they chose one. */
  linux: string | null;
  /** Whether the person was told that the app goes on beside the clock. */
  toldAboutTray: boolean;
  /** Whether the dashboard was dark the last time, so that the first page has the same look. */
  dark: boolean;
  /** Whether the dashboard was open before, so that a usual start shows only the logo. */
  used: boolean;
  window: { width: number; height: number; x?: number; y?: number; maximized?: boolean } | null;
}

const EMPTY: Settings = { linux: null, toldAboutTray: false, dark: false, used: false, window: null };

export function readSettings(folder: string): Settings {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(folder, "settings.json"), "utf8")) as Partial<Settings>;
    const size = saved.window;
    return {
      linux: typeof saved.linux === "string" ? saved.linux : null,
      toldAboutTray: saved.toldAboutTray === true,
      dark: saved.dark === true,
      used: saved.used === true,
      window: size && Number.isFinite(size.width) && Number.isFinite(size.height) ? size : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveSettings(folder: string, settings: Settings): void {
  const file = path.join(folder, "settings.json");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify(settings, null, 2));
  fs.renameSync(`${file}.new`, file);
}
