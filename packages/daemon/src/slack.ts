import WebSocket from "ws";
import type { IncomingFile, OutgoingFile } from "./bridge-files.js";
import { reachAgainAfter } from "./bridge-retry.js";
import type { RelayMessage } from "./relay.js";

/**
 * The real connection to Slack for one agent's own Slack app. It uses Socket
 * Mode: Catervas opens a connection out to Slack and Slack sends events down it, so
 * Catervas never has to be reachable from the internet. Messages are posted with
 * Slack's Web API. Nothing here knows about agents; slack-bridge.ts does.
 *
 * The calls used, as documented at docs.slack.dev: auth.test (who the bot is),
 * apps.connections.open (the address to connect to, with the app-level token),
 * conversations.open (the direct-message channel with a person),
 * chat.postMessage and chat.update. Files: a file's url_private_download, read
 * with the bot token, and files.getUploadURLExternal with
 * files.completeUploadExternal to post one. Every Web API answer names the
 * permissions the bot token has in its x-oauth-scopes header, which is how
 * Catervas knows whether the app may read and write files.
 */

/** The permissions an app needs to carry files: reading what a person attaches, and posting the agent's files. */
export const SLACK_FILE_SCOPES = ["files:read", "files:write"] as const;

/** What Slack tells Catervas about. Each returns the text to answer with, if any. */
export interface SlackHandlers {
  /**
   * A direct message to the bot from a person, with the files attached to it. The files are given only when the
   * app may read files; otherwise they are left out, as before Catervas could carry files.
   */
  message(input: { channelId: string; userId: string; text: string; files: IncomingFile[] }): Promise<string | null>;
  /** A button pressed under one of the bot's messages. */
  button(input: { channelId: string; userId: string; actionId: string }): Promise<string | null>;
  /** Slack cannot be reached for now, with a reason fit to show, or can again with null. It is tried until it can. */
  away(reason: string | null): void;
  /** The connection was lost for good, with a reason fit to show. */
  lost(reason: string): void;
}

export interface SlackSurface {
  /**
   * Check the tokens and connect. Fails with a reason fit to show when Slack refuses. With `patient`, a Slack that
   * cannot be reached is tried until it can, as when Catervas starts before the computer has a network.
   */
  start(patient?: boolean): Promise<{ botName: string; botUserId: string; teamName: string }>;
  /**
   * Whether the app may read and write files, as Slack last said. Looked up again when it may not, so that an
   * app approved again with the new permissions is noticed at once.
   */
  carriesFiles(): Promise<boolean>;
  /** Post a file in a channel, with its note as the text. Null once posted, or a sentence saying why it cannot be. */
  upload(channelId: string, file: OutgoingFile): Promise<string | null>;
  stop(): Promise<void>;
  /** The direct-message channel with a person. */
  openDm(userId: string): Promise<string>;
  /** Post a message and return its id (Slack's "ts"). */
  send(channelId: string, message: RelayMessage): Promise<string>;
  edit(channelId: string, messageId: string, message: RelayMessage): Promise<void>;
  /** A person's name, to show in the dashboard. */
  userName(userId: string): Promise<string>;
}

export type SlackSurfaceFactory = (
  tokens: { appToken: string; botToken: string },
  handlers: SlackHandlers,
) => SlackSurface;

/** What Slack's own error codes mean, for the ones a person can do something about. */
const MEANINGS: Record<string, string> = {
  invalid_auth: "Slack did not accept the token. Check that it was copied whole.",
  not_authed: "No token was given.",
  account_inactive: "The Slack app or its workspace has been deactivated.",
  token_revoked: "That token has been revoked in Slack. Make a new one.",
  missing_scope: "The Slack app is missing a permission Catervas needs. Make it again from Catervas's link.",
  not_allowed_token_type: "That is the wrong kind of token for this box.",
};

