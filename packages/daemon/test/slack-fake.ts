import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * A stand-in for Slack: its Web API over HTTP and its Socket Mode connection
 * over a WebSocket, answering the way docs.slack.dev describes. Several Slack
 * apps can live in it at once, each with its own tokens, as each agent has its
 * own app. Tests send direct messages and press buttons as people would.
 */

export interface FakeApp {
  appToken: string;
  botToken: string;
  botUserId: string;
  botName: string;
  team: string;
  /** The bot token's permissions, which every answer names in its x-oauth-scopes header. */
  scopes: string[];
}

/** A file posted by an app with files.completeUploadExternal. */
export interface Uploaded {
  channel: string;
  name: string;
  bytes: Buffer;
  comment: string | undefined;
  by: string;
}

export interface Posted {
  channel: string;
  ts: string;
  text: string;
  blocks: any[] | undefined;
  /** The bot token that posted it, to tell apps apart. */
  by: string;
}

export class FakeSlack {
  readonly apps: FakeApp[] = [];
  readonly messages: Posted[] = [];
  readonly uploads: Uploaded[] = [];
  /** Files people attached, served at their private address to a bot that may read files. */
  private readonly files = new Map<string, { name: string; bytes: Buffer }>();
  /** Files whose bytes an app sent to the upload address, waiting to be completed. */
  private readonly pending = new Map<string, { name: string; bytes: Buffer | null }>();
  private fileNumber = 0;
  /** Envelope ids that the app has acknowledged. */
  readonly acks = new Set<string>();
  private readonly sockets = new Map<string, WebSocket>();
  private server!: http.Server;
  private wss!: WebSocketServer;
  private ts = 1000;
  private envelope = 0;
  url = "";
  /** Slack cannot be reached, as when the computer has no network. */
  away = false;
  /** Slack answers only after this, as on a slow connection. */
  slow: Promise<void> | null = null;
  /** How many calls wait for an answer. */
  waiting = 0;
  /** How many event connections were opened. */
  opened = 0;

  addApp(name: string): FakeApp {
    const n = this.apps.length + 1;
    const app = {
      appToken: `xapp-${n}-secret`,
      botToken: `xoxb-${n}-secret`,
      botUserId: `UBOT${n}`,
      botName: name,
      team: "Catervas",
      scopes: ["chat:write", "im:history", "im:write", "users:read", "files:read", "files:write"],
    };
    this.apps.push(app);
    return app;
  }

