import fs from "node:fs";
import type { Socket } from "node:net";

/**
 * Which user of this computer made a connection. An address on 127.0.0.1 is open to every user of the computer, so
 * Catervas asks Linux who is at the other end, and refuses another user before it reads anything else (security audit
 * of 25 December 2026). A Mac gives no such answer to an ordinary program, so there the secrets alone decide.
 */
const TABLES = ["/proc/net/tcp", "/proc/net/tcp6"];
/** 127.0.0.1 as these tables write it, also at the end of an IPv6 address that stands for it. */
const LOOPBACK = "0100007F";
const ESTABLISHED = "01";

/** The user and the state of the connection from one port of 127.0.0.1 to another, or null when the table has none. */
export function connectionIn(table: string, from: number, to: number): { uid: number; state: string } | null {
  for (const line of table.split("\n").slice(1)) {
    const [, local, remote, state, , , , uid] = line.trim().split(/\s+/);
    if (!local || !remote || !state || uid === undefined) continue;
    const [here, herePort] = local.split(":");
    const [there, therePort] = remote.split(":");
    if (here?.endsWith(LOOPBACK) && there?.endsWith(LOOPBACK) && parseInt(herePort!, 16) === from && parseInt(therePort!, 16) === to) return { uid: Number(uid), state };
  }
  return null;
}

/**
 * Whether the other end belongs to another user. The system's own user is let in: under Windows, a browser reaches
 * Linux through a program of that user. Linux also names that user for a connection whose program closed it already, so
 * this holds only while the connection is open. What the tables do not name is not of this computer's users.
 */
export function isForeign(found: { uid: number; state: string } | null, me: number): boolean {
  if (found === null || found.uid === me) return false;
  return !(found.uid === 0 && found.state === ESTABLISHED);
}

const known = new WeakMap<Socket, boolean>();

export function fromAnotherUser(socket: Socket, read: (file: string) => string = (file) => fs.readFileSync(file, "utf8")): boolean {
  if (process.platform !== "linux" || typeof process.getuid !== "function") return false;
  const before = known.get(socket);
  if (before !== undefined) return before;
  const { remotePort, localPort } = socket;
  if (remotePort === undefined || localPort === undefined) return false;
  let found: ReturnType<typeof connectionIn> = null;
  for (const file of TABLES) {
    try {
      found ??= connectionIn(read(file), remotePort, localPort);
    } catch {
      // This Linux does not give the table.
    }
  }
  const foreign = isForeign(found, process.getuid());
  known.set(socket, foreign);
  return foreign;
}