/** The answers that stay the same however often the call is made, such as a channel that is gone or a removed app. */
const FOR_GOOD = /^(invalid_|not_|account_|token_|channel_not_found|is_|missing_scope|message_not_found|cant_|edit_window_closed|msg_|no_|restricted_|access_denied|org_login_required)/;

function explain(where: string, code: string): string {
  return `${where}: ${MEANINGS[code] ?? `Slack answered "${code}".`}`;
}

/** Slack's buttons and text blocks for one message. */
function blocks(message: RelayMessage): unknown[] | undefined {
  if (!message.buttons || message.buttons.length === 0) return undefined;
  return [
    { type: "section", text: { type: "mrkdwn", text: message.content.slice(0, 3000) } },
    {
      type: "actions",
      elements: message.buttons.map((button) => ({
        type: "button",
        action_id: button.id,
        text: { type: "plain_text", text: button.label.slice(0, 75) },
        ...(button.tone === "allow" ? { style: "primary" } : {}),
      })),
    },
  ];
}

/** Whether an address belongs to Slack: over https, on Slack's own names, or where its Web API is, as a stand-in's files are. */
export function atSlack(address: string, base: string): boolean {
  const url = URL.parse(address);
  if (!url) return false;
  if (url.origin === new URL(base).origin) return true;
  return url.protocol === "https:" && /(^|\.)slack(-gov)?\.com$/.test(url.hostname);
}

/** How often Slack is asked whether the connection still works. */
const PING_MS = 30_000;

/** The tries that fail before the person reads that Slack is away: a short gap is nothing to read about. */
const QUIET_TRIES = 3;

export interface SlackApiOptions {
  /** The wait before each new try, and how often the connection is checked. Tests make them short. */
  waitMs?: (attempt: number) => number;
  pingMs?: number;
  /** Where Slack's Web API is. Tests point it at a stand-in. */
  apiBase?: string;
}

