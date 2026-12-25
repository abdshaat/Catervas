import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { DB_NAME, type StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type BackupInfo, type BackupState, type Daemon, type SessionView } from "../src/index.js";
import { STAND_IN_HEADER } from "../src/sockets.js";
import { Store } from "../src/store.js";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A picture of one dot. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
/**
 * Write a spreadsheet into a daemon's database, as Catervas kept them before spreadsheets left it. Nothing in Catervas
 * makes one any more, and the rows made before stay until a later step removes them.
 */
export function oldSpreadsheet(daemon: Daemon, groupId: string, name: string, id = `sht_${Math.random().toString(36).slice(2, 12)}`): { id: string; name: string } {
  const store = (daemon.manager as unknown as { store: Store }).store;
  const ownerId = store.listGroups().find((each) => each.spec.id === groupId)!.spec.ownerId;
  store.insertItem({ id, groupId, folderId: null, kind: "spreadsheet", name, content: JSON.stringify({ kind: "tables", tables: [] }), updatedBy: null }, ownerId);
  return { id, name };
}

export function tempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "catervas-test-"));
}

/**
 * Put the board's tables back into a database whose daemon dropped them at its start (board-left.ts), as an install
 * from before threads has them, for a test that sets user_version back to replay old steps: some of those steps
 * read or change the board's tables. The tables, then their indexes and triggers, are copied from a new store.
 */
export function restoreBoardTables(db: { exec(sql: string): unknown }): void {
  const home = tempHome();
  try {
    const file = path.join(home, DB_NAME);
    new Store(file).close();
    const fresh = new Database(file, { readonly: true });
    const rows = fresh
      .prepare(`SELECT type, sql FROM sqlite_master WHERE sql IS NOT NULL AND (name LIKE 'kanban%' OR (type <> 'table' AND tbl_name LIKE 'kanban%'))`)
      .all() as { type: string; sql: string }[];
    fresh.close();
    const rank = (type: string) => (type === "table" ? 0 : type === "index" ? 1 : 2);
    for (const row of rows.sort((a, b) => rank(a.type) - rank(b.type))) db.exec(row.sql);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

/** A connector as an agent's harness is given it. */
export interface Connector {
  name: string;
  url: string;
  headers: { name: string; value: string }[];
}

/** A connector that is a program on the computer, as Catervas gives it to the agent's runner. */
export interface ProgramConnector {
  name: string;
  args: string[];
  env: { name: string; value: string }[];
}

/**
 * The connectors Catervas gives an agent's runner. The runner serves each program itself, over HTTP on the computer
 * (packages/runner/src/connector-host.ts), so the harness is told only an address.
 */
export function givenToRunner(client: Client, agentId: string): ProgramConnector[] {
  const manager = client.daemon.manager as unknown as { store: Store; mcpServers(spec: unknown): ProgramConnector[] };
  return manager.mcpServers(manager.store.getAgent(agentId)!.spec);
}

/** A small client for the daemon's HTTP API, the way the dashboard will use it. */
export class Client {
  /**
   * `person` names a stand-in person the calls come from, for a daemon started with `StandInPeople`. Left out,
   * the calls are the one owner's, by the daemon's secret.
   */
  constructor(
    readonly daemon: Daemon,
    readonly person: string | null = null,
  ) {}

  /** The same daemon, with calls from the stand-in person of this id, such as "ada". */
  as(person: string): Client {
    return new Client(this.daemon, person);
  }

  async call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const response = await send(this.daemon.url + route, method, {
      ...(this.person === null ? { authorization: `Bearer ${this.daemon.token}` } : { [STAND_IN_HEADER]: this.person }),
      ...(body !== undefined && { "content-type": "application/json" }),
    }, body === undefined ? undefined : JSON.stringify(body));
    const text = response.text;
    const data = text === "" ? undefined : JSON.parse(text);
    if (response.status < 200 || response.status > 299) {
      throw Object.assign(new Error(data?.error ?? `HTTP ${response.status}`), {
        status: response.status,
      });
    }
    return data as T;
  }

  createAgent(input: Record<string, unknown> = {}): Promise<AgentView> {
    return this.call("POST", "/api/agents", { harness: { id: "fake" }, start: true, ...input });
  }

  /** The connectors given to agents made with `jobsAgent`, which cannot be asked for them in a chat. */
  private readonly jobsConnectors = new Map<string, Connector[]>();

  /**
   * Make an agent that only runs jobs in a workspace, which a test can still reach through its connectors, the way
   * its job runs do. Such an agent has no chat of its own to ask for them, so it is made as the workspace's agent,
   * asked once, then set to only run jobs and started again, as a run of one of its jobs starts it (unless `start`
   * is false). Make it before the workspace's own agent, beside which a second agent that chats is refused (owner,
   * 26 November 2026). `connectors` gives what it was told.
   */
  async jobsAgent(input: Record<string, unknown> = {}): Promise<AgentView> {
    const made = await this.createAgent({ ...input, start: true, jobsOnly: false });
    return this.onlyJobs(made.id, input.start !== false);
  }

  /**
   * Set an agent that chats to only run jobs, as `jobsAgent` does, after a test has checked what it needs to in
   * its chat: its connectors are asked once more first, and kept for `connectors`.
   */
  async onlyJobs(agentId: string, start = true): Promise<AgentView> {
    if ((await this.agent(agentId)).state !== "running") await this.call("POST", `/api/agents/${agentId}/start`);
    const session = await this.newSession(agentId);
    this.jobsConnectors.set(agentId, JSON.parse(await this.ask(agentId, session.id, "connectors")));
    await this.call("PATCH", `/api/agents/${agentId}`, { jobsOnly: true });
    await this.waitForAgent(agentId, (agent) => agent.state !== "running");
    if (start) await this.call("POST", `/api/agents/${agentId}/start`);
    return this.agent(agentId);
  }

  /** The secret an agent proves itself with, as its harness has it in CATERVAS_AGENT_SECRET. */
  async secretOf(agentId: string): Promise<string> {
    // Every agent is given the jobs connector, whose requests carry the secret.
    const jobs = (await this.connectors(agentId)).find((each) => each.name === "catervas-jobs")!;
    return jobs.headers.find((header) => header.name === "Authorization")!.value.replace(/^Bearer /, "");
  }

  /** The connectors an agent's harness was given: asked in a new conversation, or as told to one made with `jobsAgent`. */
  async connectors(agentId: string): Promise<Connector[]> {
    const known = this.jobsConnectors.get(agentId);
    if (known) return known;
    const session = await this.newSession(agentId);
    return JSON.parse(await this.ask(agentId, session.id, "connectors"));
  }

  agent(id: string): Promise<AgentView> {
    return this.call("GET", `/api/agents/${id}`);
  }

  newSession(agentId: string): Promise<SessionView> {
    return this.call("POST", `/api/agents/${agentId}/sessions`);
  }

  prompt(agentId: string, sessionId: string, text: string): Promise<void> {
    return this.call("POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text });
  }

  events(agentId: string, after = 0): Promise<StoredEvent[]> {
    return this.call("GET", `/api/agents/${agentId}/events?after=${after}&limit=1000`);
  }

  /** Wait until the agent's history satisfies a condition, then return the history. */
  async waitForEvents(
    agentId: string,
    done: (events: StoredEvent[]) => boolean,
    timeoutMs = 10_000,
  ): Promise<StoredEvent[]> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const events = await this.events(agentId);
      if (done(events)) return events;
      if (Date.now() > deadline) {
        throw new Error(`Timed out. Last events: ${JSON.stringify(events.slice(-5))}`);
      }
      await sleep(25);
    }
  }

  async waitForAgent(
    agentId: string,
    done: (agent: AgentView) => boolean,
    timeoutMs = 10_000,
  ): Promise<AgentView> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const agent = await this.agent(agentId);
      if (done(agent)) return agent;
      if (Date.now() > deadline) throw new Error(`Timed out. Agent: ${JSON.stringify(agent)}`);
      await sleep(25);
    }
  }

  /** Send one message and return what the agent said in reply. */
  /**
   * Send one conversation a message and give that conversation's reply. Only that conversation's events
   * count: since each card or task has a conversation of its own (2026-11-18), a teammate's report can end a
   * turn in another conversation of the same agent at the same moment, and its words must not be read as
   * this reply.
   */
  async ask(agentId: string, sessionId: string, text: string): Promise<string> {
    const before = (await this.events(agentId)).length;
    await this.prompt(agentId, sessionId, text);
    const own = (all: StoredEvent[]) => all.slice(before).filter((stored) => stored.sessionId === sessionId);
    const events = await this.waitForEvents(agentId, (all) => own(all).some((stored) => stored.event.type === "turn.end"));
    return reply(own(events));
  }

  async destroyAll(): Promise<void> {
    for (const agent of await this.call<AgentView[]>("GET", "/api/agents")) {
      await this.call("DELETE", `/api/agents/${agent.id}`);
    }
  }
}

