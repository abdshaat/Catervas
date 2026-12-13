import { DurableObject } from "cloudflare:workers";
import type { AgentObject } from "./agent-object.js";
import { BOX_KEY_ENV, CloudflareBox, type AgentBox, type BoxSize, type BoxStart } from "./agent-box.js";
import { saveBeforeSleep } from "./sleep-room.js";
import { AgentSaves, type AgentFilesProps, type SaveKind } from "./agent-files.js";
import { CloudflareDriver, memoryIsFull, type BoxStats } from "./cloudflare-driver.js";
import type { ProxyProps } from "./proxy.js";
import type { Verdict } from "../../daemon/src/sockets.js";

/*
 * A computer for each conversation (owner, 9 December 2026; design on the page "A computer for each conversation:
 * design"). Cloudflare gives one container to one Durable Object, so each conversation that has a container of its own
 * gets an object of this class, `CONVERSATION_BOXES.idFromName(conversationContainerId(agent, conversation))`. The
 * agent's own object keeps the chat record, the settings, the vault and the connections, and asks this object to
 * start, sleep and stop the conversation's container.
 *
 * This is the first part of that work (card 1): the object, its start, sleep and end, and its places in the counts
 * of containers awake. It is used only where the deployment binds `CONVERSATION_BOXES` and sets `CHAT_CONTAINERS` to
 * "on" (`chatContainersOn`). Everywhere else an agent runs exactly as before, in the container of its own object.
 */

/** What a deployment gives for containers of their own for each conversation. */
export interface ConversationBoxEnv {
  CONVERSATION_BOXES?: DurableObjectNamespace<ConversationBoxObject>;
  /** "on" to give every new conversation a container of its own. Left out, an agent's conversations share its container. */
  CHAT_CONTAINERS?: string;
  WORKSPACES?: DurableObjectNamespace<{ mayWake(id: string): Promise<Verdict>; containerSlept(id: string): Promise<void>; stopWaiting(id: string): Promise<void> } & Rpc.DurableObjectBranded>;
  AGENTS?: DurableObjectNamespace<AgentObject>;
  FILES: R2Bucket;
}

/** Whether this deployment gives each conversation a container of its own. */
export function chatContainersOn(env: { CONVERSATION_BOXES?: unknown; CHAT_CONTAINERS?: string }): boolean {
  return env.CONVERSATION_BOXES !== undefined && env.CHAT_CONTAINERS === "on";
}

const CHAT_PREFIX = "chat:";

/**
 * The id a conversation's container is counted by, in the counts of containers awake and in the name of its object.
 * An agent's own container is counted by the agent's id, which never starts with "chat:".
 */
export function conversationContainerId(agentId: string, sessionId: string): string {
  return `${CHAT_PREFIX}${agentId}:${sessionId}`;
}

/** The agent and the conversation a counted id names, or only the agent for an agent's own container. */
export function containerOwner(id: string): { agentId: string; sessionId: string | null } {
  if (!id.startsWith(CHAT_PREFIX)) return { agentId: id, sessionId: null };
  const rest = id.slice(CHAT_PREFIX.length);
  const at = rest.indexOf(":");
  return at < 0 ? { agentId: rest, sessionId: null } : { agentId: rest.slice(0, at), sessionId: rest.slice(at + 1) };
}

/** What the counts need of whatever holds a counted container: whether it runs, and to be told that a place freed. */
export interface ContainerHolder {
  containerAwake(): Promise<boolean>;
  placeFreed(): Promise<void>;
}

/**
 * The object that holds the counted container: the conversation's own object for a conversation's container, the
 * agent's object for an agent's own. Null where the deployment has no such objects.
 */
export function holderOf(env: { AGENTS?: DurableObjectNamespace<AgentObject>; CONVERSATION_BOXES?: DurableObjectNamespace<ConversationBoxObject> }, id: string): ContainerHolder | null {
  if (id.startsWith(CHAT_PREFIX)) {
    const boxes = env.CONVERSATION_BOXES;
    return boxes ? (boxes.get(boxes.idFromName(id)) as unknown as ContainerHolder) : null;
  }
  const agents = env.AGENTS;
  return agents ? (agents.get(agents.idFromName(id)) as unknown as ContainerHolder) : null;
}