export function slackSurface(options: SlackApiOptions = {}): SlackSurfaceFactory {
  const base = options.apiBase ?? "https://slack.com/api";
  return ({ appToken, botToken }, handlers) => {
    let socket: WebSocket | null = null;
    let stopped = false;
    let botUserId = "";
    /** The bot token's permissions, as Slack's last answer named them, or null before any answer named them. */
    let scopes: string[] | null = null;

    async function call(method: string, token: string, body: Record<string, unknown>, form = false): Promise<any> {
      const response = await fetch(`${base}/${method}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": form ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8",
        },
        // Some methods, such as files.getUploadURLExternal, take only form fields.
        body: form ? new URLSearchParams(Object.entries(body).map(([name, value]) => [name, String(value)])).toString() : JSON.stringify(body),
      });
      if (response.status === 429) {
        // Slack asks to wait; the call is tried once more after the time it names.
        const wait = Number(response.headers.get("retry-after") ?? "1");
        await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 30) * 1000));
        return call(method, token, body, form);
      }
      const named = response.headers.get("x-oauth-scopes");
      if (token === botToken && named !== null) scopes = named.split(",").map((each) => each.trim()).filter(Boolean);
      const answer = (await response.json()) as { ok: boolean; error?: string };
      if (!answer.ok) throw Object.assign(new Error(explain(method, answer.error ?? "unknown_error")), FOR_GOOD.test(answer.error ?? "") && { status: 400 });
      return answer;
    }

    /** Open the event connection. Resolves once Slack says hello. */
    async function connect(): Promise<void> {
      const { url } = (await call("apps.connections.open", appToken, {})) as { url: string };
      if (stopped) throw new Error("Slack was disconnected.");
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(url, { handshakeTimeout: 15_000 });
        socket = ws;
        let greeted = false;
        // After the computer slept or changed its network, a connection can look open while nothing comes through it.
        let heard = true;
        const check = setInterval(() => {
          if (!heard) return ws.terminate();
          heard = false;
          if (ws.readyState === WebSocket.OPEN) ws.ping();
        }, options.pingMs ?? PING_MS);
        ws.on("pong", () => (heard = true));
        ws.on("message", (data) => {
          heard = true;
          let frame: any;
          try {
            frame = JSON.parse(String(data));
          } catch {
            return;
          }
          if (frame.type === "hello") {
            greeted = true;
            resolve();
            return;
          }
          if (frame.type === "disconnect") {
            // Slack refreshes connections from time to time; Catervas opens a new one at once.
            ws.close();
            return;
          }
          // Every envelope is acknowledged at once, before it is handled, as Slack asks.
          if (typeof frame.envelope_id === "string") ws.send(JSON.stringify({ envelope_id: frame.envelope_id }));
          void handle(frame).catch(() => undefined);
        });
        ws.on("error", (error) => {
          if (!greeted) reject(new Error(`The connection to Slack failed: ${error.message}`));
        });
        ws.on("close", () => {
          clearInterval(check);
          if (socket === ws) socket = null;
          if (!greeted) reject(new Error("Slack closed the connection before it was ready."));
          else if (!stopped) void reconnect();
        });
      });
    }

    /**
     * Do `reach` until it works. It ends only when Slack refuses for good, such as for a token that was revoked, or
     * when this app is stopped. It once gave up after 33 seconds, and Slack then stayed off until the next start.
     */
    async function untilReached<T>(reach: () => Promise<T>): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        try {
          const reached = await reach();
          if (attempt >= QUIET_TRIES) handlers.away(null);
          return reached;
        } catch (error) {
          if (stopped || (error as { status?: number }).status === 400) throw error;
          if (attempt + 1 >= QUIET_TRIES) handlers.away((error as Error).message);
          await new Promise((resolve) => setTimeout(resolve, (options.waitMs ?? reachAgainAfter)(attempt)).unref());
          if (stopped) throw error;
        }
      }
    }

    async function reconnect(): Promise<void> {
      if (stopped) return;
      await untilReached(connect).catch((error: Error) => {
        if (!stopped) handlers.lost(error.message);
      });
    }

    const hasFileScopes = () => scopes !== null && SLACK_FILE_SCOPES.every((scope) => scopes!.includes(scope));

    async function carriesFiles(): Promise<boolean> {
      if (hasFileScopes()) return true;
      // The person may have approved the app again since; auth.test names the permissions as they are now.
      await call("auth.test", botToken, {}).catch(() => undefined);
      return hasFileScopes();
    }

    /** The files of a message, as Slack lists them, ready to be fetched with the bot token. */
    function filesOf(event: any): IncomingFile[] {
      const listed: any[] = Array.isArray(event.files) ? event.files : [];
      return listed
        .filter((file) => typeof file?.url_private_download === "string" || typeof file?.url_private === "string")
        .map((file) => ({
          name: String(file.name ?? file.title ?? "file"),
          bytes: Number(file.size ?? 0),
          download: async () => {
            const address = String(file.url_private_download ?? file.url_private);
            // A file that a person added from another service has that service's address, which must not get the token.
            if (!atSlack(address, base)) throw new Error("It is kept outside Slack. Attach the file itself.");
            const response = await fetch(address, { headers: { authorization: `Bearer ${botToken}` } });
            if (!response.ok) throw new Error(`Slack answered ${response.status}.`);
            // Without permission to read files, Slack answers with its sign-in page instead of the file.
            if ((response.headers.get("content-type") ?? "").startsWith("text/html")) throw new Error("Slack did not hand over the file.");
            return new Uint8Array(await response.arrayBuffer());
          },
        }));
    }

    async function reply(channelId: string, text: string | null): Promise<void> {
      if (text) await call("chat.postMessage", botToken, { channel: channelId, text, mrkdwn: true });
    }

    async function handle(frame: any): Promise<void> {
      if (frame.type === "events_api") {
        // The event sits under "event", as in Slack's Events API.
        const event = frame.payload?.event ?? frame.payload;
        if (event?.type !== "message" || event.channel_type !== "im") return;
        // The bot's own messages, and edits or joins, are not things a person wrote. A message with files is.
        if (event.bot_id || (event.subtype && event.subtype !== "file_share") || !event.user || event.user === botUserId) return;
        const channelId = String(event.channel);
        const files = filesOf(event).length > 0 && (await carriesFiles()) ? filesOf(event) : [];
        await reply(channelId, await handlers.message({ channelId, userId: String(event.user), text: String(event.text ?? ""), files }));
        return;
      }
      if (frame.type === "interactive" && frame.payload?.type === "block_actions") {
        const payload = frame.payload;
        const channelId = String(payload.channel?.id ?? payload.container?.channel_id ?? "");
        for (const action of payload.actions ?? []) {
          await reply(
            channelId,
            await handlers.button({ channelId, userId: String(payload.user?.id ?? ""), actionId: String(action.action_id) }),
          );
        }
      }
    }

    return {
      async start(patient = false) {
        const reach = <T>(from: () => Promise<T>) => (patient ? untilReached(from) : from());
        const who = await reach(() => call("auth.test", botToken, {})).catch((error: Error) => {
          throw new Error(error.message.replace("auth.test", "The bot token"));
        });
        botUserId = String(who.user_id);
        await reach(connect).catch((error: Error) => {
          throw new Error(error.message.replace("apps.connections.open", "The app-level token"));
        });
        return { botName: String(who.user), botUserId, teamName: String(who.team) };
      },
      carriesFiles,
      async upload(channelId, file) {
        if (!(await carriesFiles())) {
          return "This Slack app has not been allowed to post files yet.";
        }
        const where = await call("files.getUploadURLExternal", botToken, { filename: file.name, length: file.bytes.byteLength }, true);
        const sent = await fetch(String(where.upload_url), { method: "POST", body: Buffer.from(file.bytes) });
        if (!sent.ok) throw new Error(`Slack answered ${sent.status} to the file's bytes.`);
        await call("files.completeUploadExternal", botToken, {
          files: [{ id: String(where.file_id), title: file.name }],
          channel_id: channelId,
          ...(file.note ? { initial_comment: file.note } : {}),
        });
        return null;
      },
      async stop() {
        stopped = true;
        const open = socket;
        socket = null;
        open?.close();
      },
      async openDm(userId) {
        const answer = await call("conversations.open", botToken, { users: userId });
        return String(answer.channel.id);
      },
      async send(channelId, message) {
        const answer = await call("chat.postMessage", botToken, {
          channel: channelId,
          text: message.content,
          mrkdwn: true,
          ...(blocks(message) ? { blocks: blocks(message) } : {}),
        });
        return String(answer.ts);
      },
      async edit(channelId, messageId, message) {
        await call("chat.update", botToken, {
          channel: channelId,
          ts: messageId,
          text: message.content,
          // An edit without buttons takes them away, as when a question has been answered.
          blocks: blocks(message) ?? [],
        });
      },
      async userName(userId) {
        try {
          const answer = await call("users.info", botToken, { user: userId });
          return String(answer.user?.real_name || answer.user?.name || userId);
        } catch {
          return userId;
        }
      },
    };
  };
}

/** The Slack app Catervas asks a person to make for one agent, as a Slack app manifest. */
export function slackManifest(agentName: string): Record<string, unknown> {
  const name = `${agentName} (Catervas)`.slice(0, 35);
  return {
    _metadata: { major_version: 2 },
    display_information: {
      name,
      description: `Talk to the Catervas agent ${agentName}.`.slice(0, 140),
    },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: agentName.slice(0, 80), always_online: true },
    },
    oauth_config: { scopes: { bot: ["chat:write", "im:history", "im:write", "users:read", ...SLACK_FILE_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: ["message.im"] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's page that makes a new app from that manifest, filled in already. */
export function slackCreateUrl(agentName: string): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(agentName)))}`;
}