/**
 * One request on a connection of its own, closed when the answer has come. Tests stop Catervas and start it again
 * on the same port, and fetch kept the connections to the stopped one for its next requests. On a busy computer
 * a request could go out on a connection the stopped Catervas had already cut, and failed with "fetch failed /
 * ECONNRESET" (job tests in full runs side by side, 21 to 23 November 2026).
 */
export function send(url: string, method: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers: body === undefined ? headers : { ...headers, "content-length": String(Buffer.byteLength(body)) }, agent: false }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end(body);
  });
}

export function reply(events: StoredEvent[]): string {
  return events
    .map((stored) => stored.event)
    // What a subagent said is not part of the reply (card kcard_e92066c12f).
    .filter((event) => event.type === "message.delta" && event.role === "assistant" && event.parent === undefined)
    .map((event) => (event.type === "message.delta" ? event.text : ""))
    .join("");
}

export function turnsEnded(events: StoredEvent[]): number {
  return events.filter((stored) => stored.event.type === "turn.end").length;
}

export async function boot(
  home: string,
  hostHome?: string,
  more: Partial<Parameters<typeof startDaemon>[0]> = {},
): Promise<Client> {
  return new Client(await startDaemon({ home, port: 0, hostHome, ...more }));
}

/** Make a backup from the dashboard and wait until it is finished, as a person does. */
export async function backUp(client: Client): Promise<BackupInfo> {
  await client.call("POST", "/api/backups");
  for (;;) {
    const state = await client.call<BackupState>("GET", "/api/backups/progress");
    if (state.phase === "done") return state.backup;
    if (state.phase !== "running") throw new Error(`The backup ended as ${JSON.stringify(state)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
