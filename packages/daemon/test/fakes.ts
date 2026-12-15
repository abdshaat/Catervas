import zlib from "node:zlib";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { DiscordServer, SurfaceFactory, SurfaceHandlers } from "../src/index.js";

/**
 * A stand-in for a connector's service: an MCP address that refuses requests
 * without a sign-in, and the sign-in pages and endpoints that go with it.
 */
export class FakeService {
  origin = "";
  registrations = 0;
  renewals = 0;
  /** How long a sign-in lasts, in seconds. */
  lifetime = 3600;
  /**
   * True to name who signed in, as an OpenID service does, in an identity token beside the first sign-in (never beside
   * a renewal), with the email address "<login>@example.com".
   */
  namesAccount = false;
  private counter = 0;
  private readonly clients = new Set<string>();
  private readonly codes = new Map<string, { challenge: string; account: string; client: string }>();
  private readonly access = new Map<string, string>();
  private readonly refresh = new Map<string, string>();
  /** Which introduction of Catervas each sign-in was given to, by the sign-in's access and renewal tokens. */
  private readonly clientOf = new Map<string, string>();
  /** How many earlier approvals were ended by a new one for the same person and introduction. */
  revoked = 0;
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  /**
   * With `describedClient`, the service does not let a program register itself, as Shopify, MongoDB and Zendesk do
   * not: it takes a program's published description instead, and accepts only the description at that address.
   */
  /** The tool calls the service was asked for, oldest first, with the account that asked. */
  toolCalls: Array<{ account: string; name: string; args: Record<string, unknown> }> = [];
  /** Every request the service answered, by its method, oldest first, such as "initialize" and "tools/list". */
  methods: string[] = [];

  /**
   * With `tools`, the service answers as an MCP connector does: it introduces itself, lists the tools, and answers
   * each call with what the tool's function gives, as text holding JSON. With `stream`, every answer comes as a
   * stream of messages, as Cal.com's connector may send it.
   */
  constructor(
    private readonly options: {
      describedClient?: string;
      /**
       * The service offers registration but refuses it, as Vercel does for an address it has not approved. With
       * `describedClient` it also takes the published description, as Vercel does.
       */
      refusesRegistration?: boolean;
      tools?: Record<string, { inputs: string[]; answer: (args: Record<string, unknown>, account: string) => unknown }>;
      stream?: boolean;
      /**
       * The service says it sends its own name back with the code (RFC 9207), and sends it: "right", a "wrong" one as
       * a service mixed up with another would, or none at all ("missing").
       */
      sendsIssuer?: "right" | "wrong" | "missing";
    } = {},
  ) {
    if (options.describedClient) this.clients.add(options.describedClient);
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      // Streams that were left open would keep the service from closing.
      this.server.closeAllConnections();
    });
  }

  /** Make every sign-in handed out so far stop working, as a service does when one lapses. */
  expireAll(): void {
    this.access.clear();
  }

  /**
   * As Cloudflare's sign-in library does by default (`revokeExistingGrants`): when a person approves an
   * introduction of Catervas again, every earlier sign-in of that person under that introduction stops working.
   */
  private revokeEarlier(account: string, client: string): void {
    for (const tokens of [this.access, this.refresh]) {
      for (const [token, owner] of [...tokens]) {
        if (owner === account && this.clientOf.get(token) === client) {
          tokens.delete(token);
          this.revoked++;
        }
      }
    }
  }

  private issue(account: string, client: string) {
    const n = ++this.counter;
    const accessToken = `at-${account}-${n}`;
    const refreshToken = `rt-${account}-${n}`;
    this.access.set(accessToken, account);
    this.refresh.set(refreshToken, account);
    this.clientOf.set(accessToken, client);
    this.clientOf.set(refreshToken, client);
    return { access_token: accessToken, refresh_token: refreshToken, expires_in: this.lifetime };
  }

  private answerMcp(body: string, account: string, response: http.ServerResponse) {
    const message = JSON.parse(body) as { id?: number; method: string; params?: any };
    if (message.id === undefined) {
      response.writeHead(202);
      return response.end();
    }
    const tools = this.options.tools!;
    this.methods.push(String(message.method));
    let result: unknown;
    if (message.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1" } };
    else if (message.method === "tools/list") {
      result = { tools: Object.entries(tools).map(([name, tool]) => ({ name, inputSchema: { type: "object", properties: Object.fromEntries(tool.inputs.map((each) => [each, { type: "string" }])) } })) };
    } else if (message.method === "tools/call") {
      const tool = tools[message.params.name];
      const args = (message.params.arguments ?? {}) as Record<string, unknown>;
      this.toolCalls.push({ account, name: message.params.name, args });
      result = tool ? { content: [{ type: "text", text: JSON.stringify(tool.answer(args, account)) }] } : { isError: true, content: [{ type: "text", text: "no such tool" }] };
    } else {
      result = {};
    }
    const answer = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
    if (this.options.stream) {
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": `session-of-${account}` });
      return response.end(`event: message\ndata: ${answer}\n\n`);
    }
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": `session-of-${account}` });
    return response.end(answer);
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(data));
    };

    switch (url.pathname) {
      case "/mcp": {
        const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
        const account = this.access.get(token);
        if (!account) {
          return json(401, { error: "sign in first" }, {
            "www-authenticate": `Bearer resource_metadata="${this.origin}/.well-known/oauth-protected-resource/mcp", scope="read"`,
          });
        }
        if (request.method === "GET") {
          // A real service answers a GET with a stream of messages it may send later,
          // and keeps that stream open for as long as the agent is connected.
          response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
          response.write(": open\n\n");
          return;
        }
        if (this.options.tools) return this.answerMcp(body, account, response);
        return json(200, { account, received: body }, { "mcp-session-id": `session-of-${account}` });
      }
      case "/.well-known/oauth-protected-resource/mcp":
        return json(200, { resource: this.origin, authorization_servers: [this.origin] });
      case "/.well-known/oauth-authorization-server":
        return json(200, {
          issuer: this.origin,
          authorization_endpoint: `${this.origin}/authorize`,
          token_endpoint: `${this.origin}/token`,
          ...(this.options.describedClient && { client_id_metadata_document_supported: true }),
          ...((!this.options.describedClient || this.options.refusesRegistration) && { registration_endpoint: `${this.origin}/register` }),
          ...(this.options.sendsIssuer && { authorization_response_iss_parameter_supported: true }),
        });
      case "/register": {
        if (this.options.refusesRegistration) {
          return json(400, { error: "invalid_redirect_uri", error_description: "The provided redirect URIs are not approved for use by this authorization server." });
        }
        if (this.options.describedClient) return json(404, { error: "not found" });
        const client = `client-${++this.registrations}`;
        this.clients.add(client);
        return json(201, { client_id: client });
      }
      case "/authorize": {
        // The real page would ask the person to approve. Here ?login= says who approved.
        const client = url.searchParams.get("client_id") ?? "";
        if (!this.clients.has(client)) return json(400, { error: "unknown client" });
        const code = `code-${++this.counter}`;
        this.codes.set(code, {
          challenge: url.searchParams.get("code_challenge") ?? "",
          account: url.searchParams.get("login") ?? "nobody",
          client,
        });
        const back = new URL(url.searchParams.get("redirect_uri")!);
        back.searchParams.set("code", code);
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        if (this.options.sendsIssuer === "right") back.searchParams.set("iss", this.origin);
        if (this.options.sendsIssuer === "wrong") back.searchParams.set("iss", "https://another-service.example");
        response.writeHead(302, { location: back.href });
        return response.end();
      }
      case "/token": {
        const form = new URLSearchParams(body);
        if (form.get("grant_type") === "authorization_code") {
          const entry = this.codes.get(form.get("code") ?? "");
          this.codes.delete(form.get("code") ?? "");
          const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
          if (!entry || entry.challenge !== proof || entry.client !== form.get("client_id")) {
            return json(400, { error: "invalid_grant" });
          }
          this.revokeEarlier(entry.account, entry.client);
          const identity = this.namesAccount ? { id_token: identityToken({ sub: entry.account, email: `${entry.account}@example.com` }) } : {};
          return json(200, { ...this.issue(entry.account, entry.client), ...identity });
        }
        const account = this.refresh.get(form.get("refresh_token") ?? "");
        if (!account) return json(400, { error: "invalid_grant" });
        const client = this.clientOf.get(form.get("refresh_token")!) ?? "";
        this.refresh.delete(form.get("refresh_token")!);
        this.renewals++;
        return json(200, this.issue(account, client));
      }
      default:
        return json(404, { error: "not found" });
    }
  }
}

/** A stand-in for GitHub: the code-confirmation sign-in and the few account details Catervas reads. */
export class FakeGitHub {
  origin = "";
  /** Who has confirmed which code on "GitHub's page". */
  private readonly confirmed = new Map<string, string>();
  private readonly refused = new Set<string>();
  /** Accounts whose sign-in GitHub no longer accepts. */
  private readonly expired = new Set<string>();
  private counter = 0;
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /** The repositories each account reaches, when a test set them; otherwise "<login>/billing" and "<login>/docs". */
  private readonly reach = new Map<string, FakeRepository[]>();
  /** Accounts that sign in through a GitHub App, whose sign-ins start "ghu_", rather than an OAuth app. */
  private readonly throughApp = new Set<string>();

  /**
   * How long, in seconds, a sign-in through a GitHub App lasts, as GitHub says with it. Real GitHub says 28800, eight
   * hours, and hands over a renewal key with it; null hands over neither, as when the app's owner has turned that off.
   */
  appLifetime: number | null = null;
  /** The app secret GitHub expects when a sign-in is renewed. */
  readonly appSecret = "fake-app-secret";
  /** How many sign-ins were renewed, and the one renewal key each account may still use. */
  renewals = 0;
  private readonly renewalKeys = new Map<string, string>();

  /** The sign-in GitHub hands `login`, with a renewal key when it goes through an app that ends its sign-ins. */
  private signInFor(login: string): Record<string, unknown> {
    this.expired.delete(login);
    if (!this.throughApp.has(login)) return { access_token: `gho_${login}` };
    const n = ++this.counter;
    if (this.appLifetime === null) return { access_token: `ghu_${login}` };
    const refresh = `ghr_${login}.${n}`;
    this.renewalKeys.set(login, refresh);
    return {
      access_token: `ghu_${login}.${n}`,
      expires_in: this.appLifetime,
      refresh_token: refresh,
      refresh_token_expires_in: 15_897_600,
      token_type: "bearer",
      scope: "",
    };
  }

  /** GitHub withdraws `login`'s renewal key, as it does when the person removes the app on github.com. */
  withdrawRenewal(login: string): void {
    this.renewalKeys.delete(login);
  }

  /** Say which repositories `login` reaches on "GitHub", in the order GitHub lists them. */
  setRepositories(login: string, repos: FakeRepository[]): void {
    this.reach.set(login, repos);
  }

  /** `login`'s next sign-ins go through a GitHub App, which GitHub has installed under the name "catervas". */
  signInThroughApp(login: string): void {
    this.throughApp.add(login);
  }

  private repositoriesOf(login: string): FakeRepository[] {
    return (
      this.reach.get(login) ?? [
        { fullName: `${login}/billing`, private: true },
        { fullName: `${login}/docs`, private: false },
      ]
    );
  }

  /** The code of repositories, for the code map: each branch's commit, and the files at each commit. */
  private readonly code = new Map<string, { branches: Map<string, string>; commits: Map<string, Record<string, string>> }>();
  /** Every call for code, as "<route>", so that a test sees what was asked of GitHub. */
  readonly codeCalls: string[] = [];

  /** Put files on a branch of a repository at a commit, as a push to GitHub does. */
  setCode(repo: string, branch: string, commit: string, files: Record<string, string>): void {
    const entry = this.code.get(repo.toLowerCase()) ?? { branches: new Map(), commits: new Map() };
    entry.branches.set(branch, commit);
    entry.commits.set(commit, files);
    this.code.set(repo.toLowerCase(), entry);
  }

  /** Whether GitHub says that each file list it sends is cut, as for a tree of more than 100,000 entries. */
  treesCut = false;
  /** Whether GitHub answers each request for a file list with a fault of its own. */
  treesFail = false;

  /** Pull requests as GitHub describes them, by "owner/name#number". */
  private readonly pulls = new Map<string, { state: string; draft: boolean; merged: boolean }>();

  /** Say what state a pull request is in, as it would be on github.com. */
  setPull(repo: string, number: number, state: "draft" | "open" | "merged" | "closed"): void {
    this.pulls.set(`${repo}#${number}`, {
      state: state === "merged" || state === "closed" ? "closed" : "open",
      draft: state === "draft",
      merged: state === "merged",
    });
  }

  /** Comments on pull requests, as GitHub lists them, by repository (card kcard_716c18fa97). */
  private readonly comments = new Map<string, Record<string, unknown>[]>();

