import { withoutWorkspaceNote } from "@catervas/core";
import type { DaemonFrame, RunnerFrame, RunnerLaunch, StoredEvent, AgentEvent } from "@catervas/core";
import { CONVERSATION_PLACEHOLDER } from "@catervas/core";
import { BOX_KEY_ENV, type AgentBox, type BoxStart } from "../src/agent-box.js";
import { AgentSaves, type SaveKind } from "../src/agent-files.js";
import type { BoxStats } from "../src/cloudflare-driver.js";

/** A disk: the home folder and the project folder, each a set of files by path. */
interface Disk {
  home: Map<string, string>;
  project: Map<string, string>;
}

const copyDisk = (disk: Disk): Disk => ({ home: new Map(disk.home), project: new Map(disk.project) });

/** Claude Code's instructions file in the home folder, as in the real container. */
export const INSTRUCTIONS_FILE = ".claude/CLAUDE.md";
/** Where Claude Code keeps its sign-in in the home folder, as in the real container. */
const CLAUDE_SIGN_IN = ".claude/.credentials.json";
/** What the stand-in sign-in writes, which the tests look for everywhere outside the container. */
export const STAND_IN_SUBSCRIPTION_TOKEN = "sk-ant-oat01-stand-in-subscription-token";

/**
 * A stand-in for an agent's container, for Cloudflare's local runner, which has no containers. It holds a disk,
 * speaks the box program's calls (`container/box.mjs`), saves into the same R2 the agent's object reads, and runs
 * a stand-in runner and harness that speak the runner's real frames over a WebSocket the object accepts.
 *
 * Like a real container, it outlives the object that started it: the boxes are kept by the object's id, so a
 * test can throw an object away while its container runs, as a release of the Worker does.
 */
export class StandInBox implements AgentBox {
  static readonly all = new Map<string, StandInBox>();
  /**
   * What the code map's reader answers (box program's POST /codemap, daemon context/codemap/box-main.ts): a test sets
   * the read of the tarball it serves, made by the real reader (test/fixtures/codemap-shop.json). Null answers as the
   * reader does for a file that is not a tarball.
   */
  static codemapRead: unknown = null;
  /** Each tarball the code map's reader was given, as bytes, by every stand-in container. */
  static readonly codemapTarballs: Uint8Array[] = [];
  /**
   * A test's answer to the commands of the box program's /run, such as the git, gh and verify commands of the fixed
   * steps around Cato's work (daemon context/fixed-steps.ts), as a real container with that repository would give
   * them. Null, or null from it, answers as before. Each command it was asked is kept in `ran`.
   */
  static runs: ((command: string, args: string[], cwd: string) => { code: number | null; output: string } | null) | null = null;
  static readonly ran: { command: string; args: string[]; cwd: string }[] = [];

  static for(key: string, bucket: R2Bucket): StandInBox {
    let box = StandInBox.all.get(key);
    if (!box) {
      box = new StandInBox(bucket);
      StandInBox.all.set(key, box);
    }
    // Each object started afresh has its own bindings; one object's may not be used by another.
    box.bucket = bucket;
    // Nor its wait for the container's end: a real container's watch goes with the object that made it. Kept, the
    // put-away object's wait went on when the container later stopped, and read that object's storage from inside
    // the new one, which the Workers runtime refused as I/O "on behalf of a different Durable Object" (card of 22
    // November; the test "connects to its container again after the object is started afresh" left it behind).
    box.waiters = [];
    return box;
  }

  running = false;
  disk: Disk = { home: new Map(), project: new Map() };
  /** Links in the project folder, by their path, to where each leads, as an agent might make with ln -s. */
  links = new Map<string, string>();
  size: string | null = null;
  starts: BoxStart[] = [];
  oomKills = 0;
  /** Commands running in the container that are not the harness, as the box program reports them. */
  commands: { pid: number; cmd: string }[] = [];
  image = "v1";
  snapshots = new Map<string, { disk: Disk; image: string }>();
  runner: StandInRunner | null = null;
  /** Each start of the runner, with the ready-made skills the box program was told to copy in first. */
  launches: { skills: string[] | null; launch: RunnerLaunch }[] = [];
  /** What each save sent, by name, for the tests to read. */
  saved: string[] = [];
  /** Whether Claude Code inside is signed in to a Claude subscription. A new container starts signed out. */
  claudeSignedIn = false;
  /** Whether the harness inside can read a message in the middle of its work, as Claude Code and Goose can. */
  canSteer = true;
  /** The code the stand-in for Anthropic's sign-in page gives, which signs Claude Code in when typed. */
  static readonly SIGN_IN_CODE = "stand-in-code-from-anthropic";
  /** The object waiting for the container to end, as `ended()` was asked while it ran. */
  private waiters: ((value: { exitCode: number | null; error: string | null }) => void)[] = [];
  /** How the container last ended, for a wait begun after it had stopped. */
  private lastEnd: { exitCode: number | null; error: string | null } | null = null;

  constructor(public bucket: R2Bucket) {}

  /** The key the object gave at start, which the box program asks for on every call, and the key the object uses. */
  private startKey = "";
  private usedKey: string | null = null;
  /** How the stand-in's ChatGPT sign-in with a device code stands; a test sets "done" when the person typed the code. */
  chatgptDevice: "waiting" | "done" | "failed" | null = null;
  /** Set by a test to make the stand-in refuse to start a device code, as the box program answers then. */
  chatgptDeviceRefusal: { error: string; off?: boolean } | null = null;
  /** Calls refused for want of the key, as the box program refuses them. */
  refusedForKey = 0;

  useKey(key: string | null): void {
    this.usedKey = key;
  }

  /** Set by a test to make the next starts fail with these words, as a container that cannot be started. */
  startFails: string | null = null;
  /** Set by a test to make each start take this long, as a container that is slow to come up. */
  bootDelayMs = 0;
  /** Set by a test to make each save take this long, and the saves going on now, so a test can act during a sleep. */
  saveDelayMs = 0;
  saving = 0;
  /** Set by a test to make this many saves fail, as storage refusing them. */
  saveFails = 0;
  /** The calls to /work, in order: "pause", "resume" or "end", as the box program's room to save takes them. */
  workCalls: string[] = [];
  /** Commands the kernel stopped in the work group, and the memory of Catervas's own programs, as the box program reports them. */
  workOomKills = 0;
  catervasBytes: number | null = null;
  /** The saves going on, by kind: a call for a kind already being saved waits for it, as the box program does. */
  private savesGoing = new Map<string, Promise<unknown>>();

