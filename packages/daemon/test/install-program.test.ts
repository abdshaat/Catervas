import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { HarnessView } from "../src/index.js";
import { boot, sleep, tempHome, type Client } from "./helpers.js";

/**
 * A new customer's computer: Node.js is there, no agent program is, and the folder of Node.js belongs to the system
 * (customer review, 22 December 2026). A stand-in for `curl` plays the makers' download pages, so nothing is fetched.
 */
let home: string;
let person: string;
let client: Client;
const original = { PATH: process.env.PATH, HOME: process.env.HOME };

/** The stand-in's page: a script that puts a program into the person's own folder, as the makers' scripts do. */
const CURL = (dir: string) => `#!/bin/bash
echo "$*" >> "${dir}/asked"
if [ -e "${dir}/offline" ]; then echo "curl: (6) Could not resolve host: claude.ai" >&2; exit 6; fi
case "$*" in *codex*) name=codex; says="codex-cli 0.177.4";; *) name=claude; says="2.1.356 (Claude Code)";; esac
cat <<SCRIPT
while [ -e "${dir}/slow" ]; do sleep 0.05; done
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho "$says"\\n' > "$HOME/.local/bin/$name"
chmod +x "$HOME/.local/bin/$name"
SCRIPT
`;

const flag = (name: string, on: boolean) => (on ? fs.writeFileSync(path.join(home, name), "") : fs.rmSync(path.join(home, name), { force: true }));
const install = (id: string) => client.call<HarnessView>("POST", `/api/harnesses/${id}/install`);
const asked = () => (fs.existsSync(path.join(home, "asked")) ? fs.readFileSync(path.join(home, "asked"), "utf8").trim().split("\n").length : 0);

beforeAll(async () => {
  home = tempHome();
  person = path.join(home, "person");
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(person);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "curl"), CURL(home), { mode: 0o755 });
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  process.env.HOME = person;
  client = await boot(home, person);
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  Object.assign(process.env, original);
  fs.rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
  for (const name of ["offline", "slow", "asked"]) flag(name, false);
  fs.rmSync(path.join(person, ".local"), { recursive: true, force: true });
});

describe("installing an agent program on a new computer", () => {
  it("puts Claude Code and Codex into the person's own folder and finds them there", async () => {
    expect(await install("claude-code")).toMatchObject({ installed: true, version: "2.1.356" });
    expect(await install("codex")).toMatchObject({ installed: true, version: "0.177.4" });
  });

  it("says what is wrong in plain words, and keeps the installer's own words apart", async () => {
    flag("offline", true);
    const answer = await fetch(`${client.daemon.url}/api/harnesses/claude-code/install`, { method: "POST", headers: { authorization: `Bearer ${client.daemon.token}` } });
    expect(answer.status).toBe(502);
    expect(await answer.json()).toEqual({
      error: "Claude Code is not installed yet. This computer could not reach the download page. Check your internet connection, then try again.",
      output: "curl: (6) Could not resolve host: claude.ai",
    });
  });

  it("joins an installation that goes on, so that a reload of the page starts no second one", async () => {
    flag("slow", true);
    const first = install("claude-code");
    while (asked() === 0) await sleep(20);
    const second = install("claude-code");
    await sleep(100);
    flag("slow", false);
    expect(await first).toMatchObject({ installed: true });
    expect(await second).toMatchObject({ installed: true });
    expect(asked()).toBe(1);
  });

  it("goes on when the person installed the program in a terminal meanwhile", async () => {
    await install("claude-code");
    expect(await install("claude-code")).toMatchObject({ installed: true });
    expect(asked()).toBe(1);
  });
});
