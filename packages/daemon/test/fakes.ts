import zlib from "node:zlib";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { DiscordServer, SurfaceFactory, SurfaceHandlers } from "../src/index.js";

/** A stand-in for GitHub: the code-confirmation sign-in and the few account details Catervas reads. */
export class FakeGitHub {
  /** GitHub answers no question about a repository, because it was asked too often. */
  askedTooOften = false;
  origin = "";
  /** Who has confirmed which code on "GitHub's page". */
  private readonly confirmed = new Map<string, string>();
  private readonly refused = new Set<string>();
  /** Accounts whose sign-in GitHub no longer accepts. */
  private readonly expired = new Set<string>();
  private counter = 0;
  /** How long, in seconds, a sign-in code is good for. Real GitHub says 900. */
  codeLifetime = 5;
  /** How many sign-in codes "GitHub" has handed out. */
  codes = 0;
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Sign-ins that are still open go on asking on connections that they keep, so close() alone can wait for ever. */
  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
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

  /** The repositories that Catervas's app was given, when they are fewer than the ones the account reaches itself. */
  readonly grantedToApp = new Map<string, FakeRepository[]>();

  readonly installationState = new Map<string, "missing" | "error" | "suspended">();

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
  /** Repository requests, including checks and workflow changes, without any credentials. */
  readonly repositoryCalls: string[] = [];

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

  /** What a pull request says of itself besides its state, and the files that it changes, by "owner/name#number". */
  private readonly changes = new Map<string, { about: Record<string, unknown>; files: Record<string, unknown>[] }>();

  /** Say which files a pull request changes, as GitHub lists them. */
  setChanges(repo: string, number: number, about: Record<string, unknown>, files: Record<string, unknown>[]): void {
    this.changes.set(`${repo}#${number}`, { about: { ...about, changed_files: files.length }, files });
  }

  /** The merges that "GitHub" was asked for, in order: which commit, in which way, and with whose sign-in. */
  readonly mergeCalls: { pull: string; sha: string | undefined; method: string | undefined; login: string }[] = [];
  /** What "GitHub" answers to the next merge in place of its own answer. With `merges` it merges all the same, as when its answer is lost. */
  mergeAnswer: { status: number; message: string; merges?: boolean } | null = null;
  /** How long "GitHub" takes for a merge. */
  mergeDelayMs = 0;

  /** The checks of a commit, as GitHub's check runs and as its older statuses. Without them GitHub names none. */
  private readonly checksOf = new Map<string, { runs: Record<string, unknown>[] | null; statuses: Record<string, unknown>[] }>();

  /** Say what the checks of a commit came to. With null, the sign-in may not read them. */
  setChecks(sha: string, runs: Record<string, unknown>[] | null, statuses: Record<string, unknown>[] = []): void {
    this.checksOf.set(sha, { runs, statuses });
  }

  /** Settings of a repository that a person changed on GitHub, such as `allow_merge_commit`. */
  readonly repositorySettings = new Map<string, Record<string, unknown>>();

  /** The pull request of a branch, by "owner/name:branch", for the question that names one branch. */
  readonly branchPulls = new Map<string, Record<string, unknown>>();

  /** The folders of bare repositories, which "GitHub" hands to git over plain HTTP, by "owner/name". */
  readonly bareRepositories = new Map<string, string>();
  /** How many copies of a repository git began, and how long "GitHub" waits before it answers each question of git. */
  gitCopies = 0;
  gitDelayMs = 0;
  /** While this is set, "GitHub" answers no question of git until it is done. */
  gitHeld: Promise<void> | null = null;