/** One hand-over of the container's outgoing calls to code outside it, as data, so that another object can apply it. */
export interface OutboundRoute {
  host: string;
  /** "https" for a call to an address on the internet, "http" for Catervas's own addresses inside Cloudflare. */
  scheme: "http" | "https";
  /** The entrypoint that takes the calls, and what it is told of them. */
  to: { entry: "AgentProxy"; props: ProxyProps } | { entry: "AgentFiles"; props: AgentFilesProps };
}

type Exports = Record<string, ((options: { props: unknown }) => Fetcher) | undefined> | undefined;

/** Hand a container's outgoing calls out as the routes say. A route whose entrypoint the deployment lacks is left out. */
export async function applyOutbound(container: Container | undefined, exports: Exports, routes: OutboundRoute[]): Promise<void> {
  if (!container) return;
  for (const route of routes) {
    if (!exports?.[route.to.entry]) continue;
    // Called on `exports`, as the agent's object always called it, never taken out and called bare.
    const fetcher = exports[route.to.entry]!({ props: route.to.props });
    if (route.scheme === "https") await container.interceptOutboundHttps(route.host, fetcher);
    else await container.interceptOutboundHttp(route.host, fetcher);
  }
}

/** Everything a conversation's container needs to start, which the agent's object knows and gives. */
export interface ConversationStart {
  agentId: string;
  sessionId: string;
  /** The workspace whose counts the container takes a place in. */
  groupId: string | null;
  size: BoxSize;
  env: Record<string, string>;
  internet: boolean;
  /** The calls handed outside the container, as the agent's own container has them, but for its saves. */
  outbound: OutboundRoute[];
}

/** How a wake went: started from the conversation's saves or empty, or found already "running", with its runner. */
export type ConversationWake = { woke: true; from: "saves" | "empty" | "running"; ms: number } | { refused: { reason: string; full?: string } };

/** The pieces a deployment can change. The built-in ones use the object's own container. */
export interface ConversationBoxPieces {
  box: AgentBox | null;
  /** How long the container may take to answer after it starts. */
  bootMs: number;
  /** How long a save, or bringing the saves back, may take. */
  saveMs: number;
  /** How long the saves before a sleep may take together, a second try included: 7 minutes if left out. */
  sleepSavesMs?: number;
  /** How many saves of each kind are kept; older ones are deleted after each sleep. */
  keepSaves: number;
  /** How often the container is looked at while it runs: 30 seconds if left out. Each look also keeps it awake. */
  lookMs?: number;
  /** How long one call to the container may take in a look: 20 seconds if left out. */
  callMs?: number;
  /** How often the project folder is saved while it changes: 10 minutes if left out. */
  projectSaveMs?: number;
}

/**
 * What one look at a conversation's container found, which its object sends to the agent's object. The agent's
 * object decides from it, and from the conversation's record, whether the container sleeps or moves up a size.
 */
export interface ConversationLook {
  /** How the container stands, or null when it did not answer. */
  stats: BoxStats | null;
  /** Since when the container runs. */
  awakeSince: number | null;
  /** Since when the container has not answered, while it runs. */
  unansweredSince: number | null;
  /** Since when its programs hold nearly all its memory. */
  memoryFullSince: number | null;
  /** Whether a program inside ran out of memory since the last look, outside the commands' work group. */
  ranOutOfMemory: boolean;
  /** Whether the kernel stopped a command in the work group, for want of the memory commands may use, since the last look. */
  commandOutOfMemory?: boolean;
  /** Why the timed save of the project failed, when it did. */
  saveProblem?: string;
}

/** Wait for some work, but no longer than `ms`: a container that stopped answering must not hold the object for good. */
function limited<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The conversation's container did not ${what} within ${Math.round(ms / 1000)} s.`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const KEY = {
  owner: "box.owner",
  boxKey: "box.key",
  /** Set while the object itself stops the container, so that its end is not taken for a fault. */
  stopping: "box.stopping",
  awakeSince: "box.awake-since",
  /** The clocks of the looks (`ConversationLook`), and the container's own count of programs that ran out of memory. */
  unanswered: "box.unanswered",
  memoryFull: "box.memory-full",
  oomSeen: "box.oom-seen",
  workOomSeen: "box.work-oom-seen",
  projectSaved: "box.project-saved",
} as const;

interface Owner {
  agentId: string;
  sessionId: string;
  groupId: string | null;
}

/**
 * The container of one conversation. It takes a place in the counts before it starts, starts from the conversation's
 * own saves, gives the place back when it sleeps, stops or ends, and tells the agent's object when it ended by itself.
 * It answers HTTP for the agent's object: `/box/<path>` reaches the program that holds the container, and
 * `/runner?port=` and `/terminal?…` open WebSockets, so that `RemoteBox` gives the agent's object the same box it has
 * today.
 */