  async start(options: BoxStart): Promise<void> {
    if (this.running) return;
    if (this.startFails) throw new Error(this.startFails);
    if (this.bootDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.bootDelayMs));
    // The real goose-acp 1.62.0 refuses every conversation when GOOSE_PROVIDER is set and GOOSE_MODEL is not, with
    // "Failed to resolve provider and model: Configuration value not found: GOOSE_MODEL" (production, 7 December
    // 2026). The stand-in refuses such a start, so that no path of Catervas can leave the model out again.
    if (options.env.GOOSE_PROVIDER && !options.env.GOOSE_MODEL) throw new Error("Configuration value not found: GOOSE_MODEL");
    // Cloudflare refuses a container whose label name is longer than 16 bytes, with "Label names cannot exceed 16 bytes
    // (index 1)" (test copy, 10 December 2026). The stand-in refuses it too.
    Object.keys(options.labels ?? {}).forEach((name, index) => {
      if (new TextEncoder().encode(name).length > 16) throw new Error(`Label names cannot exceed 16 bytes (index ${index})`);
    });
    this.starts.push(options);
    this.startedFor = { agentId: options.env.CATERVAS_AGENT ?? null, sessionId: options.env.CATERVAS_CONVERSATION ?? null };
    this.startKey = options.env[BOX_KEY_ENV] ?? "";
    this.size = options.size;
    if (options.snapshot) {
      const taken = this.snapshots.get(options.snapshot.id);
      if (!taken) throw new Error("There is no such snapshot.");
      this.disk = copyDisk(taken.disk);
    } else this.disk = { home: new Map(), project: new Map() };
    this.running = true;
    this.claudeSignedIn = false;
    // A new container counts its programs that ran out of memory from nought, as a real one does. Kept, the count of
    // the container before looked like a new running out of memory, and the agent was moved up a size again: the
    // test "moves up a size … never answers" then found it "stopping" when the computer was busy (27 November).
    this.oomKills = 0;
    this.workOomKills = 0;
    this.catervasBytes = null;
    this.workCalls = [];
    this.programsBytes = 5e8;
    // A new container answers, whatever the one before did.
    this.hangCalls = false;
    this.commands = [];
    this.lastEnd = null;
  }

  /** The memory the programs inside hold, of the 4 GiB the stand-in reports; a test raises it to fill the container. */
  programsBytes = 5e8;
  /** Set by a test to make every call to the box program wait for good, as a container that stopped answering. */
  hangCalls = false;

  async call(path: string, init?: RequestInit): Promise<Response> {
    if (!this.running) throw new Error("The container is not running.");
    if (this.hangCalls) await new Promise(() => undefined);
    const url = new URL(path, "http://box");
    // As the box program does: every call but /health carries the key given at start.
    if (url.pathname !== "/health" && this.startKey && this.usedKey !== this.startKey) {
      this.refusedForKey += 1;
      return Response.json({ error: "This call does not carry the box key." }, { status: 403 });
    }
    // A call that came through a conversation's own object (`ConversationBoxObject.fetch`) carries its body as bytes.
    const json = new Headers(init?.headers).get("content-type")?.startsWith("application/json") === true;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : json && init?.body instanceof ArrayBuffer ? JSON.parse(new TextDecoder().decode(init.body)) : {};
    switch (url.pathname) {
      case "/attach": {
        // As the box program does: the bytes at attachments/<folder>/<name>, never over a file already there.
        const relative = url.searchParams.get("path") ?? "";
        if (!/^attachments\/[0-9a-f]{8}\/[^/]+$/.test(relative)) return Response.json({ problem: "bad-path" });
        if (this.disk.project.has(relative)) return Response.json({ error: "There is a file there already." }, { status: 500 });
        const bytes = new Uint8Array(init!.body as Uint8Array);
        this.disk.project.set(relative, Buffer.from(bytes).toString("latin1"));
        this.markChanged();
        return Response.json({ relative, bytes: bytes.byteLength });
      }
      case "/file": {
        // As the box program does: a file the agent named, refused when it leads outside the project folder.
        const most = Number(url.searchParams.get("most"));
        let asked = (url.searchParams.get("path") ?? "").replace(/^\/workspace\//, "");
        asked = this.links.get(asked) ?? asked;
        if (asked.startsWith("/") || asked.split("/").includes("..")) return Response.json({ problem: "outside" });
        const found = this.disk.project.get(asked);
        if (found === undefined) return Response.json({ problem: "missing" });
        const bytes = Buffer.from(found, "latin1");
        if (bytes.length > most) return Response.json({ problem: "too-large" });
        return new Response(bytes, { headers: { "content-type": "application/octet-stream", "x-catervas-name": encodeURIComponent(asked.split("/").at(-1)!) } });
      }
      case "/health":
        return Response.json({ ok: true, image: this.image });
      case "/stats":
        return Response.json({
          image: this.image,
          memory: { usedBytes: 1e9, programsBytes: this.programsBytes, catervasBytes: this.catervasBytes, limitBytes: 4 * 2 ** 30 },
          oomKills: this.oomKills,
          workOomKills: this.workOomKills,
          room: { groups: true, reserveBytes: 2 ** 29 * 1.2, workLimitBytes: 4 * 2 ** 30 - 2 ** 29 * 1.2, swapBytes: 2 * 2 ** 30, swapUsedBytes: 0, paused: false, problems: [] },
          disk: { usedBytes: 1e9, totalBytes: 8e9 },
          commands: this.commands,
          runner: this.runner !== null,
        } satisfies BoxStats);
      case "/instructions": {
        // As the box program does: the harness's instructions file in the home folder (Claude Code's or Goose's),
        // read with GET and written with POST.
        const file = (url.searchParams.get("file") ?? `~/${INSTRUCTIONS_FILE}`).replace(/^~\//, "");
        if (![INSTRUCTIONS_FILE, ".goose/config/AGENTS.md"].includes(file)) return Response.json({ error: "That is not an instructions file." }, { status: 400 });
        if ((init?.method ?? "GET") === "GET") return Response.json({ content: this.disk.home.get(file) ?? "" });
        this.disk.home.set(file, String(body.content ?? ""));
        return Response.json({ ok: true });
      }
      case "/launch":
        for (const file of (body.files as { path: string; content: string }[] | undefined) ?? []) this.disk.home.set(inHome(file.path), file.content);
        this.launches.push({ skills: (body.skills as string[] | undefined) ?? null, launch: body.launch as RunnerLaunch });
        this.runner = new StandInRunner(this, body.launch as RunnerLaunch);
        return Response.json({ pid: 2 });
      case "/save": {
        const kind = url.searchParams.get("kind") as SaveKind;
        let going = this.savesGoing.get(kind);
        if (!going) {
          going = (async () => {
            this.saving += 1;
            try {
              if (this.saveDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.saveDelayMs));
              if (this.saveFails > 0) {
                this.saveFails -= 1;
                throw new Error("storage refused the save");
              }
              return await this.save(kind, url.searchParams.get("ifChanged") === "1");
            } finally {
              this.saving -= 1;
              this.savesGoing.delete(kind);
            }
          })();
          this.savesGoing.set(kind, going);
        }
        try {
          return Response.json(await going);
        } catch (error) {
          return Response.json({ error: `The ${kind} save failed: ${(error as Error).message}` }, { status: 500 });
        }
      }
      case "/work":
        this.workCalls.push(url.searchParams.get("do") ?? "");
        if (url.searchParams.get("do") === "end") this.commands = [];
        return Response.json(url.searchParams.get("do") === "end" ? { ended: true, swapOff: true } : { paused: url.searchParams.get("do") === "pause" });
      case "/restore": {
        const saves = this.saves();
        for (const name of body.names as string[]) {
          const found = await saves.get(name);
          if (!found) return Response.json({ error: `no save ${name}` }, { status: 500 });
          const files = JSON.parse(await found.text()) as [string, string][];
          const into = name.startsWith("home-") ? this.disk.home : this.disk.project;
          for (const [file, text] of files) into.set(file, text);
        }
        return Response.json({ restored: body.names });
      }
      case "/ports":
        return Response.json({ ports: [] });
      case "/claude-sign-in":
        return Response.json({ loggedIn: this.claudeSignedIn, method: this.claudeSignedIn ? "claude.ai" : "none", email: this.claudeSignedIn ? "ada@claude.test" : null, endsAt: null });
      case "/claude-sign-out":
        this.claudeSignedIn = false;
        this.disk.home.delete(CLAUDE_SIGN_IN);
        return Response.json({ code: 0, out: "" });
      // As the box program does for Goose's ChatGPT sign-in: the pages its BROWSER program was asked to open, and the
      // return address passed on to it. The stand-in Goose (StandInRunner) waits for the return to finish.
      case "/browser-pages":
        return Response.json({ pages: [...this.browserPages] });
      case "/browser-pages-clear":
        this.browserPages = [];
        return Response.json({ ok: true });
      case "/chatgpt-device": {
        // As the box program does with OpenAI's device code: a short code first, then "done" once the person typed it,
        // with Goose's sign-in file written. The test says when the person typed it.
        if ((init?.method ?? "GET") === "POST") {
          if (this.chatgptDeviceRefusal) return Response.json(this.chatgptDeviceRefusal);
          this.chatgptDevice = "waiting";
          return Response.json({ userCode: "WXYZ-1234", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: Date.now() + 900_000 });
        }
        if (this.chatgptDevice === "done" && !this.disk.home.has(".goose/config/chatgpt_codex/tokens.json")) this.disk.home.set(".goose/config/chatgpt_codex/tokens.json", this.chatgptTokens);
        return Response.json({ status: this.chatgptDevice ?? "none" });
      }
      case "/chatgpt-device-cancel": {
        const cancelled = this.chatgptDevice !== null;
        this.chatgptDevice = null;
        return Response.json({ cancelled });
      }
      case "/sign-in-return": {
        const given = String(body.path ?? "");
        if (!/^\/auth\/callback\?/.test(given)) return Response.json({ error: "That is not a sign-in's return address." });
        this.signInReturns.push(given);
        this.finishSignIn?.(given);
        return Response.json({ status: 200 });
      }
      case "/stop-runner": {
        const stopped = this.runner !== null;
        this.runner?.gone();
        this.runner = null;
        return Response.json({ stopped });
      }
      case "/codemap": {
        // As the box program does: the whole body goes to the reader, which answers the slim read or why it cannot.
        StandInBox.codemapTarballs.push(new Uint8Array(await new Response(init?.body ?? null).arrayBuffer()));
        if (StandInBox.codemapRead === null) return Response.json({ error: "GitHub sent the repository's files in a form Catervas cannot read.", status: 502 }, { status: 502 });
        return Response.json(StandInBox.codemapRead);
      }
      case "/run": {
        const asked = { command: String(body.command), args: (body.args as string[] | undefined) ?? [], cwd: String(body.cwd ?? "") };
        const scripted = StandInBox.runs?.(asked.command, asked.args, asked.cwd) ?? null;
        if (scripted) {
          StandInBox.ran.push(asked);
          return Response.json(scripted);
        }
        // As a shell would for the two commands Catervas runs on files of the home folder: read one, or remove them.
        const args = ((body.args as string[] | undefined) ?? []).filter((each) => !each.startsWith("-"));
        if (body.command === "cat") {
          const text = this.disk.home.get(inHome(args[0] ?? ""));
          return Response.json(text === undefined ? { code: 1, output: "No such file or directory" } : { code: 0, output: text });
        }
        if (body.command === "rm") for (const each of args) this.disk.home.delete(inHome(each));
        // As the Node program of the Context center's delivery does (daemon context/delivery.ts, CONTEXT_WRITE_SCRIPT):
        // write each file whose text changed, remove each named file, and keep the owned folder to the list.
        const job = (body.env as Record<string, string> | undefined)?.CATERVAS_CONTEXT;
        if (body.command === "node" && job) {
          const { write, remove, owned, keep } = JSON.parse(job) as { write: { path: string; content: string }[]; remove: string[]; owned?: string; keep?: string[] };
          const changed: string[] = [];
          for (const file of write) {
            if (this.disk.home.get(file.path) === file.content) continue;
            this.disk.home.set(file.path, file.content);
            changed.push(file.path);
          }
          const kept = new Set(keep ?? write.map((file) => file.path));
          const gone = [...remove, ...(owned ? [...this.disk.home.keys()].filter((each) => each.startsWith(`${owned}/`) && !kept.has(each)) : [])];
          for (const each of gone) if (this.disk.home.delete(each)) changed.push(each);
          this.contextRuns += 1;
          return Response.json({ code: 0, output: changed.join("\n") });
        }
        return Response.json({ code: 0, output: `ran ${body.command}` });
      }
      case "/turn":
        // As the box program does: the turn given, for its lines in the container's log.
        this.turns.push(body.turn);
        return Response.json({ ok: true });
    }
    return Response.json({ error: "There is nothing at this address." }, { status: 404 });
  }

  /** How many times the Context center's delivery ran its Node program here. */
  contextRuns = 0;
  /** The turn ids the agent's object gave the box program, in order. */
  turns: string[] = [];
  /** What the stand-in sign-in with a device code writes as Goose's sign-in file. */
  chatgptTokens = "{}";
  /** The pages the harness asked its BROWSER program to open, and the sign-in return addresses passed on to it. */
  browserPages: string[] = [];
  signInReturns: string[] = [];
  /** Set while the stand-in Goose waits for its ChatGPT sign-in to come back. */
  finishSignIn: ((path: string) => void) | null = null;
  private changedSinceSave = true;

  markChanged(): void {
    this.changedSinceSave = true;
  }

  private async save(kind: SaveKind, ifChanged: boolean) {
    if (kind === "project-light" && ifChanged && !this.changedSinceSave) return { kind, skipped: true };
    // Two saves of one kind in the same millisecond would share a name.
    await new Promise((resolve) => setTimeout(resolve, 2));
    // As the box program does: the name and the mark of the last save are taken before the files are read, so a
    // file written while the save is sent is in the next save. Until 2026-12-06 the mark was set after the save
    // was sent, which lost such a file, and the test of a death with no warning failed now and then on GitHub.
    const name = `${kind}-${Date.now()}`;
    if (kind !== "home") this.changedSinceSave = false;
    const source = kind === "home" ? this.disk.home : this.disk.project;
    // As the box program does: the sign-in to Claude never leaves the container.
    const files = [...source].filter(([file]) => (kind !== "project-light" || !file.startsWith("node_modules/")) && !(kind === "home" && file === CLAUDE_SIGN_IN));
    const bytes = new TextEncoder().encode(JSON.stringify(files));
    await this.saves().put(name, new Blob([bytes]).stream());
    this.saved.push(name);
    return { kind, name, bytes: bytes.length };
  }

  async openRunner(): Promise<WebSocket> {
    if (!this.runner) throw new Error("The runner is not started.");
    return this.runner.open();
  }

  /**
   * A stand-in command line: it says its size, answers each line of input, and ends on "exit". With "claude", a
   * stand-in for Claude Code's own sign-in: it shows an address and waits for the code; the right code signs it in,
   * writing a sign-in file in the home folder as Claude Code does, and ends; a wrong code is asked for again.
   */
  async openTerminal(cols: number, rows: number, program?: "claude"): Promise<WebSocket> {
    if (!this.running) throw new Error("The container is not running.");
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const send = (message: unknown) => server.send(JSON.stringify(message));
    this.programs.push(program ?? "bash");
    if (program === "claude") {
      send({ type: "output", data: "If the browser didn't open, visit: https://claude.test/oauth/authorize?code=true\r\nPaste code here if prompted > " });
      server.addEventListener("message", (message) => {
        const read = JSON.parse(message.data as string) as { type: string; data?: string };
        if (read.type !== "input") return;
        if (read.data?.trim() === StandInBox.SIGN_IN_CODE) {
          this.claudeSignedIn = true;
          this.disk.home.set(CLAUDE_SIGN_IN, JSON.stringify({ claudeAiOauth: { accessToken: STAND_IN_SUBSCRIPTION_TOKEN } }));
          send({ type: "output", data: "Login successful.\r\n" });
          send({ type: "exit" });
          server.close(1000, "exit");
          // As Claude Code does with a wrong code: it says so and asks again.
        } else send({ type: "output", data: "That doesn't look like the full code. Copy all of it, including the # in the middle.\r\nPaste code here if prompted > " });
      });
      return client;
    }
    send({ type: "output", data: `stand-in terminal ${cols}x${rows}\r\n` });
    this.terminalsOpen += 1;
    server.addEventListener("close", () => (this.terminalsOpen -= 1));
    server.addEventListener("message", (message) => {
      const read = JSON.parse(message.data as string) as { type: string; data?: string; cols?: number; rows?: number };
      if (read.type === "resize") send({ type: "output", data: `resized ${read.cols}x${read.rows}\r\n` });
      else if (read.data?.trim() === "exit") {
        send({ type: "exit" });
        server.close(1000, "exit");
      } else send({ type: "output", data: `ran ${read.data?.trim()}\r\n` });
    });
    return client;
  }

  /** How many stand-in terminals are open. */
  terminalsOpen = 0;
  /** What each terminal opened ran: "bash" for a command line, "claude" for Claude Code's sign-in. */
  programs: string[] = [];

  /**
   * How the next stops behave, for the tests: "hangs" ends the container but never answers, as Cloudflare's stop
   * was seen to do after a program inside ran out of memory (23 November); "fails" ends it and throws; "stuck"
   * neither ends it nor answers.
   */
  destroyWay: "normal" | "hangs" | "fails" | "stuck" = "normal";

  async destroy(): Promise<void> {
    if (this.destroyWay !== "stuck") this.stop(137, null);
    if (this.destroyWay === "fails") throw new Error("The container could not be stopped.");
    if (this.destroyWay !== "normal") await new Promise(() => undefined);
  }

  /**
   * The container stops where no object sees it, as when Cloudflare reset the object first (production, 9 December
   * 2026): nobody waiting for its end is told.
   */
  vanish(): void {
    this.waiters = [];
    this.hangCalls = false;
    this.stop(137, null);
  }

  /** The container dies, as when it is killed with no warning. */
  die(): void {
    this.stop(137, "killed");
  }

  signal(signal: number): void {
    if (signal === 9) this.die();
  }

  ended(): Promise<{ exitCode: number | null; error: string | null }> {
    if (!this.running) return Promise.resolve(this.lastEnd ?? { exitCode: null, error: null });
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async snapshot(name: string): Promise<{ id: string }> {
    const id = `snap-${name}`;
    this.snapshots.set(id, { disk: copyDisk(this.disk), image: this.image });
    return { id };
  }

  private stop(exitCode: number, error: string | null): void {
    if (!this.running) return;
    this.running = false;
    this.runner?.gone();
    this.runner = null;
    this.disk = { home: new Map(), project: new Map() };
    this.commands = [];
    this.lastEnd = { exitCode, error };
    const waiters = this.waiters.splice(0);
    for (const resolve of waiters) resolve({ exitCode, error });
  }

  agentId(): string {
    return this.runner?.launch.agentId ?? this.lastAgent ?? this.startedFor?.agentId ?? "unknown";
  }

  /**
   * Where this container's saves go, as the files code outside it decides from what its object handed it: a
   * conversation's own container (`CATERVAS_CONVERSATION` at start) keeps its saves apart from the agent's.
   */
  saves(): AgentSaves {
    return new AgentSaves(this.bucket, this.agentId(), this.startedFor?.sessionId ?? undefined);
  }

  /** The agent and the conversation named at the last start, for a container started before any runner. */
  startedFor: { agentId: string | null; sessionId: string | null } | null = null;

  lastAgent: string | null = null;
  /** The settings each conversation was opened or picked up again with, in order, across every waking. */
  openedWith: Record<string, string>[] = [];
  /** The connectors each conversation was given for itself alone, on top of the agent's, in the same order. */
  extraWith: { name: string; url?: string; command?: string; env?: { name: string; value: string }[] }[][] = [];
  /** Every message the harness was given, in order. */
  prompted: string[] = [];
  /** Each choice the harness was told to make in an open conversation, in order. */
  optionsSet: { configId: string; value: string }[] = [];
}

/**
 * A stand-in runner with a stand-in harness inside it. It speaks the runner's frames, numbers its events from the
 * launch's `startSeq`, keeps each conversation's history in the home folder, as a real harness does, so that a
 * conversation is remembered after a sleep only when the home folder came back, and understands a few messages:
 *
 * - "remember <word>": it remembers the word, in that conversation's history.
 * - "what did I ask you to remember?": it answers the word, from the history.
 * - "write <file> <text>": it writes a file in the project folder.
 * - "ask <file>", or "ask <file> then <other>": it asks before writing the file, when its conversation was opened
 *   in its asking mode ("mode": "ask"); otherwise it writes without asking, as a real harness does. Woken and told
 *   to carry on, it asks again for the same file, or, with "then", for the other one.
 * - "background <ms>": it leaves a command running for that long, and ends its reply at once.
 * - "slow <ms>": it answers after that long; "slow manual" answers when the test calls `release`. A message steered
 *   into the reply meanwhile is read at the end of the wait, and answered with "steered: <message>" before it.
 * - "oom": a program inside runs out of memory during the reply.
 * - A job's step whose instructions hold the line "hang" goes on until the reply is cancelled.
 * - anything else is echoed.
 */
export class StandInRunner {
  /**
   * How the stand-in harness calls one of Catervas's own tools, as a real harness calls `http://catervas.internal`
   * from its container: the test passes the call to the proxy with the agent's id. Answers the tool's words.
   */
  /**
   * How a test lets the stand-in call Catervas's own tools. `headers` are those the launch gave the connector, with
   * the conversation's id put in place of its placeholder, as the runner does.
   */
  /** Catervas's own id for each conversation, by the harness's, as the runner is told when it opens or picks one up. */
  private readonly conversations = new Map<string, string>();
  static callTool: ((agentId: string, connector: string, tool: string, args: Record<string, unknown>, headers?: Record<string, string>) => Promise<string>) | null = null;
  private seq: number;
  private sockets = new Set<WebSocket>();
  private sessions = 0;
  private asks = 0;
  private readonly waiting = new Map<string, (optionId: string | null) => void>();
  private readonly busy = new Set<string>();
  /** Messages steered into each conversation's reply, not read yet. */
  private readonly steered = new Map<string, string[]>();
  private readonly journal: StoredEvent[] = [];
  /** Each conversation's mode. Like Claude Code, the stand-in decides by itself unless it is told to ask. */
  private readonly modes = new Map<string, string>();
  /** Lets a "slow manual" reply go on. */
  release: (() => void) | null = null;

  /**
   * Whether the harness has a model account: a key in its environment, or a sign-in to Claude that was there when
   * it started. Like Claude Code, it reads the sign-in when it starts, so a sign-in made later needs a new start.
   */
  private readonly account: boolean;

  constructor(
    private readonly box: StandInBox,
    readonly launch: RunnerLaunch,
  ) {
    this.seq = launch.startSeq;
    box.lastAgent = launch.agentId;
    this.account = "ANTHROPIC_API_KEY" in (launch.env ?? {}) || "CLAUDE_CODE_OAUTH_TOKEN" in (launch.env ?? {}) || box.claudeSignedIn;
  }

  open(): WebSocket {
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    let trusted = false;
    server.addEventListener("message", (message) => {
      const frame = JSON.parse(message.data as string) as DaemonFrame;
      if (!trusted) {
        if (frame.t === "auth" && this.launch.listen.kind === "ws" && frame.token === this.launch.listen.token) {
          trusted = true;
          this.send(server, { t: "hello", protocol: 1, agentId: this.launch.agentId, runnerPid: 2, harnessPid: 3, lastSeq: this.seq } as RunnerFrame);
        } else server.close(1008, "Wrong secret.");
        return;
      }
      if (frame.t === "attach") {
        for (const stored of this.journal) if (stored.seq > frame.after) this.send(server, { t: "event", ...stored });
        this.sockets.add(server);
      } else if (frame.t === "req") {
        const id = frame.id;
        this.handle(frame).then(
          (result) => this.send(server, { t: "res", id, ok: true, result }),
          (error: Error & { refused?: boolean }) => this.send(server, { t: "res", id, ok: false, error: error.message, ...(error.refused && { refused: true }) }),
        );
      }
    });
    server.addEventListener("close", () => this.sockets.delete(server));
    return client;
  }

  gone(): void {
    for (const socket of this.sockets) {
      try {
        socket.close(1011, "The container stopped.");
      } catch {
        // Already closed.
      }
    }
    this.sockets.clear();
  }

  private send(socket: WebSocket, frame: RunnerFrame): void {
    try {
      socket.send(JSON.stringify(frame));
    } catch {
      this.sockets.delete(socket);
    }
  }

  /**
   * As Claude Code does, a conversation that opens or is picked up again lists the commands the harness understands.
   * Claude Code sends the list just after its answer; the stand-in sends it just before, so that a test which reads
   * the events after opening a conversation never races it.
   */
  private listCommands(sessionId: string): void {
    this.emit(sessionId, {
      type: "commands.update",
      commands: [
        { name: "compact", description: "Clear the conversation but keep a summary", hint: null },
        { name: "model", description: "Set the AI model", hint: "<model>" },
      ],
    });
  }

  private emit(sessionId: string | null, event: AgentEvent): void {
    const stored: StoredEvent = { seq: ++this.seq, sessionId, ts: Date.now(), event };
    this.journal.push(stored);
    for (const socket of this.sockets) this.send(socket, { t: "event", ...stored });
  }

  private history(sessionId: string): string[] {
    return JSON.parse(this.box.disk.home.get(`.standin/${sessionId}.json`) ?? "[]") as string[];
  }

  private remember(sessionId: string, line: string): void {
    this.box.disk.home.set(`.standin/${sessionId}.json`, JSON.stringify([...this.history(sessionId), line]));
  }

  /** The choices made with session.setOption while this runner lives. */
  private chosen = new Map<string, string>();

  /** The model, effort and mode a conversation opens with, as Claude Code reports them, with the settings applied. */
  static optionsWith(settings: Record<string, string>) {
    const option = (id: string, name: string, category: string, choices: string[], fallback: string) => ({
      id,
      name,
      description: null,
      category,
      value: settings[id] ?? fallback,
      choices: choices.map((value) => ({ value, name: value, description: null })),
    });
    return [
      option("mode", "Mode", "mode", ["default", "acceptEdits", "plan", "auto"], "auto"),
      option("model", "Model", "model", ["claude-sonnet-5-5", "claude-opus-5-5"], "claude-sonnet-5-5"),
      option("effort", "Effort", "thought_level", ["low", "medium", "high"], "medium"),
    ];
  }

  private async handle(frame: Extract<DaemonFrame, { t: "req" }>): Promise<unknown> {
    switch (frame.method) {
      case "status":
        return { ready: true, harnessPid: 3, lastSeq: this.seq, busySessions: [...this.busy], pendingPermissions: [...this.waiting.keys()], signInMethods: [], canResume: true, canSteer: this.box.canSteer };
      case "session.new": {
        // As Claude Code does: a conversation in which nothing was said is not kept, so it cannot be loaded later.
        const sessionId = `h-${Date.now()}-${++this.sessions}`;
        if (frame.params.conversation) this.conversations.set(sessionId, frame.params.conversation);
        this.modes.set(sessionId, frame.params.settings?.mode ?? "auto");
        this.box.openedWith.push({ ...(frame.params.settings ?? {}) });
        this.box.extraWith.push([...(frame.params.extraServers ?? [])] as StandInBox["extraWith"][number]);
        this.listCommands(sessionId);
        return { sessionId, options: StandInRunner.optionsWith(frame.params.settings ?? {}) };
      }
      case "session.load": {
        if (!this.box.disk.home.has(`.standin/${frame.params.sessionId}.json`)) throw Object.assign(new Error("There is no such conversation."), { refused: true });
        if (frame.params.conversation) this.conversations.set(frame.params.sessionId, frame.params.conversation);
        this.modes.set(frame.params.sessionId, frame.params.settings?.mode ?? "auto");
        this.box.openedWith.push({ ...(frame.params.settings ?? {}) });
        this.box.extraWith.push([...(frame.params.extraServers ?? [])] as StandInBox["extraWith"][number]);
        this.listCommands(frame.params.sessionId);
        return { options: StandInRunner.optionsWith(frame.params.settings ?? {}) };
      }
      case "session.setOption": {
        // As Claude Code does: the reply lists every option again, with the new choice in effect.
        const { sessionId, configId, value } = frame.params;
        this.chosen.set(configId, value);
        this.box.optionsSet.push({ configId, value });
        if (configId === "mode") this.modes.set(sessionId, value);
        return { options: StandInRunner.optionsWith(Object.fromEntries(this.chosen)) };
      }
      case "session.prompt": {
        const { sessionId, text } = frame.params;
        if (this.busy.has(sessionId)) throw new Error("This session is still working on its last message.");
        this.box.prompted.push(text);
        if (!this.box.disk.home.has(`.standin/${sessionId}.json`)) this.box.disk.home.set(`.standin/${sessionId}.json`, "[]");
        this.busy.add(sessionId);
        void this.reply(sessionId, text).finally(() => this.busy.delete(sessionId));
        return {};
      }
      case "session.steer": {
        // As claude-agent-acp does: a message for the turn that is going, shown at once as the person's, marked as a steer.
        const { sessionId, text } = frame.params;
        if (!this.box.canSteer) return { outcome: "unsupported" };
        if (!this.busy.has(sessionId)) return { outcome: "idle" };
        this.steered.set(sessionId, [...(this.steered.get(sessionId) ?? []), text]);
        this.emit(sessionId, { type: "message.delta", role: "user", text, steer: true });
        return { outcome: "injected" };
      }
      case "session.contextReport": {
        // As goose-acp 1.62.0 answers `_goose/unstable/context/report`, with no call to the model and also during a
        // turn: the instruction files of Goose's settings folder as one segment "Hint files", joined as Goose joins
        // them. Tokens are counted as a quarter of the characters (fake-agent.mjs answers the same way).
        const { sessionId } = frame.params;
        if (!this.modes.has(sessionId)) throw Object.assign(new Error(`Internal error: Session not found: ${sessionId}`), { refused: true });
        const names = [".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"];
        const read = names.map((name) => this.box.disk.home.get(`.goose/config/${name}`)).filter((text): text is string => text !== undefined);
        const tokens = (text: string) => Math.ceil([...text].length / 4);
        const segments: { category: string; label: string; tokenCount: number; contentPreview?: string }[] = [{ category: "system_prompt", label: "Base system prompt", tokenCount: 180 }];
        if (read.length > 0) {
          const hints = `\n### Global Hints\nThese are my global goose hints.\n${read.join("\n")}`;
          const all = [...hints];
          const preview = all.length <= 2000 ? hints : `${all.slice(0, 2000).join("")}… (+${all.length - 2000} more chars)`;
          segments.push({ category: "additional_instructions", label: "Hint files", tokenCount: tokens(hints), contentPreview: preview });
        }
        segments.push({ category: "messages", label: "User messages", tokenCount: 12 });
        const report = { model: { provider: "stand-in", modelName: "stand-in-model", contextLimit: 200000 }, totalTokens: segments.reduce((sum, each) => sum + each.tokenCount, 0), segments, providerManagesContext: false, autoCompactionPending: false };
        return { report };
      }
      case "session.cancel":
        for (const resolve of this.waiting.values()) resolve(null);
        return {};
      case "harness.signIn": {
        // As Goose does for its ChatGPT sign-in: it opens the page through its BROWSER program (after a page elsewhere,
        // which Catervas must not show), waits for the browser to come back to port 1455, keeps the sign-in in its own
        // folder and answers.
        if (frame.params.request?.method !== "_goose/unstable/providers/config/authenticate") throw new Error("Unknown sign-in method");
        this.box.browserPages.push("https://elsewhere.example.com/not-a-sign-in", "https://auth.openai.com/oauth/authorize?state=stand-in");
        const returned = await new Promise<string>((resolve) => (this.box.finishSignIn = resolve));
        this.box.finishSignIn = null;
        // As Goose's callback route does with an error in the address, which is how Catervas cancels a sign-in.
        if (/[?&]error=/.test(returned)) throw new Error("Internal error: Failed to authenticate provider: OAuth flow failed: The sign-in was cancelled.");
        // As OpenAI does with a code it does not know, or one used before: Goose's token exchange is refused.
        if (returned.includes("code=refused")) throw new Error('Internal error: Failed to authenticate provider: Authentication error: OAuth flow failed: Token exchange failed (401 Unauthorized): {"error":{"message":"Could not validate your token."}}');
        this.box.disk.home.set(".goose/config/chatgpt_codex/tokens.json", "{}");
        return {};
      }
      case "permission.resolve": {
        const resolve = this.waiting.get(frame.params.id);
        if (resolve) resolve(frame.params.optionId);
        return { resolved: resolve !== undefined };
      }
      default:
        return {};
    }
  }

  private async reply(sessionId: string, sent: string): Promise<void> {
    this.emit(sessionId, { type: "turn.start" });
    this.emit(sessionId, { type: "message.delta", role: "user", text: sent });
    // The note on what is going on in the workspace, which ends the first message of a conversation, is read apart
    // from the message, as the stand-in on a person's own computer does.
    const text = withoutWorkspaceNote(sent).body;
    if (!this.account) {
      // As Claude Code says with no key and no sign-in.
      this.emit(sessionId, { type: "error", message: "Not logged in · Please run /login" });
      this.emit(sessionId, { type: "turn.end", reason: "error" });
      return;
    }
    const say = (words: string) => this.emit(sessionId, { type: "message.delta", role: "assistant", text: words });
    const words = text.trim().split(/\s+/);
    let reason: "done" | "cancelled" | "error" = "done";
    if (words[0] === "remember") {
      this.remember(sessionId, `remember ${words[1]}`);
      say(`I will remember ${words[1]}.`);
    } else if (/^what did I ask you to remember/.test(text)) {
      const line = this.history(sessionId).findLast((each) => each.startsWith("remember "));
      say(line ? `You asked me to remember ${line.slice("remember ".length)}.` : "I do not remember anything.");
    } else if (words[0] === "write") {
      this.box.disk.project.set(words[1]!, words.slice(2).join(" "));
      this.box.markChanged();
      say(`wrote ${words[1]}`);
    } else if (words[0] === "ask") {
      this.box.disk.home.set(".standin/asked.json", JSON.stringify({ sessionId, file: words[1], then: words[2] === "then" ? words[3] : null }));
      reason = await this.askToWrite(sessionId, words[1]!);
    } else if (/^While you were waiting, the person allowed/.test(text)) {
      const asked = JSON.parse(this.box.disk.home.get(".standin/asked.json") ?? "null") as { file?: string; then?: string | null; step?: string } | null;
      // A job's step it was asked about is done again, as Claude Code picks up the work it was on.
      if (asked?.step) reason = await this.doStep(sessionId, asked.step, say);
      else if (asked?.file) reason = await this.askToWrite(sessionId, asked.then ?? asked.file);
      else say("I do not know what I was doing.");
    } else if (words[0] === "background") {
      const command = { pid: 100 + this.box.commands.length, cmd: "npm test" };
      this.box.commands.push(command);
      setTimeout(() => (this.box.commands = this.box.commands.filter((each) => each !== command)), Number(words[1]));
      say("started it in the background");
    } else if (words[0] === "slow") {
      // "slow manual" waits until the test lets it go, because a timer started by an object goes with that object.
      await new Promise<void>((resolve) => {
        if (words[1] === "manual") this.release = resolve;
        else setTimeout(resolve, Number(words[1]));
      });
      for (const message of this.steered.get(sessionId) ?? []) say(`steered: ${message}. `);
      this.steered.delete(sessionId);
      say("done slowly");
    } else if (words[0] === "page") {
      // "page <name> <words>": make a workspace page with the workspace tools, asking first in the asking mode.
      const done = await this.useTool(sessionId, "workspace", "create_page", { name: words[1], markdown: words.slice(2).join(" ") });
      say(done ?? "did not make the page");
    } else if (/call the finish_step tool/.test(text)) {
      // A job's step: do it, then report it with the code the step gave, as a real agent does. What it was on is
      // kept, so that it can pick the step up if it sleeps while asking.
      this.box.disk.home.set(".standin/asked.json", JSON.stringify({ sessionId, step: text }));
      reason = await this.doStep(sessionId, text, say);
    } else if (words[0] === "designsystem") {
      // "designsystem <colour>": add a colour named Brand to the workspace's design system, with write_design_system.
      const done = await this.useTool(sessionId, "workspace", "write_design_system", { section: "colours", items: [{ name: "Brand", light: words[1], usage: "Buttons" }] });
      say(done ?? "was not allowed");
    } else if (words[0] === "give" || words[0] === "picture") {
      // "give <path>": hand a file of the project folder to the person. "picture <path>" calls add_picture, which left Catervas.
      const done = await this.useTool(sessionId, "workspace", words[0] === "give" ? "give_file" : "add_picture", { path: words[1] });
      say(done ?? "was not allowed");
    } else if (words[0] === "askchat") {
      // "askchat <question>": ask a yes-or-no question as a card in this chat, with ask_in_chat.
      const done = await this.useTool(sessionId, "workspace", "ask_in_chat", { questions: [{ question: words.slice(1).join(" "), kind: "yes-no" }] });
      say(done ?? "was not allowed");
    } else if (words[0] === "asksignin") {
      // "asksignin <connector> <reason>": ask the person to sign in to a connector, with ask_to_sign_in.
      const done = await this.useTool(sessionId, "workspace", "ask_to_sign_in", { connector: words[1], reason: words.slice(2).join(" ") });
      say(done ?? "was not allowed");
    } else if (words[0] === "askperson") {
      // "askperson <question>": put a yes-or-no question on Waiting on you, with ask_the_person.
      const done = await this.useTool(sessionId, "workspace", "ask_the_person", { question: words.slice(1).join(" "), kind: "yes-no" });
      say(done ?? "was not allowed");
    } else if (words[0] === "goal") {
      // "goal <state> <summary>": report on the workspace's goal, asking first in the asking mode as for any tool.
      const done = await this.useTool(sessionId, "workspace", "report_goal", { state: words[1], summary: words.slice(2).join(" ") });
      say(done ?? "was not allowed");
    } else if (words[0] === "shell" || words[0] === "shell-fails") {
      // "shell <command> => <what it prints>": a command run in a terminal without asking, as Claude Code reports one.
      const [line, printed = ""] = text.trim().slice(words[0].length).trim().split(" => ");
      const callId = `call-${++this.asks}`;
      this.emit(sessionId, { type: "tool.call", id: callId, name: "Terminal", kind: "execute", input: { command: line } });
      this.emit(sessionId, { type: "tool.update", id: callId, status: words[0] === "shell" ? "ok" : "failed", output: printed });
      say("ran it");
    } else if (words[0] === "oom") {
      this.box.oomKills++;
      say("a program was killed for lack of memory");
    } else say(`echo: ${text}`);
    this.emit(sessionId, { type: "turn.end", reason });
  }

  /**
   * Call one of Catervas's own tools. Like Claude Code in its asking mode, it asks the person first, giving the
   * tool's own name as "mcp__<connection>__<tool>". Answers the tool's words, or null when it was refused.
   */
  private async useTool(sessionId: string, connector: string, tool: string, args: Record<string, unknown>): Promise<string | null> {
    const toolName = `mcp__catervas-${connector}__${tool}`;
    const callId = `call-${++this.asks}`;
    this.emit(sessionId, { type: "tool.call", id: callId, name: toolName, kind: "other", input: args });
    if (this.modes.get(sessionId) === "ask") {
      const id = `perm-${this.asks}`;
      this.emit(sessionId, {
        type: "permission.request",
        id,
        tool: `${tool} (catervas-${connector})`,
        toolName,
        toolKind: "other",
        toolCallId: callId,
        options: [
          { id: "allow", label: "Allow", kind: "allow_once" },
          { id: "reject", label: "Reject", kind: "reject_once" },
        ],
      });
      const choice = await new Promise<string | null>((resolve) => this.waiting.set(id, resolve));
      this.waiting.delete(id);
      this.emit(sessionId, { type: "permission.resolved", id, choice });
      if (choice !== "allow") return null;
    }
    const call = StandInRunner.callTool;
    const server = this.launch.mcpServers.find((each) => "url" in each && each.name === `catervas-${connector}`);
    // As the runner does: the placeholder becomes Catervas's id for the conversation, and goes when it is not known.
    const conversation = this.conversations.get(sessionId);
    const headers = Object.fromEntries(
      (server && "headers" in server ? server.headers : []).flatMap((header) =>
        header.value !== CONVERSATION_PLACEHOLDER ? [[header.name, header.value]] : conversation ? [[header.name, conversation]] : [],
      ),
    );
    const answer = call ? await call(this.launch.agentId, connector, tool, args, headers) : "There is no way to Catervas's tools here.";
    this.emit(sessionId, { type: "tool.update", id: callId, status: "ok", name: toolName, output: answer });
    return answer;
  }

  /** Do a job's step and report it, as the step's message asks. */
  private async doStep(sessionId: string, text: string, say: (words: string) => void): Promise<"done" | "error"> {
    // "refused <status> <words>": the model call is refused, and Claude Code ends the reply with its error line.
    const refused = /^refused (\d{3}) (.*)$/m.exec(text);
    if (refused) {
      this.box.disk.home.delete(".standin/asked.json");
      this.emit(sessionId, { type: "error", message: `Internal error: API Error: ${refused[1]} ${refused[2]}` });
      return "error";
    }
    // "hang": the step goes on until the reply is cancelled, as a step whose work takes a long time.
    if (/^hang$/m.test(text)) await new Promise<void>((resolve) => this.waiting.set(`hang-${sessionId}`, () => resolve()));
    this.waiting.delete(`hang-${sessionId}`);
    const code = /with code "([0-9a-f]+)"/.exec(text)?.[1] ?? "";
    const page = /^page (\S+) (.*)$/m.exec(text);
    if (page) await this.useTool(sessionId, "workspace", "create_page", { name: page[1], markdown: page[2] });
    // "learn <lesson>": write it down in the knowledge page "Where things are", and say in the report what Catervas
    // answered, so that a test can read what a run is told.
    const learn = /^learn (.*)$/m.exec(text);
    const learned = learn ? await this.useTool(sessionId, "workspace", "add_knowledge", { lesson: learn[1], page: "Where things are", source: "work" }) : null;
    // Catervas's judge and evaluator (daemon context/fixed-steps.ts), as fake-agent.mjs plays them on a person's computer.
    if (/Answer once with judge_change/.test(text)) await this.judge(sessionId, text);
    if (/Mark the check with mark_acceptance_check/.test(text)) await this.evaluate(sessionId, text);
    // The answer the step asks for: a check's "yes", or a task's "done". A loop's opening words speak of a yes-or-no
    // question too, so the step's own request is read, not those words.
    const result = /result "yes"/.test(text) ? "yes" : "done";
    const done = await this.useTool(sessionId, "jobs", "finish_step", { code, result, summary: learned ? `Learned: ${learned}`.slice(0, 1900) : "The stand-in did the step." });
    this.box.disk.home.delete(".standin/asked.json");
    say(done ?? "did not report the step");
    return "done";
  }

  /** The ids of a list of checks in a step, from the line after `heading` to an empty line, with each line. */
  private static checksAfter(text: string, heading: string): { id: string; line: string }[] {
    const start = text.indexOf(heading);
    if (start < 0) return [];
    const found: { id: string; line: string }[] = [];
    for (const line of text.slice(start + heading.length).split("\n").slice(1)) {
      if (line.trim() === "") break;
      const id = /\((chk_[0-9a-f]{8})\)\s*$/.exec(line)?.[1];
      if (id) found.push({ id, line });
    }
    return found;
  }

  /**
   * The judge: "judge: <verdict>, <the next time>, ..." in the card's words (accept, refuse or forget), counted by the
   * card; accept with no such line. Every check is met, and each whose words say "screen" needs a screen.
   */
  private async judge(sessionId: string, text: string): Promise<void> {
    const card = /\((kcard_[0-9a-f]+)\)/.exec(text)?.[1] ?? "card";
    const verdicts = (/^judge:\s*(.+)$/m.exec(text)?.[1] ?? "accept").split(",").map((each) => each.trim());
    const key = `.standin/judge-${card}`;
    const sent = Number(this.box.disk.home.get(key) ?? "0");
    this.box.disk.home.set(key, String(sent + 1));
    const verdict = verdicts[Math.min(sent, verdicts.length - 1)];
    if (verdict === "forget") return;
    const checks = StandInRunner.checksAfter(text, "Its acceptance checks:");
    await this.useTool(sessionId, "workspace", "judge_change", {
      verdict: verdict === "refuse" ? "refuse" : "accept",
      reason: verdict === "refuse" ? "The change also rewrites the README, which the card does not ask for." : "Every part of the change serves the card.",
      met: checks.map((each) => each.id),
      screen: checks.filter((each) => /screen/i.test(each.line)).map((each) => each.id),
    });
  }

  /** The evaluator: a screenshot in shots/ of the project folder for each check, marked passed, or failed when its words say "finds it failed". */
  private async evaluate(sessionId: string, text: string): Promise<void> {
    for (const { id, line } of StandInRunner.checksAfter(text, "The checks to test:")) {
      const shot = `shots/${id}.png`;
      this.box.disk.project.set(shot, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64").toString("latin1"));
      const fail = /finds it failed/.test(line);
      await this.useTool(sessionId, "workspace", "mark_acceptance_check", {
        check: id,
        state: fail ? "failed" : "passed",
        evidence: fail ? "Opened the page in Chromium: the tax line is missing." : "Opened the page in Chromium: the tax line shows 21 %.",
        screenshots: [shot],
      });
    }
  }

  private async askToWrite(sessionId: string, file: string): Promise<"done" | "cancelled"> {
    if (this.modes.get(sessionId) !== "ask") {
      // Not told to ask, it writes the file without asking anyone, as Claude Code does outside its asking mode.
      this.box.disk.project.set(file, "written without asking");
      this.box.markChanged();
      this.emit(sessionId, { type: "message.delta", role: "assistant", text: `wrote ${file}` });
      return "done";
    }
    const callId = `call-${++this.asks}`;
    const id = `perm-${this.asks}`;
    // As Claude Code does: the call opens with an empty input, and the file it will write comes in an update.
    this.emit(sessionId, { type: "tool.call", id: callId, name: "Preparing file…", kind: "edit", input: {} });
    this.emit(sessionId, { type: "tool.update", id: callId, status: "running", name: `Write ${file}`, output: { path: file } });
    this.emit(sessionId, {
      type: "permission.request",
      id,
      tool: `Write ${file}`,
      toolName: "Write",
      toolKind: "edit",
      toolCallId: callId,
      options: [
        { id: "allow", label: "Allow", kind: "allow_once" },
        { id: "reject", label: "Reject", kind: "reject_once" },
      ],
    });
    const choice = await new Promise<string | null>((resolve) => this.waiting.set(id, resolve));
    this.waiting.delete(id);
    this.emit(sessionId, { type: "permission.resolved", id, choice });
    if (choice === "allow") {
      this.box.disk.project.set(file, "written after asking");
      this.box.markChanged();
      this.box.disk.home.delete(".standin/asked.json");
      this.emit(sessionId, { type: "message.delta", role: "assistant", text: `wrote ${file}` });
      return "done";
    }
    this.emit(sessionId, { type: "message.delta", role: "assistant", text: choice === null ? "stopped" : `did not write ${file}` });
    return choice === null ? "cancelled" : "done";
  }
}

/** A path of the home folder as the disk keeps it: without "~/" or the home folder's own path in front. */
function inHome(file: string): string {
  return file.replace(/^~\//, "").replace(/^\/home\/agent\//, "");
}
