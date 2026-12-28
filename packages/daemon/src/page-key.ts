import { createHmac, randomBytes } from "node:crypto";
import { sameToken } from "./owner-token.js";

/**
 * What a dashboard page shows beside its cookie (security audit of 25 December 2026).
 *
 * A browser sends a cookie for 127.0.0.1 to every port of it, so a page that an agent serves on a port of its own can
 * receive the dashboard's cookie. The cookie alone therefore opens nothing. At the sign-in, the page also gets a key,
 * which it keeps in its own storage. Storage belongs to one port, so no other page can read it.
 *
 * The key itself is never sent again. The page sends a proof: the key over a random number that this daemon made when
 * it started. If another program takes Catervas's port while Catervas is stopped, an open page can give it only a proof
 * over a number that the next start no longer takes. A page that is opened at that moment is that program's own page and
 * can read the key. Such a program runs on this computer already, and on Linux only as the same user or as the system.
 */
export const PAGE_HEADER = "x-catervas-page";
/** The start of the WebSocket protocol that carries the proof, because a page cannot set a header there. */
export const PAGE_PROTOCOL = "page.";

export const pageKeyFor = (token: string): string => createHmac("sha256", token).update("catervas dashboard page").digest("hex");
export const pageProof = (key: string, start: string): string => createHmac("sha256", key).update(start).digest("hex");

/**
 * The proof for the addresses that the browser opens by itself: a picture, a download or a design preview. An address
 * can be seen by more than the page, such as by the code inside a preview. So this proof opens only those, and each kind
 * of them has its own: what a preview can see opens previews, and no file and no download of the workspace.
 */
export const lookProof = (key: string, start: string, kind: LookKind): string => createHmac("sha256", key).update(`${start} look ${kind}`).digest("hex");
export type LookKind = "file" | "export" | "frame";
export const LOOK_ROUTES: ReadonlyMap<string, LookKind> = new Map([
  ["/api/groups/:id/files/:fileId", "file"],
  ["/api/groups/:id/export/download", "export"],
  ["/api/groups/:id/design-systems/:system/frame/:entry", "frame"],
]);

/** The proof of one call, in its header or in the protocols of a WebSocket. */
export function proofIn(headers: Record<string, string | string[] | undefined>): string | undefined {
  const header = headers[PAGE_HEADER];
  if (typeof header === "string") return header;
  const protocols = headers["sec-websocket-protocol"];
  if (typeof protocols === "string") {
    const said = protocols.split(",").map((each) => each.trim()).find((each) => each.startsWith(PAGE_PROTOCOL));
    if (said) return said.slice(PAGE_PROTOCOL.length);
  }
  return undefined;
}

/** The proof in an address that the browser opened by itself. */
export function lookIn(url: string): string | undefined {
  const query = url.indexOf("?");
  return query < 0 ? undefined : (new URLSearchParams(url.slice(query + 1)).get("look") ?? undefined);
}

const CODE_MS = 10 * 60_000;
const CODES = 20;

/**
 * The codes in the links that open the dashboard. A link can be seen by others: while a program opens the browser, every
 * user of a Linux computer can read its command line. So the link holds a code that works once and for ten minutes, and
 * never the daemon's own secret.
 */
export class OpenCodes {
  private codes: { code: string; until: number }[] = [];
  constructor(private readonly now: () => number = Date.now) {}

  make(): string {
    const code = randomBytes(24).toString("hex");
    this.codes = [...this.codes.filter((each) => each.until > this.now()), { code, until: this.now() + CODE_MS }].slice(-CODES);
    return code;
  }

  take(code: string): boolean {
    const found = this.codes.find((each) => each.until > this.now() && sameToken(code, each.code));
    if (!found) return false;
    this.codes = this.codes.filter((each) => each !== found);
    return true;
  }
}