export class ConversationBoxObject extends DurableObject<ConversationBoxEnv> {
  private readonly made: ConversationBoxPieces;
  private readonly box: AgentBox | null;
  /** One change of the container at a time: two wakes at once would give it two keys, and it would refuse the first. */
  private queue: Promise<unknown> = Promise.resolve();

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  constructor(ctx: DurableObjectState, env: ConversationBoxEnv) {
    super(ctx, env);
    this.made = this.pieces();
    this.box = this.made.box;
    this.box?.useKey(this.ctx.storage.kv.get<string>(KEY.boxKey) ?? null);
    // An object started again after its container stopped unseen, as during a release, gives its place back.
    if (this.box && !this.box.running && this.owner() && this.ctx.storage.kv.get<number>(KEY.awakeSince)) ctx.waitUntil(this.gone(false));
    else if (this.box?.running) this.watch();
  }

  protected pieces(): ConversationBoxPieces {
    const container = this.ctx.container;
    return { box: container ? new CloudflareBox(container) : null, bootMs: 90_000, saveMs: 180_000, keepSaves: 3 };
  }

  private get lookMs(): number {
    return this.made.lookMs ?? 30_000;
  }

  /** Whether the container runs now, asked by the counts when they are full. */
  async containerAwake(): Promise<boolean> {
    return this.box?.running === true;
  }

  /** A place freed in a count that refused this conversation's container: the agent's object decides whether to try again. */
  async placeFreed(): Promise<void> {
    const owner = this.owner();
    const agents = this.env.AGENTS;
    if (owner && agents) await agents.get(agents.idFromName(owner.agentId)).conversationPlaceFreed(owner.sessionId);
  }

  /**
   * Take a place in the counts and start the container, from the conversation's own saves when it has some. A refusal
   * for a cap is given back as `refused`, and the container stays asleep. With `wait`, something waits for this
   * container, such as a message or a job's step, so a refusal for a full cap keeps it on the list of the count that
   * refused it, and that count tells it when a place frees (`placeFreed`). Without, it leaves the list at once.
   */
  async wake(given: ConversationStart, options: { wait?: boolean } = {}): Promise<ConversationWake> {
    return this.serial(() => this.wakeNow(given, options.wait === true));
  }

