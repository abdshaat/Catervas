// The program that holds an agent's container on Cloudflare. The agent's object talks to it on port 8080, and to
// the runner it starts on port 7700. It needs nothing but Node and the system's own tools.
//
// - GET /health: it is up, and which image it is.
// - POST /launch: write the runner's launch file and the files the agent object gives, copy in the ready-made skills
//   it names from the image, start the runner, and wait until the runner accepts connections.
// - POST /save?kind=home|project-light|project-full: one folder, packed with tar and zstd, sent to storage as it
//   is made, through the address "files.internal" that the object hands to code outside the container. Nothing is
//   written to the container's own disk. "project-light" leaves out what can be rebuilt, such as installed
//   packages; with "ifChanged=1" it is skipped when nothing has changed since the last save of the project.
// - POST /restore: bring back the saves the object names, in order.
// - GET /stats: memory, the out-of-memory counter, the disk, and the commands running that are not the harness.
// - POST /run: run one command and wait for it. GET /ports: the ports programs are listening on.
// - POST /codemap: the body is GitHub's tarball of one commit. The code map's program (/opt/catervas/codemap/) unpacks
//   and parses it with tree-sitter and answers the slim read as JSON. It has no sign-in, calls no model, saves nothing.
// - GET /terminal?cols=&rows=, as a WebSocket: a command line in the project folder, on a terminal device made with
//   `script`, speaking the daemon's terminal messages ({type:"input"|"resize"} in, {type:"output"|"exit"} out).
//   With "program=claude", Claude Code's own sign-in to a Claude subscription runs there instead.
// - POST /claude-sign-in: whether Claude Code is signed in, never the sign-in itself; POST /claude-sign-out ends it.
// - POST /browser-pages: the pages a harness asked its BROWSER program to open (Goose's ChatGPT sign-in page);
//   POST /browser-pages-clear empties the list. POST /sign-in-return passes the address a sign-in page sent the
//   person's browser to (http://localhost:1455/auth/callback?...) on to the harness waiting inside the container.
// - POST /attach?path=attachments/<folder>/<name>: write the body's bytes as a file a person attached, at that
//   path inside the project folder. The folder is made here and must not lead outside the project folder; an
//   existing file is never written over.
// - GET /file?path=<path>&most=<bytes>: the bytes of a file the agent named, absolute or from the project folder.
//   Refused, as {problem}, when it leads outside the project folder (also through a link), is missing, is a
//   folder or not an ordinary file, or is larger than `most`.
// - GET /instructions?file=: the text of the harness's instructions file for this agent (Claude Code's CLAUDE.md or
//   Goose's AGENTS.md); POST /instructions?file= writes it.
// - POST /chatgpt-device starts ChatGPT's device-code sign-in for Goose here, inside the agent's own computer: it
//   answers the short code the person types on auth.openai.com, and keeps asking OpenAI until they did. Then it writes
//   Goose's own sign-in file. GET /chatgpt-device says how it stands, and POST /chatgpt-device-cancel ends it. The
//   sign-in never leaves this computer.
// - POST /stop-runner: stop the runner and its harness, so that the next /launch starts them in this container.
// - POST /work?do=pause|resume|end: pause or resume every command the agent or a person started, or end them all and
//   take the swap file away, as the last step before a sleep (see "Room to save" below).
// - On SIGTERM, Cloudflare's warning before a planned stop, it pauses the commands and saves the home folder and the
//   whole project.
// - At start it gives the commands a group of their own and a swap file on the disk ("Room to save"), then starts
//   Docker's daemon, so that the agent can build and run containers inside its own.
import { spawn, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const HOME = process.env.HOME ?? "/home/agent";
const PROJECT = process.env.CATERVAS_PROJECT ?? "/workspace";
const RUN = "/catervas/run";
/**
 * Where Goose's BROWSER program writes the pages it is asked to open, such as the ChatGPT sign-in page, so that the
 * page reaches the person's dashboard instead of a browser the container does not have.
 */
const BROWSER_PAGES = path.join(RUN, "browser-pages");
const BROWSER_PROGRAM = path.join(RUN, "browser-open");
const LOGS = "/catervas/logs";
const RUNNER = process.env.CATERVAS_RUNNER ?? "/opt/catervas/runner.cjs";
const FILES = process.env.CATERVAS_FILES ?? "http://files.internal";
const IMAGE = process.env.CATERVAS_IMAGE ?? "unknown";
const PORT = Number(process.env.CATERVAS_BOX_PORT ?? 8080);
// The key the agent's object gave this container at start, which every call must carry, so that nothing else that
// reaches this port, such as another agent's container, can command it (gap 12 of the cloud audit). It is taken out
// of the settings, so that the programs this one starts, the agent among them, do not inherit it.
const BOX_KEY = process.env.CATERVAS_BOX_KEY ?? "";
delete process.env.CATERVAS_BOX_KEY;

/**
 * Always left out of the home folder: download stores and caches, which are large and fetched again, and Claude
 * Code's sign-in to a person's Claude subscription. That sign-in never leaves the container: Anthropic's terms do
 * not let Catervas keep it, so it ends when the container stops, and the person signs in again after a wake.
 */
const CLAUDE_SIGN_IN = ".claude/.credentials.json";
/** Claude Code's folder, as the agent object starts the harness with it, so that the sign-in and the harness agree. */
const CLAUDE_DIR = path.join(HOME, ".claude");
const HOME_LEFT_OUT = [".npm", ".cache", ".local/share/pnpm", ".pnpm-store", ".bun/install/cache", CLAUDE_SIGN_IN];
/** Left out of the timed saves of the project: what a package manager or a build makes again. */
const REBUILT = ["node_modules", ".pnpm-store", ".venv", "__pycache__", ".turbo", ".next/cache", ".gradle", "target/debug"];
const MARK = path.join(RUN, "project-saved");

for (const dir of [HOME, PROJECT, RUN, LOGS]) fs.mkdirSync(dir, { recursive: true });

// Every program trusts Cloudflare's certificate, git included, because calls over https may be read on their way
// out by code outside the container that adds keys.
try {
  const ca = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
  if (fs.existsSync(ca)) {
    fs.copyFileSync(ca, "/usr/local/share/ca-certificates/cloudflare-containers.crt");
    execFileSync("update-ca-certificates", [], { stdio: "ignore" });
  }
} catch {
  // A container without the certificate makes its calls directly.
}

// ---- Room to save ---------------------------------------------------------------------------------------------
//
// On 10 December 2026 a command an agent left running filled a container's memory and processor for hours. Its
// saves took longer than their time limit, so Sleep failed, and the container stayed awake for more than 4 hours.
// So the container keeps room for itself. Its programs are split into two groups of the kernel (cgroups):
// - "catervas": this program, the runner, the harness, Docker's daemon and the saves. The kernel never takes back a
//   reserve of memory from this group (memory.min), and it comes first for the processor (cpu.weight).
// - "work": every command the agent or a person runs (work/commands) and every container Docker starts
//   (work/docker). Its memory is limited to the container's memory less the reserve (memory.max).
// A swap file on the disk holds what the work group does not use at the moment: a command that wants more than its
// limit becomes slower and goes on, where without swap the kernel stops it. Cloudflare's documents say containers
// have no swap, but on 11 December 2026 a swap file worked once copy-on-write was off on its file (the disk is
// btrfs). Each part is tried alone: a container where one fails goes on without it.
const CGROUPS = "/sys/fs/cgroup";
const CATERVAS_GROUP = path.join(CGROUPS, "catervas");
const WORK_GROUP = path.join(CGROUPS, "work");
const COMMANDS_GROUP = path.join(WORK_GROUP, "commands");
/** Docker's containers, as its daemon's --cgroup-parent names them, from the top of the groups. */
const DOCKER_PARENT = "/work/docker";
const SWAP_FILE = "/var/tmp/catervas.swap";
const MIB = 2 ** 20;
const room = { groups: false, reserveBytes: null, workLimitBytes: null, swapBytes: 0, paused: false, problems: [] };

const put = (file, text) => fs.writeFileSync(file, String(text));

/** The container's memory less the reserve, which the work group may use: 15% of it, at least 512 MiB, at most 1 GiB. */
function reserveFor(limitBytes) {
  return Math.min(Math.max(Math.round(limitBytes * 0.15), 512 * MIB), 1024 * MIB);
}

function prepareRoom() {
  const limit = Number(read(path.join(CGROUPS, "memory.max")));
  if (!Number.isFinite(limit) || limit <= 0) {
    room.problems.push("the container has no memory limit to share");
    return;
  }
  try {
    for (const dir of [CATERVAS_GROUP, WORK_GROUP, COMMANDS_GROUP]) fs.mkdirSync(dir, { recursive: true });
    // A group that holds programs cannot share its controllers with groups inside it, so every program moves down.
    for (const pid of (read(path.join(CGROUPS, "cgroup.procs")) ?? "").split("\n").filter(Boolean)) {
      try {
        put(path.join(CATERVAS_GROUP, "cgroup.procs"), pid);
      } catch {
        // Gone already.
      }
    }
    put(path.join(CGROUPS, "cgroup.subtree_control"), "+memory +cpu +pids");
    put(path.join(WORK_GROUP, "cgroup.subtree_control"), "+memory +cpu +pids");
    const reserve = reserveFor(limit);
    put(path.join(CATERVAS_GROUP, "memory.min"), reserve);
    put(path.join(WORK_GROUP, "memory.max"), limit - reserve);
    put(path.join(CATERVAS_GROUP, "cpu.weight"), 1000);
    put(path.join(WORK_GROUP, "cpu.weight"), 100);
    Object.assign(room, { groups: true, reserveBytes: reserve, workLimitBytes: limit - reserve });
  } catch (error) {
    room.problems.push(`no groups: ${error.message}`);
  }
  try {
    const columns = execFileSync("df", ["-k", "--output=avail", "/var/tmp"]).toString().trim().split("\n").pop();
    const free = Number(columns) * 1024;
    // Half the memory, but never more than a quarter of the free disk, which the project needs too.
    const bytes = Math.floor(Math.min(limit / 2, free / 4) / MIB) * MIB;
    if (bytes < 256 * MIB) throw new Error("too little free disk");
    fs.rmSync(SWAP_FILE, { force: true });
    const file = quote(SWAP_FILE);
    execFileSync("bash", ["-c", `set -e; truncate -s 0 ${file}; chattr +C ${file} 2>/dev/null || true; fallocate -l ${bytes} ${file}; chmod 600 ${file}; mkswap ${file} >/dev/null; swapon ${file}`], { stdio: "pipe" });
    room.swapBytes = bytes;
  } catch (error) {
    fs.rmSync(SWAP_FILE, { force: true });
    room.problems.push(`no swap: ${String(error.stderr ?? error.message).trim().slice(-200)}`);
  }
  log(`room to save: groups ${room.groups ? `yes, reserve ${Math.round((room.reserveBytes ?? 0) / MIB)} MiB` : "no"}, swap ${Math.round(room.swapBytes / MIB)} MiB${room.problems.length ? ` (${room.problems.join("; ")})` : ""}`);
}

/** Move the commands, and the terminals with what runs in them, into the work group, every two seconds. */
function sweepIntoWork() {
  if (!room.groups || room.paused) return;
  const pids = commands().map((each) => each.pid);
  for (const child of terminals) if (child.pid) pids.push(child.pid);
  for (const pid of pids) {
    if (read(`/proc/${pid}/cgroup`)?.includes("/work")) continue;
    try {
      put(path.join(COMMANDS_GROUP, "cgroup.procs"), pid);
    } catch {
      // Ended meanwhile.
    }
  }
}

/** Pause or resume the work group. A paused group uses no processor, and its files stop changing. */
async function pauseWork(pause) {
  if (!room.groups) return { paused: false, problem: "no work group" };
  put(path.join(WORK_GROUP, "cgroup.freeze"), pause ? 1 : 0);
  room.paused = pause;
  const until = Date.now() + 5_000;
  while (pause && Date.now() < until && !/frozen 1/.test(read(path.join(WORK_GROUP, "cgroup.events")) ?? "")) await new Promise((resolve) => setTimeout(resolve, 100));
  const frozen = /frozen 1/.test(read(path.join(WORK_GROUP, "cgroup.events")) ?? "");
  log(pause ? `commands paused (${frozen ? "all" : "not all yet"})` : "commands resumed");
  return { paused: frozen };
}

/** End every command and take the swap file away, as the last step before the container stops. */
async function endWork() {
  let ended = false;
  if (room.groups) {
    try {
      put(path.join(WORK_GROUP, "cgroup.kill"), 1);
      ended = true;
    } catch (error) {
      log(`the commands could not be ended: ${error.message}`);
    }
  }
  let swapOff = room.swapBytes === 0;
  if (!swapOff) {
    // With the commands ended, what they kept in the swap file is gone, so taking it away is quick.
    const result = await sh(`swapoff ${quote(SWAP_FILE)} && rm -f ${quote(SWAP_FILE)}`);
    swapOff = result.code === 0;
    if (swapOff) room.swapBytes = 0;
  }
  log(`commands ended: ${ended}, swap taken away: ${swapOff}`);
  return { ended, swapOff };
}

let runner = null;
let launched = null;
/** The box's own pipelines, such as a save, which are not the agent's commands. */
const own = new Set();

/** The turn the agent was last given, so that the box's lines in the container's log can be followed with it. */
let turn = null;

function log(message) {
  // One line of JSON on standard output, which Cloudflare keeps in the container's log, under the agent's turn.
  console.log(JSON.stringify({ catervas: "box", what: message, turn, agent: process.env.CATERVAS_AGENT ?? null }));
  try {
    fs.appendFileSync(path.join(LOGS, "box.log"), `${new Date().toISOString()} ${turn ?? "-"} ${message}\n`);
  } catch {
    // The log is for reading by hand; losing a line loses nothing else.
  }
}

/**
 * Docker's daemon, started once when the container starts, so that the agent can build and run containers inside
 * its own. Cloudflare's containers do not let a program change the network rules, so Docker starts with them
 * turned off; containers inside then use the container's own network (`--network=host`). Its images and
 * containers are kept on the container's disk only and are gone after the agent sleeps. It is one of the box's
 * own programs, so it never keeps the agent awake.
 */
function startDocker() {
  if (!fs.existsSync("/usr/bin/dockerd")) return;
  const out = fs.openSync(path.join(LOGS, "dockerd.log"), "a");
  const daemon = spawn(
    "dockerd",
    ["--iptables=false", "--ip6tables=false", "--ip-forward=false", "--exec-opt", "native.cgroupdriver=cgroupfs", ...(room.groups ? [`--cgroup-parent=${DOCKER_PARENT}`] : [])],
    { stdio: ["ignore", out, out], detached: false },
  );
  own.add(daemon.pid);
  daemon.on("exit", (code) => {
    own.delete(daemon.pid);
    log(`docker's daemon ended (${code})`);
  });
  log("docker's daemon started");
}

/** Run a shell pipeline, keeping the last of its output. */
function sh(command) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", `set -o pipefail; ${command}`], { stdio: ["ignore", "pipe", "pipe"] });
    own.add(child.pid);
    child.on("exit", () => own.delete(child.pid));
    let out = "";
    child.stdout.on("data", (data) => (out = (out + data).slice(-8000)));
    child.stderr.on("data", (data) => (out = (out + data).slice(-8000)));
    child.on("exit", (code) => resolve({ code, out }));
  });
}

