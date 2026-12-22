import net from "node:net";
import type { Duplex } from "node:stream";

/**
 * The only way out of the app's window. The window sends every request to this small SOCKS 5 server, and the server
 * carries those for the dashboard's own address through the connection to Catervas and refuses all others. So the
 * window cannot reach the internet or any other program, whatever is shown in it, and no other program on Windows can
 * answer in the place of Catervas.
 */
export interface Door {
  port: number;
  close(): void;
}

const LOCAL = new Set(["127.0.0.1", "localhost", "::1", "0:0:0:0:0:0:0:1"]);

/** `reach` connects to the dashboard, or fails. `allowed` is the dashboard's port now. */
export function openDoor(reach: (port: number) => Promise<Duplex>, allowed: () => number | null): Promise<Door> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    void answer(socket, reach, allowed).catch(() => socket.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () => {
          server.close();
          for (const socket of sockets) socket.destroy();
        },
      }),
    );
  });
}

/** Read exactly `count` bytes. */
async function take(socket: net.Socket, count: number): Promise<Buffer> {
  for (;;) {
    const bytes = socket.read(count) as Buffer | null;
    if (bytes !== null) {
      if (bytes.length < count) throw new Error("The connection ended early.");
      return bytes;
    }
    if (socket.destroyed || socket.readableEnded) throw new Error("The connection ended early.");
    await new Promise<void>((resolve) => {
      const done = () => {
        socket.off("readable", done);
        socket.off("close", done);
        resolve();
      };
      socket.once("readable", done);
      socket.once("close", done);
    });
  }
}

const OK = 0;
const REFUSED_BY_RULE = 2;
const REFUSED = 5;
const NOT_KNOWN = 7;

async function answer(socket: net.Socket, reach: (port: number) => Promise<Duplex>, allowed: () => number | null): Promise<void> {
  const [version, ways] = await take(socket, 2);
  if (version !== 5) return void socket.destroy();
  await take(socket, ways!);
  socket.write(Buffer.from([5, 0]));
  const [, command, , kind] = await take(socket, 4);
  let host: string;
  if (kind === 1) host = [...(await take(socket, 4))].join(".");
  else if (kind === 3) host = (await take(socket, (await take(socket, 1))[0]!)).toString("latin1");
  else if (kind === 4) host = (await take(socket, 16)).toString("hex").replace(/(.{4})(?=.)/g, "$1:").replace(/0{1,3}(?=[0-9a-f])/g, "");
  else return void socket.destroy();
  const port = (await take(socket, 2)).readUInt16BE(0);
  const say = (code: number) => socket.write(Buffer.from([5, code, 0, 1, 127, 0, 0, 1, 0, 0]));
  if (command !== 1) return void (say(NOT_KNOWN), socket.end());
  if (!LOCAL.has(host) || port !== allowed()) return void (say(REFUSED_BY_RULE), socket.end());
  let far: Duplex;
  try {
    far = await reach(port);
  } catch {
    return void (say(REFUSED), socket.end());
  }
  far.on("error", () => socket.destroy());
  far.once("close", () => socket.destroy());
  socket.once("close", () => far.destroy());
  if (socket.destroyed) return void far.destroy();
  say(OK);
  socket.setNoDelay(true);
  socket.pipe(far).pipe(socket);
}
