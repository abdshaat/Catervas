import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/*
 * A stand-in for Catervas's account service (accounts.catervas.com), for the daemon's tests. It holds to the same
 * rules as the real one for a link and for a computer's signed proof: ES256 over { iss, htm, htu, iat, bh }, with the
 * typ "catervas-proof+jwt", at most 120 seconds old. So a daemon that passes here signs as the real service checks.
 */

const sha = (text: string) => createHash("sha256").update(text).digest("base64url");
const fromB64 = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

interface Computer {
  id: string;
  email: string;
  name: string;
  publicJwk: JsonWebKey;
  installation: string;
}

export interface SeenRequest {
  method: string;
  path: string;
  computer: string | null;
}

export class FakeAccounts {
  origin = "";
  /** Every request that reached the service, in order. The silent test reads its length. */
  readonly requests: SeenRequest[] = [];
  readonly computers = new Map<string, Computer>();
  /** Accounts the owner invited to mail providers that are not open to everybody. */
  readonly testers = new Set<string>();
  /** Ended connections, as the daemon asked. */
  readonly ended: string[] = [];
  /** Seconds to add to this service's clock, to try a computer whose clock is wrong. */
  clockSkewSeconds = 0;
  private counter = 0;
  private readonly links = new Map<string, { email: string; installation: string; publicJwk: JsonWebKey; name: string; challenge: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /**
   * What the person does in the browser: open the link address Catervas gave, sign in as `email` and press "Link
   * this computer". Gives the address the browser is sent back to, on the person's own computer.
   */
  confirm(linkUrl: string, email: string): string {
    const url = new URL(linkUrl);
    if (url.origin !== this.origin || url.pathname !== "/link") throw new Error(`Not this service's link address: ${linkUrl}`);
    const ask = url.searchParams;
    const returnTo = new URL(ask.get("return")!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(returnTo.hostname) || returnTo.pathname !== "/api/account/callback" || returnTo.search !== "") {
      throw new Error(`The real service refuses this return address: ${returnTo.href}`);
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(ask.get("challenge") ?? "") || !/^[A-Za-z0-9_-]{16,200}$/.test(ask.get("state") ?? "") || !/^[A-Za-z0-9_-]{16,64}$/.test(ask.get("installation") ?? "")) {
      throw new Error("The real service refuses this link: a part is missing or malformed.");
    }
    const publicJwk = fromB64(ask.get("key")!) as JsonWebKey;
    if (publicJwk.kty !== "EC" || publicJwk.crv !== "P-256" || "d" in publicJwk) throw new Error("The real service refuses this key.");
    const code = randomBytes(24).toString("base64url");
    this.links.set(code, { email, installation: ask.get("installation")!, publicJwk, name: ask.get("name")!, challenge: ask.get("challenge")! });
    returnTo.searchParams.set("code", code);
    returnTo.searchParams.set("state", ask.get("state")!);
    return returnTo.href;
  }

  /** Remove a computer, as the person does on their account page. */
  remove(computer: string): void {
    this.computers.delete(computer);
  }

  private proven(publicJwk: JsonWebKey, proof: string, expected: { iss: string; htm: string; htu: string; bh: string }): "ok" | "late" | "bad" {
    const [head, payload, signature] = proof.split(".");
    if (!head || !payload || !signature) return "bad";
    let header: Record<string, unknown>;
    let claims: Record<string, unknown>;
    try {
      header = fromB64(head);
      claims = fromB64(payload);
    } catch {
      return "bad";
    }
    if (header.alg !== "ES256" || header.typ !== "catervas-proof+jwt") return "bad";
    const key = createPublicKey({ key: publicJwk as never, format: "jwk" });
    if (!verify("sha256", Buffer.from(`${head}.${payload}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))) return "bad";
    if (claims.iss !== expected.iss || claims.htm !== expected.htm || claims.htu !== expected.htu || claims.bh !== expected.bh) return "bad";
    if (typeof claims.iat !== "number") return "bad";
    return Math.abs(Date.now() / 1000 + this.clockSkewSeconds - claims.iat) <= 120 ? "ok" : "late";
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const computerId = (request.headers["x-catervas-computer"] as string | undefined) ?? null;
    const proof = (request.headers["x-catervas-proof"] as string | undefined) ?? "";
    this.requests.push({ method: request.method ?? "", path: url.pathname, computer: computerId });
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const htu = this.origin + url.pathname;

    if (request.method === "POST" && url.pathname === "/link/collect") {
      const body = JSON.parse(text) as { code: string; verifier: string };
      const waiting = this.links.get(body.code);
      this.links.delete(body.code);
      if (!waiting) return json(404, { error: "gone", words: "This link has expired, or was already collected. Select Sign in again." });
      if (sha(body.verifier) !== waiting.challenge) return json(403, { error: "wrong", words: "This link belongs to another copy of Catervas." });
      const proven = this.proven(waiting.publicJwk, proof, { iss: waiting.installation, htm: "POST", htu, bh: sha(text) });
      if (computerId !== waiting.installation || proven === "bad") return json(403, { error: "wrong", words: "This link belongs to another copy of Catervas." });
      if (proven === "late") return json(403, { error: "late", words: "The time of this request does not match the time of catervas.com. Try again." });
      const id = `cmp_${String(++this.counter).padStart(20, "0")}`;
      this.computers.set(id, { id, email: waiting.email, name: waiting.name, publicJwk: waiting.publicJwk, installation: waiting.installation });
      return json(200, { computer: id, account: { id: `user_${waiting.email}`, email: waiting.email } });
    }

    const ended = /^\/connections\/([A-Za-z0-9_-]+)\/end$/.exec(url.pathname);
    if ((request.method === "GET" && url.pathname === "/me") || (request.method === "POST" && (url.pathname === "/unlink" || ended))) {
      const computer = computerId ? this.computers.get(computerId) : undefined;
      if (!computer) return json(401, { error: "unlinked", words: "This computer is not linked to a Catervas account. Sign in again under Settings in Catervas." });
      const bh = request.method === "GET" ? sha(new URLSearchParams([...url.searchParams].filter(([name]) => name !== "proof").sort(([a], [b]) => (a < b ? -1 : 1))).toString()) : sha(text);
      const proven = this.proven(computer.publicJwk, proof, { iss: computer.id, htm: request.method!, htu, bh });
      if (proven !== "ok") return json(401, { error: proven === "late" ? "late" : "bad-proof", words: "catervas.com could not confirm this request." });
      if (url.pathname === "/me") {
        return json(200, { account: { email: computer.email }, computer: { id: computer.id, name: computer.name }, connections: 0, tester: this.testers.has(computer.email) });
      }
      if (url.pathname === "/unlink") {
        this.computers.delete(computer.id);
        return json(200, { unlinked: true });
      }
      this.ended.push(ended![1]!);
      return json(200, { ended: true });
    }
    json(404, { error: "not-found" });
  }
}
