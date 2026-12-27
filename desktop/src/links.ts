import net from "node:net";
import type { Duplex } from "node:stream";

/**
 * Links that leave the app's window. Agents write many of the links that the dashboard shows, so only ordinary web
 * addresses are opened, always in the person's own browser and never in the app.
 */
export function outsideLink(address: string): URL | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol === "mailto:") return url;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // A name and password before the host are a way to make an address look like another one.
  if (url.username !== "" || url.password !== "") return null;
  return url;
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * The ports of this computer that the browser goes to for a link: its own, for a preview an agent serves, and the
 * one that a sign-in page comes back to, which the page's address names.
 */
export function localPorts(url: URL): number[] {
  const ports = new Set<number>();
  const add = (each: URL) => {
    const port = Number(each.port);
    if (LOCAL.test(each.hostname) && port >= 1024) ports.add(port);
  };
  add(url);
  // "return" is the name at accounts.catervas.com, where a sign-in to a Catervas account begins.
  for (const name of ["redirect_uri", "redirect_url", "return"]) {
    try {
      add(new URL(url.searchParams.get(name) ?? ""));
    } catch {
      // It names no address to come back to.
    }
  }
  return [...ports];
}

/** Whether a page is a step of a sign-in, so that its end brings the app back to the front. No other link does that. */
export function isSignIn(url: URL): boolean {
  if (["redirect_uri", "redirect_url", "return"].some((name) => url.searchParams.has(name))) return true;
  // GitHub and OpenAI have a page where the person types a code, and GitHub one for the access to repositories.
  return /\/device$/.test(url.pathname) || (url.hostname === "github.com" && /^\/apps\/[^/]+\/installations\//.test(url.pathname));
}

/**
 * Makes ports inside Linux reachable for the browser on Windows. Windows does this by itself on most computers. Where
 * it does not, the app listens at the same port, on this computer only, and carries each connection over its own.
 */
export class Ports {
  private readonly carried = new Map<number, net.Server>();

  constructor(private readonly reach: (port: number) => Promise<Duplex>) {}

  /** Make sure of one port. Windows gets a moment, because it notices a new program inside Linux with a delay. */
  async open(port: number, patienceMs = 1_500): Promise<"already" | "carried" | "refused"> {
    if (this.carried.has(port)) return "carried";
    for (const until = Date.now() + patienceMs; ; await new Promise((resolve) => setTimeout(resolve, 250))) {
      if (await answers(port)) return "already";
      if (Date.now() >= until) break;
    }
    return new Promise((resolve) => {
      const server = net.createServer({ allowHalfOpen: true }, (socket) => {
        socket.on("error", () => socket.destroy());
        this.reach(port).then(
          (far) => {
            far.on("error", () => socket.destroy());
            far.once("close", () => socket.destroy());
            socket.once("close", () => far.destroy());
            socket.pipe(far).pipe(socket);
          },
          () => socket.destroy(),
        );
      });
      server.once("error", () => resolve("refused"));
      server.listen(port, "127.0.0.1", () => {
        this.carried.set(port, server);
        resolve("carried");
      });
    });
  }

  close(): void {
    for (const server of this.carried.values()) server.close();
    this.carried.clear();
  }
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (yes: boolean) => {
      socket.destroy();
      resolve(yes);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
