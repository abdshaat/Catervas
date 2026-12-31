import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import type { AgentManager } from "./manager.js";
import { CatervasError } from "./errors.js";

/** The largest request Catervas passes on to a model's maker. */
const MODEL_BODY_LIMIT = 64 * 1024 * 1024;

/**
 * The most bytes of requests in memory until the maker answers, for one agent and for all. More than that is told to
 * wait: the agents' programs try again by themselves.
 */
const HELD_BY_ONE = 160 * 1024 * 1024;
const HELD_BY_ALL = 480 * 1024 * 1024;

/** The longest time in which a request must arrive whole. */
const BODY_MS = 120_000;

class HeldBodies {
  private readonly held = new Map<string, number>();
  private all = 0;

  /** Whether there is room for one more request. */
  hasRoom(agentId: string, bytes: number): boolean {
    return (this.held.get(agentId) ?? 0) + bytes <= HELD_BY_ONE && this.all + bytes <= HELD_BY_ALL;
  }

  /** Gives a way to change how much the request holds. 0 is its end. */
  hold(agentId: string, bytes: number): (now: number) => void {
    let mine = 0;
    let over = false;
    const change = (now: number) => {
      if (over) return;
      over = now === 0;
      const left = (this.held.get(agentId) ?? 0) + now - mine;
      if (left > 0) this.held.set(agentId, left);
      else this.held.delete(agentId);
      this.all += now - mine;
      mine = now;
    };
    change(bytes);
    return change;
  }
}

/** Request headers that stay behind: the stand-in key, and those that belong to the hop from the agent to Catervas. */
const DROPPED = new Set(["host", "connection", "content-length", "transfer-encoding", "authorization", "x-api-key", "x-goog-api-key", "accept-encoding"]);
/** Answer headers that stay behind, because Catervas passes on the body already unpacked and in pieces of its own. */
const NOT_RETURNED = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"]);

/**
 * The maker's address, or, for development and tests, the same path on the address in CATERVAS_MODEL_UPSTREAM, such
 * as a stand-in model service on 127.0.0.1.
 */
export function upstreamOf(upstream: string): string {
  const instead = process.env.CATERVAS_MODEL_UPSTREAM;
  if (!instead) return upstream;
  const real = new URL(upstream);
  const local = new URL(instead);
  // Real keys go there, so only an address on this computer is taken.
  if (!["127.0.0.1", "localhost", "[::1]"].includes(local.hostname)) {
    throw new CatervasError(500, "CATERVAS_MODEL_UPSTREAM must be an address on this computer, such as http://127.0.0.1:8080.");
  }
  return `${local.origin}${real.pathname.replace(/\/$/, "")}`;
}

/** The key the agent presented, from wherever its kind carries it. */
function presentedKey(headers: Record<string, string | string[] | undefined>, query: URLSearchParams): string | undefined {
  const one = (name: string) => (typeof headers[name] === "string" ? (headers[name] as string) : undefined);
  return one("x-api-key") ?? one("x-goog-api-key") ?? one("authorization")?.replace(/^Bearer\s+/i, "") ?? query.get("key") ?? undefined;
}

/**
 * Agents on this computer call their model through Catervas (owner, 13 December 2026). The agent holds a stand-in key made from its own secret; Catervas checks it, puts the real Model center key in
 * the request and passes it on to the maker, then streams the answer back. The real key never enters the agent's
 * environment, so no command of the agent can read it.
 */
