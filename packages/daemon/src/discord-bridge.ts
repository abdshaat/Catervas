import { createHash } from "node:crypto";
import { catervasOpening, questionsInWords, readAttachmentNote, withoutWorkspaceNote, type PermissionOption, type StoredEvent } from "@catervas/core";
import { askedText } from "./asked-text.js";
import { givenFile, givenInstead, takeIncoming, type GivenEvent, type IncomingFile, type OutgoingFile } from "./bridge-files.js";
import { reachAgainAfter, updateLast } from "./bridge-retry.js";
import { deliver, deliveryNote, WaitingMessages, type Delivery } from "./bridge-steer.js";
import { OPEN_CATERVAS } from "./relay.js";
import { MESSAGE_LIMIT, channelName, oneLine, quoteMessage, shorten, splitMessage } from "./discord-format.js";
import { CatervasError } from "./errors.js";
import type { AgentManager, AgentView } from "./manager.js";
import { askedInput, type PendingPermission } from "./manager-shared.js";
import type { Store } from "./store.js";
import type { Secrets } from "./vault.js";

/** One message as Catervas wants it shown in Discord. */
export interface Outgoing {
  content: string;
  buttons?: { id: string; label: string; tone: "allow" | "reject" }[];
}

/** A Discord server the bot is in. In the one Catervas works in, only its owner is obeyed, once the person confirmed them. */
export interface DiscordServer {
  id: string;
  name: string;
  ownerId: string;
}

/** What Discord tells Catervas about. Each returns the text to answer with, if any. */
export interface SurfaceHandlers {
  /** The servers the bot is in have changed: it was invited somewhere, removed, or a server changed owner or name. */
  servers(servers: DiscordServer[]): void;
  /**
   * A message typed in a channel or a thread, with the files attached to it. `tagged` is true when it mentions the
   * bot, whose mention is already taken out of `text`.
   */
  message(input: {
    channelId: string;
    messageId: string;
    authorId: string;
    text: string;
    tagged: boolean;
    files: IncomingFile[];
  }): Promise<string | null>;
  button(input: { channelId: string; authorId: string; buttonId: string }): Promise<string | null>;
  command(input: { channelId: string; authorId: string; name: string }): Promise<string>;
}

/**
 * Everything Catervas needs from Discord, and nothing more. The real one talks to
 * Discord; tests use a stand-in.
 */
export interface Surface {
  /** Sign the bot in. Fails with a reason fit to show when Discord refuses. */
  start(): Promise<{ botName: string; inviteUrl: string; servers: DiscordServer[] }>;
  stop(): Promise<void>;
  /**
   * Work in this server and ignore every other one, or in none. Messages,
   * buttons and commands from other servers are never passed on.
   */
  choose(serverId: string | null): Promise<void>;
  /** The name of the Discord account that owns a server the bot is in, or null when Discord does not say it. */
  ownerName(serverId: string): Promise<string | null>;
  /** Make sure a channel exists, creating it if needed, and return its id. `topic` says what the channel is for. */
  ensureChannel(name: string, existingId: string | null, topic: string): Promise<string>;
  /**
   * Open a thread from a message in a channel and return the thread's id. Messages, edits and files then go to the
   * thread's id as to a channel's. Fails with a sentence fit to show when Discord refuses.
   */
  startThread(channelId: string, messageId: string, name: string): Promise<string>;
  renameChannel(channelId: string, name: string): Promise<void>;
  /** Post a message and return its id. */
  send(channelId: string, message: Outgoing): Promise<string>;
  edit(channelId: string, messageId: string, message: Outgoing): Promise<void>;
  /** Post a file with its note as the text. Null once posted, or a sentence saying why it cannot be. */
  upload(channelId: string, file: OutgoingFile): Promise<string | null>;
}

export type SurfaceFactory = (token: string, handlers: SurfaceHandlers) => Surface;

export interface DiscordStatus {
  /**
   * "waiting" means the bot is signed in but has not been invited to a server yet. "confirming" means it is in a
   * server, and obeys nobody until the person confirms in the dashboard that the server's owner is them.
   */
  state: "off" | "connecting" | "waiting" | "confirming" | "on";
  botName: string | null;
  serverName: string | null;
  /** The Discord account that owns the server: the one Catervas obeys, or while "confirming", the one it asks about. */
  ownerId: string | null;
  /** The name of that account, or null while Discord has not said it. */
  ownerName: string | null;
  /** The link that invites the bot into a server. */
  inviteUrl: string | null;
  /** The last thing that went wrong, in words fit to show. */
  problem: string | null;
}

/** The commands the bot offers in Discord. */
export const COMMANDS: { name: string; description: string }[] = [
  { name: "agents", description: "List your agents and what each is doing" },
  { name: "status", description: "Show what this channel's agent is doing" },
  { name: "start", description: "Start this channel's agent" },
  { name: "stop", description: "Stop this channel's agent" },
  { name: "restart", description: "Restart this channel's agent" },
  { name: "new", description: "Begin a new conversation with this channel's agent" },
  { name: "cancel", description: "Stop the reply this channel's agent or thread's chat is writing" },
];

const TOKEN_KEY = "discord/token";
/** The server Catervas works in. It is the first one the bot was in, and it is kept until the owner disconnects. */
const SERVER_KEY = "discord/server";
/**
 * The Discord account that the person confirmed as the server's owner, or NOBODY while the question waits. It sits
 * under the server's key, so that it is forgotten together with the server.
 */
const OWNER_KEY = "discord/server/owner";
const NOBODY = "nobody";
/** How often a reply that is still being written is updated in Discord. */
const EDIT_INTERVAL_MS = 1500;
/** How long a line about a tool call waits, in case a question about the same call follows. */
const TOOL_LINE_DELAY_MS = 700;
/** An approval that is answered by itself within this time is never shown. */
const APPROVAL_DELAY_MS = 400;

/** One Discord message that is being written. */
interface Draft {
  messageId: string | null;
  text: string;
  /** What Discord currently shows for it. */
  shown: string;
  /** An update of it waits for its turn, and will show everything written until then. */
  waits: boolean;
  /** How many full messages of `text` are there already, when an update failed after them. They are not sent again. */
  done: number;
}

