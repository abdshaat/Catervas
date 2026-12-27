import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StandInPeople } from "../src/sockets.js";
import { boot, tempHome, type Client } from "./helpers.js";

/**
 * "Start with this computer": Catervas can add itself to what starts when the person signs in to the computer. No test
 * here reaches the system's own service manager: the folder and the program that is called are settings.
 */
const repository = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");

/** Stands in for systemctl: it keeps what it was asked, and makes and removes the link that "enable" makes. */
const SYSTEMCTL = `#!/bin/sh
echo "$*" >> "$CATERVAS_AUTOSTART_DIR/calls"
if [ -e "$CATERVAS_AUTOSTART_DIR/no-session" ]; then echo "Failed to connect to bus: No medium found" >&2; exit 1; fi
wants="$CATERVAS_AUTOSTART_DIR/default.target.wants"
case "$2" in
  enable) mkdir -p "$wants" && ln -sf "$CATERVAS_AUTOSTART_DIR/$3" "$wants/$3" ;;
  disable) rm -f "$wants/$3" ;;
esac
`;

interface View {
  on: boolean;
  can: boolean;
  why?: string;
}

let dir: string;
let unit: string;
let link: string;
let clients: Client[] = [];

beforeEach(() => {
  dir = tempHome();
  unit = path.join(dir, "catervas.service");
  link = path.join(dir, "default.target.wants", "catervas.service");
  const program = path.join(dir, "systemctl");
  fs.writeFileSync(program, SYSTEMCTL, { mode: 0o755 });
  vi.stubEnv("CATERVAS_AUTOSTART_DIR", dir);
  vi.stubEnv("CATERVAS_SYSTEMCTL", program);
  vi.stubEnv("CATERVAS_DESKTOP", "");
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.daemon.close();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const open = async (home = tempHome(), more = {}) => {
  const client = await boot(home, undefined, more);
  clients.push(client);
  return client;
};
const view = (client: Client) => client.call<View>("GET", "/api/autostart");
const turn = (client: Client, on: boolean) => client.call<View>("PUT", "/api/autostart", { on });
const calls = () => fs.readFileSync(path.join(dir, "calls"), "utf8");

describe.skipIf(process.platform !== "linux")("Start with this computer", () => {
  it("is off until the person switches it on, and switching off removes what Catervas made", async () => {
    const client = await open();
    expect(await view(client)).toMatchObject({ on: false, can: true });
    expect(fs.existsSync(unit)).toBe(false);

    expect(await turn(client, true)).toMatchObject({ on: true, can: true });
    const text = fs.readFileSync(unit, "utf8");
    expect(text).toContain(`ExecStart=/bin/bash "${repository}/scripts/start.sh" --no-open --at-sign-in`);
    // A stop or a restart of the unit must never end the service or an agent.
    expect(text).toContain("Type=oneshot\nRemainAfterExit=yes\nKillMode=process\n");
    // The start uses the Node.js that runs this installation.
    expect(text).toContain(`"PATH=${path.dirname(process.execPath)}:`);
    expect(fs.existsSync(link)).toBe(true);
    // Nothing is started or stopped now.
    expect(calls()).not.toMatch(/--user (start|stop|restart)|--now/);

    expect(await turn(client, false)).toMatchObject({ on: false, can: true });
    expect(fs.existsSync(unit)).toBe(false);
    expect(fs.existsSync(link)).toBe(false);
  });

  it("leaves a file that the person changed, and says so", async () => {
    const client = await open();
    await turn(client, true);
    fs.appendFileSync(unit, "# mine\n");
    const changed = await view(client);
    expect(changed).toMatchObject({ on: true, can: false });
    expect(changed.why).toContain(unit);
    await expect(turn(client, false)).rejects.toMatchObject({ status: 409 });
    await expect(turn(client, true)).rejects.toMatchObject({ status: 409 });
    expect(fs.readFileSync(unit, "utf8")).toMatch(/# mine\n$/);
  });

  it("is off with a reason where the person has no systemd session", async () => {
    fs.writeFileSync(path.join(dir, "no-session"), "");
    const client = await open();
    const seen = await view(client);
    expect(seen).toMatchObject({ on: false, can: false });
    expect(seen.why).toMatch(/systemd|container/);
    await expect(turn(client, true)).rejects.toMatchObject({ status: 409 });
    expect(fs.existsSync(unit)).toBe(false);
  });

  it("is off with a reason in the Catervas of the desktop app", async () => {
    vi.stubEnv("CATERVAS_DESKTOP", "1");
    const client = await open();
    const seen = await view(client);
    expect(seen).toMatchObject({ on: false, can: false });
    expect(seen.why).toContain("app");
  });

  it("can be switched by the owner of this computer only", async () => {
    const client = await open(tempHome(), { sockets: { identity: new StandInPeople({ ada: { email: "ada@example.com", name: "Ada" } }) } });
    await expect(client.as("ada").call("PUT", "/api/autostart", { on: true })).rejects.toMatchObject({ status: 403 });
    await expect(client.as("ada").call("GET", "/api/autostart")).rejects.toMatchObject({ status: 403 });
    expect(fs.existsSync(unit)).toBe(false);
  });

  /** A folder that holds what a copy of Catervas has, as far as the file names it. */
  const copy = () => {
    const root = path.join(tempHome(), "Cater vas %1");
    fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(root, "scripts", "start.sh"), "");
    return root;
  };
  const autostart = async (home: string, root: string, platform: NodeJS.Platform = "linux") => {
    const { Autostart } = await import("../src/autostart.js");
    return new Autostart({ home, install: { root, version: "1.0.0", kind: "clone" }, platform });
  };

  it("names the new folder at the next start after the folder of Catervas moved", async () => {
    const home = tempHome();
    const before = copy();
    await (await autostart(home, before)).set(true);
    expect(fs.readFileSync(unit, "utf8")).toContain("Cater vas %%1/scripts/start.sh");
    const after = `${before}-moved`;
    fs.renameSync(before, after);
    (await autostart(home, after)).follow();
    const text = fs.readFileSync(unit, "utf8");
    expect(text).toContain("Cater vas %%1-moved/scripts/start.sh");
    expect((await (await autostart(home, after)).view()).on).toBe(true);
  });

  it("does not take over what another Catervas on this computer made", async () => {
    const first = copy();
    await (await autostart(tempHome(), first)).set(true);
    const text = fs.readFileSync(unit, "utf8");
    const second = await autostart(tempHome(), copy());
    second.follow();
    expect(await second.view()).toMatchObject({ on: false, can: false });
    await expect(second.set(false)).rejects.toMatchObject({ status: 409 });
    expect(fs.readFileSync(unit, "utf8")).toBe(text);
  });

  it("writes a launch agent on a Mac, and calls no program", async () => {
    const home = tempHome();
    const root = copy();
    const mac = await autostart(home, root, "darwin");
    expect(await mac.set(true)).toMatchObject({ on: true, can: true });
    const text = fs.readFileSync(path.join(dir, "com.catervas.start.plist"), "utf8");
    expect(text).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(text).toContain("<key>AbandonProcessGroup</key>\n  <true/>");
    expect(text).toContain(`<string>${root}/scripts/start.sh</string>`);
    expect(fs.existsSync(path.join(dir, "calls"))).toBe(false);
    expect(await mac.set(false)).toMatchObject({ on: false });
    expect(fs.existsSync(path.join(dir, "com.catervas.start.plist"))).toBe(false);
  });
});
