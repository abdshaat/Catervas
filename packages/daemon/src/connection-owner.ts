import fs from "node:fs";
import os from "node:os";
import type { Socket } from "node:net";

/**
 * Which user of this computer made a connection. An address on 127.0.0.1 is open to every user of the computer, so
 * Catervas asks Linux who is at the other end, and refuses another user before it reads anything else (security audit
 * of 25 December 2026). A Mac gives no such answer to an ordinary program, so there the secrets alone decide.
 */
const TABLES = ["/proc/net/tcp", "/proc/net/tcp6"];
const ESTABLISHED = "01";

/** One end of a connection. */
export interface End {
  address: string;
  port: number;
}

/** An address as these tables write it: "0100007F" for 127.0.0.1. Null for one that is not of the older kind (IPv4). */
function inTable(address: string): string | null {
  const parts = address.replace(/^::ffff:/i, "").split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  // The tables hold the number as this kind of processor keeps it.
  const bytes = os.endianness() === "LE" ? parts.reverse() : parts;
  return bytes.map((part) => part.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * The user and the state of the connection from one end to another, or null when the table has none. Both addresses
 * count as they are: a program can also come from 127.0.0.2 or from the computer's own address on the network.
 */
export function connectionIn(table: string, from: End, to: End): { uid: number; state: string } | null {
  const [there, here] = [inTable(from.address), inTable(to.address)];
  if (there === null || here === null) return null;
  const is = (text: string, address: string, port: number) => {
    const [found, foundPort] = text.split(":");
    // A program can use the newer kind of address that stands for one of the older kind. It ends in the same way.
    return found !== undefined && foundPort !== undefined && (found === address || (found.length === 32 && found.endsWith(address))) && parseInt(foundPort, 16) === port;
  };
  for (const line of table.split("\n").slice(1)) {
    const [, local, remote, state, , , , uid] = line.trim().split(/\s+/);
    if (!local || !remote || !state || uid === undefined) continue;
    if (is(local, there, from.port) && is(remote, here, to.port)) return { uid: Number(uid), state };
  }
  return null;
}

/**
 * Whether the other end belongs to another user. The system's own user is let in: under Windows, a browser reaches
 * Linux through a program of that user. Linux also names that user for a connection whose program closed it already, so
 * this holds only while the connection is open.
 */
export function isForeign(found: { uid: number; state: string }, me: number): boolean {
  if (found.uid === me) return false;
  return !(found.uid === 0 && found.state === ESTABLISHED);
}

/** Linux under Windows. There a browser of Windows can reach Linux without a program of Linux, so no table names it. */
const UNDER_WINDOWS = process.platform === "linux" && /microsoft/i.test(os.release());
/** Linux gives a long table in parts, and a line can be left out when the table changes meanwhile. */
const LOOKS = 3;

const known = new WeakMap<Socket, boolean>();

export function fromAnotherUser(socket: Socket, read: (file: string) => string = (file) => fs.readFileSync(file, "utf8"), underWindows = UNDER_WINDOWS): boolean {
  if (process.platform !== "linux" || typeof process.getuid !== "function") return false;
  const before = known.get(socket);
  if (before !== undefined) return before;
  const { remoteAddress, remotePort, localAddress, localPort } = socket;
  // The connection ended already, so nobody gets an answer.
  if (remoteAddress === undefined || remotePort === undefined || localAddress === undefined || localPort === undefined) return true;
  const from = { address: remoteAddress, port: remotePort };
  const to = { address: localAddress, port: localPort };
  let found: ReturnType<typeof connectionIn> = null;
  let tables = 0;
  for (let look = 0; look < LOOKS && found === null; look++) {
    for (const file of TABLES) {
      try {
        found ??= connectionIn(read(file), from, to);
        tables++;
      } catch {
        // This Linux does not give the table.
      }
    }
  }
  // Whoever reaches 127.0.0.1 is on this computer, so Linux names them. One that it does not name is refused.
  const foreign = found === null ? tables > 0 && !underWindows : isForeign(found, process.getuid());
  known.set(socket, foreign);
  return foreign;
}