/**
 * What Catervas keeps about one place in Discord while Discord is connected. There are three kinds:
 * - "agent": the channel of an agent in no workspace. It follows the conversation written in last.
 * - "workspace": the channel of a workspace (owner, 2 December 2026). A message that tags the bot starts a new chat
 *   in a thread of its own. The channel itself follows no conversation; it shows questions that belong to no thread.
 * - "thread": one chat started in a workspace's channel. It follows only its own conversation.
 */
interface Channel {
  kind: "agent" | "workspace" | "thread";
  /** The agent it talks to: for a workspace's channel, the workspace's agent, or null while it has none. */
  agentId: string | null;
  /** The workspace, for a workspace's channel. */
  groupId: string | null;
  /** The agent's name, or for a workspace's channel the workspace's name. */
  name: string;
  channelId: string;
  /** The conversation this place is following. */
  sessionId: string | null;
  draft: Draft;
  /** Ends the new tries of an update for good, once Catervas leaves the channel. */
  left: AbortController;
  timer: NodeJS.Timeout | null;
  /** Writes to the channel happen one after another, in the order they were asked for. */
  queue: Promise<void>;
  /**
   * Tool calls in progress: the latest name of each, whether the channel has
   * already been told about it, and a line that is waiting to be written.
   */
  tools: Map<string, { name: string; written: boolean; timer: NodeJS.Timeout | null }>;
  approvals: Map<string, { messageId: string; agentName: string; tool: string; options: PermissionOption[] }>;
  approvalTimers: Map<string, NodeJS.Timeout>;
  /** Messages typed in Discord, which must not be shown there a second time. */
  typedHere: string[];
  /** Messages from Discord are handled one at a time, in the order they came. */
  inbox: Promise<unknown>;
  /** Messages typed while the agent worked, which its program could not take then: they go when the reply ends. */
  waiting: WaitingMessages;
}

/** What is said back in answer to Discord must fit in one message too. */
function fitReply<T extends string | null>(text: T): T {
  return (text === null ? text : shorten(text, "… (shortened; see the dashboard for the rest)")) as T;
}

const OFF: DiscordStatus = { state: "off", botName: null, serverName: null, ownerId: null, ownerName: null, inviteUrl: null, problem: null };

const emptyDraft = (): Draft => ({ messageId: null, text: "", shown: "", waits: false, done: 0 });

function newChannel(kind: Channel["kind"], fields: { agentId: string | null; groupId: string | null; name: string; channelId: string; sessionId: string | null }): Channel {
  return {
    kind,
    ...fields,
    draft: emptyDraft(),
    left: new AbortController(),
    timer: null,
    queue: Promise.resolve(),
    tools: new Map(),
    approvals: new Map(),
    approvalTimers: new Map(),
    typedHere: [],
    inbox: Promise.resolve(),
    waiting: new WaitingMessages(),
  };
}

/** The words that tell the person how to start a chat in a workspace's channel. */
function howToStart(botName: string): string {
  return `To start a new chat, write a message here that tags @${botName}. Each chat gets a thread of its own, and you go on in that thread.`;
}

/** A thread's name: the start of the message that began the chat. */
function threadName(text: string): string {
  const words = oneLine(text, 90).trim();
  return words === "" ? "New chat" : words;
}

/** A button's id. It can be worked out again after a restart, so old buttons keep working. */
function buttonId(agentId: string, permissionId: string, index: number): string {
  const digest = createHash("sha256").update(`${agentId}\n${permissionId}`).digest("hex");
  return `catervas:${digest.slice(0, 24)}:${index}`;
}

const STATE_WORDS: Record<AgentView["state"], string> = {
  provisioning: "being set up",
  stopped: "stopped",
  starting: "starting",
  running: "running",
  stopping: "stopping",
  error: "stopped by an error",
};

function describe(agent: AgentView): string {
  if (agent.state !== "running") return STATE_WORDS[agent.state];
  if (agent.activity === "awaiting-approval") return "waiting for your approval";
  if (agent.activity === "busy") return agent.waitingForResult ? "working: waiting for a result" : "working";
  return "running, with nothing to do";
}

/**
 * Carries conversations between Discord and agents. Each workspace gets a channel in the owner's Discord server,
 * where a message that tags the bot starts a chat with the workspace's agent in a thread of its own. An agent in no
 * workspace gets a channel of its own. What is typed goes to the agent, and what the agent says, does and asks comes
 * back.
 */
export class DiscordLink {
  private surface: Surface | null = null;
  /** The server Catervas works in, whose owner is confirmed. */
  private server: DiscordServer | null = null;
  /** The server whose owner the person must confirm first. Nothing is read or written there meanwhile. */
  private asked: DiscordServer | null = null;
  private current: DiscordStatus = { ...OFF };
  /** Every place Catervas talks in, by its Discord id: agents' channels, workspaces' channels and chats' threads. */
  private readonly channels = new Map<string, Channel>();
  /** Setting up one agent's channel never overlaps with setting it up again. */
  private readonly syncing = new Map<string, Promise<void>>();
  /** Channels are made one at a time across all agents, so that the shared group is made only once. */
  private channelWork: Promise<unknown> = Promise.resolve();
  /** The agents of workspaces whose place in Discord is set up since Discord was last connected. */
  private readonly settled = new Set<string>();

  constructor(
    private readonly manager: AgentManager,
    private readonly store: Store,
    private readonly vault: Secrets,
    private readonly factory: SurfaceFactory,
  ) {
    manager.on("event", (agentId, stored) => this.onEvent(agentId, stored));
    manager.on("agent", (agent) => {
      if (this.server) void this.sync(agent);
    });
    manager.on("removed", (agentId) => this.forget(agentId));
  }

  status(): DiscordStatus {
    return { ...this.current };
  }