export async function registerModelProxy(app: FastifyInstance, manager: AgentManager): Promise<void> {
  await app.register(async (scope) => {
    // Bodies are passed through untouched.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));

    const bodies = new HeldBodies();
    const holds = new WeakMap<object, (now: number) => void>();

    // The secret is checked before the body is read, so that nobody without one can fill the memory with large bodies.
    scope.addHook("onRequest", async (request, reply) => {
      const { agentId, kind, source } = request.params as { agentId: string; kind: string; source: string };
      manager.modelProxyTarget(agentId, kind, source, presentedKey(request.headers, new URL(request.url, "http://catervas.local").searchParams));
      // One that does not say its length counts as the largest until it is read.
      const said = Number(request.headers["content-length"] ?? (request.headers["transfer-encoding"] === undefined ? 0 : MODEL_BODY_LIMIT));
      const bytes = Number.isFinite(said) ? Math.min(Math.max(said, 0), MODEL_BODY_LIMIT) : MODEL_BODY_LIMIT;
      if (!bodies.hasRoom(agentId, bytes)) {
        return reply.code(429).header("retry-after", "3").header("connection", "close").send({ error: { type: "rate_limit_error", message: "Catervas already passes on many large requests. Try again in a few seconds." } });
      }
      const change = bodies.hold(agentId, bytes);
      // A request that never arrives whole keeps its room only for a time.
      const late = setTimeout(() => request.raw.destroy(), BODY_MS);
      holds.set(request, (now) => (clearTimeout(late), change(now)));
      reply.raw.on("close", () => (clearTimeout(late), change(0)));
    });

    // A long conversation with pictures can be many megabytes; the maker sets its own limit.
    scope.all<{ Params: { agentId: string; kind: string; source: string; "*": string } }>("/agent/:agentId/model/:kind/:source/*", { bodyLimit: MODEL_BODY_LIMIT }, async (request, reply) => {
      const { agentId, kind, source } = request.params;
      const url = new URL(request.url, "http://catervas.local");
      const query = new URLSearchParams(url.search);
      const target = manager.modelProxyTarget(agentId, kind, source, presentedKey(request.headers, query));
      // Google takes the key in the address too; the stand-in never goes on.
      query.delete("key");
      const search = query.toString();
      const upstream = upstreamOf(target.upstream);
      const address = `${upstream}/${request.params["*"]}${search ? `?${search}` : ""}`;
      // The key opens the maker's models. An address with ".." in it leads elsewhere at the maker, so it is refused.
      if (!new URL(address).href.startsWith(`${new URL(upstream).href.replace(/\/$/, "")}/`)) throw new CatervasError(400, "This address is not one of the model service.");

      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (DROPPED.has(name) || value === undefined) continue;
        headers[name] = Array.isArray(value) ? value.join(", ") : value;
      }
      if (target.auth === "x-api-key") headers["x-api-key"] = target.key;
      else if (target.auth === "x-goog-api-key") headers["x-goog-api-key"] = target.key;
      else headers.authorization = `Bearer ${target.key}`;

      const controller = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableFinished) controller.abort();
      });
      let body = request.body instanceof Buffer && request.body.length > 0 ? request.body : undefined;
      holds.get(request)?.(body?.length ?? 0);
      let response: Response;
      try {
        response = await fetch(address, { method: request.method, headers, body, signal: controller.signal, redirect: "manual" });
      } catch {
        throw new CatervasError(502, `Catervas could not reach ${new URL(address).host}.`);
      }
      // The maker refused the call of this key, at a limit or for another reason. The agent's program says so in its
      // reply a moment later, and that refusal belongs to this key, not to a key that the agent moved to meanwhile.
      if (response.status >= 400) manager.modelCallRefused(agentId, target.sourceId);
      // The maker has the request now, so its bytes can go while the answer comes in.
      body = undefined;
      request.body = undefined;
      holds.get(request)?.(0);
      reply.code(response.status);
      response.headers.forEach((value, name) => {
        if (!NOT_RETURNED.has(name)) reply.header(name, value);
      });
      // The answer comes from another company. If a browser ever opens it, it is no page of Catervas.
      reply.header("content-security-policy", "sandbox; default-src 'none'").header("x-content-type-options", "nosniff");
      if (!response.body) return reply.send();
      return reply.send(Readable.fromWeb(response.body as never));
    });
  });
}
