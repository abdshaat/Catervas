import { answerError, type RouteRequest, type RouteTable } from "./routes.js";
import type { CatervasError } from "./errors.js";

/** Fastify's own limit on a call's body, which a route that names none is held to. */
export const DEFAULT_BODY_LIMIT = 1024 * 1024;

export interface FetchOptions {
  /** The sentence for a picture over its limit. */
  tooLarge: () => CatervasError;
  /**
   * The kinds of body taken as bytes, such as pictures and recordings, by their
   * type, and the most bytes each may hold where a route names no limit.
   */
  bodyLimits?: { type: RegExp; bytes: number }[];
  /** Asked before every route. A reply turns the call away; undefined lets it through. */
  before?: (request: RouteRequest) => Promise<Response | undefined>;
}

/**
 * Answer one call given in the web's standard form, as phones and browsers
 * send it, with the routes of the table. Bodies are read as Fastify reads
 * them on this machine: JSON as JSON, text as text, and anything else as bytes.
 */
export async function answerFetch(table: RouteTable, call: Request, options: FetchOptions): Promise<Response> {
  const url = new URL(call.url);
  const found = table.match(call.method, url.pathname);
  if (!found) return Response.json({ error: "There is nothing at this address." }, { status: 404 });
  const headers: Record<string, string | undefined> = {};
  call.headers.forEach((value, name) => (headers[name] = value));
  const query: Record<string, string | undefined> = {};
  for (const [name, value] of url.searchParams) query[name] ??= value;
  const pathAndQuery = url.pathname + url.search;
  const request: RouteRequest = { method: call.method, url: pathAndQuery, params: found.params, query, body: undefined, headers };
  try {
    if (options.before) {
      const refused = await options.before(request);
      if (refused) return refused;
    }
    request.body = await readBody(call, found.route.options.bodyLimit, options.bodyLimits ?? []);
    const answer = await table.run(found.route, request);
    return new Response(bodyOf(answer.body, answer.headers), { status: answer.statusCode, headers: answer.headers });
  } catch (error) {
    const { status, body } = answerError(error, pathAndQuery, options.tooLarge);
    return Response.json(body, { status });
  }
}

async function readBody(call: Request, routeLimit: number | undefined, limits: { type: RegExp; bytes: number }[]): Promise<unknown> {
  if (call.body === null || call.method === "GET" || call.method === "HEAD") return undefined;
  const type = (call.headers.get("content-type") ?? "").toLowerCase();
  const limit = routeLimit ?? limits.find((each) => each.type.test(type))?.bytes ?? DEFAULT_BODY_LIMIT;
  const bytes = Buffer.from(await call.arrayBuffer());
  if (bytes.length > limit) {
    throw Object.assign(new Error("Request body is too large"), { statusCode: 413, code: "FST_ERR_CTP_BODY_TOO_LARGE" });
  }
  if (bytes.length === 0) return undefined;
  if (type.startsWith("application/json") || /\+json\b/.test(type)) {
    try {
      return JSON.parse(bytes.toString("utf8"));
    } catch {
      throw Object.assign(new Error("Body is not valid JSON but content-type is set to 'application/json'"), { statusCode: 400 });
    }
  }
  if (type.startsWith("text/plain")) return bytes.toString("utf8");
  // Pictures and recordings come as their own bytes; any other kind is not taken, as on this machine.
  if (limits.some((each) => each.type.test(type))) return bytes;
  throw Object.assign(new Error(`Unsupported Media Type: ${type || "none"}`), { statusCode: 415 });
}

function bodyOf(body: unknown, headers: Record<string, string>): BodyInit | null {
  if (body === undefined || body === null) return null;
  if (body instanceof ReadableStream || body instanceof Uint8Array || typeof body === "string") {
    if (typeof body === "string") headers["content-type"] ??= "text/plain; charset=utf-8";
    return body as BodyInit;
  }
  headers["content-type"] ??= "application/json; charset=utf-8";
  return JSON.stringify(body);
}