  /** Reconnect with the bot that was connected before the daemon stopped, if there was one. */
  boot(attempt = 0): void {
    const token = this.vault.get(TOKEN_KEY);
    if (token === undefined) return;
    this.open(token).catch((error: Error & { status?: number }) => {
      if (error.status === 400) {
        this.current = { ...this.current, state: "off", problem: error.message };
        return;
      }
      // Catervas can start before the computer has a network. Once connected, the bot connects again by itself.
      const tried = this.surface;
      if (tried === null) return;
      this.current = { ...this.current, state: "connecting", problem: `${error.message.replace(/\.$/, "")}. Catervas tries again by itself.` };
      setTimeout(() => {
        if (this.surface === tried) this.boot(attempt + 1);
      }, reachAgainAfter(attempt)).unref();
    });
  }

  /** Connect the owner's bot. The token is kept only once Discord has accepted it. */
  async connect(token: string): Promise<DiscordStatus> {
    await this.close();
    // A different bot is a fresh start: the server the old one was in is forgotten.
    if (this.vault.get(TOKEN_KEY) !== token.trim()) this.vault.removePrefix(SERVER_KEY);
    try {
      await this.open(token.trim());
    } catch (error) {
      await this.close();
      throw new CatervasError(400, (error as Error).message);
    }
    this.vault.set(TOKEN_KEY, token.trim());
    return this.status();
  }

  async disconnect(): Promise<DiscordStatus> {
    await this.close();
    this.vault.removePrefix(TOKEN_KEY);
    this.vault.removePrefix(SERVER_KEY);
    return this.status();
  }

  /**
   * The person confirmed in the dashboard that this Discord account is theirs, so the bot obeys it from now on. The
   * account is named, because the server can change hands while the person reads the question.
   */
  confirmOwner(ownerId: string): DiscordStatus {
    const server = this.asked;
    if (!server) throw new CatervasError(409, "There is no Discord server to confirm now.");
    if (server.ownerId !== ownerId) {
      throw new CatervasError(409, "The server has another owner now. Check the name again before you confirm it.");
    }
    this.vault.set(OWNER_KEY, ownerId);
    this.enter(server);
    return this.status();
  }

  /** Stop talking to Discord. The bot stays remembered. */
  async close(): Promise<void> {
    const surface = this.surface;
    this.surface = null;
    this.leave();
    this.current = { ...OFF };
    await surface?.stop().catch(() => undefined);
  }

  private async open(token: string): Promise<void> {
    this.current = { ...this.current, state: "connecting", problem: null };
    const handlers: SurfaceHandlers = {
      servers: (servers) => {
        if (this.surface === surface) this.enter(this.chooseServer(servers));
      },
      message: async (input) => fitReply(await this.onMessage(input)),
      button: async (input) => fitReply(await this.onButton(input)),
      command: async (input) => fitReply(await this.onCommand(input)),
    };
    const surface = this.factory(token, handlers);
    this.surface = surface;
    const started = await surface.start();
    if (this.surface !== surface) return;
    this.current = { ...OFF, state: "waiting", botName: started.botName, inviteUrl: started.inviteUrl };
    this.enter(this.chooseServer(started.servers));
  }

  /**
   * The one server Catervas works in. The first server the bot is in is remembered
   * and kept; a server the bot is invited to later, or that comes first after a
   * restart, is ignored, because a stranger could invite the bot to their own
   * server and become the person Catervas obeys. The choice is forgotten only when
   * the owner disconnects the bot in the dashboard.
   */
  private chooseServer(servers: DiscordServer[]): DiscordServer | null {
    const remembered = this.vault.get(SERVER_KEY);
    if (remembered !== undefined) return servers.find((each) => each.id === remembered) ?? null;
    const first = servers[0];
    if (!first) return null;
    this.vault.set(SERVER_KEY, first.id);
    this.vault.set(OWNER_KEY, NOBODY);
    return first;
  }

  /**
   * Whether the person confirmed the account that owns the server now. A connection from before Catervas asked has a
   * server and no answer: it goes on without a question, and the owner seen first is kept as the confirmed one.
   */
  private confirmed(server: DiscordServer): boolean {
    const owner = this.vault.get(OWNER_KEY);
    if (owner === undefined) this.vault.set(OWNER_KEY, server.ownerId);
    return owner === undefined || owner === server.ownerId;
  }

  /**
   * Stop work in the server and ask the person about its owner. The bot can be in a server of someone else, and a
   * server can change hands: whoever owns it could command the agents, and could read their channels.
   */
  private ask(server: DiscordServer): void {
    const same = this.asked?.id === server.id && this.asked.ownerId === server.ownerId;
    if (!same) {
      this.leave();
      this.current = { ...this.current, state: "confirming", ownerId: server.ownerId, ownerName: null, problem: null };
      void this.surface?.choose(null).catch(() => undefined);
      this.nameOwner(server);
    }
    this.asked = server;
    this.current = { ...this.current, serverName: server.name };
  }

  /** Learn the name of the server's owner, for the dashboard. */
  private nameOwner(server: DiscordServer): void {
    const surface = this.surface;
    surface
      ?.ownerName(server.id)
      .then((name) => {
        if (this.surface === surface && this.current.ownerId === server.ownerId) this.current = { ...this.current, ownerName: name };
      })
      .catch(() => undefined);
  }

  /** Begin, or stop, working in a server. */
  private enter(server: DiscordServer | null): void {
    if (server && !this.confirmed(server)) return this.ask(server);
    if (server && this.server && server.id === this.server.id) {
      // The same server and the same owner. Its name may be new.
      this.server = server;
      this.current = { ...this.current, serverName: server.name };
      return;
    }
    if (!server && !this.server && !this.asked) return;
    const surface = this.surface;
    this.leave();
    this.server = server;
    this.current = {
      ...this.current,
      state: server ? "on" : "waiting",
      serverName: server?.name ?? null,
      ownerId: server?.ownerId ?? null,
      ownerName: null,
      problem: null,
    };
    if (!surface) return;
    if (server) this.nameOwner(server);
    surface
      .choose(server?.id ?? null)
      .then(() => {
        if (this.surface !== surface || this.server?.id !== server?.id) return;
        for (const agent of this.manager.list()) void this.sync(agent);
      })
      .catch((error: Error) => this.problem(`Discord could not be set up: ${error.message}`));
  }

