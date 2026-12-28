import { CatervasError } from "./errors.js";
import type { IncomingFile } from "./bridge-files.js";
import type { AgentManager } from "./manager.js";
import { PairingCode } from "./pairing-code.js";
import { Relay } from "./relay.js";
import { slackCreateUrl, type SlackSurface, type SlackSurfaceFactory } from "./slack.js";
import { slackStyle, toSlack } from "./slack-format.js";
import type { Secrets } from "./vault.js";

/**
 * Each agent can have a Slack app of its own. Nothing is shared between
 * agents: each has its own app, its own tokens, its own connection and its
 * own owner in Slack. A person talks to the agent in a direct message with
 * that agent's bot. Only one person is obeyed: whoever first sends the bot the
 * pairing code shown in Catervas. Everyone else is ignored.
 */

export interface SlackStatus {
  /**
   * "pairing" means the bot is connected and waits for its owner to send the
   * code; "on" means it is connected and has an owner.
   */
  state: "off" | "connecting" | "pairing" | "on";
  botName: string | null;
  teamName: string | null;
  /** The Slack person this agent obeys, once paired. */
  ownerName: string | null;
  /** The code to send the bot, while pairing. Null once it ended: the person then asks for a new one. */
  pairingCode: string | null;
  /** Slack's page that makes this agent's app, filled in already. */
  createUrl: string;
  /** The last thing that went wrong, in words fit to show. */
  problem: string | null;
  /**
   * Whether the app may read and post files. False for an app made before Catervas could carry files, which must
   * be approved again with the permissions files:read and files:write. Null while not connected.
   */
  files: boolean | null;
}

const HELP = [
  "Write to talk to the agent. These commands are understood too:",
  "`!status` what the agent is doing",
  "`!start`, `!stop`, `!restart` run the agent",
  "`!new` begin a new conversation",
  "`!cancel` stop the reply being written",
].join("\n");

const COMMANDS = new Set(["status", "start", "stop", "restart", "new", "cancel"]);

interface Link {
  surface: SlackSurface;
  /** The pairing code is not in it: it can end at any moment, so it is read when the status is. */
  status: Omit<SlackStatus, "createUrl" | "pairingCode">;
  /** The code that waits for its owner, while pairing. */
  code: PairingCode | null;
  ownerId: string | null;
  relay: Relay | null;
}

const key = (agentId: string, part: "app" | "bot" | "owner") => `slack/${agentId}/${part}`;

export class SlackLinks {
  private readonly links = new Map<string, Link>();

  constructor(
    private readonly manager: AgentManager,
    private readonly vault: Secrets,
    private readonly factory: SlackSurfaceFactory,
    private readonly now: () => number = Date.now,
  ) {
    manager.on("event", (agentId, stored) => this.links.get(agentId)?.relay?.onEvent(stored));
    manager.on("removed", (agentId) => void this.disconnect(agentId).catch(() => undefined));
  }

  /** Connect again every agent that had Slack connected before the daemon stopped. */
  boot(): void {
    for (const agent of this.manager.list()) {
      const appToken = this.vault.get(key(agent.id, "app"));
      const botToken = this.vault.get(key(agent.id, "bot"));
      if (appToken === undefined || botToken === undefined) continue;
      this.open(agent.id, appToken, botToken, true).catch((error: Error) => {
        const link = this.links.get(agent.id);
        if (link) link.status = { ...link.status, state: "off", problem: error.message };
      });
    }
  }

  status(agentId: string): SlackStatus {
    const agent = this.manager.get(agentId);
    const link = this.links.get(agentId);
    const base = link?.status ?? { state: "off" as const, botName: null, teamName: null, ownerName: null, problem: null, files: null };
    return { ...base, pairingCode: link?.code?.shown ?? null, createUrl: slackCreateUrl(agent.name) };
  }

  /**
   * The status, after asking Slack again whether the app may carry files when it could not before, so that the
   * settings show at once that an app approved again with the new permissions now can.
   */
  async freshStatus(agentId: string): Promise<SlackStatus> {
    const link = this.links.get(agentId);
    if (link && link.status.files === false && link.status.state !== "off" && link.status.state !== "connecting") {
      const files = await link.surface.carriesFiles().catch(() => false);
      link.status = { ...link.status, files };
    }
    return this.status(agentId);
  }

  /** Connect an agent's own Slack app. The tokens are kept only once Slack has accepted them. */
  async connect(agentId: string, appToken: string, botToken: string): Promise<SlackStatus> {
    this.manager.get(agentId);
    appToken = appToken.trim();
    botToken = botToken.trim();
    if (!appToken.startsWith("xapp-")) {
      throw new CatervasError(400, "The app-level token begins with xapp-. It is under Basic Information, App-Level Tokens.");
    }
    if (!botToken.startsWith("xoxb-")) {
      throw new CatervasError(400, "The bot token begins with xoxb-. It is under OAuth & Permissions, after installing the app.");
    }
    // Another app is a fresh start: whoever the old bot obeyed is forgotten.
    if (this.vault.get(key(agentId, "bot")) !== botToken) this.vault.removePrefix(key(agentId, "owner"));
    await this.close(agentId);
    try {
      await this.open(agentId, appToken, botToken);
      // Slack takes a moment. An agent that was deleted meanwhile must not leave its tokens here.
      this.manager.get(agentId);
      if (!this.links.has(agentId)) throw new Error("This agent's Slack app was disconnected while it connected.");
    } catch (error) {
      await this.close(agentId);
      throw new CatervasError(400, (error as Error).message);
    }
    this.vault.set(key(agentId, "app"), appToken);
    this.vault.set(key(agentId, "bot"), botToken);
    return this.status(agentId);
  }