const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/** The saves under way, by kind. */
const saving = new Map();

/**
 * Pack a folder and send it to storage under a name, as it is packed. A call for a kind already being saved waits for
 * that save, so that the object asking again after its time limit counts a save the container went on to finish,
 * rather than starting a second one beside it.
 */
function save(kind, ifChanged) {
  const going = saving.get(kind);
  if (going) return going;
  const started = saveNow(kind, ifChanged).finally(() => saving.delete(kind));
  saving.set(kind, started);
  return started;
}

async function saveNow(kind, ifChanged) {
  const started = Date.now();
  const dir = kind === "home" ? HOME : PROJECT;
  if (kind === "project-light" && ifChanged && fs.existsSync(MARK)) {
    const changed = await sh(`find ${quote(PROJECT)} ${REBUILT.map((each) => `-path ${quote(`*/${each}`)} -prune -o`).join(" ")} -newer ${quote(MARK)} -print -quit`);
    if (changed.code === 0 && changed.out.trim() === "") return { kind, skipped: true };
  }
  const leftOut = kind === "home" ? HOME_LEFT_OUT : kind === "project-light" ? REBUILT : [];
  const excludes = leftOut.map((each) => `--exclude=${quote(`./${each}`)} --exclude=${quote(each)}`).join(" ");
  const name = `${kind}-${Date.now()}`;
  const markAt = new Date();
  const result = await sh(
    `tar -C ${quote(dir)} ${excludes} -cf - . | zstd -3 -q -T0 | curl -sS -f -X PUT -T - -H 'content-type: application/zstd' ${quote(`${FILES}/save/${name}`)}`,
  );
  if (result.code !== 0) throw new Error(`The ${kind} save failed: ${result.out.trim().slice(-400)}`);
  if (kind !== "home") {
    fs.writeFileSync(MARK, "");
    fs.utimesSync(MARK, markAt, markAt);
  }
  let answer = {};
  try {
    answer = JSON.parse(result.out.trim().split("\n").pop() ?? "{}");
  } catch {
    // Storage said nothing more.
  }
  log(`saved ${kind}: ${answer.bytes ?? "?"} bytes in ${Date.now() - started} ms`);
  return { kind, name, bytes: answer.bytes ?? null, ms: Date.now() - started };
}