  private leave(): void {
    for (const channel of this.channels.values()) this.stopTimers(channel);
    this.channels.clear();
    this.settled.clear();
    this.server = null;
    this.asked = null;
  }

  private stopTimers(channel: Channel): void {
    channel.left.abort();
    if (channel.timer) clearTimeout(channel.timer);
    for (const timer of channel.approvalTimers.values()) clearTimeout(timer);
    for (const tool of channel.tools.values()) if (tool.timer) clearTimeout(tool.timer);
  }

  /** The channel of an agent in no workspace. */
  private agentChannel(agentId: string): Channel | null {
    for (const channel of this.channels.values()) if (channel.kind === "agent" && channel.agentId === agentId) return channel;
    return null;
  }

  private workspaceChannel(groupId: string): Channel | null {
    for (const channel of this.channels.values()) if (channel.kind === "workspace" && channel.groupId === groupId) return channel;
    return null;
  }

  /** The thread of one conversation, if a chat in Discord began it. */
  private threadOf(agentId: string, sessionId: string): Channel | null {
    for (const channel of this.channels.values()) {
      if (channel.kind === "thread" && channel.agentId === agentId && channel.sessionId === sessionId) return channel;
    }
    return null;
  }

  /** Where a question or a note of an agent goes when no thread follows its conversation. */
  private homeOf(agentId: string): Channel | null {
    const own = this.agentChannel(agentId);
    if (own) return own;
    const group = this.manager.list().find((agent) => agent.id === agentId)?.group;
    return group ? this.workspaceChannel(group.id) : null;
  }

  /** The workspace's agent, which a tag of the bot in the workspace's channel talks to. */
  private workspaceAgent(groupId: string): AgentView | null {
    return this.manager.list().find((agent) => agent.group?.id === groupId && !agent.jobsOnly && agent.retired === undefined) ?? null;
  }

  private forget(agentId: string): void {
    for (const [id, channel] of [...this.channels]) {
      if (channel.agentId !== agentId) continue;
      if (channel.kind === "workspace") {
        // The workspace stays; it may get another agent.
        channel.agentId = null;
        continue;
      }
      this.stopTimers(channel);
      this.post(channel, { content: `-# ${channel.name} was deleted in Catervas. This ${channel.kind === "thread" ? "thread" : "channel"} is no longer connected to anything.` });
      this.channels.delete(id);
    }
    this.store.deleteDiscordChannel(agentId);
    this.store.deleteDiscordThreads(agentId);
    this.settled.delete(agentId);
  }

  /** Make sure an agent has its place in Discord: its workspace's channel, or else its own channel, under its current name. */
  private sync(agent: AgentView): Promise<void> {
    const previous = this.syncing.get(agent.id) ?? Promise.resolve();
    const next = previous.then(async () => {
      const surface = this.surface;
      if (!surface || !this.server) return;
      try {
        if (agent.group) await this.syncWorkspace(surface, agent, agent.group);
        else await this.syncOwn(surface, agent);
      } catch (error) {
        this.problem(`The channel for ${agent.group?.name ?? agent.name} could not be set up: ${(error as Error).message}`);
      }
    });
    this.syncing.set(agent.id, next);
    return next;
  }

  private async syncOwn(surface: Surface, agent: AgentView): Promise<void> {
    const wanted = channelName(agent.name);
    const known = this.agentChannel(agent.id);
    if (known) {
      if (known.name !== agent.name) {
        known.name = agent.name;
        await surface.renameChannel(known.channelId, wanted);
      }
      return;
    }
    const saved = this.store.discordChannels().get(agent.id) ?? null;
    const channelId = await this.oneChannelAtATime(() =>
      surface.ensureChannel(wanted, saved, "An agent run by Catervas. Write here to talk to it."),
    );
    // The agent may have been deleted, or Discord disconnected, in the meantime.
    if (this.surface !== surface || !this.manager.list().some((each) => each.id === agent.id)) return;
    if (channelId !== saved) this.store.setDiscordChannel(agent.id, channelId);
    const channel = newChannel("agent", { agentId: agent.id, groupId: null, name: agent.name, channelId, sessionId: null });
    this.channels.set(channelId, channel);
    if (saved === null) {
      this.post(channel, {
        content: `This channel belongs to **${agent.name}**. What you write here goes to that agent, and its replies come back here.`,
      });
    }
    // Questions that were already waiting are asked again here.
    for (const permission of agent.pendingPermissions) {
      this.askApproval(channel, agent.id, permission);
    }
  }

  private async syncWorkspace(surface: Surface, agent: AgentView, group: { id: string; name: string }): Promise<void> {
    let channel = this.workspaceChannel(group.id);
    /** True when this agent's place in Discord is set up now, after a connection or a restart, rather than again. */
    let fresh = false;
    if (channel) {
      if (channel.name !== group.name) {
        channel.name = group.name;
        await surface.renameChannel(channel.channelId, channelName(group.name));
      }
    } else {
      const saved = this.store.discordWorkspaceChannels().get(group.id) ?? null;
      const channelId = await this.oneChannelAtATime(() =>
        surface.ensureChannel(channelName(group.name), saved, "A workspace run by Catervas. Tag the bot here to start a chat with its agent."),
      );
      if (this.surface !== surface) return;
      // Another agent of the same workspace may have set the channel up in the meantime.
      channel = this.workspaceChannel(group.id);
      if (!channel) {
        if (channelId !== saved) this.store.setDiscordWorkspaceChannel(group.id, channelId);
        channel = newChannel("workspace", { agentId: null, groupId: group.id, name: group.name, channelId, sessionId: null });
        this.channels.set(channelId, channel);
        if (saved === null) {
          this.post(channel, {
            content: `This channel belongs to the workspace **${group.name}**. ${howToStart(this.current.botName ?? "the bot")}`,
          });
        }
      }
    }
    channel.agentId = this.workspaceAgent(group.id)?.id ?? null;
    // The threads of chats begun here before a restart keep their conversations.
    if (!this.settled.has(agent.id)) {
      this.settled.add(agent.id);
      fresh = true;
    }
    for (const thread of this.store.discordThreads()) {
      if (thread.agentId !== agent.id || this.channels.has(thread.threadId)) continue;
      this.channels.set(
        thread.threadId,
        newChannel("thread", { agentId: agent.id, groupId: group.id, name: agent.name, channelId: thread.threadId, sessionId: thread.sessionId }),
      );
    }
    // An agent that had a channel of its own before it talked through its workspace's channel says where it went.
    const old = this.store.discordChannels().get(agent.id);
    if (old !== undefined) {
      this.store.deleteDiscordChannel(agent.id);
      const moved = channel;
      this.enqueueOn(surface, async () => {
        await surface.send(old, {
          content: `-# ${agent.name} now talks in its workspace's channel, <#${moved.channelId}>. Tag the bot there to start a chat. This channel is no longer connected to anything.`,
        });
      });
    }
    // Questions that were already waiting are asked again, in their chat's thread or in the workspace's channel.
    if (!fresh) return;
    for (const permission of agent.pendingPermissions) {
      const place = (permission.sessionId === null ? null : this.threadOf(agent.id, permission.sessionId)) ?? channel;
      this.askApproval(place, agent.id, permission);
    }
  }

