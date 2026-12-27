import fs from "node:fs";
import path from "node:path";

/** Where Linux keeps what it knows of its programs and of each container's limits. */
export interface SystemFiles {
  proc: string;
  cgroups: string;
}

/** A running container: its long name, and the number that its first program has on the computer that Docker runs on. */
export interface Place {
  id: string;
  pid: number;
}

const read = (...parts: string[]) => fs.promises.readFile(path.join(...parts), "latin1");

/**
 * The container's own group in the second version of Linux's groups. It fails when that number is another program's
 * here, as where Docker runs in a virtual machine of its own (macOS, Docker Desktop), or when the container has ended.
 */
async function groupOf(files: SystemFiles, place: Place): Promise<string> {
  const group = /^0::(\/.*)$/m.exec(await read(files.proc, String(place.pid), "cgroup"))?.[1];
  if (place.id.length !== 64 || !group?.includes(place.id)) throw new Error("Not the agent's container.");
  return group;
}

/**
 * Every port on which a program of the agent listens in its container, from the list that Linux keeps of the
 * container's network. Null when the list cannot be read or can mean something else than `lsof` in the container says.
 * The runner listens on `runnerPort` in every container, so a list without it does not tell the truth, and its user is
 * the agent's user: `lsof` shows only that user's programs. As the administrator, a port of Docker itself looks the same.
 */
export async function portsOf(files: SystemFiles, place: Place, runnerPort: number): Promise<number[] | null> {
  try {
    const net = path.join(files.proc, String(place.pid), "net");
    const tables = await Promise.all([
      read(net, "tcp"),
      read(net, "tcp6").catch((error: NodeJS.ErrnoException) => {
        // A computer without the newer kind of address has no such list.
        if (error.code === "ENOENT") return "";
        throw error;
      }),
    ]);
    // Checked after the read: a number goes to another program only after the container ended.
    await groupOf(files, place);
    // The columns: number, own address, other address, state (0A is listening), three more, and the user.
    const listening = tables.flatMap((table) =>
      table.split("\n").flatMap((line) => {
        const [, address = "", , state, , , , user] = line.trim().split(/\s+/);
        return state === "0A" ? [{ port: Number.parseInt(address.slice(address.lastIndexOf(":") + 1), 16), user }] : [];
      }),
    );
    const user = listening.find(({ port }) => port === runnerPort)?.user;
    if (user === undefined || user === "0") return null;
    return listening.filter((each) => each.user === user).map(({ port }) => port);
  } catch {
    return null;
  }
}

/** The processor time the container used since its start, in microseconds, and its memory as `docker stats` counts it. */
export async function usedBy(files: SystemFiles, place: Place): Promise<{ cpuMicros: number; memoryBytes: number } | null> {
  try {
    const group = path.join(files.cgroups, await groupOf(files, place));
    const [cpu, memory, parts] = await Promise.all([read(group, "cpu.stat"), read(group, "memory.current"), read(group, "memory.stat")]);
    const cpuMicros = Number(/^usage_usec (\d+)$/m.exec(cpu)?.[1]);
    const inactive = Number(/^inactive_file (\d+)$/m.exec(parts)?.[1]);
    const all = Number.parseInt(memory, 10);
    if (![cpuMicros, inactive, all].every(Number.isFinite)) return null;
    return { cpuMicros, memoryBytes: inactive < all ? all - inactive : all };
  } catch {
    return null;
  }
}