/** Bring back saves, in the order given: a whole project first, then a lighter one made after it. */
async function restore(names) {
  const started = Date.now();
  const done = [];
  for (const name of names) {
    const dir = name.startsWith("home-") ? HOME : PROJECT;
    const result = await sh(`curl -sS -f ${quote(`${FILES}/save/${name}`)} | zstd -dc | tar -C ${quote(dir)} -xf -`);
    if (result.code !== 0) throw new Error(`The save ${name} could not be brought back: ${result.out.trim().slice(-400)}`);
    done.push(name);
  }
  if (names.some((name) => !name.startsWith("home-"))) fs.writeFileSync(MARK, "");
  return { restored: done, ms: Date.now() - started };
}

const read = (file) => {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
};
const pairs = (text) => Object.fromEntries((text ?? "").split("\n").filter(Boolean).map((line) => line.split(/\s+/)).map(([key, value]) => [key, Number(value)]));

/** Every process, with its parent and its command line. */
function processes() {
  const found = [];
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const stat = read(`/proc/${entry}/stat`);
    const cmd = read(`/proc/${entry}/cmdline`);
    if (!stat || cmd === null) continue;
    const after = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (after[0] === "Z") continue;
    found.push({ pid: Number(entry), ppid: Number(after[1]), cmd: cmd.split("\0").filter(Boolean) });
  }
  return found;
}

/**
 * The commands running that are not the harness itself: what the agent or a person started, such as a test run, a
 * build or a server, in the foreground or in the background. An agent with one running is not idle.
 */