  /** A write to Discord that belongs to no place Catervas keeps, such as a last line in an old channel. */
  private enqueueOn(surface: Surface, task: () => Promise<void>): void {
    this.channelWork = this.channelWork.then(task).catch(() => undefined);
    void surface;
  }

  private oneChannelAtATime<T>(work: () => Promise<T>): Promise<T> {
    const result = this.channelWork.then(work);
    this.channelWork = result.catch(() => undefined);
    return result;
  }

  private problem(text: string): void {
    this.current = { ...this.current, problem: text };
  }

  // ---- from agents to Discord -------------------------------------------

  private onEvent(agentId: string, stored: StoredEvent): void {
    const { event, sessionId } = stored;
    // A question from the agent is shown whichever conversation it comes from, because the agent cannot go on until
    // it is answered: in the thread of its chat, or else in the agent's or the workspace's channel.
    if (event.type === "permission.request") {
      const channel = (sessionId === null ? null : this.threadOf(agentId, sessionId)) ?? this.homeOf(agentId);
      if (channel) this.onQuestion(channel, agentId, event);
      return;
    }
    if (event.type === "permission.resolved") {
      for (const channel of this.channels.values()) {
        if (channel.approvalTimers.has(event.id) || channel.approvals.has(event.id)) this.onAnswered(channel, event);
      }
      return;
    }
    const own = this.agentChannel(agentId);
    if (own) this.onChannelEvent(own, stored);
    // In a workspace, only a conversation begun in Discord has a thread; the rest stay in the dashboard.
    const thread = sessionId === null ? null : this.threadOf(agentId, sessionId);
    if (thread) this.onChannelEvent(thread, stored);
    else if (!own && sessionId === null) {
      const home = this.homeOf(agentId);
      if (home) this.onChannelEvent(home, stored);
    }
  }

  private onQuestion(channel: Channel, agentId: string, event: Extract<StoredEvent["event"], { type: "permission.request" }>): void {
    // The question itself says what the call is, so no separate line is written for it.
      const tool = event.toolCallId === undefined ? undefined : channel.tools.get(event.toolCallId);
      if (tool) {
        if (tool.timer) clearTimeout(tool.timer);
        tool.timer = null;
        tool.written = true;
      }
      const timer = setTimeout(() => {
        channel.approvalTimers.delete(event.id);
        this.askApproval(channel, agentId, { id: event.id, tool: event.tool, toolKind: event.toolKind, warnings: event.warnings, options: event.options, ...askedInput(event) });
      }, APPROVAL_DELAY_MS);
    channel.approvalTimers.set(event.id, timer);
  }

  private onAnswered(channel: Channel, event: Extract<StoredEvent["event"], { type: "permission.resolved" }>): void {
    const timer = channel.approvalTimers.get(event.id);
      if (timer) {
        clearTimeout(timer);
        channel.approvalTimers.delete(event.id);
        return;
      }
      this.enqueue(channel, async (surface) => {
        const asked = channel.approvals.get(event.id);
        if (!asked) return;
        channel.approvals.delete(event.id);
        const chosen = asked.options.find((option) => option.id === event.choice);
        await surface.edit(channel.channelId, asked.messageId, {
          content: `**${shorten(asked.agentName, "…", 200)} asked to:** ${asked.tool}\n-# ${chosen ? `Answered: ${chosen.label}` : "No longer waiting for an answer."}`,
        });
      });
  }

