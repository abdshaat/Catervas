import { EventEmitter } from "node:events";
import net from "node:net";
import WebSocket from "ws";
import {
  onLines,
  writeLine,
  type DaemonFrame,
  type RunnerAddress,
  type RunnerFrame,
  type RunnerRequest,
  type StoredEvent,
} from "@catervas/core";

const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 60_000;

interface RunnerClientEvents {
  event: [StoredEvent];
  exit: [number | null];
  close: [];
}

/** A request that reached the harness, which refused it. Other failures are timeouts and broken links. */
export class RequestRefused extends Error {}

/** One connection to a runner, whatever carries it: a socket or a WebSocket. */
interface Link {
  send(frame: DaemonFrame): void;
  destroy(): void;
}

/**
 * Open a connection to a runner. Each frame that comes is given to `onText`;
 * `onOpen` runs once the connection is made, `onError` if it fails and
 * `onClose` when it ends.
 */
function openLink(
  address: RunnerAddress,
  handlers: { onOpen: () => void; onText: (text: string) => void; onError: (error: Error) => void; onClose: () => void; together?: (work: () => void) => void },
): Link {
  if (address.kind === "ws") {
    const socket = new WebSocket(`ws://${address.host.includes(":") ? `[${address.host}]` : address.host}:${address.port}/`);
    socket.on("open", handlers.onOpen);
    socket.on("error", handlers.onError);
    socket.on("close", handlers.onClose);
    socket.on("message", (data, isBinary) => {
      if (!isBinary) handlers.onText(data.toString());
    });
    return {
      send: (frame) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
      },
      destroy: () => socket.terminate(),
    };
  }
  const socket = address.kind === "unix" ? net.connect(address.path) : net.connect({ host: address.host, port: address.port });
  // A small message goes at once. Without this the system holds it back until the other end answered the one before,
  // which came to 20 to 40 ms for each message to an agent in a container.
  if (address.kind !== "unix") socket.setNoDelay(true);
  socket.once("connect", handlers.onOpen);
  socket.on("error", handlers.onError);
  socket.on("close", handlers.onClose);
  onLines(socket, handlers.onText, handlers.together);
  return {
    send: (frame) => void writeLine(socket, frame),
    destroy: () => socket.destroy(),
  };
}

/** The daemon's end of the link to one agent's runner. */
export class RunnerClient extends EventEmitter<RunnerClientEvents> {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();

  private link!: Link;

  private constructor() {
    super();
  }

  /**
   * Connect to a runner and ask for every event after `after`. Events start
   * arriving as soon as this resolves, so add listeners in `onConnected`.
   * `together` is given the work on all the frames that arrived at once.
   * A runner that greets as another agent than `agentId` is refused.
   */
  static connect(
    address: RunnerAddress,
    after: number,
    onConnected: (client: RunnerClient) => void,
    together?: (work: () => void) => void,
    agentId?: string,
  ): Promise<RunnerClient> {
    return new Promise((resolve, reject) => {
      const client = new RunnerClient();
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.link.destroy();
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error("The agent's runner did not answer.")), CONNECT_TIMEOUT_MS);
      client.link = openLink(address, {
        // The runner answers nothing until it has seen the secret. Only one from before sockets had a secret has none.
        onOpen: () => {
          if (address.token !== undefined) client.send({ t: "auth", token: address.token });
        },
        onError: fail,
        onClose: () => {
          fail(new Error("The agent's runner closed the connection."));
          client.onClose();
        },
        together,
        onText: (line) => {
          let frame: RunnerFrame;
          try {
            frame = JSON.parse(line) as RunnerFrame;
          } catch {
            return;
          }
          if (frame.t === "hello") {
            if (settled) return;
            if (agentId !== undefined && frame.agentId !== agentId) return fail(new Error("The runner that answered belongs to another agent."));
            settled = true;
            clearTimeout(timer);
            onConnected(client);
            client.send({ t: "attach", after });
            resolve(client);
            return;
          }
          client.onFrame(frame);
        },
      });
    });
  }

  request<M extends RunnerRequest["method"]>(
    method: M,
    params: Extract<RunnerRequest, { method: M }>["params"],
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<any> {
    if (this.closed) return Promise.reject(new Error("The agent is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The agent took too long to answer."));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ t: "req", id, method, params } as DaemonFrame);
    });
  }

  /** Tell the runner which events are safely stored, so it can forget them. */
  ack(seq: number): void {
    this.send({ t: "ack", seq });
  }

  /** Disconnect without stopping the agent. */
  close(): void {
    this.link.destroy();
    this.onClose();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private send(frame: DaemonFrame): void {
    this.link.send(frame);
  }

  private onFrame(frame: RunnerFrame): void {
    if (frame.t === "event") {
      const { t: _t, ...stored } = frame;
      this.emit("event", stored);
    } else if (frame.t === "res") {
      const waiting = this.pending.get(frame.id);
      if (!waiting) return;
      this.pending.delete(frame.id);
      clearTimeout(waiting.timer);
      if (frame.ok) waiting.resolve(frame.result);
      else waiting.reject(frame.refused ? new RequestRefused(frame.error) : new Error(frame.error));
    } else if (frame.t === "exit") {
      this.emit("exit", frame.code);
    }
  }

  private onClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error("The agent stopped."));
    }
    this.pending.clear();
    this.emit("close");
  }
}