function commands() {
  const all = processes();
  const mcp = (launched?.mcpServers ?? []).filter((server) => server.command).map((server) => [server.command, ...(server.args ?? [])].join(" "));
  const known = new Set([1, process.pid]);
  const ownPid = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return {};
    }
  };
  const pids = ownPid(path.join(RUN, "runner.pid"));
  if (pids.runnerPid) known.add(pids.runnerPid);
  if (pids.harnessPid) known.add(pids.harnessPid);
  const byPid = new Map(all.map((each) => [each.pid, each]));
  const isHarness = (each) => {
    const line = each.cmd.join(" ");
    const program = path.basename(each.cmd[0] ?? "");
    return program === "claude" || /claude-agent-acp|claude-code\/cli/.test(line) || mcp.some((server) => line.includes(server));
  };
  const ofKnown = new Map();
  const counted = (each) => {
    if (ofKnown.has(each.pid)) return ofKnown.get(each.pid);
    let answer = false;
    if (known.has(each.pid) || isHarness(each)) answer = true;
    else {
      const parent = byPid.get(each.ppid);
      // What the box runs itself, such as a save, and what a connector runs, belong with them. A command left
      // running in the background whose shell has ended belongs to the first process, and is counted.
      if (own.has(each.pid) || (parent && (own.has(parent.pid) || (parent.pid !== 1 && isHarness(parent) && mcp.some((server) => parent.cmd.join(" ").includes(server)))))) answer = true;
    }
    ofKnown.set(each.pid, answer);
    return answer;
  };
  return all.filter((each) => each.pid !== 0 && !counted(each) && each.cmd.length > 0).map((each) => ({ pid: each.pid, cmd: each.cmd.join(" ").slice(0, 200) }));
}

function stats() {
  const memory = pairs(read("/sys/fs/cgroup/memory.stat"));
  const events = pairs(read("/sys/fs/cgroup/memory.events"));
  // A command the kernel stopped in the work group counts there, not as the container running out of memory: the
  // counter of the whole container includes the groups inside it.
  const workEvents = room.groups ? pairs(read(path.join(WORK_GROUP, "memory.events"))) : {};
  const workMemory = room.groups ? pairs(read(path.join(WORK_GROUP, "memory.stat"))) : {};
  const ownMemory = room.groups ? pairs(read(path.join(CATERVAS_GROUP, "memory.stat"))) : {};
  const swapUsed = (read("/proc/swaps") ?? "").split("\n").slice(1).reduce((sum, line) => sum + (Number(line.trim().split(/\s+/)[3]) || 0) * 1024, 0);
  const max = read("/sys/fs/cgroup/memory.max");
  let disk = { usedBytes: null, totalBytes: null };
  try {
    const columns = execFileSync("df", ["-k", "/"]).toString().trim().split("\n").pop().split(/\s+/);
    disk = { usedBytes: Number(columns[2]) * 1024, totalBytes: Number(columns[1]) * 1024 };
  } catch {
    // No disk figures.
  }
  return {
    image: IMAGE,
    memory: {
      usedBytes: Number(read("/sys/fs/cgroup/memory.current")) || null,
      programsBytes: memory.anon ?? null,
      catervasBytes: room.groups ? (ownMemory.anon ?? null) : null,
      workBytes: room.groups ? (workMemory.anon ?? null) : null,
      limitBytes: max && max !== "max" ? Number(max) : null,
    },
    oomKills: (events.oom_kill ?? 0) - (workEvents.oom_kill ?? 0),
    workOomKills: workEvents.oom_kill ?? 0,
    room: { groups: room.groups, reserveBytes: room.reserveBytes, workLimitBytes: room.workLimitBytes, swapBytes: room.swapBytes, swapUsedBytes: swapUsed, paused: room.paused, problems: room.problems },
    disk,
    commands: commands(),
    terminals: terminals.size,
    runner: runner !== null && runner.exitCode === null,
  };
}

function listeningPorts() {
  const ports = new Set();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    for (const line of (read(file) ?? "").split("\n").slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (columns[3] === "0A") ports.add(parseInt(columns[1].split(":").pop(), 16));
    }
  }
  return [...ports].filter((port) => port !== PORT && port !== launched?.listen?.port).sort((a, b) => a - b);
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/** Where the image keeps every ready-made skill, and the list of those this program copied into the agent's folder. */
const SKILLS_FROM = process.env.CATERVAS_SKILLS ?? "/opt/catervas/skills";
/** Where each harness reads skills: Claude Code in its own folder, Goose in ~/.agents/skills. */
const SKILLS_DIRS = { "claude-code": path.join(CLAUDE_DIR, "skills"), goose: path.join(HOME, ".agents", "skills") };
let SKILLS_INTO = SKILLS_DIRS["claude-code"];
/**
 * The harnesses' instructions files, which the person reads and changes in the agent's Details: Claude Code's
 * CLAUDE.md and Goose's AGENTS.md. Only these may be read or written through /instructions.
 */
const INSTRUCTIONS_FILES = { "~/.claude/CLAUDE.md": path.join(CLAUDE_DIR, "CLAUDE.md"), "~/.goose/config/AGENTS.md": path.join(HOME, ".goose", "config", "AGENTS.md") };
const instructionsFile = (url) => INSTRUCTIONS_FILES[url.searchParams.get("file") ?? "~/.claude/CLAUDE.md"];

/**
 * Copy the ready-made skills the agent has from the image into its own skills folder, fresh at each start, and take
 * out those copied at an earlier start that it no longer has. A skill folder this program did not copy, such as one
 * the agent wrote itself, is never touched, even when it has the same name.
 */
function giveSkills(names) {
  const SKILLS_GIVEN = path.join(SKILLS_INTO, ".catervas-given.json");
  fs.mkdirSync(SKILLS_INTO, { recursive: true });
  let before = [];
  try {
    before = JSON.parse(fs.readFileSync(SKILLS_GIVEN, "utf8"));
  } catch {
    before = [];
  }
  const safe = (name) => typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) && !name.includes("..");
  for (const name of before.filter(safe)) {
    if (!names.includes(name)) fs.rmSync(path.join(SKILLS_INTO, name), { recursive: true, force: true });
  }
  const given = [];
  for (const name of names.filter(safe)) {
    const from = path.join(SKILLS_FROM, name);
    const into = path.join(SKILLS_INTO, name);
    if (!fs.existsSync(from)) {
      log(`the image has no skill named ${name}`);
      continue;
    }
    if (fs.existsSync(into) && !before.includes(name)) continue;
    fs.rmSync(into, { recursive: true, force: true });
    fs.cpSync(from, into, { recursive: true });
    given.push(name);
  }
  fs.writeFileSync(SKILLS_GIVEN, JSON.stringify(given));
  return given;
}