  /** An event of the conversation this place shows, or of no conversation. */
  private onChannelEvent(channel: Channel, stored: StoredEvent): void {
    const { event, sessionId } = stored;
    // The messages that waited for the end of this reply go now, after the events of the reply itself.
    if (event.type === "turn.end" && channel.waiting.waitsFor(sessionId)) setTimeout(() => this.sendWaiting(channel), 0);
    // What a subagent says and does is shown only in the dashboard, beside the chat; here only the main agent speaks.
    if ("parent" in event && event.parent !== undefined) return;
    // An agent's channel follows whichever conversation was written in last. A thread follows only its own.
    if (event.type === "message.delta" && event.role === "user") {
      if (channel.kind === "agent" && channel.sessionId !== sessionId) {
        this.finishDraft(channel);
        channel.sessionId = sessionId;
      }
      // A message that carried files reaches the agent with a note naming them under what was typed.
      const typed = channel.typedHere.indexOf(readAttachmentNote(event.text).body.trim());
      if (typed >= 0) {
        channel.typedHere.splice(typed, 1);
        return;
      }
      this.finishDraft(channel);
      // What Catervas told the agent, such as a card it was given, was not written by the person in the dashboard.
      // The note on what is going on in the workspace was for the agent, not part of the message.
      for (const content of quoteMessage(catervasOpening(event.text) ? "-# From Catervas:" : "-# Written in the dashboard:", withoutWorkspaceNote(event.text).body)) {
        this.post(channel, { content });
      }
      return;
    }
    if (sessionId !== null && sessionId !== channel.sessionId) return;

    switch (event.type) {
      case "message.delta":
        this.write(channel, event.text);
        break;
      case "tool.call":
        channel.tools.set(event.id, { name: event.name, written: false, timer: null });
        break;
      case "tool.update": {
        const tool = channel.tools.get(event.id) ?? { name: "a tool", written: false, timer: null };
        if (event.name !== undefined) tool.name = event.name;
        if (event.status === "running") {
          // A harness often names a call before it knows the details, so the
          // line waits for the settled name. It also waits a moment longer, in
          // case the agent is about to ask permission for this very call: the
          // question then says what the call is, and a line would repeat it.
          if (event.name !== undefined && !tool.written && tool.timer === null) {
            tool.timer = setTimeout(() => {
              tool.timer = null;
              tool.written = true;
              this.writeLine(channel, `-# Using: ${oneLine(tool.name)}`);
            }, TOOL_LINE_DELAY_MS);
          }
          channel.tools.set(event.id, tool);
          break;
        }
        if (tool.timer) clearTimeout(tool.timer);
        if (event.status === "failed") {
          this.writeLine(channel, `-# Did not succeed: ${oneLine(tool.name)}`);
        } else if (!tool.written) {
          this.writeLine(channel, `-# Used: ${oneLine(tool.name)}`);
        }
        channel.tools.delete(event.id);
        break;
      }
      case "error":
        this.writeLine(channel, `**Something went wrong:** ${event.message}`);
        this.flush(channel);
        break;
      case "question.asked":
        // Discord shows no card, so the questions are written out, to be answered in words.
        this.writeLine(channel, questionsInWords(event.questions, (words) => `**${words}**`));
        this.flush(channel);
        break;
      case "file.given":
        // The file goes after what the reply has said so far, as in the chat.
        this.finishDraft(channel);
        this.giveFile(channel, event);
        break;
      case "turn.end":
        if (event.reason === "cancelled") this.writeLine(channel, "-# Stopped.");
        if (event.reason === "limit") {
          this.writeLine(channel, "-# The reply ended because the harness reached its limit.");
        }
        // A line still waiting to be written belongs to this reply and must not turn up in the next.
        for (const tool of channel.tools.values()) if (tool.timer) clearTimeout(tool.timer);
        channel.tools.clear();
        this.finishDraft(channel);
        break;
      default:
        break;
    }
  }

  /** Post a file the agent gave, or say where to download it when Discord cannot take it. */
  private giveFile(channel: Channel, event: GivenEvent): void {
    this.enqueue(channel, async (surface) => {
      let why: string | null;
      try {
        why = await surface.upload(channel.channelId, await givenFile(this.manager, event));
      } catch (error) {
        why = `It could not be posted in Discord: ${(error as Error).message}`;
      }
      if (why !== null) await surface.send(channel.channelId, { content: shorten(givenInstead(channel.name, event, why), "…") });
    });
  }

  private askApproval(
    channel: Channel,
    agentId: string,
    asked: Pick<PendingPermission, "id" | "tool" | "input" | "inputCut" | "warnings" | "options" | "askedBy"> & { toolKind?: PendingPermission["toolKind"] | undefined },
  ): void {
    this.finishDraft(channel);
    const { id: permissionId, options } = asked;
    // A harness may name a whole shell command here. Discord refuses a message
    // that is too long, and the agent would wait for a question that never appears.
    const { before, tool } = askedText(asked);
    // In a workspace's channel, the question may come from any agent of the workspace, so it names the one asking.
    const agentName = this.manager.list().find((agent) => agent.id === agentId)?.name ?? channel.name;
    this.enqueue(channel, async (surface) => {
      if (before !== null) {
        for (const content of splitMessage(`**${shorten(agentName, "…", 200)} asks for your approval of this step:**\n${before}`)) await surface.send(channel.channelId, { content });
      }
      const messageId = await surface.send(channel.channelId, {
        content: `**${asked.askedBy === undefined ? "" : "A subagent of "}${shorten(agentName, "…", 200)} asks to:** ${tool}${options.length === 0 ? OPEN_CATERVAS : ""}`,
        buttons: options.slice(0, 5).map((option, index) => ({
          id: buttonId(agentId, permissionId, index),
          label: option.label.slice(0, 80),
          tone: option.kind.startsWith("allow") ? "allow" : "reject",
        })),
      });
      channel.approvals.set(permissionId, { messageId, agentName, tool, options });
    });
  }

  private write(channel: Channel, text: string): void {
    channel.draft.text += text;
    if (channel.draft.text.length > MESSAGE_LIMIT) this.flush(channel);
    else if (!channel.timer) channel.timer = setTimeout(() => this.flush(channel), EDIT_INTERVAL_MS);
  }

