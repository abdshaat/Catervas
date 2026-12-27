/**
 * "Start with this computer": off until the person switches it on. Catervas then adds one file to what the computer
 * starts when the person signs in: a systemd user unit on Linux (also inside Windows), or a launch agent on a Mac. The
 * file runs the usual start, `scripts/start.sh`, one time. It asks nothing and opens no browser.
 *
 * Catervas changes and removes only a file that it made and that nobody changed since, which the check sum in the file
 * shows. This is used by the service and by the command, so it must not import the service.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setting } from "@catervas/core/paths";
import { CatervasError } from "./errors.js";
import { ownInstall, type Install } from "./update-check.js";

/** What the dashboard and the command are told. */
export interface AutostartView {
  on: boolean;
  /** Whether the person can switch it here. */
  can: boolean;
  /** Why they cannot. */
  why?: string;
  /** What is good to know where they can. */
  note?: string;
}

export interface AutostartOptions {
  /** Catervas's own folder. */
  home: string;
  /** The port that Catervas listens on, so that the start at sign-in uses it too. */
  port?: number;
  install?: Install | null;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

/** What the file says about the copy that made it. */
interface Made {
  folder: string;
  node: string;
  home: string;
}

const UNIT = "catervas.service";
const AGENT = "com.catervas.start";
const USUAL_PORT = 4777;
const WSL_NOTE = "Linux inside Windows starts only when you open it or a program uses it. To start Catervas with Windows, use the Catervas app for Windows.";

export class Autostart {
  private readonly home: string;
  private readonly port: number | undefined;
  private readonly install: Install | null;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: AutostartOptions) {
    this.home = path.resolve(options.home);
    this.port = options.port;
    this.install = options.install === undefined ? ownInstall() : options.install;
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
  }

  private get mac(): boolean {
    return this.platform === "darwin";
  }