  /** Someone comments on a pull request on "GitHub", now. */
  addComment(repo: string, comment: { number: number; author: string; association: string; body: string; kind?: "conversation" | "review"; path?: string }): void {
    const id = ++this.counter;
    const kind = comment.kind ?? "conversation";
    const list = this.comments.get(repo.toLowerCase()) ?? [];
    list.push({
      kind,
      id,
      html_url: `${this.origin}/${repo}/pull/${comment.number}#${kind === "review" ? "discussion_r" : "issuecomment-"}${id}`,
      ...(kind === "review" && { pull_request_url: `${this.origin}/repos/${repo}/pulls/${comment.number}`, path: comment.path ?? "README.md" }),
      user: { login: comment.author },
      author_association: comment.association,
      body: comment.body,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    this.comments.set(repo.toLowerCase(), list);
  }

  /** The person types the code on GitHub and approves, signed in there as `login`. */
  confirm(userCode: string, login: string): void {
    this.confirmed.set(userCode, login);
  }

  refuse(userCode: string): void {
    this.refused.add(userCode);
  }

  /**
   * GitHub stops accepting `login`'s sign-in and answers "Bad credentials", as
   * real GitHub does once a GitHub App's sign-in runs out after eight hours or
   * is withdrawn. A new sign-in is accepted again.
   */
  expire(login: string): void {
    this.expired.add(login);
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    // Catervas sends JSON; the relay, like GitHub's own examples, sends a form.
    const body: Record<string, string> =
      text.length === 0 ? {} : text.startsWith("{") ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
    const json = (data: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    // A renewed sign-in carries a number after the login, as "ghu_name.3".
    const login = request.headers.authorization?.replace(/^Bearer gh[ou]_/, "").replace(/\.\d+$/, "");
    if (login && this.expired.has(login)) return json({ message: "Bad credentials", status: "401" }, 401);
    const code = /^\/repos\/([^/]+\/[^/]+)\/(commits|tarball)\/([^/?]+)$/.exec(request.url?.split("?")[0] ?? "");
    if (code) {
      this.codeCalls.push(request.url ?? "");
      if (!login) return json({ message: "Requires authentication" }, 401);
      const found = this.repositoriesOf(login).some((each) => each.fullName.toLowerCase() === code[1]!.toLowerCase());
      const entry = found ? this.code.get(code[1]!.toLowerCase()) : undefined;
      const ref = decodeURIComponent(code[3]!);
      if (code[2] === "commits") {
        const commit = entry?.branches.get(ref) ?? (entry?.commits.has(ref) ? ref : undefined);
        if (!commit) return json({ message: "No commit found for SHA: " + ref }, 422);
        response.writeHead(200, { "content-type": "application/vnd.github.sha" });
        return response.end(commit);
      }
      const files = entry?.commits.get(ref);
      if (!files) return json({ message: "Not Found" }, 404);
      const [owner, name] = code[1]!.split("/");
      response.writeHead(200, { "content-type": "application/x-gzip" });
      return response.end(tarGz(`${owner}-${name}-${ref.slice(0, 7)}`, files));
    }
    // The file list at a commit, as GitHub's git tree with recursive=1 gives it: each file and folder with a hash.
    const tree = /^\/repos\/([^/]+\/[^/]+)\/git\/trees\/([^/?]+)$/.exec(request.url?.split("?")[0] ?? "");
    if (tree) {
      this.codeCalls.push(request.url ?? "");
      if (!login) return json({ message: "Requires authentication" }, 401);
      if (this.treesFail) return json({ message: "Server Error" }, 500);
      const found = this.repositoriesOf(login).some((each) => each.fullName.toLowerCase() === tree[1]!.toLowerCase());
      const files = found ? this.code.get(tree[1]!.toLowerCase())?.commits.get(tree[2]!) : undefined;
      if (!files) return json({ message: "Not Found" }, 404);
      const folders = new Set<string>();
      for (const path of Object.keys(files)) {
        const parts = path.split("/");
        for (let at = 1; at < parts.length; at++) folders.add(parts.slice(0, at).join("/"));
      }
      const hash = (text: string) => createHash("sha1").update(text).digest("hex");
      return json({
        sha: tree[2],
        truncated: this.treesCut,
        tree: [
          ...[...folders].map((path) => ({ path, type: "tree", mode: "040000", sha: hash(`tree ${path}`) })),
          ...Object.entries(files).map(([path, text]) => ({ path, type: "blob", mode: "100644", sha: hash(text) })),
        ],
      });
    }
    const pull = /^\/repos\/(.+)\/pulls\/(\d+)$/.exec(request.url ?? "");
    if (pull) {
      const state = this.pulls.get(`${pull[1]}#${pull[2]}`);
      if (!login) return json({}, 401);
      return state ? json(state) : json({ message: "Not Found" }, 404);
    }
    const repo = /^\/repos\/([^/]+\/[^/?]+)$/.exec(request.url?.split("?")[0] ?? "");
    if (repo) {
      if (!login) return json({ message: "Requires authentication" }, 401);
      const found = this.repositoriesOf(login).find((each) => each.fullName.toLowerCase() === repo[1]!.toLowerCase());
      if (!found) return json({ message: "Not Found" }, 404);
      return json({
        full_name: found.fullName,
        private: found.private,
        archived: found.archived === true,
        permissions: { pull: true, push: found.push !== false, admin: false },
        default_branch: "main",
      });
    }
    const listed = /^\/repos\/([^/]+\/[^/]+)\/(issues|pulls)\/comments$/.exec(request.url?.split("?")[0] ?? "");
    if (listed) {
      if (!login) return json({ message: "Requires authentication" }, 401);
      const since = Date.parse(new URLSearchParams(request.url?.split("?")[1] ?? "").get("since") ?? "") || 0;
      const kind = listed[2] === "pulls" ? "review" : "conversation";
      return json(
        (this.comments.get(listed[1]!.toLowerCase()) ?? [])
          .filter((each) => each.kind === kind && Date.parse(String(each.updated_at)) >= since)
          .map(({ kind: _kind, ...rest }) => rest),
      );
    }
    switch (request.url?.split("?")[0]) {
      case "/user/installations":
        return login && this.throughApp.has(login)
          ? json({ total_count: 1, installations: [{ id: 1, app_slug: "catervas" }] })
          : json({ total_count: 0, installations: [] });
      case "/login/device/code": {
        const n = ++this.counter;
        return json({
          device_code: `device-CODE-${n}`,
          user_code: `CODE-${n}`,
          verification_uri: `${this.origin}/login/device`,
          interval: 0.02,
          expires_in: 5,
        });
      }
      case "/login/oauth/access_token": {
        // GitHub answers every refusal here with 200 and the error in the body.
        if (body.grant_type === "refresh_token") {
          if (body.client_secret !== this.appSecret) return json({ error: "incorrect_client_credentials" });
          const owner = [...this.renewalKeys].find(([, key]) => key === body.refresh_token)?.[0];
          if (!owner) return json({ error: "bad_refresh_token" });
          this.renewals++;
          return json(this.signInFor(owner));
        }
        const userCode = String(body.device_code).replace("device-", "");
        if (this.refused.has(userCode)) return json({ error: "access_denied" });
        const who = this.confirmed.get(userCode);
        return json(who ? this.signInFor(who) : { error: "authorization_pending" });
      }
      case "/user":
        return login
          ? json({ login, id: login.length * 1000, name: `${login} the Bot`, email: null })
          : json({}, 401);
      case "/user/repos": {
        if (!login) return json({}, 401);
        // GitHub hands the list out a page at a time.
        const query = new URL(request.url ?? "/", "http://fake").searchParams;
        const size = Number(query.get("per_page") ?? 30);
        const page = Number(query.get("page") ?? 1);
        return json(
          this.repositoriesOf(login)
            .slice((page - 1) * size, page * size)
            .map((each) => ({ full_name: each.fullName, private: each.private })),
        );
      }
      default:
        return json({}, 404);
    }
  }
}

/** A repository in the stand-in for GitHub. */
export interface FakeRepository {
  fullName: string;
  private: boolean;
  /** False when the account may read it but not push to it. */
  push?: boolean;
  archived?: boolean;
}

/** A message in the stand-in for Discord. */
export interface FakeMessage {
  id: string;
  content: string;
  buttons: { id: string; label: string }[];
  /** How many times the message was changed after it was first posted. */
  edits: number;
  /** A file posted with the message, as an upload. */
  file?: { name: string; bytes: Buffer };
  /** True for a message the person typed, which the bot did not post. */
  byPerson?: boolean;
}

/**
 * A stand-in for Discord: one server with channels and messages, where a test
 * can type, press a button or run a command as any person.
 */
export class FakeDiscord {
  /** Every server the bot is in, in the order Discord lists them. */
  servers: DiscordServer[] = [{ id: "server-1", name: "Home", ownerId: "owner" }];
  /** The server Catervas has told the bot to work in. Channels are made only there. */
  chosen: string | null = null;
  /** How many times two channels were being made at the same moment, which the real Discord cannot cope with. */
  overlaps = 0;
  /** How many "Catervas" groups were made. Two channels made together would each make one. */
  categories = 0;
  private ensuring = 0;
  /** When set, the next sign-in is refused with this reason. */
  refusal: string | null = null;
  /** How many times a bot has signed in. */
  signIns = 0;
  /** When set, posting a file is refused with this sentence, as when the bot may not attach files. */
  uploadRefusal: string | null = null;
  readonly channels = new Map<string, { name: string; messages: FakeMessage[]; parent?: string; topic?: string }>();
  /** When set, opening a thread is refused with this sentence, as when the bot may not open threads. */
  threadRefusal: string | null = null;
  private handlers: SurfaceHandlers | null = null;
  private counter = 0;

  readonly factory: SurfaceFactory = (_token, handlers) => ({
    start: async () => {
      if (this.refusal !== null) throw new Error(this.refusal);
      this.signIns++;
      this.handlers = handlers;
      return { botName: "catervas-bot", inviteUrl: "https://discord.example/invite", servers: [...this.servers] };
    },
    choose: async (serverId) => {
      if (this.handlers === handlers) this.chosen = serverId;
    },
    stop: async () => {
      if (this.handlers === handlers) this.handlers = null;
    },
    ensureChannel: async (name, existingId, topic) => {
      if (this.chosen === null) throw new Error("The bot is not in a server.");
      if (++this.ensuring > 1) this.overlaps++;
      try {
        // The real Discord takes a moment, and a second call in that time cannot see what the first one makes.
        const needsGroup = this.categories === 0;
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (this.overlaps > 0) throw new Error("Two channels were made at the same moment.");
        if (existingId !== null && this.channels.has(existingId)) return existingId;
        if (needsGroup) this.categories++;
        const id = `channel-${++this.counter}`;
        this.channels.set(id, { name, messages: [], topic });
        return id;
      } finally {
        this.ensuring--;
      }
    },
    startThread: async (channelId, messageId, name) => {
      const parent = this.channels.get(channelId);
      if (!parent || parent.parent !== undefined) throw new Error("Unknown channel");
      if (!parent.messages.some((each) => each.id === messageId)) throw new Error("Unknown message");
      if (this.threadRefusal !== null) throw new Error(this.threadRefusal);
      const id = `thread-${++this.counter}`;
      this.channels.set(id, { name, messages: [], parent: channelId });
      return id;
    },
    renameChannel: async (channelId, name) => {
      this.channels.get(channelId)!.name = name;
    },
    send: async (channelId, message) => {
      const channel = this.channels.get(channelId);
      if (!channel) throw new Error("Unknown channel");
      if (message.content.length > 2000) throw new Error("The message is too long.");
      if (message.content.trim() === "") throw new Error("The message is empty.");
      const id = `message-${++this.counter}`;
      channel.messages.push({ id, content: message.content, buttons: message.buttons ?? [], edits: 0 });
      return id;
    },
    upload: async (channelId, file) => {
      const channel = this.channels.get(channelId);
      if (!channel) throw new Error("Unknown channel");
      if (this.uploadRefusal !== null) return this.uploadRefusal;
      channel.messages.push({ id: `message-${++this.counter}`, content: file.note ?? "", buttons: [], edits: 0, file: { name: file.name, bytes: Buffer.from(file.bytes) } });
      return null;
    },
    edit: async (channelId, messageId, message) => {
      const found = this.channels.get(channelId)?.messages.find((each) => each.id === messageId);
      if (!found) throw new Error("Unknown message");
      if (message.content.length > 2000) throw new Error("The message is too long.");
      found.content = message.content;
      found.buttons = message.buttons ?? [];
      found.edits++;
    },
  });

  /** The bot is invited into a server. */
  enter(server: DiscordServer): void {
    this.servers = [...this.servers.filter((each) => each.id !== server.id), server];
    this.handlers?.servers([...this.servers]);
  }

  /** A server the bot is in changes owner or name. */
  update(server: DiscordServer): void {
    this.servers = this.servers.map((each) => (each.id === server.id ? server : each));
    this.handlers?.servers([...this.servers]);
  }

  /** The bot is removed from a server. */
  leave(serverId: string): void {
    this.servers = this.servers.filter((each) => each.id !== serverId);
    this.handlers?.servers([...this.servers]);
  }

  channelId(name: string): string {
    for (const [id, channel] of this.channels) if (channel.name === name) return id;
    throw new Error(`There is no channel named ${name}. Channels: ${this.names().join(", ")}`);
  }

  names(): string[] {
    return [...this.channels.values()].map((channel) => channel.name);
  }

  /** What the bot posted in a channel or a thread, leaving out what the person typed there. */
  messages(name: string): FakeMessage[] {
    return this.channels.get(this.channelId(name))!.messages.filter((message) => !message.byPerson);
  }

  texts(name: string): string[] {
    return this.messages(name).map((message) => message.content);
  }

  /**
   * Type a message in a channel or a thread, with files attached. Returns what the bot answered directly, if anything.
   * A message that starts with "@catervas-bot " tags the bot, as a mention of it does in Discord.
   */
  say(name: string, text: string, authorId = "owner", files: { name: string; bytes: Uint8Array; size?: number }[] = []): Promise<string | null> {
    const channelId = this.channelId(name);
    const tag = "@catervas-bot ";
    const tagged = text.startsWith(tag);
    // The person's own message stays in the channel, so that a thread can be opened from it.
    const messageId = `message-${++this.counter}`;
    this.channels.get(channelId)!.messages.push({ id: messageId, content: text, buttons: [], edits: 0, byPerson: true });
    return this.handlers!.message({
      channelId,
      messageId,
      authorId,
      text: tagged ? text.slice(tag.length) : text,
      tagged,
      files: files.map((file) => ({ name: file.name, bytes: file.size ?? file.bytes.byteLength, download: async () => file.bytes })),
    });
  }

  /** The names of the threads opened in a channel, oldest first. */
  threads(name: string): string[] {
    const parent = this.channelId(name);
    return [...this.channels.values()].filter((channel) => channel.parent === parent).map((channel) => channel.name);
  }

  /** Press the button with this label on the newest message that has one. */
  press(name: string, label: string, authorId = "owner"): Promise<string | null> {
    const button = this.messages(name)
      .flatMap((message) => message.buttons)
      .reverse()
      .find((each) => each.label === label);
    if (!button) throw new Error(`There is no button labelled ${label}.`);
    return this.handlers!.button({ channelId: this.channelId(name), authorId, buttonId: button.id });
  }

  command(name: string, command: string, authorId = "owner"): Promise<string> {
    return this.handlers!.command({ channelId: this.channelId(name), authorId, name: command });
  }
}

/**
 * A stand-in for Google's sign-in, following what Google documents for an app
 * of the "Desktop app" kind: the browser comes back to the person's own
 * computer, every exchange carries the app's client ID, the client secret is
 * optional but must be right when it is sent, a one-time code check (PKCE) is
 * required, a renewal key is only given when it is asked for, and a renewal
 * answer does not repeat the renewal key.
 *
 * It also behaves like an app in Google's test state: endTestSignIns() makes
 * every renewal key stop working, as Google does seven days after approval.
 */
export class FakeGoogle {
  origin = "";
  readonly clientId = "1234-catervas.apps.googleusercontent.com";
  /** The secret of a developer's own app, which Catervas's own app does not have. */
  readonly clientSecret = "fake-google-secret";
  renewals = 0;
  /** Whether each exchange so far carried a client secret. */
  readonly secretsSent: boolean[] = [];
  /** Keys whose cancellation Catervas asked for. */
  readonly revoked: string[] = [];
  /** What the last approval page was asked for. */
  lastAsked: URLSearchParams | null = null;
  private counter = 0;
  private readonly codes = new Map<
    string,
    { challenge: string; account: string; scopes: string; redirectUri: string; offline: boolean }
  >();
  private readonly access = new Map<string, { account: string; scopes: string }>();
  private readonly refresh = new Map<string, { account: string; scopes: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  get endpoints() {
    return {
      authorizationEndpoint: `${this.origin}/o/oauth2/v2/auth`,
      tokenEndpoint: `${this.origin}/token`,
      revocationEndpoint: `${this.origin}/revoke`,
    };
  }

  /** The address a Google connector in the tests reaches, standing in for Gmail. */
  get serviceUrl(): string {
    return `${this.origin}/gmail`;
  }

  /** The address a Calendar connector in the tests reaches, standing in for Google's Calendar service. */
  get calendarUrl(): string {
    return `${this.origin}/calendar/v3`;
  }

  /** Each account's calendars, and the events in each, by calendar id. Tests fill it in. */
  readonly calendars = new Map<string, { list: FakeCalendar[]; events: Map<string, FakeEvent[]> }>();
  /** The Calendar requests made so far, as method and path with query. */
  readonly calendarRequests: string[] = [];
  /** The writes the Calendar service was sent, with the "sendUpdates" each asked for. */
  readonly calendarWrites: Array<{ method: string; path: string; sendUpdates: string | null; body: any }> = [];

  /** Give an account its calendars and their events. */
  setCalendars(account: string, calendars: Array<FakeCalendar & { events?: FakeEvent[] }>): void {
    this.calendars.set(account, {
      list: calendars.map(({ events: _events, ...entry }) => entry),
      events: new Map(calendars.map((each) => [each.id, each.events ?? []])),
    });
  }

  /**
   * Google's Calendar service, as its reference describes it: a key with a calendar permission is needed, ids in
   * the path are encoded, "orderBy=startTime" needs "singleEvents=true", an event is listed when it ends after
   * timeMin and starts before timeMax, a repeating event is given as each occurrence only with singleEvents, an
   * all-day event has a "date" instead of a "dateTime", and long answers come in pages.
   */
  private calendarService(
    request: http.IncomingMessage,
    url: URL,
    body: string,
    json: (status: number, data: unknown) => void,
    response: http.ServerResponse,
  ) {
    this.calendarRequests.push(`${request.method} ${url.pathname}${url.search}`);
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope.startsWith("https://www.googleapis.com/auth/calendar"))) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    const account = this.calendars.get(entry.account) ?? { list: [], events: new Map<string, FakeEvent[]>() };
    const resolve = (id: string) => (id === "primary" ? (account.list.find((each) => each.primary)?.id ?? id) : id);
    const parts = url.pathname.slice("/calendar/v3/".length).split("/").map(decodeURIComponent);
    const page = <T,>(items: T[], size: number) => {
      const start = Number(url.searchParams.get("pageToken") ?? "0");
      const next = start + size < items.length ? String(start + size) : undefined;
      return { items: items.slice(start, start + size), ...(next && { nextPageToken: next }) };
    };
    const at = (when: FakeWhen) => Date.parse(when.dateTime ?? `${when.date}T00:00:00Z`);
    const notFound = () => json(404, { error: { code: 404, message: "Not Found", status: "NOT_FOUND" } });

    if (request.method !== "GET" && parts.join("/") !== "freeBusy") {
      this.calendarWrites.push({ method: request.method!, path: url.pathname, sendUpdates: url.searchParams.get("sendUpdates"), body: body ? JSON.parse(body) : null });
      // Writing events needs calendar.events, or the whole calendar permission; calendar.readonly only reads.
      const scopes = entry.scopes.split(" ");
      if (!scopes.includes("https://www.googleapis.com/auth/calendar.events") && !scopes.includes("https://www.googleapis.com/auth/calendar")) {
        return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
      }
      if (parts[0] !== "calendars" || parts[2] !== "events") return notFound();
      const calendarId = resolve(parts[1]!);
      const events = account.events.get(calendarId);
      if (!events) return notFound();
      const role = account.list.find((each) => each.id === calendarId)?.accessRole ?? "owner";
      if (role !== "owner" && role !== "writer") return json(403, { error: { code: 403, message: "You need to have writer access to this calendar.", status: "PERMISSION_DENIED" } });
      const sent = body ? JSON.parse(body) : {};
      const when = (given: any): FakeWhen | null => (given?.dateTime ? { dateTime: given.dateTime } : given?.date ? { date: given.date } : null);
      const fill = (event: FakeEvent) => {
        if (sent.summary !== undefined) event.summary = sent.summary;
        if (sent.description !== undefined) event.description = sent.description;
        if (sent.start !== undefined) event.start = when(sent.start) ?? event.start;
        if (sent.end !== undefined) event.end = when(sent.end) ?? event.end;
        if (Array.isArray(sent.attendees)) event.attendees = sent.attendees.map((guest: any) => ({ email: guest.email, responseStatus: "needsAction" }));
      };
      const shownEvent = (event: FakeEvent) => ({ ...event, weekly: undefined, exceptions: undefined, htmlLink: `https://www.google.com/calendar/event?eid=${encodeURIComponent(event.id)}` });
      if (request.method === "POST" && parts.length === 3) {
        if (!when(sent.start) || !when(sent.end)) return json(400, { error: { code: 400, message: "Missing time.", status: "INVALID_ARGUMENT" } });
        const made: FakeEvent = { id: `new${++this.counter}`, start: when(sent.start)!, end: when(sent.end)! };
        fill(made);
        events.push(made);
        return json(200, shownEvent(made));
      }
      const id = parts[3];
      if (!id || parts.length !== 4) return notFound();
      const single = events.find((event) => event.id === id && !event.weekly);
      const series = single ? null : events.find((event) => event.weekly && expand([event]).some((each) => each.id === id));
      // An event deleted in Google is kept, cancelled, and a change to it is refused as gone.
      if ((single && single.status === "cancelled") || (series && series.exceptions?.[id] === null)) {
        return json(410, { error: { code: 410, message: "Resource has been deleted", status: "GONE" } });
      }
      if (!single && !series) return notFound();
      if (request.method === "DELETE") {
        if (single) single.status = "cancelled";
        else series!.exceptions = { ...series!.exceptions, [id]: null };
        response.writeHead(204);
        return response.end();
      }
      if (request.method === "PATCH") {
        if (single) {
          fill(single);
          return json(200, shownEvent(single));
        }
        // One occurrence of a repeating event changes on its own.
        const occurrence = { ...expand([series!]).find((each) => each.id === id)! };
        fill(occurrence);
        series!.exceptions = { ...series!.exceptions, [id]: { summary: occurrence.summary, start: occurrence.start, end: occurrence.end, attendees: occurrence.attendees } };
        return json(200, shownEvent(expand([series!]).find((each) => each.id === id)!));
      }
      return notFound();
    }

    if (request.method === "GET" && parts.join("/") === "users/me/calendarList") {
      return json(200, { kind: "calendar#calendarList", ...page(account.list, Number(url.searchParams.get("maxResults") ?? "100")) });
    }
    if (request.method === "POST" && parts.join("/") === "freeBusy") {
      const asked = JSON.parse(body) as { timeMin: string; timeMax: string; items: Array<{ id: string }> };
      const from = Date.parse(asked.timeMin);
      const until = Date.parse(asked.timeMax);
      const calendars: Record<string, unknown> = {};
      for (const { id } of asked.items) {
        const events = account.events.get(resolve(id));
        if (!events) {
          calendars[id] = { errors: [{ domain: "global", reason: "notFound" }], busy: [] };
          continue;
        }
        calendars[id] = {
          busy: expand(events)
            .filter((event) => event.transparency !== "transparent" && at(event.end) > from && at(event.start) < until)
            .map((event) => ({ start: new Date(at(event.start)).toISOString(), end: new Date(at(event.end)).toISOString() })),
        };
      }
      return json(200, { kind: "calendar#freeBusy", timeMin: asked.timeMin, timeMax: asked.timeMax, calendars });
    }
    if (request.method === "GET" && parts[0] === "calendars" && parts[2] === "events") {
      const events = account.events.get(resolve(parts[1]!));
      if (!events) return json(404, { error: { code: 404, message: "Not Found", status: "NOT_FOUND" } });
      const single = url.searchParams.get("singleEvents") === "true";
      if (parts[3] !== undefined) {
        const found = expand(events, true).find((event) => event.id === parts[3]) ?? events.find((event) => event.id === parts[3]);
        return found ? json(200, { ...found, exceptions: undefined }) : json(404, { error: { code: 404, message: "Not Found", status: "NOT_FOUND" } });
      }
      if (url.searchParams.get("orderBy") === "startTime" && !single) {
        return json(400, { error: { code: 400, message: "The requested ordering is not available for the particular query.", status: "INVALID_ARGUMENT" } });
      }
      const from = url.searchParams.has("timeMin") ? Date.parse(url.searchParams.get("timeMin")!) : -Infinity;
      const until = url.searchParams.has("timeMax") ? Date.parse(url.searchParams.get("timeMax")!) : Infinity;
      const words = url.searchParams.get("q")?.toLowerCase();
      let listed = (single ? expand(events) : events.filter((event) => event.status !== "cancelled")).filter((event) => at(event.end) > from && at(event.start) < until);
      if (words) listed = listed.filter((event) => [event.summary, event.description, event.location].some((field) => field?.toLowerCase().includes(words)));
      if (url.searchParams.get("orderBy") === "startTime") listed = [...listed].sort((a, b) => at(a.start) - at(b.start));
      const timeZone = account.list.find((each) => each.id === resolve(parts[1]!))?.timeZone ?? "UTC";
      return json(200, { kind: "calendar#events", timeZone, ...page(listed, Number(url.searchParams.get("maxResults") ?? "250")) });
    }
    return json(404, { error: { code: 404, message: "Not Found", status: "NOT_FOUND" } });
  }

  /** Every short-lived key stops working, as each does after an hour. */
  expireAccess(): void {
    this.access.clear();
  }

  /** Every renewal key stops working, as Google does after seven days in the test state. */
  endTestSignIns(): void {
    this.access.clear();
    this.refresh.clear();
  }

  private issue(account: string, scopes: string, withRefresh: boolean) {
    const n = ++this.counter;
    const accessToken = `ya29.${account}-${n}`;
    this.access.set(accessToken, { account, scopes });
    const answer: Record<string, unknown> = {
      access_token: accessToken,
      expires_in: 3599,
      scope: scopes,
      token_type: "Bearer",
    };
    if (withRefresh) {
      const refreshToken = `1//${account}-${n}`;
      this.refresh.set(refreshToken, { account, scopes });
      answer.refresh_token = refreshToken;
    }
    return answer;
  }

  /** Delete an event in Google Calendar itself, as the person might between Catervas asking and their yes. */
  deleteEvent(account: string, id: string): void {
    for (const events of this.calendars.get(account)?.events.values() ?? []) {
      const found = events.find((event) => event.id === id);
      if (found) found.status = "cancelled";
    }
  }

  /** Each account's Search Console sites, with Google's word for what it may do with each. Tests fill it in. */
  readonly searchSites = new Map<string, { siteUrl: string; permissionLevel: string }[]>();
  /** The Search Console requests made so far: method, path and, for a query, its body. */
  readonly searchRequests: Array<{ method: string; path: string; body: any }> = [];
  /** The newest day the stand-in has numbers for; days after it have none, as in Google, whose numbers lag. */
  searchLastDay = "2026-12-03";
  /** When set, every Search Console request is answered with this status, and Google's message below. */
  searchRefuse: number | null = null;
  searchRefuseMessage = "User does not have sufficient permission for site 'sc-domain:harbourbakery.com'.";
  /** Each site's sitemaps as Search Console lists them, by their addresses; the files themselves are in sitemapFiles. */
  readonly searchSitemaps = new Map<string, string[]>();
  /** The sitemap files the stand-in serves at their path on its own origin, such as "/sitemap.xml". */
  readonly sitemapFiles = new Map<string, string>();
  /** URL Inspection's answer for a page, by its address: Google's verdict and its words for the state. Others pass. */
  readonly inspectionAnswers = new Map<string, { verdict: string; coverageState: string }>();
  /** The pages URL Inspection was asked about, in order. */
  readonly inspected: Array<{ inspectionUrl: string; siteUrl: string }> = [];
  /** Pages URL Inspection refuses on their own, as a page it says is not part of the site. */
  readonly inspectionRefusedPages = new Set<string>();
  /** When set, URL Inspection alone is answered with this status, as when its daily limit is reached. */
  inspectionRefuse: number | null = null;

  /**
   * Google's Search Console service, as its reference describes it: a key with a webmasters permission is needed,
   * the site in the path is encoded, sites.list answers "siteEntry", and a query answers "rows" with "keys" in the
   * order of its dimensions. The numbers are made from the day and the key, so that a test can work them out.
   */
  private searchConsole(request: http.IncomingMessage, url: URL, body: string, json: (status: number, data: unknown) => void) {
    const sent = body ? JSON.parse(body) : null;
    this.searchRequests.push({ method: request.method!, path: url.pathname, body: sent });
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope.startsWith("https://www.googleapis.com/auth/webmasters"))) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (this.searchRefuse !== null) return json(this.searchRefuse, { error: { code: this.searchRefuse, message: this.searchRefuseMessage } });
    const sites = this.searchSites.get(entry.account) ?? [];
    const rest = url.pathname.slice("/webmasters/v3/".length);
    if (request.method === "GET" && rest === "sites") return json(200, sites.length > 0 ? { siteEntry: sites } : {});
    const sitemaps = /^sites\/([^/]+)\/sitemaps$/.exec(rest);
    if (request.method === "GET" && sitemaps) {
      const listed = this.searchSitemaps.get(decodeURIComponent(sitemaps[1]!)) ?? [];
      return json(200, listed.length > 0 ? { sitemap: listed.map((path) => ({ path, type: "sitemap", isPending: false })) } : {});
    }
    const match = /^sites\/([^/]+)\/searchAnalytics\/query$/.exec(rest);
    if (request.method !== "POST" || !match) return json(404, { error: { code: 404, message: "Not Found" } });
    const siteUrl = decodeURIComponent(match[1]!);
    if (!sites.some((site) => site.siteUrl === siteUrl && site.permissionLevel !== "siteUnverifiedUser")) {
      return json(403, { error: { code: 403, message: `User does not have sufficient permission for site '${siteUrl}'.` } });
    }
    const start: string = sent.startDate;
    const end: string = sent.endDate < this.searchLastDay ? sent.endDate : this.searchLastDay;
    const dimension: string = sent.dimensions?.[0];
    if (dimension === "date") {
      const rows = [];
      for (let day = start; day <= end; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
        const n = Number(day.slice(8, 10));
        rows.push({ keys: [day], clicks: 10 + n, impressions: 100 + 10 * n, ctr: (10 + n) / (100 + 10 * n), position: 10 });
      }
      return json(200, { rows: rows.slice(0, sent.rowLimit ?? 1000), responseAggregationType: "byProperty" });
    }
    if (start > end) return json(200, { responseAggregationType: "byProperty" });
    const keys =
      dimension === "query"
        ? ["sourdough near me", "harbour bakery", "wedding cakes"]
        : dimension === "country"
          ? ["usa", "gbr", "can"]
          : dimension === "device"
            ? ["MOBILE", "DESKTOP", "TABLET"]
            : [`${siteUrl.replace("sc-domain:", "https://")}/`, `${siteUrl.replace("sc-domain:", "https://")}/menu`];
    const rows = keys.map((key, index) => ({ keys: [key], clicks: 30 - 10 * index, impressions: 300 - 50 * index, ctr: 0.1, position: index === 0 ? 9 : 3 + index }));
    return json(200, { rows: rows.slice(0, sent.rowLimit ?? 1000), responseAggregationType: "byProperty" });
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const json = (status: number, data: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };

    if (url.pathname.startsWith("/calendar/v3/")) return this.calendarService(request, url, body, json, response);
    if (url.pathname.startsWith("/webmasters/v3/")) return this.searchConsole(request, url, body, json);
    if (url.pathname === "/v1/urlInspection/index:inspect") return this.urlInspection(request, body, json);
    if (this.sitemapFiles.has(url.pathname)) {
      response.writeHead(200, { "content-type": "application/xml" });
      return response.end(this.sitemapFiles.get(url.pathname));
    }

    switch (url.pathname) {
      case "/o/oauth2/v2/auth": {
        // The real page asks the person to choose an account and approve. Here
        // ?login= says who approved, and ?deny=1 that they pressed Cancel.
        const asked = url.searchParams;
        this.lastAsked = asked;
        const redirect = asked.get("redirect_uri") ?? "";
        // A desktop app may only be sent back to the person's own computer.
        if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\//.test(redirect)) {
          return json(400, { error: "redirect_uri_mismatch" });
        }
        const back = new URL(redirect);
        back.searchParams.set("state", asked.get("state") ?? "");
        if (
          asked.get("client_id") !== this.clientId ||
          asked.get("response_type") !== "code" ||
          asked.get("code_challenge_method") !== "S256" ||
          !asked.get("scope")
        ) {
          return json(400, { error: "invalid_request" });
        }
        if (asked.get("deny") === "1") {
          back.searchParams.set("error", "access_denied");
        } else {
          const code = `4/code-${++this.counter}`;
          this.codes.set(code, {
            challenge: asked.get("code_challenge") ?? "",
            account: asked.get("login") ?? "nobody",
            scopes: asked.get("scope")!,
            redirectUri: redirect,
            offline: asked.get("access_type") === "offline",
          });
          back.searchParams.set("code", code);
          back.searchParams.set("scope", asked.get("scope")!);
        }
        response.writeHead(302, { location: back.href });
        return response.end();
      }
      case "/token": {
        const form = new URLSearchParams(body);
        const secret = form.get("client_secret");
        this.secretsSent.push(secret !== null);
        if (form.get("client_id") !== this.clientId || (secret !== null && secret !== this.clientSecret)) {
          return json(401, { error: "invalid_client" });
        }
        if (form.get("grant_type") === "authorization_code") {
          const entry = this.codes.get(form.get("code") ?? "");
          this.codes.delete(form.get("code") ?? "");
          const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
          if (!entry || entry.challenge !== proof || entry.redirectUri !== form.get("redirect_uri")) {
            return json(400, { error: "invalid_grant" });
          }
          return json(200, this.issue(entry.account, entry.scopes, entry.offline));
        }
        if (form.get("grant_type") === "refresh_token") {
          const entry = this.refresh.get(form.get("refresh_token") ?? "");
          if (!entry) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
          this.renewals++;
          // Google keeps the same renewal key and does not send it again.
          return json(200, this.issue(entry.account, entry.scopes, false));
        }
        return json(400, { error: "unsupported_grant_type" });
      }
      case "/revoke": {
        const token = new URLSearchParams(body).get("token") ?? "";
        this.revoked.push(token);
        this.refresh.delete(token);
        this.access.delete(token);
        return json(200, {});
      }
      case "/gmail": {
        const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
        const entry = this.access.get(token);
        if (!entry) return json(401, { error: { code: 401, status: "UNAUTHENTICATED" } });
        return json(200, { account: entry.account, scopes: entry.scopes, received: body });
      }
      default:
        return json(404, { error: "not found" });
    }
  }
}