/** Read a request's body as bytes, at most `most` of them. */
async function bytesOf(request, most) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > most) throw Object.assign(new Error("The file is too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The most bytes a file carried in or out of the project folder may have, above the 20 MB the checks allow. */
const MOST_FILE_BYTES = 21 * 1024 * 1024;

/**
 * Write a person's attached file into the project folder, as the daemon's saveAttachments does: at a path made by
 * the agent's object, in a folder made here, which must not lead outside the project folder.
 */
function attach(relative, bytes) {
  const parts = String(relative ?? "").split("/");
  if (parts.length !== 3 || parts[0] !== "attachments" || !/^[0-9a-f]{8}$/.test(parts[1]) || parts[2] === "" || parts[2] === "." || parts[2] === "..") {
    return { problem: "bad-path" };
  }
  fs.mkdirSync(PROJECT, { recursive: true });
  const root = fs.realpathSync(PROJECT);
  const directory = path.join(root, parts[0], parts[1]);
  fs.mkdirSync(directory, { recursive: true });
  if (fs.realpathSync(directory) !== directory) return { problem: "outside" };
  fs.writeFileSync(path.join(directory, parts[2]), bytes, { flag: "wx", mode: 0o600 });
  return { relative: parts.join("/"), bytes: bytes.length };
}

/** A file the agent named, checked as the daemon's DiskProjectFolder checks it, read through one opening. */
function readFile(asked, most) {
  const root = fs.realpathSync(PROJECT);
  let real;
  try {
    real = fs.realpathSync(path.resolve(PROJECT, String(asked ?? "")));
  } catch {
    return { problem: "missing" };
  }
  const inside = path.relative(root, real);
  if (inside === "" || inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return { problem: "outside" };
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  let opened;
  try {
    opened = fs.openSync(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch {
    return { problem: "missing" };
  }
  try {
    const stat = fs.fstatSync(opened);
    if (stat.isDirectory()) return { problem: "folder" };
    if (!stat.isFile()) return { problem: "not-a-file" };
    if (stat.size > most) return { problem: "too-large" };
    const bytes = fs.readFileSync(opened);
    if (bytes.length > most) return { problem: "too-large" };
    return { name: path.basename(real), bytes };
  } finally {
    fs.closeSync(opened);
  }
}

/** Write the BROWSER program Goose is given, which keeps each page it is asked to open in BROWSER_PAGES. */
function writeBrowserProgram() {
  fs.mkdirSync(RUN, { recursive: true });
  fs.writeFileSync(BROWSER_PROGRAM, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${BROWSER_PAGES}'\n`, { mode: 0o755 });
}

/**
 * Pass a sign-in's return address on to the harness waiting on port 1455 of this container, as the person's browser
 * would have if it ran here. Only Goose's ChatGPT return path is passed on.
 */
async function signInReturn(given) {
  if (typeof given !== "string" || !/^\/auth\/callback\?[^\s]*$/.test(given)) return { error: "That is not a sign-in's return address." };
  try {
    const answer = await fetch(`http://127.0.0.1:1455${given}`, { signal: AbortSignal.timeout(30_000) });
    return { status: answer.status };
  } catch (error) {
    return { error: `Nothing waits for the sign-in in the agent's container: ${error.message}` };
  }
}

/** Start the runner from a launch file, with the files the agent object gives written first. */
async function launch(body) {
  if (runner && runner.exitCode === null) return { already: true };
  writeBrowserProgram();
  SKILLS_INTO = SKILLS_DIRS[body.launch?.harnessId] ?? SKILLS_DIRS["claude-code"];
  if (Array.isArray(body.skills)) giveSkills(body.skills);
  for (const file of body.files ?? []) {
    const where = file.path.replace(/^~(?=\/)/, HOME);
    fs.mkdirSync(path.dirname(where), { recursive: true });
    fs.writeFileSync(where, file.content, { mode: file.mode ?? 0o644 });
  }
  // The runner starts the harness with exactly the launch's environment, so the container's own, with its PATH
  // and the certificate it trusts, goes under what the agent's object gives.
  const inherited = { ...process.env };
  for (const name of ["CATERVAS_BOX_PORT", "CATERVAS_FILES", "CATERVAS_RUNNER"]) delete inherited[name];
  launched = { ...body.launch, env: { ...inherited, ...body.launch.env } };
  fs.writeFileSync(path.join(RUN, "journal.jsonl"), "");
  fs.writeFileSync(path.join(RUN, "launch.json"), JSON.stringify(launched), { mode: 0o600 });
  runner = spawn("node", [RUNNER, "--launch", path.join(RUN, "launch.json")], { stdio: "ignore", cwd: PROJECT });
  runner.on("exit", (code) => log(`the runner ended with ${code}`));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await canConnect(launched.listen.port)) return { pid: runner.pid };
    if (runner.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The runner did not start: ${read(path.join(LOGS, "runner.log"))?.slice(-400) ?? "it wrote nothing"}`);
}

/** Run Claude Code's own command line, with no model key in its way, as a person in the terminal would. */
function claude(args) {
  return new Promise((resolve) => {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: CLAUDE_DIR };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    const child = spawn("claude", args, { cwd: HOME, env, stdio: ["ignore", "pipe", "pipe"] });
    own.add(child.pid);
    let out = "";
    child.stdout.on("data", (data) => (out = (out + data).slice(-16_000)));
    child.stderr.on("data", () => undefined);
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      own.delete(child.pid);
      resolve({ code, out });
    });
    child.on("error", () => resolve({ code: null, out: "" }));
  });
}

/**
 * Whether Claude Code is signed in, from `claude auth status`. Only these few words go out of the container: never
 * the sign-in itself.
 */
async function claudeSignIn() {
  const { out } = await claude(["auth", "status", "--json"]);
  let status = {};
  try {
    status = JSON.parse(out);
  } catch {
    // Not signed in, or Claude Code said nothing readable.
  }
  const text = (value) => (typeof value === "string" && value.length < 200 ? value : null);
  return { loggedIn: status.loggedIn === true, method: text(status.authMethod), email: text(status.email), endsAt: text(status.loginExpiresAt) };
}

/** Stop the runner and its harness, so that a launch starts them again in this same container. */
async function stopRunner() {
  if (!runner || runner.exitCode !== null) return { stopped: false };
  const ended = new Promise((resolve) => runner.once("exit", resolve));
  runner.kill("SIGTERM");
  const killer = setTimeout(() => runner?.kill("SIGKILL"), 5_000);
  await ended;
  clearTimeout(killer);
  runner = null;
  log("the runner was stopped, to be started again");
  return { stopped: true };
}

/** The program that reads a repository for the code map, made from the daemon's context/codemap/box-main.ts. */
const CODEMAP = process.env.CATERVAS_CODEMAP ?? "/opt/catervas/codemap/codemap.mjs";
/**
 * The most the code map's read may print: the list of files, the package lists' text and the names of each code file.
 * Below the 32 MiB that one call between Cloudflare's objects carries, so that a long read is refused here with words.
 */
const CODEMAP_MOST_OUTPUT = 24_000_000;

/**
 * POST /codemap: the body is GitHub's tarball of one commit, which goes to the code map's program on its standard
 * input. The answer is that program's one line of JSON, the slim read of the repository, or {error} with its status.
 * Node's quick WebAssembly compiler alone (--liftoff-only) keeps tree-sitter's peak memory near 160 MB: the optimizing
 * one took about 730 MB for Catervas's own repository, more than the smallest container can spare, for the same answer.
 */
function codemap(request, response) {
  const child = spawn(process.execPath, ["--liftoff-only", CODEMAP], { cwd: RUN, stdio: ["pipe", "pipe", "pipe"] });
  const out = [];
  let size = 0;
  let tooLong = false;
  let problems = "";
  child.stdout.on("data", (data) => {
    size += data.length;
    if (size > CODEMAP_MOST_OUTPUT) {
      tooLong = true;
      child.kill("SIGKILL");
    } else out.push(data);
  });
  child.stderr.on("data", (data) => (problems = (problems + data).slice(-4_000)));
  child.stdin.on("error", () => undefined);
  request.pipe(child.stdin);
  request.on("error", () => child.kill("SIGKILL"));
  const answer = (status, text) => {
    if (response.headersSent) return;
    response.writeHead(status, { "content-type": "application/json" });
    response.end(text);
  };
  child.on("error", (error) => answer(500, JSON.stringify({ error: `The code map's program did not start: ${error.message}` })));
  child.on("close", (code, signal) => {
    const text = Buffer.concat(out).toString("utf8");
    if (code === 0) return answer(200, text);
    if (tooLong) return answer(413, JSON.stringify({ error: "This repository is too large to map: the list of its files is too long." }));
    let said = null;
    try {
      said = JSON.parse(text).error ?? null;
    } catch {
      // The program ended before it could say why, for example when the kernel stopped it for want of memory.
    }
    if (said?.message) return answer(Number(said.status) || 500, JSON.stringify({ error: said.message, status: Number(said.status) || 500 }));
    log(`codemap ended with ${code ?? signal}: ${problems.slice(-400)}`);
    answer(500, JSON.stringify({ error: `The code map's program ended with ${code ?? signal} before it finished.` }));
  });
}

async function body(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text === "" ? {} : JSON.parse(text);
}

let stopping = false;
process.on("SIGTERM", async () => {
  if (stopping) return;
  stopping = true;
  log("warned of a stop: saving");
  await pauseWork(true).catch(() => undefined);
  try {
    await save("home");
    await save("project-full");
    log("saved before the stop");
  } catch (error) {
    log(`could not save before the stop: ${error.message}`);
  }
  try {
    if (runner?.pid) process.kill(runner.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
  setTimeout(() => process.exit(0), 500);
});

// ---- The terminal -------------------------------------------------------------------------------------------
//
// A small WebSocket server of its own, because the image holds no package for one: the handshake, and frames of
// text, ping and close, which is all a terminal needs. The command line runs on a terminal device that `script`
// makes, so that programs such as an editor or the harness's own setup work in it as in any terminal.

/** The terminals open now, which count as work, so that the container is not put to sleep under a person. */
const terminals = new Set();

/** One WebSocket frame, as the server sends it: never masked. */
function frame(opcode, payload) {
  const length = payload.length;
  const head = length < 126 ? Buffer.from([0x80 | opcode, length]) : length < 65536 ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]) : Buffer.alloc(10);
  if (length >= 65536) {
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, payload]);
}

/** Read the frames a client sent, masked as clients must, from what has arrived so far. */
function frames(buffer, each) {
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset] & 15;
    let length = buffer[offset + 1] & 127;
    const masked = (buffer[offset + 1] & 128) !== 0;
    let at = offset + 2;
    if (length === 126) {
      if (buffer.length < at + 2) break;
      length = buffer.readUInt16BE(at);
      at += 2;
    } else if (length === 127) {
      if (buffer.length < at + 8) break;
      length = Number(buffer.readBigUInt64BE(at));
      at += 8;
    }
    const mask = masked ? buffer.subarray(at, at + 4) : null;
    if (masked) at += 4;
    if (buffer.length < at + length) break;
    const payload = Buffer.from(buffer.subarray(at, at + length));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    each(opcode, payload);
    offset = at + length;
  }
  return buffer.subarray(offset);
}

/** The terminal device the command line's shell is on, once `script` has made it. */
function deviceOf(child) {
  try {
    const shell = fs.readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, "utf8").trim().split(/\s+/)[0];
    return shell ? fs.readlinkSync(`/proc/${shell}/fd/0`) : null;
  } catch {
    return null;
  }
}

function openTerminal(request, socket) {
  const url = new URL(request.url, "http://box");
  const key = request.headers["sec-websocket-key"];
  if (!key) return socket.destroy();
  const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const size = (value, fallback) => Math.min(Math.max(Number(value) || fallback, 2), 1000);
  const cols = size(url.searchParams.get("cols"), 80);
  const rows = size(url.searchParams.get("rows"), 24);
  // Claude Code's own sign-in to a Claude subscription, in place of a command line. It is Anthropic's program,
  // unchanged: it shows the address of Anthropic's sign-in page and asks for the code that page gives.
  const signIn = url.searchParams.get("program") === "claude";
  const env = { ...process.env, TERM: "xterm-256color" };
  if (signIn) {
    env.CLAUDE_CONFIG_DIR = CLAUDE_DIR;
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  const program = signIn ? "exec claude auth login --claudeai" : "exec bash -l";
  const child = spawn("script", ["-qfec", `stty cols ${cols} rows ${rows}; ${program}`, "/dev/null"], {
    cwd: signIn ? HOME : PROJECT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    // A group of its own, so that closing the terminal ends everything started in it.
    detached: true,
  });
  terminals.add(child);
  log(`terminal opened (${terminals.size} open)`);
  const send = (message) => {
    if (!socket.destroyed) socket.write(frame(1, Buffer.from(JSON.stringify(message))));
  };
  child.stdout.on("data", (data) => send({ type: "output", data: data.toString("utf8") }));
  child.stderr.on("data", (data) => send({ type: "output", data: data.toString("utf8") }));
  child.on("close", () => {
    terminals.delete(child);
    log(`terminal closed (${terminals.size} open)`);
    send({ type: "exit" });
    if (!socket.destroyed) socket.end(frame(8, Buffer.alloc(0)));
  });
  let pending = Buffer.alloc(0);
  socket.on("data", (data) => {
    pending = frames(Buffer.concat([pending, data]), (opcode, payload) => {
      if (opcode === 8) {
        socket.write(frame(8, Buffer.alloc(0)));
        return end();
      }
      if (opcode === 9) return socket.write(frame(10, payload));
      if (opcode !== 1) return;
      try {
        const message = JSON.parse(payload.toString("utf8"));
        if (message.type === "input" && typeof message.data === "string") child.stdin.write(message.data);
        else if (message.type === "resize") {
          const device = deviceOf(child);
          // Setting the device's size tells the programs on it, as a window that is resized does.
          if (device) spawn("stty", ["-F", device, "cols", String(size(message.cols, cols)), "rows", String(size(message.rows, rows))], { stdio: "ignore" });
        }
      } catch {
        // A message that is not understood is ignored.
      }
    });
  });
  // Closing the terminal, however it is closed, ends everything started in it. `script` puts the shell in a session
  // of its own, so the shell's group is ended too, and whatever outlives a hang-up is killed a moment later.
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    const groups = [child.pid];
    try {
      const shell = Number(fs.readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, "utf8").trim().split(/\s+/)[0]);
      if (shell > 0) groups.push(shell);
    } catch {
      // `script` has ended already.
    }
    const signal = (name) => {
      for (const group of groups) {
        try {
          process.kill(-group, name);
        } catch {
          // That group has ended.
        }
      }
    };
    signal("SIGHUP");
    setTimeout(() => signal("SIGKILL"), 2_000).unref();
    if (!socket.destroyed) socket.destroy();
  };
  socket.on("end", end);
  socket.on("close", end);
  socket.on("error", end);
}

// ChatGPT's device-code sign-in, as the Codex program does it with `codex login --device-auth` (codex-rs/login,
// device_code_auth.rs), for Goose's provider chatgpt_codex, which signs in only through a browser and a callback to
// localhost:1455. That callback cannot reach an agent's computer in the cloud (owner, 6 December 2026). OpenAI
// recommends the device code for remote computers; the person must switch it on in ChatGPT's security settings.
const CHATGPT_ISSUER = process.env.CATERVAS_CHATGPT_ISSUER ?? "https://auth.openai.com";
const CHATGPT_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const CHATGPT_DEVICE_MS = 15 * 60 * 1000;
let chatgptDevice = null;

/** OpenAI's own words in a refusal, when it gave any, cut short for a person to read. */
async function openAiWords(answer) {
  const text = await answer.text().catch(() => "");
  try {
    const error = JSON.parse(text).error;
    return String((typeof error === "string" ? error : (error?.message ?? error?.code)) ?? "").slice(0, 200);
  } catch {
    return "";
  }
}

async function startChatGptDevice() {
  // A new code ends the attempt before it, so that only one code is ever waited for.
  chatgptDevice = null;
  let asked;
  try {
    asked = await fetch(`${CHATGPT_ISSUER}/api/accounts/deviceauth/usercode`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: CHATGPT_CLIENT }),
    });
  } catch (error) {
    log(`chatgpt device sign-in: ${error.message}`);
    return { error: `The agent's computer did not reach OpenAI (${error.message}).` };
  }
  if (asked.status === 404) return { error: "OpenAI does not offer the device code for this sign-in.", off: true };
  if (!asked.ok) {
    const words = await openAiWords(asked);
    log(`chatgpt device sign-in: usercode ${asked.status} ${words}`);
    return { error: `OpenAI did not start the sign-in (${asked.status}${words ? `: ${words}` : ""}).` };
  }
  const given = await asked.json();
  const userCode = given.user_code ?? given.usercode;
  if (!given.device_auth_id || !userCode) return { error: "OpenAI's answer had no code." };
  const started = Date.now();
  const attempt = { status: "waiting", userCode, verificationUrl: `${CHATGPT_ISSUER}/codex/device`, expiresAt: started + CHATGPT_DEVICE_MS, error: null };
  chatgptDevice = attempt;
  const every = Math.max(1, Number(given.interval) || 5) * 1000;
  const fail = (error) => {
    log(`chatgpt device sign-in: ${error}`);
    Object.assign(attempt, { status: "failed", error });
  };
  const poll = async () => {
    if (chatgptDevice !== attempt) return;
    if (Date.now() > attempt.expiresAt) return fail("The code expired after 15 minutes.");
    try {
      const answer = await fetch(`${CHATGPT_ISSUER}/api/accounts/deviceauth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_auth_id: given.device_auth_id, user_code: userCode }),
      });
      // OpenAI answers 403 or 404 until the person typed the code. A busy or passing fault at OpenAI or on the way
      // (429, or 500 and above, such as Cloudflare's 530) is asked again, as the code still holds.
      if (answer.status === 403 || answer.status === 404) return void setTimeout(poll, every);
      if (answer.status === 429 || answer.status >= 500) {
        log(`chatgpt device sign-in: OpenAI answered ${answer.status}, asking again`);
        return void setTimeout(poll, every * 2);
      }
      if (!answer.ok) {
        const words = await openAiWords(answer);
        return fail(`OpenAI refused the sign-in (${answer.status}${words ? `: ${words}` : ""}).`);
      }
      const code = await answer.json();
      if (chatgptDevice !== attempt) return;
      const tokens = await fetch(`${CHATGPT_ISSUER}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: code.authorization_code,
          redirect_uri: `${CHATGPT_ISSUER}/deviceauth/callback`,
          client_id: CHATGPT_CLIENT,
          code_verifier: code.code_verifier,
        }),
      });
      if (!tokens.ok) {
        const words = await openAiWords(tokens);
        return fail(`OpenAI accepted the code but refused the sign-in (${tokens.status}${words ? `: ${words}` : ""}).`);
      }
      writeGooseChatGpt(await tokens.json());
      Object.assign(attempt, { status: "done" });
      log("chatgpt device sign-in: done");
    } catch (error) {
      log(`chatgpt device sign-in: ${error.message}`);
      setTimeout(poll, every);
    }
  };
  setTimeout(poll, every);
  return { userCode, verificationUrl: attempt.verificationUrl, expiresAt: attempt.expiresAt };
}

