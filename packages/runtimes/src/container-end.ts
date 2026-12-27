import fs from "node:fs";
import path from "node:path";

/** How often the end of a container's programs is looked for. */
const LOOK_MS = 10;

/**
 * Follow the first program of a container in Linux's own lists (`proc`). When it is gone, every program of the
 * container is: Linux ends all the others before it lets the first one go.
 *
 * Null where that program is not on this computer, as where Docker runs in a virtual machine of its own (macOS, Docker
 * Desktop): the number then belongs to nobody or to another program here, whose group does not name the container.
 * Otherwise a function that answers once it is gone, or never when `leave` is called first.
 */
export function programOf(proc: string, pid: number, containerId: string): { ended: Promise<void>; leave: () => void } | null {
  const folder = path.join(proc, String(pid));
  const itself = () => fs.readFileSync(path.join(folder, "cgroup"), "latin1").includes(containerId);
  try {
    if (containerId.length !== 64 || !itself()) return null;
  } catch {
    return null;
  }
  let timer: NodeJS.Timeout;
  const ended = new Promise<void>((resolve) => {
    timer = setInterval(() => {
      try {
        // "Z" is a program that ended and whose end was not read yet. The name before it can hold any sign.
        const stat = fs.readFileSync(path.join(folder, "stat"), "latin1");
        if (!/^[ZX]/.test(stat.slice(stat.lastIndexOf(")") + 2)) && itself()) return;
      } catch (error) {
        // ESRCH is a program that ended during the read. Anything else says nothing about its end.
        if (!["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
      }
      clearInterval(timer);
      resolve();
    }, LOOK_MS);
  });
  return { ended, leave: () => clearInterval(timer) };
}