export interface FakeCalendar {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
  accessRole?: "owner" | "writer" | "reader" | "freeBusyReader";
}

interface FakeWhen {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface FakeEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start: FakeWhen;
  end: FakeWhen;
  attendees?: Array<{ email: string; displayName?: string; responseStatus: string; self?: boolean }>;
  organizer?: { email: string; displayName?: string };
  transparency?: "opaque" | "transparent";
  recurringEventId?: string;
  /** "cancelled" once deleted: Google keeps a deleted event for a while, and leaves it out of lists. */
  status?: "confirmed" | "cancelled";
  /** For the stand-in only: the event repeats every week this many times, as a weekly rule would. */
  weekly?: number;
  /** For the stand-in only: occurrences changed on their own, by id, or null for one deleted. */
  exceptions?: Record<string, Partial<FakeEvent> | null>;
}

/**
 * Each weekly event as its occurrences, with ids and recurringEventId as Google gives them. An occurrence changed
 * on its own carries its changes; one deleted is left out, or given as cancelled with `deleted`.
 */
function expand(events: FakeEvent[], deleted = false): FakeEvent[] {
  const week = 7 * 24 * 60 * 60_000;
  return events.flatMap((event) => {
    if (!event.weekly) return event.status === "cancelled" && !deleted ? [] : [event];
    const { weekly, exceptions, ...base } = event;
    return Array.from({ length: weekly }, (_, n) => {
      const shift = (when: FakeWhen): FakeWhen =>
        when.dateTime
          ? { ...when, dateTime: new Date(Date.parse(when.dateTime) + n * week).toISOString() }
          : { ...when, date: new Date(Date.parse(`${when.date}T00:00:00Z`) + n * week).toISOString().slice(0, 10) };
      const start = shift(base.start);
      const id = `${base.id}_${(start.dateTime ?? start.date!).replace(/[-:]/g, "").slice(0, 15)}`;
      const occurrence: FakeEvent = { ...base, id, recurringEventId: base.id, start, end: shift(base.end) };
      const changed = exceptions?.[id];
      if (changed === null) return deleted ? [{ ...occurrence, status: "cancelled" as const }] : [];
      return [changed ? { ...occurrence, ...changed } : occurrence];
    }).flat();
  });
}