  /** The folder of the file. CATERVAS_AUTOSTART_DIR names another one, as tests do. */
  private folder(): string {
    const chosen = setting("AUTOSTART_DIR", this.env);
    if (chosen) return chosen;
    if (this.mac) return path.join(os.homedir(), "Library", "LaunchAgents");
    return path.join(this.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd", "user");
  }

  private file(): string {
    return path.join(this.folder(), this.mac ? `${AGENT}.plist` : UNIT);
  }

  /** The link that `systemctl --user enable` makes. */
  private link(): string {
    return path.join(this.folder(), "default.target.wants", UNIT);
  }

  /** `systemctl --user`, or what CATERVAS_SYSTEMCTL names, as tests do. Gives what it said when it failed. */
  private systemctl(...args: string[]): Promise<string | null> {
    const env = { ...this.env };
    // A program started without a terminal can be without it, and systemctl then finds no session.
    if (!env.XDG_RUNTIME_DIR && process.getuid) env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
    return new Promise((resolve) => {
      execFile(setting("SYSTEMCTL", this.env) ?? "systemctl", ["--user", ...args], { env, timeout: 15_000 }, (error, _stdout, stderr) =>
        resolve(error ? stderr.trim() || error.message : null),
      );
    });
  }

  private wsl(): boolean {
    return this.platform === "linux" && /microsoft/i.test(os.release());
  }

  /** Why the switch cannot work here, or null where it can. */
  private async whyNot(): Promise<string | null> {
    if (setting("DESKTOP", this.env) === "1" || this.install?.kind === "ready") {
      return "This Catervas belongs to the Catervas app. Use the switch in the menu of the app.";
    }
    if (this.platform !== "linux" && !this.mac) return "Catervas cannot add itself to the start of this system.";
    if (!this.install || !fs.existsSync(path.join(this.install.root, "scripts", "start.sh"))) {
      return "This works only for a Catervas that you start with scripts/start.sh.";
    }
    if (this.mac || (await this.systemctl("show-environment")) === null) return null;
    if (fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv")) {
      return "Catervas runs in a container here. Set the container to start with the computer instead.";
    }
    const why = "This Linux has no systemd session for your user, so Catervas cannot add itself to its start.";
    return this.wsl() ? `${why} ${WSL_NOTE}` : why;
  }

  /** The file as it is now: none, one that Catervas made, or one that the person changed or made. */
  private read(): { text: string; made: Made | null } | null {
    let text: string;
    try {
      text = fs.readFileSync(this.file(), "utf8");
    } catch {
      return null;
    }
    const made = /catervas-made: ([A-Za-z0-9+/=]+)/.exec(text)?.[1];
    const sum = /catervas-check: ([a-f0-9]{64})/.exec(text)?.[1];
    if (!made || !sum || sum !== checkSum(text)) return { text, made: null };
    try {
      return { text, made: JSON.parse(Buffer.from(made, "base64").toString("utf8")) as Made };
    } catch {
      return { text, made: null };
    }
  }

  /** Whether the file belongs to another Catervas on this computer that is still there. */
  private another(made: Made): boolean {
    return made.home !== this.home && fs.existsSync(path.join(made.folder, "scripts", "start.sh"));
  }

  async view(): Promise<AutostartView> {
    const found = this.read();
    const enabled = found !== null && (this.mac || fs.existsSync(this.link()));
    if (found && !found.made) {
      return { on: enabled, can: false, why: `You changed the file ${this.file()}, so Catervas leaves it as it is. Move or delete that file to use this switch.` };
    }
    if (found?.made && this.another(found.made)) {
      return { on: false, can: false, why: `Another Catervas on this computer starts with it, from ${found.made.folder}. Switch it off there first.` };
    }
    const why = await this.whyNot();
    // Without a session it can still be on from before, and switching off needs only the files.
    if (why) return { on: enabled, can: enabled, why };
    return { on: enabled, can: true, ...(this.wsl() && { note: WSL_NOTE }) };
  }

  async set(on: boolean): Promise<AutostartView> {
    const now = await this.view();
    if (!now.can || (on && now.why)) throw new CatervasError(409, now.why ?? "Catervas cannot switch this here.");
    if (on) await this.switchOn();
    else await this.switchOff();
    return this.view();
  }

  private async switchOn(): Promise<void> {
    fs.mkdirSync(this.folder(), { recursive: true });
    fs.mkdirSync(path.join(this.home, "logs"), { recursive: true, mode: 0o700 });
    const before = this.read();
    this.write();
    if (this.mac) return;
    const failed = await this.systemctl("enable", UNIT);
    if (failed === null) return;
    if (!before) fs.rmSync(this.file(), { force: true });
    throw new CatervasError(500, `Catervas could not switch this on. systemd said: ${failed}`);
  }

  private async switchOff(): Promise<void> {
    if (!this.mac) await this.systemctl("disable", UNIT);
    fs.rmSync(this.file(), { force: true });
    if (this.mac) return;
    // Where there is no session to ask, the link is removed by hand.
    fs.rmSync(this.link(), { force: true });
    await this.systemctl("daemon-reload");
  }

  /**
   * Called when Catervas starts. A file that names a folder of Catervas or a Node.js that is gone, such as after the
   * folder moved, is written again for this one. Nothing else is touched.
   */
  follow(): void {
    const made = this.read()?.made;
    if (!made || made.home !== this.home || this.install?.kind !== "clone" || setting("DESKTOP", this.env) === "1") return;
    if (fs.existsSync(path.join(made.folder, "scripts", "start.sh")) && fs.existsSync(made.node)) return;
    this.write();
  }

  private write(): void {
    const made: Made = { folder: this.install!.root, node: process.execPath, home: this.home };
    const mark = Buffer.from(JSON.stringify(made)).toString("base64");
    const text = this.mac ? this.plist(made, mark) : this.unit(made, mark);
    fs.writeFileSync(`${this.file()}.new`, text.replace("CHECKSUM", checkSum(text)), { mode: 0o644 });
    fs.renameSync(`${this.file()}.new`, this.file());
  }

  /**
   * What the start at sign-in is given. It has no terminal and no shell settings, so it gets the PATH of this
   * Catervas, with its Node.js first: agents find their programs as they do today.
   */
  private environment(): [string, string][] {
    const temporary = os.tmpdir() + path.sep;
    const dirs = [path.dirname(process.execPath), ...(this.env.PATH ?? "").split(path.delimiter)].filter(
      (dir) => path.isAbsolute(dir) && !dir.startsWith(temporary) && !dir.includes(`${path.sep}node_modules${path.sep}`) && !/[\r\n]/.test(dir),
    );
    const port = this.port ?? Number(setting("PORT", this.env) || USUAL_PORT);
    return [
      ["PATH", [...new Set(dirs)].join(path.delimiter)],
      ...(setting("HOME", this.env) ? [["CATERVAS_HOME", this.home] as [string, string]] : []),
      ...(port !== USUAL_PORT && port > 0 ? [["CATERVAS_PORT", String(port)] as [string, string]] : []),
      ...["PORT_BASE", "KEYCHAIN"].flatMap((name): [string, string][] => (setting(name, this.env) ? [[`CATERVAS_${name}`, setting(name, this.env)!]] : [])),
    ];
  }

  private unit(made: Made, mark: string): string {
    // systemd reads % and, in a command, $ as signs of its own.
    const quoted = (value: string) => `"${value.replace(/[\\"]/g, "\\$&").replaceAll("%", "%%")}"`;
    return [
      '# Made by Catervas for "Start with this computer". Switch that off to remove this file.',
      "# If you change this file, Catervas leaves it as it is.",
      `# catervas-made: ${mark}`,
      "# catervas-check: CHECKSUM",
      "[Unit]",
      "Description=Catervas",
      "",
      "[Service]",
      "# One start at sign-in. A stop or a restart of this unit ends neither Catervas nor an agent.",
      "Type=oneshot",
      "RemainAfterExit=yes",
      "KillMode=process",
      "# Agents are many processes. The limits of a single service do not fit them.",
      "OOMPolicy=continue",
      "TasksMax=infinity",
      `Environment=${this.environment().map(([name, value]) => quoted(`${name}=${value}`)).join(" ")}`,
      `ExecStart=/bin/bash ${quoted(`${made.folder}/scripts/start.sh`).replaceAll("$", "$$$$")} --no-open --at-sign-in`,
      "",
      "[Install]",
      "WantedBy=default.target",
      "",
    ].join("\n");
  }

  private plist(made: Made, mark: string): string {
    const string = (value: string) => `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
    const log = string(path.join(this.home, "logs", "autostart.log"));
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<!-- Made by Catervas for "Start with this computer". Switch that off to remove this file. -->',
      `<!-- catervas-made: ${mark} -->`,
      "<!-- catervas-check: CHECKSUM -->",
      '<plist version="1.0">',
      "<dict>",
      `  <key>Label</key>\n  ${string(AGENT)}`,
      "  <key>ProgramArguments</key>",
      "  <array>",
      ...["/bin/bash", `${made.folder}/scripts/start.sh`, "--no-open", "--at-sign-in"].map((each) => `    ${string(each)}`),
      "  </array>",
      "  <key>EnvironmentVariables</key>",
      "  <dict>",
      ...this.environment().map(([name, value]) => `    <key>${name}</key>\n    ${string(value)}`),
      "  </dict>",
      "  <key>RunAtLoad</key>\n  <true/>",
      "  <!-- Catervas and its agents go on when the start has ended. -->",
      "  <key>AbandonProcessGroup</key>\n  <true/>",
      "  <key>ProcessType</key>\n  <string>Interactive</string>",
      `  <key>StandardOutPath</key>\n  ${log}`,
      `  <key>StandardErrorPath</key>\n  ${log}`,
      "</dict>",
      "</plist>",
      "",
    ].join("\n");
  }
}

/** The check sum of a file, over everything but the line that holds the check sum. */
function checkSum(text: string): string {
  return createHash("sha256")
    .update(
      text
        .split("\n")
        .filter((line) => !line.includes("catervas-check:"))
        .join("\n"),
    )
    .digest("hex");
}