  /** Add a line of its own to what is being written. */
  private writeLine(channel: Channel, line: string): void {
    const text = channel.draft.text;
    this.write(channel, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
  }

  /** Bring Discord up to date with what has been written so far. One update that waits is enough (see relay.ts). */
  private flush(channel: Channel, last = false): void {
    if (channel.timer) clearTimeout(channel.timer);
    channel.timer = null;
    const draft = channel.draft;
    if (draft.waits && !last) return;
    draft.waits = true;
    channel.queue = channel.queue.then(() => void (draft.waits = false));
    this.enqueue(channel, (surface) => this.show(surface, channel, draft, last));
  }

  /** Bring Discord up to date, and begin a new message for whatever is written next. */
  private finishDraft(channel: Channel): void {
    this.flush(channel, true);
    channel.draft = emptyDraft();
  }

  private async show(surface: Surface, channel: Channel, draft: Draft, final: boolean): Promise<void> {
    const text = draft.text;
    const pieces = splitMessage(text);
    for (const [index, piece] of pieces.entries()) {
      if (index < draft.done) continue;
      // Catervas can leave the server while the piece before is on its way.
      if (this.surface !== surface || !this.server) return;
      const last = index === pieces.length - 1;
      const content = piece.trimEnd();
      if (content !== "" && content !== draft.shown) {
        const id = draft.messageId;
        const update = async () => {
          if (id === null) draft.messageId = await surface.send(channel.channelId, { content });
          else await surface.edit(channel.channelId, id, { content });
        };
        // A new message can be there although the service answered with an error, so it is never sent again.
        await (final && id !== null ? updateLast(update, channel.left.signal) : update());
        draft.shown = content;
      }
      // A piece that is full is finished. The next piece starts a new message.
      if (!last) {
        draft.messageId = null;
        draft.shown = "";
        draft.done = index + 1;
      }
    }
    draft.done = 0;
    // Keep only the piece still being written, with anything added meanwhile.
    draft.text = pieces[pieces.length - 1]! + draft.text.slice(text.length);
  }

  private post(channel: Channel, message: Outgoing): void {
    this.enqueue(channel, async (surface) => {
      await surface.send(channel.channelId, message);
    });
  }

  private enqueue(channel: Channel, task: (surface: Surface) => Promise<void>): void {
    channel.queue = channel.queue.then(async () => {
      const surface = this.surface;
      // Nothing more is written once Catervas left the server, such as when it has a new owner.
      if (!surface || !this.server) return;
      try {
        await task(surface);
      } catch (error) {
        this.problem(`A message for ${channel.name} could not be shown in Discord: ${(error as Error).message}`);
      }
    });
  }

  // ---- from Discord to agents -------------------------------------------

  private channelOf(channelId: string): Channel | null {
    return this.channels.get(channelId) ?? null;
  }

  private isOwner(authorId: string): boolean {
    return this.server !== null && authorId === this.server.ownerId;
  }

  /** The conversation a message typed in an agent's channel goes to. */
  private async sessionFor(channel: Channel, agentId: string): Promise<string> {
    // A conversation from before a restart counts where the harness can pick it up again.
    const sessions = this.manager
      .sessions(agentId)
      .filter((session) => session.live || session.resumable);
    const following = sessions.find((session) => session.id === channel.sessionId);
    if (following) return following.id;
    if (channel.kind === "thread") return (await this.manager.newSession(agentId)).id;
    const newest = sessions.sort((a, b) => b.createdAt - a.createdAt)[0];
    return newest ? newest.id : (await this.manager.newSession(agentId)).id;
  }

  private onMessage(input: {
    channelId: string;
    messageId: string;
    authorId: string;
    text: string;
    tagged: boolean;
    files: IncomingFile[];
  }): Promise<string | null> {
    // People other than the owner are not answered at all.
    if (!this.isOwner(input.authorId)) return Promise.resolve(null);
    const channel = this.channelOf(input.channelId);
    if (!channel || (input.text.trim() === "" && input.files.length === 0)) return Promise.resolve(null);
    // Two messages that arrive close together are handled one after the other.
    // Otherwise both could find no conversation and each begin a new one.
    const handled = channel.inbox.then(() =>
      channel.kind === "workspace"
        ? this.startChat(channel, input.messageId, input.text, input.tagged, input.files)
        : this.handleMessage(channel, input.text, input.files),
    );
    channel.inbox = handled.catch(() => undefined);
    return handled;
  }

  /**
   * A message in a workspace's channel. One that tags the bot starts a new chat with the workspace's agent, in a
   * thread opened from the message; the rest of the chat goes on in that thread. One that does not tag the bot goes
   * to no agent, and the person is told how to start a chat.
   */
  private async startChat(channel: Channel, messageId: string, text: string, tagged: boolean, files: readonly IncomingFile[]): Promise<string | null> {
    const botName = this.current.botName ?? "the bot";
    if (!tagged) return howToStart(botName);
    const agentId = channel.agentId;
    if (agentId === null) return `The workspace ${channel.name} has no agent yet. Make one in the Catervas dashboard.`;
    const agent = this.manager.get(agentId);
    if (agent.state !== "running") {
      return `${agent.name} is ${describe(agent)}. Use /start to start it, then write again.`;
    }
    if (text.trim() === "" && files.length === 0) return howToStart(botName);
    const surface = this.surface;
    if (!surface) return null;
    let threadId: string;
    try {
      threadId = await surface.startThread(channel.channelId, messageId, threadName(text));
    } catch (error) {
      return `Catervas could not open a thread for this chat. ${(error as Error).message}`;
    }
    const session = await this.manager.newSession(agentId);
    this.store.setDiscordThread(threadId, agentId, session.id);
    const thread = newChannel("thread", { agentId, groupId: channel.groupId, name: agent.name, channelId: threadId, sessionId: session.id });
    this.channels.set(threadId, thread);
    const problem = await this.handleMessage(thread, text, files);
    // Anything to say about the message, such as a refused file, belongs in the new thread.
    if (problem) this.post(thread, { content: problem });
    return null;
  }

  private async handleMessage(channel: Channel, text: string, files: readonly IncomingFile[]): Promise<string | null> {
    const agentId = channel.agentId;
    if (agentId === null) return null;
    const agent = this.manager.get(agentId);
    if (agent.state !== "running") {
      return `${agent.name} is ${describe(agent)}. Use /start to start it, then write again.`;
    }
    // The files go through the same checks as in the chat; any refused is named in the answer.
    const { ids, refused } = await takeIncoming(this.manager, agentId, files, "Discord");
    const refusals = refused.length === 0 ? null : refused.join("\n");
    if (text.trim() === "" && ids.length === 0) return refusals;
    const send = async (sessionId: string): Promise<Delivery> => {
      if (channel.sessionId !== sessionId) this.finishDraft(channel);
      if (channel.kind === "thread" && channel.sessionId !== sessionId) this.store.setDiscordThread(channel.channelId, agentId, sessionId);
      channel.sessionId = sessionId;
      return this.deliverHere(channel, agentId, sessionId, text, ids);
    };
    let delivery: Delivery = "sent";
    try {
      const sessionId = await this.sessionFor(channel, agentId);
      try {
        delivery = await send(sessionId);
      } catch (error) {
        // A conversation from before a restart that could not be picked up
        // again after all: the message starts a new one instead of being lost.
        if (!(error instanceof CatervasError) || error.status !== 409) throw error;
        const open = this.manager.sessions(agentId).find((each) => each.id === sessionId);
        if (open?.live) throw error;
        this.post(channel, {
          content: "-# The earlier conversation could not be picked up again, so this message begins a new one.",
        });
        delivery = await send((await this.manager.newSession(agentId, { inPlaceOf: sessionId })).id);
      }
      const note = deliveryNote(delivery, agent.name);
      return [note === null ? null : `-# ${note}`, refusals].filter((line) => line !== null).join("\n") || null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  /**
   * Hand a message from Discord to the agent: into its work while it is busy, where its program can take one, or
   * else kept until the reply ends. What was typed here is noted, so that it is not shown here a second time.
   */
  private async deliverHere(channel: Channel, agentId: string, sessionId: string, text: string, ids: readonly string[]): Promise<Delivery> {
    channel.typedHere.push(text.trim());
    let delivery: Delivery;
    try {
      delivery = await deliver(this.manager, agentId, sessionId, text, ids);
    } catch (error) {
      channel.typedHere.splice(channel.typedHere.indexOf(text.trim()), 1);
      throw error;
    }
    if (delivery !== "waits") return delivery;
    channel.typedHere.splice(channel.typedHere.indexOf(text.trim()), 1);
    channel.waiting.add(sessionId, text, ids);
    // The reply may have ended while the message was on its way.
    if (!this.manager.busyIn(agentId, sessionId)) setTimeout(() => this.sendWaiting(channel), 0);
    return "waits";
  }

  /** Send the messages that waited for the end of the agent's reply, as one, in the order they came. */
  private sendWaiting(channel: Channel): void {
    const handled = channel.inbox.then(async () => {
      const agentId = channel.agentId;
      if (agentId === null || this.channels.get(channel.channelId) !== channel) return;
      const taken = channel.waiting.take();
      if (!taken) return;
      try {
        await this.deliverHere(channel, agentId, taken.sessionId, taken.text, taken.uploads);
      } catch (error) {
        this.post(channel, { content: fitReply(`The waiting message did not reach ${channel.name}: ${(error as Error).message}`) });
      }
    });
    channel.inbox = handled.catch(() => undefined);
  }

  private async onButton(input: {
    channelId: string;
    authorId: string;
    buttonId: string;
  }): Promise<string | null> {
    if (!this.isOwner(input.authorId)) return "Only the owner of this server can answer an agent.";
    for (const agent of this.manager.list()) {
      for (const permission of agent.pendingPermissions) {
        const index = permission.options.findIndex(
          (_option, at) => buttonId(agent.id, permission.id, at) === input.buttonId,
        );
        if (index < 0) continue;
        try {
          await this.manager.resolvePermission(agent.id, permission.id, permission.options[index]!.id);
          return null;
        } catch (error) {
          return (error as Error).message;
        }
      }
    }
    return "That question is no longer waiting for an answer.";
  }

  private async onCommand(input: {
    channelId: string;
    authorId: string;
    name: string;
  }): Promise<string> {
    if (!this.isOwner(input.authorId)) return "Only the owner of this server can use Catervas here.";
    if (input.name === "agents") {
      const agents = this.manager.list();
      if (agents.length === 0) return "There are no agents yet. Create one in the Catervas dashboard.";
      const lines = agents.map((agent) => {
        const channel = this.homeOf(agent.id);
        return `**${oneLine(agent.name, 100)}** is ${describe(agent)}.${channel ? ` <#${channel.channelId}>` : ""}`;
      });
      // A long list is cut where it still fits, and says how many are left out.
      const shown: string[] = [];
      let length = 0;
      for (const line of lines) {
        const left = lines.length - shown.length - 1;
        const reserve = left > 0 ? 80 : 0;
        if (length + line.length + 1 + reserve > MESSAGE_LIMIT) break;
        shown.push(line);
        length += line.length + 1;
      }
      if (shown.length < lines.length) {
        shown.push(`…and ${lines.length - shown.length} more. The dashboard lists them all.`);
      }
      return shown.join("\n");
    }
    const channel = this.channelOf(input.channelId);
    if (!channel) return "Use this command in an agent's channel, a workspace's channel or a chat's thread.";
    const id = channel.agentId;
    if (id === null) return `The workspace ${channel.name} has no agent yet. Make one in the Catervas dashboard.`;
    try {
      switch (input.name) {
        case "status": {
          const agent = this.manager.get(id);
          const waiting = agent.pendingPermissions.length;
          return [
            `**${agent.name}** is ${describe(agent)}.`,
            waiting > 0 ? `It has ${waiting} ${waiting === 1 ? "question" : "questions"} waiting for you.` : "",
            agent.error ? `The last problem was: ${agent.error}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        }
        case "start":
          return `${(await this.manager.start(id)).name} is running.`;
        case "stop":
          return `${(await this.manager.stop(id)).name} is stopped.`;
        case "restart":
          return `${(await this.manager.restart(id)).name} has been restarted.`;
        case "new": {
          // In a workspace, each chat is a thread of its own, begun by a tag of the bot.
          if (channel.kind !== "agent") return howToStart(this.current.botName ?? "the bot");
          const session = await this.manager.newSession(id);
          this.finishDraft(channel);
          channel.sessionId = session.id;
          return `A new conversation with ${channel.name} has begun. Your next message starts it.`;
        }
        case "cancel": {
          const agent = this.manager.get(id);
          if (channel.sessionId === null || agent.activity === "idle" || agent.state !== "running") {
            return `${agent.name} is not working on anything.`;
          }
          await this.manager.cancel(id, channel.sessionId);
          return `${agent.name} has been asked to stop.`;
        }
        default:
          return "That command is not known.";
      }
    } catch (error) {
      return (error as Error).message;
    }
  }
}
