import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import type { FakeAccounts } from "./fake-accounts.js";

/*
 * A stand-in for the phone relay (remote.catervas.com, catervas-ops `remote-relay/`), for the daemon's tests. It
 * speaks the same way: who may connect, the numbered frames, the control messages and the close codes. It keeps every
 * frame that passed, as somebody who took over the real relay could, so that a test can look for readable words.
 *
 * The same relay carries the browsers of the account, at addresses of their own: `new FakePhoneRelay(accounts,
 * "browsers")` stands in for that part. Its ticket names the computer and the browser, because the real one keeps both.
 */
const sha = (text: string) => createHash("sha256").update(text).digest("base64url");

interface Phone {
  socket: WebSocket;
  phone: string | null;
}
interface Meeting {
  computer: WebSocket;
  pairing: { hash: string; until: number } | null;
  phones: Map<number, Phone>;
}

export class FakePhoneRelay {
  origin = "";
  /** Each connection that was asked for, in order, such as "/computer". */
  readonly arrivals: string[] = [];
  /** Every frame that passed, with where it came from. */
  readonly frames: { from: "computer" | "phone"; bytes: Buffer }[] = [];
  /** A change to make to the next frame to a phone, to try a relay that cheats. */
  spoil: ((bytes: Buffer) => Buffer) | null = null;
  /** Let every phone in, whatever the account service says, as a relay in the wrong hands could. */
  letsAllIn = false;
  private channel = 0;
  private readonly meetings = new Map<string, Meeting>();
  private readonly sockets = new WebSocketServer({ noServer: true });
  private readonly server = http.createServer((_request, response) => response.writeHead(404).end());
  private port = 0;

  constructor(
    private readonly accounts: FakeAccounts,
    private readonly part: "phones" | "browsers" = "phones",
  ) {
    this.server.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url ?? "/", this.origin);
      this.arrivals.push(url.pathname);
      const accept = (then: (ws: WebSocket) => void) => this.sockets.handleUpgrade(request, socket, head, then);
      const host = part === "phones" ? "/computer" : "/dashboard-host";
      if (url.pathname === host) {
        const id = String(request.headers["x-catervas-computer"] ?? "");
        const proven = this.accounts.verify(id, String(request.headers["x-catervas-proof"] ?? ""), { htm: "GET", htu: this.origin + host, bh: sha("") });
        if (proven !== "ok") return void socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
        return accept((ws) => this.computer(id, ws));
      }
      if (part === "browsers" && url.pathname === "/dashboard") {
        const [computer, id] = /, ?token\.(.+)$/.exec(String(request.headers["sec-websocket-protocol"] ?? ""))?.[1]?.split(".") ?? [];
        return accept((ws) => (computer && id && (accounts.browsers.has(id) || this.letsAllIn) ? this.phone(computer, ws, id) : ws.close(4403)));
      }
      if (part === "phones" && url.pathname === "/phone") {
        const id = url.searchParams.get("id") ?? "";
        const computer = url.searchParams.get("computer") ?? "";
        const proven = this.accounts.verifyPhone(id, computer, url.searchParams.get("proof") ?? "", { htm: "GET", htu: `${this.origin}/phone`, bh: sha(`computer=${computer}&id=${id}`) });
        return accept((ws) => (proven || this.letsAllIn ? this.phone(computer, ws, id) : ws.close(4403)));
      }
      if (part === "phones" && url.pathname === "/pair") {
        const computer = url.searchParams.get("computer") ?? "";
        const pairing = this.meetings.get(computer)?.pairing;
        const known = pairing && pairing.until > Date.now() && pairing.hash === sha(url.searchParams.get("ticket") ?? "");
        return accept((ws) => (known ? this.phone(computer, ws, null) : ws.close(4403)));
      }
      socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
    this.origin = `http://127.0.0.1:${this.port}`;
    if (this.part === "phones") this.accounts.relay = this.origin;
    else this.accounts.dashboardRelay = this.origin;
    return this;
  }

  /** Stop, as when catervas.com is down. `start` brings it back at the same address. */
  async stop(): Promise<void> {
    for (const socket of this.sockets.clients) socket.terminate();
    this.meetings.clear();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  online(): number {
    return this.meetings.size;
  }

  /** The person removed a phone on their account page: the relay learns it at its next look, and tells the computer. */
  removed(phone: string): void {
    this.accounts.phones.delete(phone);
    for (const meeting of this.meetings.values()) {
      for (const each of meeting.phones.values()) if (each.phone === phone) each.socket.close(4403);
      meeting.computer.send(JSON.stringify({ type: "removed", phone }));
    }
  }

  /** Say that a phone was removed, though it was not, as a relay in the wrong hands could. */
  claimRemoved(phone: string): void {
    for (const { computer } of this.meetings.values()) computer.send(JSON.stringify({ type: "removed", phone }));
  }

  /** Say something to every computer, in any words. */
  tell(text: string): void {
    for (const { computer } of this.meetings.values()) computer.send(text);
  }

  /** Give the computer a frame that no phone sent, as a relay in the wrong hands could. */
  forge(channel: number, bytes: Buffer, open?: "pair" | "phone"): void {
    for (const { computer } of this.meetings.values()) {
      if (open) computer.send(JSON.stringify({ type: "open", channel, kind: open, phone: "phn_forged" }));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(channel);
      computer.send(Buffer.concat([head, bytes]));
    }
  }

  private computer(id: string, ws: WebSocket): void {
    this.meetings.get(id)?.computer.close(4409);
    const meeting: Meeting = { computer: ws, pairing: null, phones: new Map() };
    this.meetings.set(id, meeting);
    ws.on("message", (data: Buffer, binary: boolean) => {
      if (binary) {
        const bytes = data.subarray(4);
        this.frames.push({ from: "computer", bytes: Buffer.from(bytes) });
        const spoil = this.spoil;
        this.spoil = null;
        meeting.phones.get(data.readUInt32BE(0))?.socket.send(spoil ? spoil(Buffer.from(bytes)) : bytes);
        return;
      }
      const message = JSON.parse(data.toString("utf8")) as { type: string; hash: string; until: number; channel: number; code: number };
      if (message.type === "pair") meeting.pairing = { hash: message.hash, until: message.until };
      else if (message.type === "pair-end") meeting.pairing = null;
      else if (message.type === "close") {
        meeting.phones.get(message.channel)?.socket.close(message.code);
        meeting.phones.delete(message.channel);
      }
    });
    ws.on("close", () => {
      if (this.meetings.get(id) === meeting) this.meetings.delete(id);
      for (const each of meeting.phones.values()) each.socket.close(4404);
    });
  }

  private phone(computer: string, ws: WebSocket, phone: string | null): void {
    const meeting = this.meetings.get(computer);
    if (!meeting) return ws.close(4404);
    // A phone that comes back leaves a dead connection behind.
    if (phone !== null) for (const each of meeting.phones.values()) if (each.phone === phone) each.socket.close(4409);
    const channel = ++this.channel;
    meeting.phones.set(channel, { socket: ws, phone });
    meeting.computer.send(JSON.stringify({ type: "open", channel, kind: phone === null ? "pair" : "phone", ...(phone !== null && { phone }) }));
    ws.on("message", (data: Buffer) => {
      this.frames.push({ from: "phone", bytes: Buffer.from(data) });
      const head = Buffer.alloc(4);
      head.writeUInt32BE(channel);
      meeting.computer.send(Buffer.concat([head, data]));
    });
    ws.on("close", () => {
      if (meeting.phones.delete(channel)) meeting.computer.send(JSON.stringify({ type: "closed", channel }));
    });
  }
}