/**
 * A stand-in for Microsoft's sign-in and for Microsoft Graph's calendar, following what Microsoft documents for an
 * app of the "Mobile and desktop applications" kind: the browser comes back to the person's own computer, where the
 * port is not compared; the one-time code check (PKCE) is required and no secret is sent; a renewal key is only
 * given when "offline_access" is asked for; and each renewal gives a new renewal key and ends the old one.
 *
 * Graph's calendar answers as its reference says: calendarView needs startDateTime and endDateTime, gives each
 * occurrence of a repeating event with type "occurrence", gives times without their zone beside "timeZone": "UTC",
 * marks all-day events with isAllDay, pages with "@odata.nextLink" holding $skip, gives descriptions as HTML unless
 * asked for text, and shows other people's busy times (getSchedule) only to work or school accounts.
 */
export class FakeMicrosoft {
  origin = "";
  readonly clientId = "00001111-aaaa-2222-bbbb-3333cccc4444";
  renewals = 0;
  lastAsked: URLSearchParams | null = null;
  readonly secretsSent: boolean[] = [];
  readonly graphRequests: string[] = [];
  /** Accounts that are personal Microsoft accounts rather than work or school ones. */
  readonly personal = new Set<string>();
  /**
   * Accounts whose sign-ins are granted only reading, whatever is asked, as a sign-in made before Catervas asked
   * to write was: "Calendars.ReadWrite" is answered with "Calendars.Read".
   */
  readonly readOnly = new Set<string>();
  /** The bodies of the writes Graph was sent, in order, as method and path beside the body. */
  readonly writes: Array<{ method: string; path: string; body: any }> = [];
  readonly calendars = new Map<string, { list: FakeOutlookCalendar[]; events: Map<string, FakeOutlookEvent[]> }>();
  private counter = 0;
  private readonly codes = new Map<string, { challenge: string; account: string; scopes: string; redirectUri: string }>();
  private readonly access = new Map<string, { account: string; scopes: string }>();
  private readonly refresh = new Map<string, { account: string; scopes: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  get endpoints() {
    return {
      authorizationEndpoint: `${this.origin}/common/oauth2/v2.0/authorize`,
      tokenEndpoint: `${this.origin}/common/oauth2/v2.0/token`,
    };
  }

  get graphUrl(): string {
    return `${this.origin}/v1.0`;
  }

  expireAccess(): void {
    this.access.clear();
  }

  /** Microsoft ends every sign-in of an account, as when the person removes the app's access: no renewal works. */
  endSignIns(account: string): void {
    for (const map of [this.access, this.refresh]) {
      for (const [key, entry] of [...map]) if (entry.account === account) map.delete(key);
    }
  }

  /** The person's own name and address, which Graph's /me gives with User.Read. */
  readonly profiles = new Map<string, { displayName: string; mail?: string; userPrincipalName: string }>();

  setCalendars(account: string, calendars: Array<FakeOutlookCalendar & { events?: FakeOutlookEvent[] }>): void {
    this.calendars.set(account, {
      list: calendars.map(({ events: _events, ...entry }) => entry),
      events: new Map(calendars.map((each) => [each.id, each.events ?? []])),
    });
  }

  private issue(account: string, scopes: string) {
    const n = ++this.counter;
    const accessToken = `EwB-${account}-${n}`;
    this.access.set(accessToken, { account, scopes });
    const answer: Record<string, unknown> = { token_type: "Bearer", scope: scopes, expires_in: 3600, access_token: accessToken };
    if (scopes.split(" ").includes("offline_access")) {
      const refreshToken = `M.R3_${account}-${n}`;
      this.refresh.set(refreshToken, { account, scopes });
      answer.refresh_token = refreshToken;
    }
    return answer;
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const json = (status: number, data: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    if (url.pathname.startsWith("/v1.0/")) return this.graph(request, url, body, json, response);

    if (url.pathname === "/common/oauth2/v2.0/authorize") {
      const asked = url.searchParams;
      this.lastAsked = asked;
      const redirect = asked.get("redirect_uri") ?? "";
      // Registered as http://127.0.0.1/api/oauth/callback; the port is not compared for the computer's own address.
      const back = new URL(redirect);
      if (!["127.0.0.1", "localhost"].includes(back.hostname) || back.pathname !== "/api/oauth/callback") {
        return json(400, { error: "invalid_request", error_description: "AADSTS50011: The redirect URI does not match." });
      }
      if (asked.get("client_id") !== this.clientId || asked.get("response_type") !== "code" || asked.get("code_challenge_method") !== "S256") {
        return json(400, { error: "invalid_request" });
      }
      back.searchParams.set("state", asked.get("state") ?? "");
      const code = `M.C5_code-${++this.counter}`;
      this.codes.set(code, {
        challenge: asked.get("code_challenge") ?? "",
        account: asked.get("login") ?? "nobody",
        scopes: this.readOnly.has(asked.get("login") ?? "nobody")
          ? (asked.get("scope") ?? "").replace("https://graph.microsoft.com/Calendars.ReadWrite", "https://graph.microsoft.com/Calendars.Read")
          : (asked.get("scope") ?? ""),
        redirectUri: redirect,
      });
      back.searchParams.set("code", code);
      response.writeHead(302, { location: back.href });
      return response.end();
    }
    if (url.pathname === "/common/oauth2/v2.0/token") {
      const form = new URLSearchParams(body);
      this.secretsSent.push(form.has("client_secret"));
      if (form.get("client_id") !== this.clientId) return json(400, { error: "invalid_client" });
      // A public client must not send a secret.
      if (form.has("client_secret")) return json(401, { error: "invalid_client", error_description: "AADSTS700025: Client is public." });
      if (form.get("grant_type") === "authorization_code") {
        const entry = this.codes.get(form.get("code") ?? "");
        this.codes.delete(form.get("code") ?? "");
        const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (!entry || entry.challenge !== proof || entry.redirectUri !== form.get("redirect_uri")) return json(400, { error: "invalid_grant" });
        return json(200, this.issue(entry.account, entry.scopes));
      }
      if (form.get("grant_type") === "refresh_token") {
        const entry = this.refresh.get(form.get("refresh_token") ?? "");
        if (!entry) return json(400, { error: "invalid_grant", error_description: "AADSTS70000: The provided grant has expired." });
        // Each renewal gives a new renewal key, and the old one is not used again.
        this.refresh.delete(form.get("refresh_token") ?? "");
        this.renewals++;
        return json(200, this.issue(entry.account, entry.scopes));
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    return json(404, { error: "not found" });
  }

  /** The mailboxes of the accounts: their folders and emails. Set with setMailbox. */
  readonly mailboxes = new Map<string, { folders: FakeMailFolder[]; messages: FakeMailMessage[] }>();
  /** The emails Outlook sent, in order, as they were when sent. */
  readonly sent: FakeMailMessage[] = [];

  /**
   * Give an account a mailbox. Every mailbox has Inbox, Drafts, Sent Items, Deleted Items and Junk Email; Archive
   * and the account's own folders are given here. Emails name their folder by its id or its well-known name.
   */
  setMailbox(account: string, mailbox: { archive?: boolean; folders?: string[]; messages: Array<Partial<FakeMailMessage> & { id: string; folder: string }> }): void {
    const known = ["inbox", "drafts", "sentitems", "deleteditems", "junkemail", ...(mailbox.archive === false ? [] : ["archive"])];
    const names: Record<string, string> = { inbox: "Inbox", drafts: "Drafts", sentitems: "Sent Items", deleteditems: "Deleted Items", junkemail: "Junk Email", archive: "Archive" };
    const folders: FakeMailFolder[] = [
      ...known.map((name) => ({ id: `folder-${name}`, displayName: names[name]!, wellKnown: name })),
      ...(mailbox.folders ?? []).map((name) => ({ id: `folder-${name.toLowerCase()}`, displayName: name })),
    ];
    const folderId = (given: string) => folders.find((each) => each.wellKnown === given || each.id === given || each.displayName === given)?.id ?? given;
    this.mailboxes.set(account, {
      folders,
      messages: mailbox.messages.map((each, index) => ({
        subject: "",
        from: null,
        to: [],
        cc: [],
        text: "",
        html: null,
        isRead: false,
        flagged: false,
        isDraft: false,
        receivedDateTime: new Date(Date.UTC(2026, 10, 26, 10, 0) - index * 60_000).toISOString(),
        attachments: [],
        replyOf: null,
        ...each,
        folder: folderId(each.folder),
      })),
    });
  }

  /** An email as the stand-in keeps it now, by its id. */
  mailMessage(account: string, id: string): FakeMailMessage | undefined {
    return this.mailboxes.get(account)?.messages.find((each) => each.id === id);
  }

  private mail(
    request: http.IncomingMessage,
    url: URL,
    body: string,
    json: (status: number, data: unknown) => void,
    error: (status: number, code: string, message: string) => void,
    account: string,
    granted: string[],
    response: http.ServerResponse,
  ) {
    const has = (name: string) => granted.includes(`https://graph.microsoft.com/${name}`) || granted.includes(name);
    if (!has("Mail.ReadWrite") && !has("Mail.Read")) return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
    const box = this.mailboxes.get(account) ?? { folders: [], messages: [] };
    if (!this.mailboxes.has(account)) this.mailboxes.set(account, box);
    const method = request.method ?? "GET";
    const parts = url.pathname.replace(/^\/v1\.0\/me\//, "").split("/").map(decodeURIComponent);
    const input = body ? JSON.parse(body) : {};
    const text = (request.headers.prefer ?? "").includes('body-content-type="text"');
    const folderOf = (given: string) => box.folders.find((each) => each.id === given || each.wellKnown === given);
    const address = (each: { name?: string | null; email: string }) => ({ emailAddress: { name: each.name ?? each.email, address: each.email } });
    const shape = (message: FakeMailMessage) => ({
      id: message.id,
      parentFolderId: message.folder,
      conversationId: `conv-${message.replyOf ?? message.id}`,
      subject: message.subject,
      from: message.from ? address(message.from) : null,
      toRecipients: message.to.map(address),
      ccRecipients: message.cc.map(address),
      replyTo: [],
      receivedDateTime: message.receivedDateTime,
      lastModifiedDateTime: message.receivedDateTime,
      bodyPreview: message.text.slice(0, 120),
      body: text || !message.html ? { contentType: "text", content: message.text } : { contentType: "html", content: message.html },
      isRead: message.isRead,
      isDraft: message.isDraft,
      flag: { flagStatus: message.flagged ? "flagged" : "notFlagged" },
      hasAttachments: message.attachments.length > 0,
      webLink: `https://outlook.live.com/mail/item/${message.id}`,
    });
    const writes = () => {
      if (!has("Mail.ReadWrite")) {
        error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
        return false;
      }
      this.writes.push({ method, path: url.pathname, body: input });
      return true;
    };
    const recipients = (list: any): FakeMailAddress[] => (Array.isArray(list) ? list.map((each: any) => ({ name: each.emailAddress?.name ?? null, email: each.emailAddress?.address })) : []);
    const draftsId = folderOf("drafts")!.id;
    const me = { name: this.profiles.get(account)?.displayName ?? account, email: this.profiles.get(account)?.mail ?? `${account}@outlook.com` };
    const newDraft = (fields: Partial<FakeMailMessage>): FakeMailMessage => {
      const draft: FakeMailMessage = {
        id: `draft-${++this.counter}`,
        folder: draftsId,
        subject: "",
        from: me,
        to: [],
        cc: [],
        text: "",
        html: null,
        isRead: true,
        flagged: false,
        isDraft: true,
        receivedDateTime: new Date().toISOString(),
        attachments: [],
        replyOf: null,
        ...fields,
      };
      box.messages.push(draft);
      return draft;
    };
    const change = (message: FakeMailMessage, fields: any) => {
      if (fields.subject !== undefined) message.subject = fields.subject;
      if (fields.body !== undefined) message.text = fields.body.content;
      if (fields.toRecipients !== undefined) message.to = recipients(fields.toRecipients);
      if (fields.ccRecipients !== undefined) message.cc = recipients(fields.ccRecipients);
      if (fields.isRead !== undefined) message.isRead = fields.isRead;
      if (fields.flag?.flagStatus !== undefined) message.flagged = fields.flag.flagStatus === "flagged";
    };

    if (parts[0] === "mailFolders") {
      if (method !== "GET") return error(405, "ErrorInvalidRequest", "Not here.");
      const count = (folder: FakeMailFolder) => {
        const inside = box.messages.filter((each) => each.folder === folder.id);
        return { id: folder.id, displayName: folder.displayName, totalItemCount: inside.length, unreadItemCount: inside.filter((each) => !each.isRead).length };
      };
      if (parts.length === 1) return json(200, { value: box.folders.map(count) });
      const folder = folderOf(parts[1]!);
      if (!folder) return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
      if (parts.length === 2) return json(200, count(folder));
      if (parts[2] === "messages") {
        let found = box.messages.filter((each) => each.folder === folder.id);
        const filter = url.searchParams.get("$filter");
        if (filter === "isRead eq false") found = found.filter((each) => !each.isRead);
        if (filter === "flag/flagStatus eq 'flagged'") found = found.filter((each) => each.flagged);
        const search = url.searchParams.get("$search")?.replace(/"/g, "").toLowerCase();
        if (search) found = found.filter((each) => `${each.subject} ${each.text} ${each.from?.name ?? ""}`.toLowerCase().includes(search));
        found.sort((a, b) => b.receivedDateTime.localeCompare(a.receivedDateTime));
        const top = Number(url.searchParams.get("$top") ?? "10");
        const skip = Number(url.searchParams.get("$skip") ?? "0");
        const page = found.slice(skip, skip + top);
        const next = skip + top < found.length ? new URL(url.href) : null;
        next?.searchParams.set("$skip", String(skip + top));
        return json(200, { value: page.map(shape), ...(next && { "@odata.nextLink": `https://graph.microsoft.com${next.pathname}${next.search}` }) });
      }
      return error(404, "ErrorInvalidRequest", "Not here.");
    }

    // /me/messages…
    if (parts.length === 1) {
      if (method !== "POST" || !writes()) return method !== "POST" ? error(405, "ErrorInvalidRequest", "Not here.") : undefined;
      const draft = newDraft({});
      change(draft, input);
      return json(201, shape(draft));
    }
    const message = box.messages.find((each) => each.id === parts[1]);
    if (!message) return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
    if (parts.length === 2) {
      if (method === "GET") return json(200, shape(message));
      if (method === "PATCH") {
        if (!writes()) return;
        change(message, input);
        return json(200, shape(message));
      }
      if (method === "DELETE") {
        if (!writes()) return;
        message.folder = folderOf("deleteditems")!.id;
        response.writeHead(204);
        return response.end();
      }
    }
    const action = parts[2];
    if (action === "attachments" && method === "GET") {
      return json(200, { value: message.attachments.map((each, index) => ({ id: `att-${index}`, name: each.name, size: each.size, contentType: "application/pdf", isInline: false })) });
    }
    if (method === "POST" && (action === "createReply" || action === "createReplyAll" || action === "createForward")) {
      if (!writes()) return;
      const all = action === "createReplyAll";
      const forward = action === "createForward";
      const to = forward ? recipients(input.toRecipients) : [message.from!, ...(all ? message.to.filter((each) => each.email !== me.email) : [])];
      const draft = newDraft({
        subject: `${forward ? "FW" : "RE"}: ${message.subject}`,
        to,
        cc: all ? message.cc : [],
        text: `${input.comment ?? ""}\n\n> ${message.text}`,
        replyOf: message.id,
      });
      return json(201, shape(draft));
    }
    if (method === "POST" && action === "send") {
      if (!has("Mail.Send")) return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
      this.writes.push({ method, path: url.pathname, body: input });
      if (!message.isDraft) return error(400, "ErrorInvalidRequest", "The item is not a draft.");
      message.isDraft = false;
      message.folder = folderOf("sentitems")!.id;
      this.sent.push({ ...message });
      response.writeHead(202);
      return response.end();
    }
    if (method === "POST" && action === "move") {
      if (!writes()) return;
      const target = folderOf(String(input.destinationId));
      if (!target) return error(404, "ErrorItemNotFound", "The specified folder was not found in the store.");
      message.folder = target.id;
      message.id = `${message.id}-moved`;
      return json(201, shape(message));
    }
    return error(404, "ErrorInvalidRequest", "Not here.");
  }

  /** Delete an event in Outlook itself, as the person might between Catervas asking and their yes. */
  deleteEvent(account: string, id: string): void {
    for (const events of this.calendars.get(account)?.events.values() ?? []) {
      const index = events.findIndex((event) => event.id === id);
      if (index >= 0) events.splice(index, 1);
    }
  }

  /** An event as the stand-in keeps it now, found by its id in any calendar of the account. */
  event(account: string, id: string): FakeOutlookEvent | undefined {
    for (const events of this.calendars.get(account)?.events.values() ?? []) {
      const found = events.find((event) => event.id === id);
      if (found) return found;
    }
    return undefined;
  }

  private graph(request: http.IncomingMessage, url: URL, body: string, json: (status: number, data: unknown) => void, response: http.ServerResponse) {
    this.graphRequests.push(`${request.method} ${url.pathname}${url.search}`);
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    const error = (status: number, code: string, message: string) => json(status, { error: { code, message } });
    if (!entry) return error(401, "InvalidAuthenticationToken", "Access token has expired or is not yet valid.");
    const granted = entry.scopes.split(" ");
    if (url.pathname.startsWith("/v1.0/me/mailFolders") || url.pathname.startsWith("/v1.0/me/messages")) {
      return this.mail(request, url, body, json, error, entry.account, granted, response);
    }
    if (request.method === "GET" && url.pathname === "/v1.0/me") {
      if (!granted.includes("https://graph.microsoft.com/User.Read") && !granted.includes("User.Read")) {
        return error(403, "Authorization_RequestDenied", "Insufficient privileges to complete the operation.");
      }
      const profile = this.profiles.get(entry.account) ?? { displayName: entry.account, userPrincipalName: `${entry.account}@outlook.com` };
      return json(200, { id: `id-${entry.account}`, ...profile });
    }
    // Calendars.ReadWrite lets a program read as well as write; Calendars.Read only read.
    const writes = granted.includes("https://graph.microsoft.com/Calendars.ReadWrite");
    if (!writes && !granted.includes("https://graph.microsoft.com/Calendars.Read")) {
      return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
    }
    const account = this.calendars.get(entry.account) ?? { list: [], events: new Map<string, FakeOutlookEvent[]>() };
    const main = account.list.find((each) => each.isDefaultCalendar)?.id ?? "";
    const parts = url.pathname.slice("/v1.0/".length).split("/").map(decodeURIComponent);
    const prefer = String(request.headers.prefer ?? "");
    const page = <T,>(items: T[]) => {
      const top = Number(url.searchParams.get("$top") ?? "10");
      const skip = Number(url.searchParams.get("$skip") ?? "0");
      const next = new URL(url.href);
      next.searchParams.set("$skip", String(skip + top));
      return { value: items.slice(skip, skip + top), ...(skip + top < items.length && { "@odata.nextLink": next.href }) };
    };
    const at = (when: string) => Date.parse(`${when}Z`);
    // The test writes times in UTC without a zone, as Graph gives them back.
    const graphTime = (plain: string) => ({ dateTime: `${plain.slice(0, 19)}.0000000`, timeZone: "UTC" });
    const shown = (event: FakeOutlookEvent) => ({
      ...event,
      start: graphTime(event.start),
      end: graphTime(event.end),
      body: event.body
        ? prefer.includes('outlook.body-content-type="text"')
          ? { contentType: "text", content: event.body }
          : { contentType: "html", content: `<html><body><p>${event.body}</p></body></html>` }
        : undefined,
      weekly: undefined,
      exceptions: undefined,
      webLink: `https://outlook.office365.com/owa/?itemid=${encodeURIComponent(event.id)}`,
    });
    // A repeating event's occurrences; one changed on its own is an "exception", and one deleted is left out.
    const expandAll = (events: FakeOutlookEvent[]) =>
      events.flatMap((event) =>
        !event.weekly
          ? [{ ...event, type: "singleInstance" as const }]
          : Array.from({ length: event.weekly }, (_, n) => {
              const id = `${event.id}-occ${n}`;
              const changed = event.exceptions?.[id];
              if (changed === null) return [];
              const occurrence = {
                ...event,
                id,
                type: "occurrence" as const,
                seriesMasterId: event.id,
                start: new Date(at(event.start) + n * 7 * 86_400_000).toISOString().slice(0, 19),
                end: new Date(at(event.end) + n * 7 * 86_400_000).toISOString().slice(0, 19),
                exceptions: undefined,
              };
              return [changed ? { ...occurrence, ...changed, type: "exception" as const } : occurrence];
            }).flat(),
      );
    /** The event or occurrence with an id, the calendar it is on, and the series it belongs to, if any. */
    const findEvent = (id: string) => {
      for (const [calendarId, events] of account.events) {
        const single = events.find((event) => event.id === id && !event.weekly);
        if (single) return { calendarId, events, event: single, series: null as FakeOutlookEvent | null };
        const series = events.find((event) => event.weekly && expandAll([event]).some((each) => each.id === id));
        if (series) return { calendarId, events, event: null, series };
      }
      return null;
    };
    /** A time Graph is sent, in UTC as the stand-in keeps it, or a reason it cannot be taken. */
    const takenTime = (when: any, allDay: boolean): string | string[] => {
      if (!when?.dateTime || !when?.timeZone) return ["ErrorInvalidRequest", "The start and end of an event need a dateTime and a timeZone."];
      // The stand-in knows only UTC, which is all Catervas sends.
      if (when.timeZone !== "UTC") return ["ErrorInvalidTimeZone", `The stand-in takes only UTC, not ${when.timeZone}.`];
      const plain = String(when.dateTime).slice(0, 19);
      if (Number.isNaN(Date.parse(`${plain}Z`))) return ["ErrorInvalidRequest", "The dateTime is not a time."];
      if (allDay && !plain.endsWith("T00:00:00")) return ["ErrorPropertyValidationFailure", "An all-day event's start and end must be at midnight."];
      return plain;
    };
    /** The fields of a write, as the stand-in keeps them, or a refusal. */
    const taken = (sent: any, was: Partial<FakeOutlookEvent>): Partial<FakeOutlookEvent> | string[] => {
      const allDay = sent.isAllDay ?? was.isAllDay ?? false;
      const kept: Partial<FakeOutlookEvent> = {};
      if (sent.subject !== undefined) kept.subject = String(sent.subject);
      if (sent.body !== undefined) kept.body = String(sent.body?.content ?? "");
      if (sent.isAllDay !== undefined) kept.isAllDay = sent.isAllDay === true;
      for (const side of ["start", "end"] as const) {
        const given = sent[side] ?? (sent.isAllDay !== undefined && was[side] ? { dateTime: was[side], timeZone: "UTC" } : undefined);
        if (given === undefined) continue;
        const time = takenTime(given, allDay);
        if (Array.isArray(time)) return time;
        kept[side] = time;
      }
      if (Array.isArray(sent.attendees)) {
        kept.attendees = sent.attendees.map((guest: any) => ({ type: guest.type ?? "required", status: { response: "none" }, emailAddress: { address: guest.emailAddress?.address } }));
      }
      const start = kept.start ?? was.start;
      const end = kept.end ?? was.end;
      if (start && end && at(end) < at(start)) return ["ErrorInvalidRequest", "The end of an event cannot come before its start."];
      return kept;
    };
    const writing = request.method === "POST" || request.method === "PATCH" || request.method === "DELETE";
    if (writing && parts.join("/") !== "me/calendar/getSchedule") {
      this.writes.push({ method: request.method!, path: url.pathname, body: body ? JSON.parse(body) : null });
      if (!writes) return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
      const readOnlyCalendar = (calendarId: string) => account.list.find((each) => each.id === calendarId)?.canEdit === false;
      if (request.method === "POST" && parts[0] === "me" && parts[1] === "calendars" && parts[3] === "events" && parts.length === 4) {
        const events = account.events.get(parts[2]!);
        if (!events) return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
        if (readOnlyCalendar(parts[2]!)) return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
        const sent = JSON.parse(body);
        if (!sent.start || !sent.end) return error(400, "ErrorInvalidRequest", "An event needs a start and an end.");
        const kept = taken(sent, {});
        if (Array.isArray(kept)) return error(400, kept[0]!, kept[1]!);
        const made: FakeOutlookEvent = { id: `AAMkADnew-${++this.counter}`, subject: "", start: "", end: "", ...kept } as FakeOutlookEvent;
        events.push(made);
        return json(201, shown({ ...made, type: "singleInstance" } as FakeOutlookEvent));
      }
      if ((request.method === "PATCH" || request.method === "DELETE") && parts[0] === "me" && parts[1] === "events" && parts[2] && parts.length === 3) {
        const found = findEvent(parts[2]);
        if (!found) return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
        if (readOnlyCalendar(found.calendarId)) return error(403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
        if (request.method === "DELETE") {
          if (found.event) found.events.splice(found.events.indexOf(found.event), 1);
          else found.series!.exceptions = { ...found.series!.exceptions, [parts[2]]: null };
          response.writeHead(204);
          return response.end();
        }
        const sent = JSON.parse(body);
        if (found.event) {
          const kept = taken(sent, found.event);
          if (Array.isArray(kept)) return error(400, kept[0]!, kept[1]!);
          Object.assign(found.event, kept);
          return json(200, shown({ ...found.event, type: "singleInstance" } as FakeOutlookEvent));
        }
        // One occurrence of a repeating event changes on its own, and becomes an exception of the series.
        const occurrence = expandAll([found.series!]).find((each) => each.id === parts[2])!;
        const kept = taken(sent, occurrence);
        if (Array.isArray(kept)) return error(400, kept[0]!, kept[1]!);
        const before = found.series!.exceptions?.[parts[2]] ?? {};
        found.series!.exceptions = { ...found.series!.exceptions, [parts[2]]: { ...before, ...kept } };
        return json(200, shown(expandAll([found.series!]).find((each) => each.id === parts[2])! as FakeOutlookEvent));
      }
    }

    if (request.method === "GET" && parts.join("/") === "me/calendars") return json(200, page(account.list));
    const view =
      request.method === "GET" && parts.join("/") === "me/calendarView"
        ? main
        : request.method === "GET" && parts[0] === "me" && parts[1] === "calendars" && parts[3] === "calendarView"
          ? parts[2]!
          : null;
    if (view !== null) {
      const events = account.events.get(view);
      if (!events) return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
      const from = url.searchParams.get("startDateTime");
      const until = url.searchParams.get("endDateTime");
      if (!from || !until) return error(400, "ErrorInvalidParameter", "This request requires a time window specified by the query string parameters StartDateTime and EndDateTime.");
      let listed = expandAll(events).filter((event) => at(event.end) > Date.parse(from) && at(event.start) < Date.parse(until));
      if (url.searchParams.get("$orderby") === "start/dateTime") listed = listed.sort((a, b) => at(a.start) - at(b.start));
      return json(200, page(listed.map(shown)));
    }
    if (request.method === "GET" && parts[0] === "me" && parts[1] === "events" && parts[2]) {
      for (const events of account.events.values()) {
        const found = expandAll(events).find((event) => event.id === parts[2]);
        if (found) return json(200, shown(found));
      }
      return error(404, "ErrorItemNotFound", "The specified object was not found in the store.");
    }
    if (request.method === "POST" && parts.join("/") === "me/calendar/getSchedule") {
      if (this.personal.has(entry.account)) {
        return error(400, "ErrorInvalidRequest", "This operation is not supported for personal Microsoft accounts.");
      }
      const asked = JSON.parse(body) as { schedules: string[]; startTime: { dateTime: string }; endTime: { dateTime: string } };
      const from = at(asked.startTime.dateTime);
      const until = at(asked.endTime.dateTime);
      return json(200, {
        value: asked.schedules.map((email) => {
          const other = [...this.calendars.entries()].find(([, held]) => held.list.some((each) => each.isDefaultCalendar && each.owner?.address === email));
          if (!other) return { scheduleId: email, error: { message: "The user could not be found.", responseCode: "ErrorMailboxNotFound" } };
          const events = other[1].events.get(other[1].list.find((each) => each.isDefaultCalendar)!.id) ?? [];
          return {
            scheduleId: email,
            scheduleItems: expandAll(events)
              .filter((event) => at(event.end) > from && at(event.start) < until)
              .map((event) => ({ status: event.showAs ?? "busy", start: graphTime(event.start), end: graphTime(event.end) })),
          };
        }),
      });
    }
    return error(400, "BadRequest", "Unsupported request.");
  }
}

export interface FakeMailAddress {
  name: string | null;
  email: string;
}

export interface FakeMailFolder {
  id: string;
  displayName: string;
  wellKnown?: string;
}

export interface FakeMailMessage {
  id: string;
  /** The folder's id. */
  folder: string;
  subject: string;
  from: FakeMailAddress | null;
  to: FakeMailAddress[];
  cc: FakeMailAddress[];
  text: string;
  html: string | null;
  isRead: boolean;
  flagged: boolean;
  isDraft: boolean;
  receivedDateTime: string;
  attachments: Array<{ name: string; size: number }>;
  /** For a draft made as a reply or a forward, the email it answers. */
  replyOf: string | null;
}

export interface FakeOutlookCalendar {
  id: string;
  name: string;
  isDefaultCalendar?: boolean;
  canEdit?: boolean;
  owner?: { name: string; address: string };
}

export interface FakeOutlookEvent {
  id: string;
  subject?: string;
  body?: string;
  /** In UTC, without a zone, as the test writes it: "2026-12-01T09:00:00". */
  start: string;
  end: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: "free" | "tentative" | "busy" | "oof" | "workingElsewhere";
  location?: { displayName: string };
  organizer?: { emailAddress: { name?: string; address: string } };
  attendees?: Array<{ type: "required" | "optional"; status: { response: string }; emailAddress: { name?: string; address: string } }>;
  onlineMeeting?: { joinUrl: string };
  /** For the stand-in only: the event repeats every week this many times. */
  weekly?: number;
  /** For the stand-in only: occurrences of a repeating event changed on their own, by id, or null for one deleted. */
  exceptions?: Record<string, Partial<FakeOutlookEvent> | null>;
}

/**
 * A stand-in for Slack's sign-in and Web API, for the Slack connector (not the Slack chat bridge, whose stand-in is
 * slack-fake.ts). It follows what docs.slack.dev documents for an app that signs in with PKCE and no secret:
 *
 * - The authorize page takes `user_scope` (the person's own permissions) and refuses `scope` (a bot's), requires
 *   S256, and sends the browser back only to a `localhost` address, the one Slack names for apps on a person's
 *   own computer.
 * - oauth.v2.access refuses a client secret, compares `redirect_uri` and the code check, and answers 200 even when
 *   it refuses, with "ok": false. The code's answer puts the person's sign-in under `authed_user`; a renewal
 *   answers at the top, and each renewal gives a new renewal key and ends the old one (rotation).
 * - Web API methods take the sign-in as a bearer header and their parameters as a form, and refuse with
 *   "ok": false and a reason: token_expired, token_revoked, invalid_auth, channel_not_found. A 429 carries
 *   Retry-After. conversations.history and conversations.replies give at most 15 messages, as Slack gives an app
 *   outside its directory; history is newest first and pages with response_metadata.next_cursor; search.messages
 *   nests its matches, each with channel {id, name} and permalink, under `messages` beside `paging`.
 */
export class FakeSlackApi {
  origin = "";
  readonly clientId = "1234567890.0987654321";
  renewals = 0;
  lastAsked: URLSearchParams | null = null;
  readonly secretsSent: boolean[] = [];
  /** Each Web API call: its method and its form. */
  readonly calls: Array<{ method: string; form: URLSearchParams; token: string }> = [];
  /** Every renewal key Slack has given, so that a test can check an old one is ended. */
  readonly refreshGiven: string[] = [];
  /** Answer the next Web API call with 429 and this many seconds to wait. */
  rateLimitNext: number | null = null;
  readonly workspaces = new Map<string, FakeSlackWorkspace>();
  private counter = 0;
  private readonly codes = new Map<string, { challenge: string; account: string; scopes: string; redirectUri: string }>();
  private readonly access = new Map<string, { account: string; scopes: string; state: "live" | "expired" | "revoked" }>();
  private readonly refresh = new Map<string, { account: string; scopes: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  get endpoints() {
    return { authorizationEndpoint: `${this.origin}/oauth/v2/authorize`, tokenEndpoint: `${this.origin}/api/oauth.v2.access` };
  }

  get apiUrl(): string {
    return `${this.origin}/api`;
  }

  /** The person's short-lived keys run out; Slack then answers token_expired until the sign-in is renewed. */
  expireAccess(): void {
    for (const entry of this.access.values()) if (entry.state === "live") entry.state = "expired";
  }

  /** The person removes Catervas's app from their account: every key of theirs is ended. */
  revoke(account: string): void {
    for (const entry of this.access.values()) if (entry.account === account) entry.state = "revoked";
    for (const [key, entry] of [...this.refresh.entries()]) if (entry.account === account) this.refresh.delete(key);
  }

  /** The person's renewal keys end, as Slack ends one unused for 30 days; their short-lived keys stay as they are. */
  forgetRenewals(account: string): void {
    for (const [key, entry] of [...this.refresh.entries()]) if (entry.account === account) this.refresh.delete(key);
  }

  private issue(account: string, scopes: string) {
    const n = ++this.counter;
    const accessToken = `xoxe.xoxp-1-${account}-${n}`;
    const refreshToken = `xoxe-1-${account}-${n}`;
    this.access.set(accessToken, { account, scopes, state: "live" });
    this.refresh.set(refreshToken, { account, scopes });
    this.refreshGiven.push(refreshToken);
    return { access_token: accessToken, refresh_token: refreshToken, expires_in: 43200, token_type: "user", scope: scopes };
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(data));
    };
    const refuse = (error: string) => json(200, { ok: false, error });

    if (url.pathname === "/oauth/v2/authorize") {
      const asked = url.searchParams;
      this.lastAsked = asked;
      const redirect = asked.get("redirect_uri") ?? "";
      const back = new URL(redirect);
      if (back.protocol !== "http:" || back.hostname !== "localhost" || back.pathname !== "/api/oauth/callback") {
        return json(400, { ok: false, error: "bad_redirect_uri" });
      }
      if (asked.get("client_id") !== this.clientId || asked.get("code_challenge_method") !== "S256" || !asked.get("code_challenge")) {
        return json(400, { ok: false, error: "invalid_request" });
      }
      // An app that signs in without a secret may not ask for a bot's permissions.
      if (asked.get("scope") || !asked.get("user_scope")) return json(400, { ok: false, error: "invalid_scope" });
      back.searchParams.set("state", asked.get("state") ?? "");
      const code = `${++this.counter}.code`;
      this.codes.set(code, {
        challenge: asked.get("code_challenge") ?? "",
        account: asked.get("login") ?? "nobody",
        scopes: asked.get("user_scope") ?? "",
        redirectUri: redirect,
      });
      back.searchParams.set("code", code);
      response.writeHead(302, { location: back.href });
      return response.end();
    }
    if (url.pathname === "/api/oauth.v2.access") {
      const form = new URLSearchParams(body);
      this.secretsSent.push(form.has("client_secret"));
      if (form.get("client_id") !== this.clientId) return refuse("invalid_client_id");
      if (form.has("client_secret")) return refuse("invalid_client");
      if (form.get("grant_type") === "refresh_token") {
        const entry = this.refresh.get(form.get("refresh_token") ?? "");
        if (!entry) return refuse("invalid_refresh_token");
        // Each renewal gives a new renewal key, and the old one is not used again.
        this.refresh.delete(form.get("refresh_token") ?? "");
        this.renewals++;
        return json(200, { ok: true, ...this.issue(entry.account, entry.scopes) });
      }
      const entry = this.codes.get(form.get("code") ?? "");
      this.codes.delete(form.get("code") ?? "");
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!entry || entry.challenge !== proof) return refuse("invalid_code");
      if (entry.redirectUri !== form.get("redirect_uri")) return refuse("bad_redirect_uri");
      const workspace = this.workspaces.get(entry.account);
      return json(200, {
        ok: true,
        app_id: "A0CATERVAS",
        authed_user: { id: workspace?.self ?? `U-${entry.account}`, ...this.issue(entry.account, entry.scopes) },
        team: { id: "T0FAKE", name: workspace?.name ?? "Fake" },
        enterprise: null,
        is_enterprise_install: false,
      });
    }
    if (url.pathname.startsWith("/api/")) return this.api(request, url.pathname.slice("/api/".length), new URLSearchParams(body), json, refuse);
    return json(404, { ok: false, error: "unknown_method" });
  }

  private api(
    request: http.IncomingMessage,
    method: string,
    form: URLSearchParams,
    json: (status: number, data: unknown, headers?: Record<string, string>) => void,
    refuse: (error: string) => void,
  ) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    this.calls.push({ method, form, token });
    if (this.rateLimitNext !== null) {
      const wait = this.rateLimitNext;
      this.rateLimitNext = null;
      return json(429, { ok: false, error: "ratelimited" }, { "retry-after": String(wait) });
    }
    const entry = this.access.get(token);
    if (!entry) return refuse("invalid_auth");
    if (entry.state === "revoked") return refuse("token_revoked");
    if (entry.state === "expired") return refuse("token_expired");
    const scopes = entry.scopes.split(",");
    const needs = (scope: string) => scopes.includes(scope);
    const workspace = this.workspaces.get(entry.account) ?? { name: "Fake", self: "U0", conversations: [], people: [] };
    const page = <T,>(items: T[], limit: number) => {
      const start = Number((form.get("cursor") ?? "").replace("next_", "") || "0");
      const end = start + limit;
      return { items: items.slice(start, end), next_cursor: end < items.length ? `next_${end}` : "" };
    };
    const conversation = () => workspace.conversations.find((each) => each.id === form.get("channel"));
    const at = (ts: string) => Number(ts);
    switch (method) {
      case "users.conversations": {
        if (!needs("channels:read")) return refuse("missing_scope");
        const types = (form.get("types") ?? "public_channel").split(",");
        const kind = (each: FakeSlackConversation) => (each.is_im ? "im" : each.is_mpim ? "mpim" : each.is_private ? "private_channel" : "public_channel");
        const listed = workspace.conversations
          .filter((each) => each.member !== false && types.includes(kind(each)))
          .filter((each) => !(form.get("exclude_archived") === "true" && each.is_archived));
        const { items, next_cursor } = page(listed, Number(form.get("limit") ?? "100"));
        return json(200, {
          ok: true,
          channels: items.map(({ messages: _messages, member: _member, ...each }) => each),
          response_metadata: { next_cursor },
        });
      }
      case "conversations.history":
      case "conversations.replies": {
        if (!needs("channels:history")) return refuse("missing_scope");
        const found = conversation();
        if (!found || found.member === false) return refuse("channel_not_found");
        const limit = Math.min(Number(form.get("limit") ?? "15"), 15);
        if (method === "conversations.history") {
          const oldest = form.get("oldest");
          const latest = form.get("latest");
          const listed = [...found.messages]
            .filter((each) => !each.thread_ts || each.thread_ts === each.ts)
            .filter((each) => (!oldest || at(each.ts) > at(oldest)) && (!latest || at(each.ts) < at(latest)))
            .sort((a, b) => at(b.ts) - at(a.ts));
          const { items, next_cursor } = page(listed, limit);
          return json(200, { ok: true, messages: items, has_more: next_cursor !== "", response_metadata: { next_cursor } });
        }
        const ts = form.get("ts") ?? "";
        const listed = found.messages.filter((each) => each.ts === ts || each.thread_ts === ts).sort((a, b) => at(a.ts) - at(b.ts));
        if (listed.length === 0) return refuse("thread_not_found");
        const { items, next_cursor } = page(listed, limit);
        return json(200, { ok: true, messages: items, has_more: next_cursor !== "", response_metadata: { next_cursor } });
      }
      case "search.messages": {
        if (!needs("search:read")) return refuse("missing_scope");
        const query = (form.get("query") ?? "").toLowerCase();
        if (!query) return refuse("no_query");
        const count = Number(form.get("count") ?? "20");
        const pageNumber = Number(form.get("page") ?? "1");
        const matches = workspace.conversations
          .filter((each) => each.member !== false)
          .flatMap((each) =>
            each.messages
              .filter((message) => message.text.toLowerCase().includes(query))
              .map((message) => ({
                iid: `iid-${message.ts}`,
                team: "T0FAKE",
                type: "message",
                channel: { id: each.id, name: each.name ?? each.user, is_private: each.is_private ?? false, is_mpim: each.is_mpim ?? false },
                user: message.user,
                username: workspace.people.find((person) => person.id === message.user)?.name ?? "",
                ts: message.ts,
                text: message.text,
                permalink: `https://fake.slack.com/archives/${each.id}/p${message.ts.replace(".", "")}`,
              })),
          )
          .sort((a, b) => (form.get("sort") === "timestamp" ? at(b.ts) - at(a.ts) : 0));
        const pages = Math.max(1, Math.ceil(matches.length / count));
        return json(200, {
          ok: true,
          query: form.get("query"),
          messages: {
            matches: matches.slice((pageNumber - 1) * count, pageNumber * count),
            pagination: { first: 1, last: matches.length, page: pageNumber, page_count: pages, per_page: count, total_count: matches.length },
            paging: { count, page: pageNumber, pages, total: matches.length },
            total: matches.length,
          },
        });
      }
      case "users.list": {
        if (!needs("users:read")) return refuse("missing_scope");
        const { items, next_cursor } = page(workspace.people, Number(form.get("limit") ?? "100"));
        return json(200, { ok: true, members: items, cache_ts: 1733040000, response_metadata: { next_cursor } });
      }
      case "users.info": {
        if (!needs("users:read")) return refuse("missing_scope");
        const found = workspace.people.find((each) => each.id === form.get("user"));
        return found ? json(200, { ok: true, user: found }) : refuse("user_not_found");
      }
      default:
        return refuse("unknown_method");
    }
  }
}

export interface FakeSlackWorkspace {
  name: string;
  /** The signed-in person's own user id. */
  self: string;
  conversations: FakeSlackConversation[];
  people: Array<{
    id: string;
    name: string;
    real_name?: string;
    deleted?: boolean;
    is_bot?: boolean;
    tz?: string;
    profile?: { display_name?: string; real_name?: string; title?: string };
  }>;
}

export interface FakeSlackConversation {
  id: string;
  name?: string;
  is_channel?: boolean;
  is_private?: boolean;
  is_im?: boolean;
  is_mpim?: boolean;
  is_archived?: boolean;
  /** For a direct message, the other person. */
  user?: string;
  topic?: { value: string };
  /** For the stand-in only: false when the person is not in it. */
  member?: boolean;
  messages: Array<{ type?: string; ts: string; user?: string; text: string; thread_ts?: string; reply_count?: number; subtype?: string }>;
}

/**
 * A stand-in for Catervas's sign-in relay at catervas.com (the operations repository's `auth-relay/`), in front of
 * Microsoft's stand-in. It answers as the real relay does: /apps, /start (to Microsoft with "Catervas's app"),
 * the return from Microsoft, /collect with the one-time verifier, and /renew, marking who answered.
 */
export class FakeRelay {
  origin = "";
  offered: { microsoft: boolean; google: boolean; slack: boolean; github: { clientId: string } | null } = {
    microsoft: true,
    google: false,
    slack: false,
    github: null,
  };
  /** "down": the relay answers renewals as if Microsoft could not be reached. */
  /** "too-many": the relay refuses renewals, as it does for a copy of Catervas over its daily limit. */
  mode: "ok" | "down" | "too-many" = "ok";
  /** The installation number each renewal and collection was sent with. */
  readonly installations: Array<string | undefined> = [];
  readonly starts: URLSearchParams[] = [];
  renewals = 0;
  private counter = 0;
  private readonly pending = new Map<string, { challenge: string; returnTo: string; localState: string; verifier: string }>();
  private readonly handovers = new Map<string, { challenge: string; status: number; body: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  constructor(private readonly microsoft: FakeMicrosoft) {}

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  /**
   * Google's URL Inspection, as its reference describes it: a POST with the page and its Search Console site, which
   * answers "inspectionResult" with "indexStatusResult" (verdict, coverageState, lastCrawlTime) and a link.
   */
  private urlInspection(request: http.IncomingMessage, body: string, json: (status: number, data: unknown) => void) {
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const entry = this.access.get(token);
    if (!entry) return json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } });
    if (!entry.scopes.split(" ").some((scope) => scope === "https://www.googleapis.com/auth/webmasters" || scope === "https://www.googleapis.com/auth/webmasters.readonly")) {
      return json(403, { error: { code: 403, message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED" } });
    }
    if (request.method !== "POST") return json(404, { error: { code: 404, message: "Not Found" } });
    if (this.inspectionRefuse !== null) return json(this.inspectionRefuse, { error: { code: this.inspectionRefuse, message: "Quota exceeded for quota metric 'URL inspections per day per site'." } });
    const sent = JSON.parse(body) as { inspectionUrl: string; siteUrl: string };
    this.inspected.push({ inspectionUrl: sent.inspectionUrl, siteUrl: sent.siteUrl });
    const sites = this.searchSites.get(entry.account) ?? [];
    if (!sites.some((site) => site.siteUrl === sent.siteUrl)) return json(403, { error: { code: 403, message: `You do not own this site, or the inspected URL is not part of this property.` } });
    if (this.inspectionRefusedPages.has(sent.inspectionUrl)) return json(400, { error: { code: 400, message: "The inspected URL is not part of this property." } });
    const answer = this.inspectionAnswers.get(sent.inspectionUrl) ?? { verdict: "PASS", coverageState: "Submitted and indexed" };
    return json(200, {
      inspectionResult: {
        inspectionResultLink: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(sent.siteUrl)}&id=1`,
        indexStatusResult: { ...answer, lastCrawlTime: "2026-12-01T10:00:00Z", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED" },
      },
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const answer = (status: number, text: string, by: "provider" | "relay") => {
      response.writeHead(status, { "content-type": "application/json", "x-catervas-relay": by });
      response.end(text);
    };
    const redirect = (location: string) => {
      response.writeHead(302, { location });
      response.end();
    };
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /apps") return answer(200, JSON.stringify(this.offered), "relay");
    if (route === "GET /start") {
      this.starts.push(url.searchParams);
      const state = `relay-state-${++this.counter}`;
      const verifier = `relay-verifier-${this.counter}-0123456789abcdef0123456789`;
      this.pending.set(state, {
        challenge: url.searchParams.get("challenge") ?? "",
        returnTo: url.searchParams.get("return") ?? "",
        localState: url.searchParams.get("state") ?? "",
        verifier,
      });
      const target = new URL(this.microsoft.endpoints.authorizationEndpoint);
      target.search = new URLSearchParams({
        response_type: "code",
        client_id: this.microsoft.clientId,
        redirect_uri: `${this.origin}/api/oauth/callback`,
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        scope: url.searchParams.get("scope") ?? "",
        login: url.searchParams.get("login") ?? "nobody",
      }).toString();
      return redirect(target.href);
    }
    if (route === "GET /api/oauth/callback") {
      const entry = this.pending.get(url.searchParams.get("state") ?? "");
      if (!entry) return answer(400, "{}", "relay");
      this.pending.delete(url.searchParams.get("state") ?? "");
      const exchanged = await fetch(this.microsoft.endpoints.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: url.searchParams.get("code") ?? "",
          redirect_uri: `${this.origin}/api/oauth/callback`,
          client_id: this.microsoft.clientId,
          code_verifier: entry.verifier,
        }),
      });
      const handover = `handover-${++this.counter}`;
      this.handovers.set(handover, { challenge: entry.challenge, status: exchanged.status, body: await exchanged.text() });
      const back = new URL(entry.returnTo);
      back.search = new URLSearchParams({ state: entry.localState, code: handover, relay: "1" }).toString();
      return redirect(back.href);
    }
    if (route === "POST /collect") {
      const { code, verifier, installation } = JSON.parse(body) as { code: string; verifier: string; installation?: string };
      this.installations.push(installation);
      const waiting = this.handovers.get(code);
      this.handovers.delete(code);
      if (!waiting) return answer(404, "{}", "relay");
      if (createHash("sha256").update(verifier).digest("base64url") !== waiting.challenge) return answer(403, "{}", "relay");
      return answer(waiting.status, waiting.body, "provider");
    }
    if (route === "POST /renew") {
      this.renewals++;
      this.installations.push((JSON.parse(body) as { installation?: string }).installation);
      if (this.mode === "too-many") {
        return answer(429, JSON.stringify({ relayError: "This copy of Catervas has renewed its sign-ins too often today.", retryAfter: 600 }), "relay");
      }
      if (this.mode === "down") return answer(502, JSON.stringify({ relayError: "Microsoft could not be reached." }), "relay");
      const { refresh_token } = JSON.parse(body) as { refresh_token: string };
      const renewed = await fetch(this.microsoft.endpoints.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token, client_id: this.microsoft.clientId }),
      });
      return answer(renewed.status, await renewed.text(), "provider");
    }
    answer(404, "{}", "relay");
  }
}

/** An identity token as an OpenID service gives it: three parts, of which Catervas reads only the middle one. */
function identityToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.`;
}

/** A .tar.gz as GitHub's tarball makes it: every file inside one folder, a long path in a pax header. */
export function tarGz(folder: string, files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  const header = (name: string, size: number, type: string) => {
    const block = Buffer.alloc(512);
    block.write(name.slice(0, 100), 0, "utf8");
    block.write("0000644\0", 100);
    block.write("0000000\0", 108);
    block.write("0000000\0", 116);
    block.write(size.toString(8).padStart(11, "0") + "\0", 124);
    block.write("00000000000\0", 136);
    block.write("        ", 148);
    block.write(type, 156);
    block.write("ustar\0", 257);
    block.write("00", 263);
    let sum = 0;
    for (const byte of block) sum += byte;
    block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    return block;
  };
  const body = (data: Buffer) => [data, Buffer.alloc((512 - (data.length % 512)) % 512)];
  blocks.push(header(`${folder}/`, 0, "5"));
  for (const [file, text] of Object.entries(files)) {
    const name = `${folder}/${file}`;
    const data = Buffer.from(text);
    if (Buffer.byteLength(name) > 100) {
      const record = (length: number) => `${length} path=${name}\n`;
      let length = record(0).length;
      while (Buffer.byteLength(record(length)) !== length) length = Buffer.byteLength(record(length));
      const pax = Buffer.from(record(length));
      blocks.push(header("pax", pax.length, "x"), ...body(pax));
    }
    blocks.push(header(name, data.length, "0"), ...body(data));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}