  /** Comments on pull requests, as GitHub lists them, by repository. */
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

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    if (request.url?.startsWith("/repos/")) this.repositoryCalls.push(request.method + " " + request.url);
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
    const git = /^\/([^/]+\/[^/]+)\.git\/([\w./-]+)$/.exec(request.url?.split("?")[0] ?? "");
    if (git) {
      const folder = this.bareRepositories.get(git[1]!);
      if (git[2] === "info/refs") this.gitCopies += 1;
      await new Promise((resolve) => setTimeout(resolve, this.gitDelayMs));
      await this.gitHeld;
      const file = folder && !git[2]!.includes("..") ? path.join(folder, git[2]!) : null;
      if (!file || !fs.existsSync(file)) return json({ message: "Not Found" }, 404);
      response.writeHead(200, { "content-type": "text/plain" });
      return response.end(fs.readFileSync(file));
    }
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
      const { about } = this.changes.get(`${pull[1]}#${pull[2]}`) ?? {};
      return state ? json({ ...about, ...state }) : json({ message: "Not Found" }, 404);
    }
    const merge = request.method === "PUT" ? /^\/repos\/(.+)\/pulls\/(\d+)\/merge$/.exec(request.url ?? "") : null;
    if (merge) {
      if (!login) return json({}, 401);
      const key = `${merge[1]}#${merge[2]}`;
      this.mergeCalls.push({ pull: key, sha: body.sha, method: body.merge_method, login });
      await new Promise((resolve) => setTimeout(resolve, this.mergeDelayMs));
      const answer = this.mergeAnswer;
      this.mergeAnswer = null;
      if (answer && !answer.merges) return json({ message: answer.message }, answer.status);
      const state = this.pulls.get(key);
      if (!state) return json({ message: "Not Found" }, 404);
      if (state.merged || state.state === "closed" || state.draft) return json({ message: "Pull Request is not mergeable" }, 405);
      const head = this.changes.get(key)?.about.head as { sha?: string } | undefined;
      if (body.sha !== undefined && body.sha !== head?.sha) return json({ message: "Head branch was modified. Review and try the merge again." }, 409);
      this.setPull(merge[1]!, Number(merge[2]), "merged");
      return answer ? json({ message: answer.message }, answer.status) : json({ sha: "merge-commit", merged: true, message: "Pull Request successfully merged" });
    }
    const checks = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/(check-runs|status)$/.exec(request.url?.split("?")[0] ?? "");
    if (checks) {
      if (!login) return json({}, 401);
      const { runs, statuses } = this.checksOf.get(checks[2]!) ?? { runs: [], statuses: [] };
      if (checks[3] === "status") return json({ statuses, total_count: statuses.length });
      if (runs === null) return json({ message: "Resource not accessible by integration" }, 403);
      const query = new URL(request.url!, this.origin).searchParams;
      const [size, page] = [Number(query.get("per_page") ?? 30), Number(query.get("page") ?? 1)];
      return json({ total_count: runs.length, check_runs: runs.slice((page - 1) * size, page * size) });
    }
    const files = /^\/repos\/(.+)\/pulls\/(\d+)\/files$/.exec(request.url?.split("?")[0] ?? "");
    if (files) {
      if (!login) return json({}, 401);
      const query = new URL(request.url!, this.origin).searchParams;
      const [size, page] = [Number(query.get("per_page") ?? 30), Number(query.get("page") ?? 1)];
      const known = this.changes.get(`${files[1]}#${files[2]}`);
      return known ? json(known.files.slice((page - 1) * size, page * size)) : json({ message: "Not Found" }, 404);
    }
    const ofBranch = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(request.url?.split("?")[0] ?? "");
    const head = ofBranch && new URL(request.url!, this.origin).searchParams.get("head");
    if (ofBranch) {
      if (!login) return json({}, 401);
      // The list of a whole repository names none here: Catervas then asks about each pull request by its number.
      const found = head && this.branchPulls.get(`${ofBranch[1]}:${head.split(":")[1]}`);
      return json(found ? [found] : []);
    }
    const repo = /^\/repos\/([^/]+\/[^/?]+)$/.exec(request.url?.split("?")[0] ?? "");
    if (repo) {
      if (!login) return json({ message: "Requires authentication" }, 401);
      if (this.askedTooOften) return json({ message: "API rate limit exceeded for user ID 1." }, 403);
      const found = this.repositoriesOf(login).find((each) => each.fullName.toLowerCase() === repo[1]!.toLowerCase());
      if (!found) return json({ message: "Not Found" }, 404);
      return json({
        full_name: found.fullName,
        private: found.private,
        archived: found.archived === true,
        permissions: { pull: true, push: found.push !== false, admin: false },
        default_branch: "main",
        ...this.repositorySettings.get(found.fullName),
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
      case "/user/installations/1/repositories": {
        if (!login) return json({}, 401);
        const page = Number(new URL(request.url!, this.origin).searchParams.get("page") ?? 1);
        return json({ repositories: (this.grantedToApp.get(login) ?? this.repositoriesOf(login)).slice((page - 1) * 100, page * 100)
          .map(repo => ({ full_name: repo.fullName, private: repo.private, archived: repo.archived, permissions: { push: repo.push !== false } })) });
      }
      case "/user/installations":
        if (login && this.installationState.get(login) === "error") return json({}, 503);
        if (login && this.installationState.get(login) === "missing") return json({ total_count: 0, installations: [] });
        if (login && this.installationState.get(login) === "suspended") return json({ installations: [{ id: 1, app_slug: "catervas", suspended_at: "today" }] });
        return login && this.throughApp.has(login)
          ? json({ total_count: 1, installations: [{ id: 1, app_slug: "catervas" }] })
          : json({ total_count: 0, installations: [] });
      case "/login/device/code": {
        const n = ++this.counter;
        this.codes++;
        return json({
          device_code: `device-CODE-${n}`,
          user_code: `CODE-${n}`,
          verification_uri: `${this.origin}/login/device`,
          interval: 0.02,
          expires_in: this.codeLifetime,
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
            .map((each) => ({
              full_name: each.fullName,
              private: each.private,
              archived: each.archived === true,
              permissions: { pull: true, push: each.push !== false },
            })),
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
      if (this.refusal !== null) throw Object.assign(new Error(this.refusal), !this.refusal.includes("could not be reached") && { status: 400 });
      this.signIns++;
      this.handlers = handlers;
      return { botName: "catervas-bot", inviteUrl: "https://discord.example/invite", servers: [...this.servers] };
    },
    choose: async (serverId) => {
      if (this.handlers === handlers) this.chosen = serverId;
    },
    ownerName: async (serverId) => {
      const owner = this.servers.find((each) => each.id === serverId)?.ownerId;
      return owner === undefined ? null : `Name of ${owner}`;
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
