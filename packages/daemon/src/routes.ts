import { z } from "zod";
import { refusalSentence, tooLargeSentence } from "@catervas/core";
import { CatervasError } from "./errors.js";

/**
 * Catervas's web routes, each described once, apart from the web server that
 * serves them. A route is a method, a path such as `/api/groups/:id/files`, and
 * what to do with a call to it. `serveOnFastify` serves the routes on this
 * machine's web server, and `answerFetch` answers one call given in the web's
 * standard form, as a Cloudflare Worker is given it, so that another host can
 * serve the same routes without Fastify.
 *
 * A route is written as it was for Fastify: it is given the call and a reply,
 * and gives back what to answer, or the reply after `send`.
 */

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What a route says of the calls it takes, as Fastify's routes say it. */
export interface RouteShape {
  Params?: unknown;
  Querystring?: unknown;
  Body?: unknown;
}

/** One call to a route. Header names are in lower case. */
export interface RouteRequest<S extends RouteShape = RouteShape> {
  method: string;
  /** The path and the query, as the caller wrote them. */
  url: string;
  params: S extends { Params: infer P } ? P : Record<string, string>;
  query: S extends { Querystring: infer Q } ? Q : Record<string, string | undefined>;
  /** JSON as it was read, the bytes of a picture or a recording, text, or undefined when there is none. */
  body: S extends { Body: infer B } ? B : unknown;
  headers: Record<string, string | undefined>;
  /** The person making the call, once the check before every route has found them; undefined before it, or for a call from an agent. */
  person?: { id: string; email?: string | null; name?: string | null };
}

/** The answer a route is building: its status, its headers and what it sends. */
export class RouteReply {
  statusCode = 200;
  readonly headers: Record<string, string> = {};
  body: unknown = undefined;
  sent = false;

  code(status: number): this {
    this.statusCode = status;
    return this;
  }

  header(name: string, value: string | number): this {
    this.headers[name.toLowerCase()] = String(value);
    return this;
  }

  /** The kind of what is sent, such as `text/html`. */
  type(contentType: string): this {
    return this.header("content-type", contentType);
  }

  hasHeader(name: string): boolean {
    return name.toLowerCase() in this.headers;
  }

  /** What to send: a value sent as JSON, bytes, a stream of bytes, or nothing. */
  send(body?: unknown): this {
    this.body = body;
    this.sent = true;
    return this;
  }
}

export type RouteHandler<S extends RouteShape> = (request: RouteRequest<S>, reply: RouteReply) => unknown | Promise<unknown>;

export interface RouteOptions {
  /** The most bytes a call's body may hold. Left out, the server's own limit. */
  bodyLimit?: number;
}

export interface Route {
  method: Method;
  path: string;
  options: RouteOptions;
  handle: RouteHandler<RouteShape>;
}

/** Asked before every route runs. It may refuse the call by throwing, and may note who made it on the call. */
export type RouteGuard = (route: Route, request: RouteRequest) => Promise<void>;

/** The routes, in the order they were described. */
export class RouteTable {
  readonly routes: Route[] = [];
  private guard: RouteGuard | null = null;

  /** Ask this before every route runs. */
  guardEvery(guard: RouteGuard): void {
    this.guard = guard;
  }

  /** Run a route, after the guard. */
  async run(route: Route, request: RouteRequest): Promise<RouteReply> {
    if (this.guard && route !== METHOD_NOT_ALLOWED) await this.guard(route, request);
    return runRoute(route, request);
  }

  private add<S extends RouteShape>(method: Method, path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    const handle = (typeof a === "function" ? a : b) as RouteHandler<RouteShape> | undefined;
    if (!handle) throw new Error(`The route ${method} ${path} has nothing to do.`);
    if (this.routes.some((route) => route.method === method && route.path === path)) {
      throw new Error(`The route ${method} ${path} is described twice.`);
    }
    this.routes.push({ method, path, options: typeof a === "function" ? {} : a, handle });
  }

  get<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    this.add("GET", path, a, b);
  }
  post<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    this.add("POST", path, a, b);
  }
  put<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    this.add("PUT", path, a, b);
  }
  patch<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    this.add("PATCH", path, a, b);
  }
  delete<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    this.add("DELETE", path, a, b);
  }
  /** A route that takes every method. */
  all<S extends RouteShape = RouteShape>(path: string, a: RouteOptions | RouteHandler<S>, b?: RouteHandler<S>): void {
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) this.add(method, path, a, b);
  }

  /** The route a call goes to, and the parts of its path, or null when none takes it. */
  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
    const parts = pathname.split("/");
    let pathFound = false;
    for (const route of this.routes) {
      const wanted = route.path.split("/");
      if (wanted.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let fits = true;
      for (let index = 0; index < wanted.length && fits; index++) {
        const piece = wanted[index]!;
        const given = parts[index]!;
        if (piece.startsWith(":")) {
          if (given === "") fits = false;
          else {
            try {
              params[piece.slice(1)] = decodeURIComponent(given);
            } catch {
              fits = false;
            }
          }
        } else if (piece !== given) fits = false;
      }
      if (!fits) continue;
      pathFound = true;
      if (route.method === method || (method === "HEAD" && route.method === "GET")) return { route, params };
    }
    return pathFound ? { route: METHOD_NOT_ALLOWED, params: {} } : null;
  }
}

const METHOD_NOT_ALLOWED: Route = {
  method: "GET",
  path: "",
  options: {},
  handle: (_request, reply) => reply.code(405).send({ error: "This address does not take that kind of call." }),
};

/** The answer to a call whose route failed: the same status and words on every host. */
export function answerError(error: unknown, url: string, tooLarge: () => CatervasError): { status: number; body: unknown } {
  if (error instanceof CatervasError) return { status: error.status, body: { error: error.message, ...(error.output !== undefined && { output: error.output }) } };
  if (error instanceof z.ZodError) {
    // The rule that was broken says why in its own sentence, where it has one.
    return { status: 400, body: { error: refusalSentence(error.issues), details: error.issues } };
  }
  // A picture over the limit is turned away before its route runs, so the sentence is given here.
  if ((error as { code?: string }).code === "FST_ERR_CTP_BODY_TOO_LARGE" && /\/files(\?|$)/.test(url)) {
    const refusal = tooLarge();
    return { status: refusal.status, body: { error: refusal.message } };
  }
  // So is a file attached to a message.
  if ((error as { code?: string }).code === "FST_ERR_CTP_BODY_TOO_LARGE" && /\/uploads(\?|$)/.test(url)) {
    return { status: 413, body: { error: tooLargeSentence() } };
  }
  const status = (error as { statusCode?: number }).statusCode;
  if (status !== undefined && status < 500) return { status, body: { error: (error as Error).message } };
  // A fault of Catervas itself. The log says where, without what follows "?" in the address, which can be private.
  console.error(`${url.split("?")[0]}: ${(error as Error)?.stack ?? String(error)}`);
  return { status: 500, body: { error: "Something went wrong inside Catervas." } };
}

/** Run a route. What it gives back is either its reply, after `send`, or a value to send as JSON. */
export async function runRoute(route: Route, request: RouteRequest): Promise<RouteReply> {
  const reply = new RouteReply();
  const result = await route.handle(request, reply);
  if (result === reply || reply.sent) return reply;
  return reply.send(result);
}