/** End a device-code sign-in that waits, because the person cancelled it or chose another way. */
function cancelChatGptDevice() {
  const had = chatgptDevice !== null;
  chatgptDevice = null;
  return { cancelled: had };
}

function chatGptDeviceStatus() {
  if (!chatgptDevice) return { status: "none" };
  const { status, error } = chatgptDevice;
  return { status, ...(error && { error }) };
}

/** The account a ChatGPT sign-in is for, from the claims of its token, as Goose reads it. */
function chatGptAccount(token) {
  try {
    const claims = JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
    return claims.chatgpt_account_id ?? claims["https://api.openai.com/auth"]?.chatgpt_account_id ?? claims.organizations?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** Goose's own sign-in file for its chatgpt_codex provider (TokenData), readable by nobody else. */
function writeGooseChatGpt(tokens) {
  const file = path.join(HOME, ".goose/config/chatgpt_codex/tokens.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    id_token: tokens.id_token ?? null,
    expires_at: new Date(Date.now() + (Number(tokens.expires_in) || 3600) * 1000).toISOString(),
    account_id: chatGptAccount(tokens.id_token) ?? chatGptAccount(tokens.access_token),
  };
  fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

prepareRoom();
const server = http
  .createServer(async (request, response) => {
    const url = new URL(request.url, "http://box");
    const send = (value, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    try {
      if (url.pathname === "/health") return send({ ok: true, image: IMAGE });
      if (BOX_KEY && request.headers["x-catervas-box-key"] !== BOX_KEY) return send({ error: "This call does not carry the box key." }, 403);
      if (url.pathname === "/stats") return send(stats());
      if (url.pathname === "/ports") return send({ ports: listeningPorts() });
      if (url.pathname === "/file" && request.method === "GET") {
        const most = Math.min(Number(url.searchParams.get("most") ?? MOST_FILE_BYTES) || MOST_FILE_BYTES, MOST_FILE_BYTES);
        const read = readFile(url.searchParams.get("path"), most);
        if (read.problem) return send({ problem: read.problem });
        response.writeHead(200, { "content-type": "application/octet-stream", "x-catervas-name": encodeURIComponent(read.name) });
        return response.end(read.bytes);
      }
      if (url.pathname === "/attach" && request.method === "POST") {
        return send(attach(url.searchParams.get("path"), await bytesOf(request, MOST_FILE_BYTES)));
      }
      if (url.pathname === "/instructions" && request.method === "GET") {
        const file = instructionsFile(url);
        if (!file) return send({ error: "That is not an instructions file." }, 400);
        return send({ content: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "" });
      }
      if (url.pathname === "/chatgpt-device" && request.method === "GET") return send(chatGptDeviceStatus());
      if (request.method !== "POST") return send({ error: "There is nothing at this address." }, 404);
      if (url.pathname === "/launch") return send(await launch(await body(request)));
      if (url.pathname === "/turn") {
        const given = (await body(request)).turn;
        turn = typeof given === "string" && /^trn_[0-9a-f]{16}$/.test(given) ? given : null;
        log("turn given");
        return send({ ok: true });
      }
      if (url.pathname === "/save") return send(await save(url.searchParams.get("kind") ?? "home", url.searchParams.get("ifChanged") === "1"));
      if (url.pathname === "/restore") return send(await restore((await body(request)).names ?? []));
      if (url.pathname === "/work") {
        const what = url.searchParams.get("do");
        if (what === "pause" || what === "resume") return send(await pauseWork(what === "pause"));
        if (what === "end") return send(await endWork());
        return send({ error: "Say pause, resume or end." }, 400);
      }
      if (url.pathname === "/claude-sign-in") return send(await claudeSignIn());
      if (url.pathname === "/claude-sign-out") return send(await claude(["auth", "logout"]));
      if (url.pathname === "/browser-pages") return send({ pages: fs.existsSync(BROWSER_PAGES) ? fs.readFileSync(BROWSER_PAGES, "utf8").split("\n").filter(Boolean) : [] });
      if (url.pathname === "/browser-pages-clear") return send((fs.rmSync(BROWSER_PAGES, { force: true }), { ok: true }));
      if (url.pathname === "/sign-in-return") return send(await signInReturn((await body(request)).path));
      if (url.pathname === "/chatgpt-device") return send(await startChatGptDevice());
      if (url.pathname === "/chatgpt-device-cancel") return send(cancelChatGptDevice());
      if (url.pathname === "/stop-runner") return send(await stopRunner());
      if (url.pathname === "/instructions") {
        const file = instructionsFile(url);
        if (!file) return send({ error: "That is not an instructions file." }, 400);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, String((await body(request)).content ?? ""));
        return send({ ok: true });
      }
      if (url.pathname === "/codemap") return codemap(request, response);
      if (url.pathname === "/run") {
        const { command, args = [], cwd = PROJECT, env = {} } = await body(request);
        const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        child.stdout.on("data", (data) => (output = (output + data).slice(-64_000)));
        child.stderr.on("data", (data) => (output = (output + data).slice(-64_000)));
        const code = await new Promise((resolve) => child.on("close", resolve));
        return send({ code, output });
      }
      send({ error: "There is nothing at this address." }, 404);
    } catch (error) {
      log(`${url.pathname}: ${error.message}`);
      send({ error: error.message }, 500);
    }
  })
  .listen(PORT, () => log(`up on ${PORT}, image ${IMAGE}`));
startDocker();
setInterval(sweepIntoWork, 2_000).unref();
server.on("upgrade", (request, socket) => {
  if (BOX_KEY && request.headers["x-catervas-box-key"] !== BOX_KEY) return socket.destroy();
  if (new URL(request.url, "http://box").pathname === "/terminal") return openTerminal(request, socket);
  socket.destroy();
});