  private async wakeNow(given: ConversationStart, wait: boolean): Promise<ConversationWake> {
    if (!this.box) throw new Error("This deployment gives conversations no containers.");
    const owner: Owner = { agentId: given.agentId, sessionId: given.sessionId, groupId: given.groupId };
    this.ctx.storage.kv.put(KEY.owner, owner);
    if (this.box.running) {
      // A container woken before its object looked at it is looked at from now on.
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + this.lookMs);
      return { woke: true, from: "running", ms: 0 };
    }
    const id = conversationContainerId(given.agentId, given.sessionId);
    const counts = this.counts(owner);
    const verdict = counts ? await counts.mayWake(id) : { allowed: true as const };
    if (!verdict.allowed) {
      // Nothing waits for this container, as for a terminal, so it leaves the lists the refusal put it on. Kept there,
      // it was told of every freed place and never took one.
      if (verdict.full && !wait) await counts?.stopWaiting(id).catch(() => undefined);
      return { refused: { reason: verdict.reason, ...(verdict.full && { full: verdict.full }) } };
    }
    const started = Date.now();
    try {
      const boxKey = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
      this.ctx.storage.kv.put(KEY.boxKey, boxKey);
      this.ctx.storage.kv.put(KEY.stopping, false);
      this.box.useKey(boxKey);
      const start: BoxStart = {
        size: given.size,
        env: { ...given.env, CATERVAS_AGENT: given.agentId, CATERVAS_CONVERSATION: given.sessionId, [BOX_KEY_ENV]: boxKey },
        // Cloudflare refuses a label name longer than 16 bytes ("Label names cannot exceed 16 bytes", test copy,
        // 10 December 2026), so the conversation's label is "catervas-chat".
        labels: { "catervas-agent": given.agentId, "catervas-chat": given.sessionId },
        internet: given.internet,
      };
      await this.box.start(start);
      const saves: OutboundRoute = { host: "files.internal", scheme: "http", to: { entry: "AgentFiles", props: { agentId: given.agentId, sessionId: given.sessionId } } };
      await applyOutbound(this.ctx.container, this.exports(), [saves, ...given.outbound.filter((route) => route.host !== "files.internal")]);
      await new CloudflareDriver(this.box, this.made.bootMs).boot({ size: given.size, env: {}, labels: {} });
      const restored = await new AgentSaves(this.env.FILES, given.agentId, given.sessionId).toRestore();
      if (restored.length > 0) await limited(this.post("/restore", { names: restored }), this.made.saveMs, "bring its saves back");
      this.ctx.storage.kv.put(KEY.awakeSince, Date.now());
      // A new container counts its programs that ran out of memory from nought, and its clocks start again.
      this.ctx.storage.kv.put(KEY.oomSeen, 0);
      this.ctx.storage.kv.put(KEY.workOomSeen, 0);
      this.ctx.storage.kv.delete(KEY.unanswered);
      this.ctx.storage.kv.delete(KEY.memoryFull);
      this.ctx.storage.kv.put(KEY.projectSaved, Date.now());
      await this.ctx.storage.setAlarm(Date.now() + this.lookMs);
      this.watch();
      return { woke: true, from: restored.length > 0 ? "saves" : "empty", ms: Date.now() - started };
    } catch (error) {
      this.ctx.storage.kv.put(KEY.stopping, true);
      await this.box.destroy().catch(() => undefined);
      await counts?.containerSlept(id).catch(() => undefined);
      this.ctx.storage.kv.delete(KEY.awakeSince);
      throw error;
    }
  }

  /**
   * Save the home folder and the whole project into the conversation's own saves, then stop the container and give
   * its place back. When a save fails, the container keeps running and `slept` is false, so that nothing is lost.
   */
  async sleep(saveMs?: number): Promise<{ slept: boolean; problem?: string }> {
    return this.serial(() => this.sleepNow(saveMs));
  }

  private async sleepNow(saveMs?: number): Promise<{ slept: boolean; problem?: string }> {
    if (!this.box?.running) {
      await this.gone(false);
      return { slept: true };
    }
    // As the agent's own container does: the commands pause, both folders are saved, tried once more after the
    // commands end, and the container stops even if a save failed (card kcard_20487e4db8).
    const problem = await saveBeforeSleep({
      call: (path, ms) => limited(this.post(path), ms, path.startsWith("/work") ? "pause or end its commands" : "save"),
      save: (kind, ms) => limited(this.post(`/save?kind=${kind}`), ms, "save"),
      deadline: Date.now() + (saveMs !== undefined ? saveMs * 2 : (this.made.sleepSavesMs ?? 420_000)),
      eachMs: saveMs ?? this.made.saveMs,
      callMs: 20_000,
    });
    await this.stopNow();
    const owner = this.owner();
    if (owner) await new AgentSaves(this.env.FILES, owner.agentId, owner.sessionId).prune(this.made.keepSaves).catch(() => undefined);
    return problem === null ? { slept: true } : { slept: true, problem };
  }

  /** Stop the container at once, without saving, and give its place back. */
  async stop(): Promise<void> {
    return this.serial(() => this.stopNow());
  }

  private async stopNow(): Promise<void> {
    this.ctx.storage.kv.put(KEY.stopping, true);
    await this.box?.destroy();
    await this.gone(false);
  }

  /** Stop the container and forget the conversation's saves, as when the conversation or its agent is deleted. */
  async forget(): Promise<void> {
    return this.serial(() => this.forgetNow());
  }

  private async forgetNow(): Promise<void> {
    const owner = this.owner();
    await this.stopNow();
    if (owner) await new AgentSaves(this.env.FILES, owner.agentId, owner.sessionId).forget();
    this.ctx.storage.kv.delete(KEY.owner);
    this.ctx.storage.kv.delete(KEY.boxKey);
  }

  /** A snapshot of the whole disk, where the container can take one. */
  async snapshot(name: string): Promise<{ id: string } | null> {
    return this.box?.running ? this.box.snapshot(name) : null;
  }

  /** Send a signal to the program that holds the container. */
  async signal(signal: number): Promise<void> {
    this.box?.signal(signal);
  }

  /** How long the container has been awake, or null while it sleeps. */
  async awakeFor(): Promise<number | null> {
    const since = this.ctx.storage.kv.get<number>(KEY.awakeSince);
    return this.box?.running && since ? Date.now() - since : null;
  }

  /**
   * Every look while the container runs (`lookMs`): how it stands, which also keeps it awake, its clocks, and the
   * project folder saved on a timer while it changes. What the look found goes to the agent's object, which is not
   * waited for: it may ask this object to sleep, which waits for this look in the queue.
   */
  override async alarm(): Promise<void> {
    try {
      await this.serial(() => this.look());
    } catch {
      // Looked at again shortly, while the container runs.
      if (this.box?.running && this.owner()) await this.ctx.storage.setAlarm(Date.now() + this.lookMs);
    }
  }

  private async look(): Promise<void> {
    const owner = this.owner();
    if (!this.box?.running || !owner) return;
    const kv = this.ctx.storage.kv;
    const now = Date.now();
    const callMs = this.made.callMs ?? 20_000;
    let stats: BoxStats | null = null;
    try {
      stats = (await limited(this.get("/stats"), callMs, "say how it stands")) as BoxStats;
      kv.delete(KEY.unanswered);
    } catch {
      kv.put(KEY.unanswered, kv.get<number>(KEY.unanswered) ?? now);
    }
    let ranOutOfMemory = false;
    let commandOutOfMemory = false;
    let saveProblem: string | undefined;
    if (stats) {
      const workSeen = kv.get<number>(KEY.workOomSeen) ?? 0;
      commandOutOfMemory = (stats.workOomKills ?? 0) > workSeen;
      kv.put(KEY.workOomSeen, stats.workOomKills ?? 0);
      const seen = kv.get<number>(KEY.oomSeen) ?? 0;
      ranOutOfMemory = stats.oomKills > seen;
      kv.put(KEY.oomSeen, stats.oomKills);
      if (memoryIsFull(stats)) kv.put(KEY.memoryFull, kv.get<number>(KEY.memoryFull) ?? now);
      else kv.delete(KEY.memoryFull);
      if (now - (kv.get<number>(KEY.projectSaved) ?? now) >= (this.made.projectSaveMs ?? 600_000)) {
        try {
          const saved = (await limited(this.post("/save?kind=project-light&ifChanged=1"), this.made.saveMs, "save")) as { skipped?: boolean };
          if (!saved.skipped) await new AgentSaves(this.env.FILES, owner.agentId, owner.sessionId).prune(this.made.keepSaves).catch(() => undefined);
        } catch (error) {
          saveProblem = (error as Error).message;
        }
        kv.put(KEY.projectSaved, Date.now());
      }
    }
    await this.ctx.storage.setAlarm(now + this.lookMs);
    const facts: ConversationLook = {
      stats,
      awakeSince: kv.get<number>(KEY.awakeSince) ?? null,
      unansweredSince: kv.get<number>(KEY.unanswered) ?? null,
      memoryFullSince: kv.get<number>(KEY.memoryFull) ?? null,
      ranOutOfMemory,
      commandOutOfMemory,
      ...(saveProblem !== undefined && { saveProblem }),
    };
    const agents = this.env.AGENTS;
    if (agents) this.ctx.waitUntil(agents.get(agents.idFromName(owner.agentId)).conversationLooked(owner.sessionId, facts).catch(() => undefined));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!this.box?.running) return Response.json({ error: "The conversation's container is not running." }, { status: 409 });
    try {
      if (url.pathname.startsWith("/box/")) {
        const path = `/${url.pathname.slice("/box/".length)}${url.search}`;
        const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
        return await this.box.call(path, { method: request.method, headers: request.headers, ...(body !== undefined && { body }) });
      }
      if (url.pathname === "/runner") {
        const socket = await this.box.openRunner(Number(url.searchParams.get("port")));
        return new Response(null, { status: 101, webSocket: socket });
      }
      if (url.pathname === "/terminal") {
        const program = url.searchParams.get("program") === "claude" ? "claude" : undefined;
        const socket = await this.box.openTerminal(Number(url.searchParams.get("cols") ?? 80), Number(url.searchParams.get("rows") ?? 24), program);
        return new Response(null, { status: 101, webSocket: socket });
      }
    } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: 502 });
    }
    return Response.json({ error: "There is nothing at this address." }, { status: 404 });
  }

  /** Watch for the container's end. One the object did not ask for gives the place back and tells the agent's object. */
  private watch(): void {
    const box = this.box;
    if (!box) return;
    this.ctx.waitUntil(
      box
        .ended()
        .then(async ({ exitCode, error }) => {
          if (box.running) return;
          const stopping = this.ctx.storage.kv.get<boolean>(KEY.stopping) === true;
          await this.gone(!stopping, exitCode, error);
        })
        .catch(() => undefined),
    );
  }

  /** The container no longer runs: give back its place, and tell the agent's object when it ended unasked. */
  private async gone(unasked: boolean, exitCode: number | null = null, error: string | null = null): Promise<void> {
    const owner = this.owner();
    const was = this.ctx.storage.kv.get<number>(KEY.awakeSince);
    this.ctx.storage.kv.delete(KEY.awakeSince);
    // Nothing runs to look at.
    await this.ctx.storage.deleteAlarm();
    if (!owner) return;
    await this.counts(owner)
      ?.containerSlept(conversationContainerId(owner.agentId, owner.sessionId))
      .catch(() => undefined);
    const agents = this.env.AGENTS;
    if (unasked && was && agents) {
      await agents
        .get(agents.idFromName(owner.agentId))
        .conversationBoxEnded(owner.sessionId, { exitCode, error })
        .catch(() => undefined);
    }
  }

  private counts(owner: Owner) {
    const workspaces = this.env.WORKSPACES;
    return workspaces && owner.groupId ? workspaces.get(workspaces.idFromName(owner.groupId)) : null;
  }

  private owner(): Owner | null {
    return this.ctx.storage.kv.get<Owner>(KEY.owner) ?? null;
  }

  private exports(): Exports {
    return (this.ctx as unknown as { exports?: Exports }).exports;
  }

  private async get(path: string): Promise<unknown> {
    const answer = await this.box!.call(path);
    const read = (await answer.json().catch(() => ({}))) as { error?: string };
    if (!answer.ok) throw new Error(read.error ?? `The container answered ${answer.status}.`);
    return read;
  }

  private async post(path: string, body?: unknown): Promise<unknown> {
    const answer = await this.box!.call(path, body === undefined ? { method: "POST" } : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    const read = (await answer.json().catch(() => ({}))) as { error?: string };
    if (!answer.ok) throw new Error(read.error ?? `The container answered ${answer.status}.`);
    return read;
  }
}