  async start(): Promise<void> {
    this.server = http.createServer((request, response) => void this.api(request, response));
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on("upgrade", (request, socket, head) => {
      if (this.away) return void socket.destroy();
      this.opened += 1;
      const token = new URL(request.url ?? "", "http://x").searchParams.get("app") ?? "";
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.sockets.set(token, ws);
        ws.on("message", (data) => {
          const frame = JSON.parse(String(data));
          if (frame.envelope_id) this.acks.add(frame.envelope_id);
        });
        ws.send(JSON.stringify({ type: "hello", num_connections: 1, connection_info: { app_id: "A1" } }));
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Whether an app's event connection is open. */
  connected(app: FakeApp): boolean {
    return this.sockets.get(app.appToken)?.readyState === 1;
  }

  /** The network goes: open connections end, and nothing is answered until `away` is false again. */
  leave(): void {
    this.away = true;
    for (const ws of this.sockets.values()) ws.terminate();
  }

  /** The connection stays open for the app, but nothing comes through it any more, as after the computer slept. */
  silence(app: FakeApp): void {
    this.sockets.get(app.appToken)!.pause();
  }

  /** Slack asks the app to reconnect, as it does from time to time. */
  refresh(app: FakeApp): void {
    this.sockets.get(app.appToken)?.send(JSON.stringify({ type: "disconnect", reason: "refresh_requested" }));
  }

  /** A person sends the app's bot a direct message. Returns the envelope id. */
  dm(app: FakeApp, user: string, text: string): string {
    const id = `env-${++this.envelope}`;
    this.sockets.get(app.appToken)!.send(
      JSON.stringify({
        envelope_id: id,
        type: "events_api",
        accepts_response_payload: false,
        payload: {
          type: "event_callback",
          event: { type: "message", channel_type: "im", channel: `D-${app.botUserId}-${user}`, user, text, ts: `${++this.ts}.0` },
        },
      }),
    );
    return id;
  }

  /** A person sends the bot a direct message with files attached, as Slack sends a message of the kind file_share. */
  dmFiles(app: FakeApp, user: string, text: string, files: { name: string; bytes: Uint8Array; size?: number }[]): string {
    const id = `env-${++this.envelope}`;
    const listed = files.map((file) => {
      const fileId = `F${++this.fileNumber}`;
      this.files.set(fileId, { name: file.name, bytes: Buffer.from(file.bytes) });
      return { id: fileId, name: file.name, size: file.size ?? file.bytes.byteLength, url_private_download: `${this.url}/files/${fileId}/download/${encodeURIComponent(file.name)}` };
    });
    this.sockets.get(app.appToken)!.send(
      JSON.stringify({
        envelope_id: id,
        type: "events_api",
        payload: {
          type: "event_callback",
          event: { type: "message", subtype: "file_share", channel_type: "im", channel: `D-${app.botUserId}-${user}`, user, text, files: listed, ts: `${++this.ts}.0` },
        },
      }),
    );
    return id;
  }

  /** A person presses a button under one of the bot's messages. */
  press(app: FakeApp, user: string, message: Posted, actionId: string): string {
    const id = `env-${++this.envelope}`;
    this.sockets.get(app.appToken)!.send(
      JSON.stringify({
        envelope_id: id,
        type: "interactive",
        payload: {
          type: "block_actions",
          user: { id: user },
          channel: { id: message.channel },
          message: { ts: message.ts },
          actions: [{ action_id: actionId, value: actionId }],
        },
      }),
    );
    return id;
  }

  /** What one app's bot has said in the direct messages with a person, as it shows now. */
  said(app: FakeApp, user: string): string[] {
    return this.messages.filter((each) => each.channel === `D-${app.botUserId}-${user}` && each.by === app.botToken).map((each) => each.text);
  }

  private async api(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    this.waiting += 1;
    await this.slow;
    this.waiting -= 1;
    if (this.away) return void request.socket.destroy();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    const byBot = this.apps.find((app) => app.botToken === token);
    const byApp = this.apps.find((app) => app.appToken === token);
    const url = request.url ?? "";
    // A file a person attached: given to a bot that may read files, and otherwise Slack's sign-in page.
    const file = /^\/files\/(F\d+)\//.exec(url);
    if (file) {
      const found = this.files.get(file[1]!);
      if (!found || !byBot?.scopes.includes("files:read")) {
        response.setHeader("content-type", "text/html");
        return void response.end("<html>Sign in to Slack</html>");
      }
      response.setHeader("content-type", "application/octet-stream");
      return void response.end(found.bytes);
    }
    // The address an app sends a file's bytes to, which files.getUploadURLExternal gave it.
    const upload = /^\/upload\/(F\d+)$/.exec(url);
    if (upload) {
      const waiting = this.pending.get(upload[1]!);
      if (!waiting) return void response.writeHead(404).end();
      waiting.bytes = raw;
      return void response.end("OK - 1");
    }
    const body = raw.toString("utf8");
    const form = (request.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded");
    const args: any = form ? Object.fromEntries(new URLSearchParams(body)) : body ? JSON.parse(body) : {};
    const method = url.replace(/^\/api\//, "");
    const send = (answer: object) => {
      response.setHeader("content-type", "application/json");
      if (byBot) response.setHeader("x-oauth-scopes", byBot.scopes.join(","));
      response.end(JSON.stringify(answer));
    };
    switch (method) {
      case "files.getUploadURLExternal": {
        if (!byBot) return send({ ok: false, error: "invalid_auth" });
        if (!byBot.scopes.includes("files:write")) return send({ ok: false, error: "missing_scope" });
        // Slack takes only form fields here.
        if (!form) return send({ ok: false, error: "invalid_arguments" });
        const fileId = `F${++this.fileNumber}`;
        this.pending.set(fileId, { name: String(args.filename), bytes: null });
        return send({ ok: true, upload_url: `${this.url}/upload/${fileId}`, file_id: fileId });
      }
      case "files.completeUploadExternal": {
        if (!byBot) return send({ ok: false, error: "invalid_auth" });
        for (const each of args.files as { id: string; title?: string }[]) {
          const waiting = this.pending.get(each.id);
          if (!waiting?.bytes) return send({ ok: false, error: "file_not_found" });
          this.uploads.push({ channel: String(args.channel_id), name: waiting.name, bytes: waiting.bytes, comment: args.initial_comment, by: token });
          this.pending.delete(each.id);
        }
        return send({ ok: true, files: args.files });
      }
      case "auth.test":
        return send(byBot ? { ok: true, user_id: byBot.botUserId, user: byBot.botName, team: byBot.team } : { ok: false, error: "invalid_auth" });
      case "apps.connections.open":
        return send(byApp ? { ok: true, url: `${this.url.replace("http", "ws")}/link?app=${byApp.appToken}` } : { ok: false, error: "invalid_auth" });
      case "conversations.open":
        return send(byBot ? { ok: true, channel: { id: `D-${byBot.botUserId}-${args.users}` } } : { ok: false, error: "invalid_auth" });
      case "users.info":
        return send({ ok: true, user: { id: args.user, name: args.user, real_name: `Person ${args.user}` } });
      case "chat.postMessage": {
        if (!byBot) return send({ ok: false, error: "invalid_auth" });
        const ts = `${++this.ts}.0`;
        this.messages.push({ channel: args.channel, ts, text: args.text, blocks: args.blocks, by: token });
        return send({ ok: true, channel: args.channel, ts });
      }
      case "chat.update": {
        if (!byBot) return send({ ok: false, error: "invalid_auth" });
        if (String(args.text).length > 4000) return send({ ok: false, error: "msg_too_long" });
        const found = this.messages.find((each) => each.channel === args.channel && each.ts === args.ts);
        if (!found) return send({ ok: false, error: "message_not_found" });
        found.text = args.text;
        found.blocks = args.blocks;
        return send({ ok: true, channel: args.channel, ts: args.ts });
      }
      default:
        return send({ ok: false, error: "unknown_method" });
    }
  }
}