  /** Make a new pairing code, such as after the last one ended. The last one no longer works. */
  newCode(agentId: string): SlackStatus {
    this.manager.get(agentId);
    const link = this.links.get(agentId);
    if (!link || link.status.state !== "pairing") throw new CatervasError(409, "This agent's Slack app does not wait for a code now.");
    link.code = new PairingCode(this.now);
    return this.status(agentId);
  }

  /** Disconnect an agent's Slack app and forget its tokens and its owner. */
  async disconnect(agentId: string): Promise<SlackStatus | null> {
    await this.close(agentId);
    this.links.delete(agentId);
    this.vault.removePrefix(`slack/${agentId}/`);
    try {
      return this.status(agentId);
    } catch {
      return null;
    }
  }

  /** Stop every connection. The tokens stay remembered. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.links.keys()].map((agentId) => this.close(agentId)));
  }

  private async close(agentId: string): Promise<void> {
    const link = this.links.get(agentId);
    if (!link) return;
    link.relay?.close();
    link.relay = null;
    link.code = null;
    link.status = { ...link.status, state: "off" };
    await link.surface.stop().catch(() => undefined);
  }

  private async open(agentId: string, appToken: string, botToken: string, patient = false): Promise<void> {
    const status: Link["status"] = { state: "connecting", botName: null, teamName: null, ownerName: null, problem: null, files: null };
    const link: Link = { surface: null as unknown as SlackSurface, status, code: null, ownerId: this.vault.get(key(agentId, "owner")) ?? null, relay: null };
    link.surface = this.factory(
      { appToken, botToken },
      {
        message: async (input) => this.onMessage(agentId, link, input),
        button: async (input) => this.onButton(link, input),
        away: (reason) => {
          // Before the first connection there is no state to go back to: opening goes on from here.
          const back = link.status.botName === null ? "connecting" : link.ownerId === null ? "pairing" : "on";
          link.status =
            reason === null
              ? { ...link.status, state: back, problem: null }
              : { ...link.status, state: "connecting", problem: `Slack cannot be reached: ${reason.replace(/\.$/, "")}. Catervas tries again by itself.` };
        },
        lost: (reason) => {
          link.relay?.close();
          link.relay = null;
          link.code = null;
          link.status = { ...link.status, state: "off", problem: `The connection to Slack was lost: ${reason}` };
        },
      },
    );
    this.links.set(agentId, link);
    const started = await link.surface.start(patient);
    if (this.links.get(agentId) !== link) return;
    link.status = { ...link.status, botName: started.botName, teamName: started.teamName, files: await link.surface.carriesFiles() };
    if (link.ownerId === null) {
      link.code = new PairingCode(this.now);
      link.status = { ...link.status, state: "pairing" };
      return;
    }
    await this.attach(agentId, link, await link.surface.openDm(link.ownerId));
  }

  /** Begin carrying the agent's conversation to and from the owner's direct messages. */
  private async attach(agentId: string, link: Link, channelId: string): Promise<void> {
    link.relay?.close();
    const relay = new Relay(
      this.manager,
      agentId,
      {
        send: (message) => link.surface.send(channelId, message),
        edit: (messageId, message) => link.surface.edit(channelId, messageId, message),
        upload: async (file) => {
          const why = await link.surface.upload(channelId, file);
          link.status = { ...link.status, files: why === null ? true : await link.surface.carriesFiles() };
          return why;
        },
      },
      slackStyle,
      (text) => {
        link.status = { ...link.status, problem: text };
      },
    );
    link.relay = relay;
    link.status = {
      ...link.status,
      state: "on",
      ownerName: link.ownerId ? await link.surface.userName(link.ownerId) : null,
      problem: null,
    };
    // Questions that were already waiting are asked again here.
    relay.askWaiting();
  }

  private async onMessage(
    agentId: string,
    link: Link,
    input: { channelId: string; userId: string; text: string; files: IncomingFile[] },
  ): Promise<string | null> {
    const text = input.text.trim();
    if (link.ownerId === null) {
      // While pairing, the first person to send the code becomes the one the agent obeys.
      if (link.code?.matches(text)) {
        link.code = null;
        link.ownerId = input.userId;
        this.vault.set(key(agentId, "owner"), input.userId);
        await this.attach(agentId, link, input.channelId);
        const name = this.manager.get(agentId).name;
        return toSlack(`Paired. From now on ${name} listens to you here, and to no one else.\n\n${HELP}`);
      }
      if (link.code?.shown === null) return "The pairing code has ended. Make a new one in Catervas, on this agent's Slack card, and send it here.";
      return "This bot belongs to an agent in Catervas and is waiting to be paired. Send it the code shown in Catervas.";
    }
    // Anyone but the owner is not answered at all.
    if (input.userId !== link.ownerId || !link.relay) return null;
    if (text.startsWith("!")) {
      const name = text.slice(1).split(/\s/)[0]!.toLowerCase();
      if (name === "help") return toSlack(HELP);
      return toSlack(await link.relay.command(COMMANDS.has(name) ? name : "unknown"));
    }
    // Files reach this point only when the app may read them; an app approved again is noticed here.
    if (input.files.length > 0) link.status = { ...link.status, files: true };
    const answer = await link.relay.receive(input.text, input.files);
    return answer === null ? null : toSlack(answer);
  }

  private async onButton(link: Link, input: { userId: string; actionId: string }): Promise<string | null> {
    if (input.userId !== link.ownerId || !link.relay) return null;
    const answer = await link.relay.press(input.actionId);
    return answer === null ? null : toSlack(answer);
  }
}