/**
 * A conversation's container as the agent's object sees it: the same `AgentBox` as its own container, reached through
 * the conversation's object. `running` is what the conversation's object last said; `refresh` asks it again.
 */
export class RemoteBox implements AgentBox {
  private awake = false;

  constructor(
    private readonly stub: DurableObjectStub<ConversationBoxObject>,
    private readonly start_: () => Promise<ConversationWake>,
  ) {}

  get running(): boolean {
    return this.awake;
  }

  async refresh(): Promise<boolean> {
    this.awake = await this.stub.containerAwake();
    return this.awake;
  }

  /** Starting goes through the conversation's object, which takes the place in the counts and gives the start settings. */
  async start(_options: BoxStart): Promise<void> {
    const woke = await this.start_();
    if ("refused" in woke) throw new Error(woke.refused.reason);
    this.awake = true;
  }

  async call(path: string, init?: RequestInit): Promise<Response> {
    return this.stub.fetch(`http://conversation/box${path.startsWith("/") ? path : `/${path}`}`, init);
  }

  async openRunner(port: number): Promise<WebSocket> {
    const answer = await this.stub.fetch(`http://conversation/runner?port=${port}`, { headers: { Upgrade: "websocket" } });
    if (!answer.webSocket) throw new Error(`The conversation's runner did not take a WebSocket (it answered ${answer.status}).`);
    return answer.webSocket;
  }

  async openTerminal(cols: number, rows: number, program?: "claude"): Promise<WebSocket> {
    const answer = await this.stub.fetch(`http://conversation/terminal?cols=${cols}&rows=${rows}${program ? `&program=${program}` : ""}`, { headers: { Upgrade: "websocket" } });
    if (!answer.webSocket) throw new Error(`The conversation's container did not open a terminal (it answered ${answer.status}).`);
    return answer.webSocket;
  }

  async destroy(): Promise<void> {
    await this.stub.stop();
    this.awake = false;
  }

  signal(signal: number): void {
    void this.stub.signal(signal);
  }

  /** The conversation's object watches the end itself and tells the agent's object, so this waits for nothing. */
  ended(): Promise<{ exitCode: number | null; error: string | null }> {
    return new Promise(() => undefined);
  }

  snapshot(name: string): Promise<{ id: string } | null> {
    return this.stub.snapshot(name);
  }

  /** The conversation's object keeps the key itself. */
  useKey(_key: string | null): void {}
}
