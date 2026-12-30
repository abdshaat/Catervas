import type { AgentEvent, StoredEvent, ThreadRequest } from "@catervas/core";
import { beforeEach, describe, expect, it } from "vitest";
import { afterCommand, pullRequestsIn, pullsOf, readCommand, RemoteCommands, withOpened, withPull, type SessionRemote } from "../src/remote.js";
import type { SessionRecord, Store } from "../src/store.js";
import type { ThreadMarks } from "../src/store-agent.js";
import { GitHub } from "../src/github.js";
import { mayAsk, sessionOfBranch, ThreadPullRequests } from "../src/thread-pull-requests.js";
import { Threads, type ThreadLiveFacts } from "../src/threads.js";

/** Every way in which a thread can open a pull request, and what the thread then keeps and says (owner, 25 December 2026). */

const url = (number: number, repo = "catervas/site") => `https://github.com/${repo}/pull/${number}`;
const read = (command: string) => readCommand({ name: "Terminal", kind: "execute", input: { command } });

describe("which commands open a pull request", () => {
  it.each([
    ["on the first line", "gh pr create --fill"],
    ["on a later line of a script", "cat > b.md <<'E'\ntext\nE\ngh pr create --body-file b.md"],
    ["after another command", "git push -u origin HEAD && gh pr create --fill"],
    ["with gh pr new", "cd site; gh pr new --fill"],
    ["with the repository before the words", "gh -R catervas/site pr create --fill"],
    ["with the repository between the words", "gh pr --repo catervas/site create --fill"],
    ["over two lines joined by a backslash", "gh pr \\\n  create --fill"],
    ["with GitHub's API", "gh api repos/catervas/site/pulls -f title=Fix -f head=fix -f base=main"],
    ["with GitHub's API and a named method", "gh api --method POST /repos/catervas/site/pulls --input pr.json"],
    ["with curl", `curl -s -X POST https://api.github.com/repos/catervas/site/pulls -d '{"title":"Fix"}'`],
    ["with GraphQL", "gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'"],
  ])("sees one %s", (_where, command) => {
    expect(read(command)).toMatchObject({ opens: true, creates: 1, pushes: true });
  });

  it("sees one in a command that a program gives as a list of words, and in a connector's tool", () => {
    expect(readCommand({ name: "shell", kind: "execute", input: { command: ["bash", "-lc", "cd site\ngh pr create --fill"] } })?.opens).toBe(true);
    expect(readCommand({ name: "mcp__github__create_pull_request", kind: "other", input: { title: "Fix" } })?.opens).toBe(true);
  });

  it.each([
    ["gh pr list"],
    ["gh pr view 5 --json url"],
    ["gh pr checks 5 --watch"],
    ["gh api repos/catervas/site/pulls"],
    ["gh api 'repos/catervas/site/pulls?state=all'"],
    ["gh api -X PATCH repos/catervas/site/pulls/5 -f body=x"],
    ["gh api -X PUT repos/catervas/site/pulls/5/merge -f merge_method=merge"],
    ["gh api --method GET repos/catervas/site/pulls -f state=all"],
  ])("does not take %s for one", (command) => {
    expect(read(command)?.opens ?? false).toBe(false);
  });

  it("counts each one of a script, and takes a draft only from the command's own options", () => {
    expect(read("gh pr create -R a/b --fill\ngh pr create -R a/c --fill")).toMatchObject({ creates: 2 });
    expect(read("git checkout -d main\ngh pr create --fill\nls -d x")?.draft).toBe(false);
    expect(read("git push\ngh pr create --draft --fill")?.draft).toBe(true);
  });
});

describe("a hostile command", () => {
  // Each of these took from some seconds to hours before.
  it.each([
    ["with many options", `gh${" --aa".repeat(50_000)} x`],
    ["with many options after pr", `gh pr${" --aa".repeat(50_000)} x`],
    ["with many calls", "curl ".repeat(100_000)],
    ["with many openings", "gh pr create ".repeat(100_000)],
    ["with many pushes", "git ".repeat(100_000)],
  ])("%s is read at once", (_name, command) => {
    const start = performance.now();
    read(command);
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("names at most 100 pull requests", () => {
    const start = performance.now();
    expect(pullRequestsIn(Array.from({ length: 20_000 }, (_, at) => url(at + 1)).join(" "))).toHaveLength(100);
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("leaves a thread with its hundred newest pull requests", () => {
    let marks: SessionRemote | null = null;
    for (let at = 1; at <= 150; at += 1) marks = withPull(marks, { url: url(at), repo: "catervas/site", number: at, state: "open", checkedAt: 0, openedAt: at });
    expect(pullsOf(marks).map((pull) => pull.number)).toEqual(Array.from({ length: 100 }, (_, at) => at + 51));
    // An older one has no place any more, and changes nothing.
    expect(withPull(marks, { url: url(3), repo: "catervas/site", number: 3, state: "merged", checkedAt: 0, openedAt: 3 })).toBe(marks);
  });

  it("reads the end of a very long output, where the address is", () => {
    expect(pullRequestsIn(["x".repeat(3_000_000), `${"y\n".repeat(1_000_000)}${url(7)}\n`]).map((pull) => pull.number)).toEqual([7]);
  });

  it("does not make Catervas ask GitHub about a repository that the person did not connect", () => {
    expect(mayAsk(["Catervas/Site"], "catervas/site")).toBe(true);
    expect(mayAsk(["catervas/site"], "catervas/secret")).toBe(false);
    expect(mayAsk(null, "catervas/secret")).toBe(true);
  });
});

describe("which pull requests a command's output names", () => {
  const named = (output: unknown) => pullRequestsIn(output).map((pull) => pull.url);

  it("takes each address on a line of its own, once, and leaves out those inside other text", () => {
    const output = `remote:   https://github.com/catervas/site/pull/new/fix\n${url(4)}\nbf4a6be9 Merge ${url(2)} into fix\nremote:\n${url(5, "catervas/docs")}\n`;
    expect(named({ content: [{ type: "content", content: { type: "text", text: `\`\`\`console\n${output}\`\`\`` } }], raw: output })).toEqual([url(4), url(5, "catervas/docs")]);
  });

  it("takes an address inside text when none has a line of its own, and through colours and Windows lines", () => {
    expect(named(`Opened: ${url(6)}`)).toEqual([url(6)]);
    expect(named(`{"html_url":"${url(7)}","diff_url":"${url(7)}.diff"}`)).toEqual([url(7)]);
    expect(named(`\u001b[32m${url(8)}\u001b[0m\r\n`)).toEqual([url(8)]);
  });

  it("knows one that the branch had already", () => {
    expect(pullRequestsIn(`a pull request for branch "x" into branch "main" already exists:\n${url(3)}`)).toMatchObject([{ number: 3, existing: true }]);
    expect(pullRequestsIn(url(3))).toMatchObject([{ existing: false }]);
  });
});

describe("following a call to its end", () => {
  const start: AgentEvent = { type: "tool.call", id: "c", name: "Terminal", kind: "execute", input: {} };
  const late: AgentEvent = { type: "tool.update", id: "c", status: "running", name: "gh pr create", input: { command: "gh pr create --fill" } };
  const end: AgentEvent = { type: "tool.update", id: "c", status: "ok", output: { raw: url(1) } };

  it("reads a command that comes with a later update, or with the last one", () => {
    const calls = new RemoteCommands();
    expect(calls.read(start, 1)).toBeNull();
    expect(calls.read(late, 2)).toBeNull();
    expect(calls.read(end, 3)).toMatchObject({ ok: true, since: 1, command: { opens: true } });
    calls.read(start, 4);
    expect(calls.read({ ...end, input: { command: "gh pr create" } }, 5)?.command.opens).toBe(true);
  });

  it("keeps two calls that run at the same time apart", () => {
    const calls = new RemoteCommands();
    calls.read(start, 1);
    calls.read({ ...start, id: "d", input: { command: "git status" } } as AgentEvent, 1);
    calls.read(late, 2);
    expect(calls.read({ ...end, id: "d" } as AgentEvent, 3)).toBeNull();
    expect(calls.read(end, 4)?.command.opens).toBe(true);
  });

  it("finds the start of a call in the kept events when Catervas started again while it ran", () => {
    const calls = new RemoteCommands(() => [{ event: start, ts: 1 }, { event: late, ts: 2 }, { event: end, ts: 3 }]);
    expect(calls.read(end, 3)).toMatchObject({ since: 1, command: { opens: true } });
  });

  it("does not search the kept events for an end that names no pull request", () => {
    const calls = new RemoteCommands(() => { throw new Error("searched"); });
    expect(calls.read({ ...end, output: "done" } as AgentEvent, 3)).toBeNull();
  });
});

describe("a conversation's marks", () => {
  it("keeps every pull request, oldest first, each once whatever its capitals", () => {
    const command = read("gh pr create --fill")!;
    let marks = afterCommand(null, command, true, url(1), 10);
    marks = afterCommand(marks, command, true, `${url(2)}\n${url(3, "catervas/docs")}`, 20);
    marks = afterCommand(marks, command, false, `already exists:\n${url(1, "Catervas/Site")}`, 30);
    expect(pullsOf(marks).map((pull) => pull.url)).toEqual([url(1), url(2), url(3, "catervas/docs")]);
    expect(marks?.pullRequest?.number).toBe(3);
  });

  it("reads a record from before, which kept only the newest", () => {
    const old: SessionRemote = { pushed: true, pullRequest: { url: url(1), repo: "catervas/site", number: 1, state: "open", checkedAt: 5 } };
    expect(pullsOf(old).map((pull) => pull.number)).toEqual([1]);
    expect(pullsOf(afterCommand(old, read("gh pr create")!, true, url(2), 9)).map((pull) => pull.number)).toEqual([1, 2]);
    expect(withPull(old, { ...old.pullRequest!, checkedAt: 99 })).toBe(old);
  });
});

// ---- with GitHub ----------------------------------------------------------------------------------------------------

interface Listed {
  number: number;
  html_url: string;
  title: string;
  state: "open" | "closed";
  draft?: boolean;
  merged_at: string | null;
  created_at: string;
  updated_at: string;
  user: { login: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { repo: { full_name: string } };
}

const START = Date.parse("2026-12-25T15:00:00Z");
const quiet: ThreadLiveFacts = { asking: false, busy: false, waitsOnStarted: false, helpersWorking: false, lastEnd: "done", agentFailed: false };

/** A workspace with one agent, its conversations in memory, and a GitHub that lists its pull requests as the real one does. */
class World {
  /** The person chose in Settings that a thread waits for them while Catervas cannot see its pull request. */
  waitForUnseen = false;
  now = START;
  down = false;
  /** How GitHub refuses a question, by a part of its address. */
  readonly refuses = new Map<string, number | null>();
  /** What GitHub says with a refusal of the kind 403. */
  refusal = "Resource not accessible by integration";
  /** The checks of each commit. */
  readonly checks = new Map<string, { name: string; conclusion: string | null }[]>();
  readonly faults: string[] = [];
  readonly pulls: Listed[] = [];
  /** The questions that count against GitHub's limit. One that GitHub answers with "not changed" does not. */
  readonly asked: string[] = [];
  /** Whether GitHub gives its answers about checks a mark, with which it can later say "not changed". */
  marks304 = true;
  readonly sessions = new Map<string, SessionRecord>();
  readonly requests = new Map<string, ThreadRequest>();
  readonly marks = new Map<string, ThreadMarks>();
  readonly events = new Map<string, StoredEvent[]>();
  settings = new Map<string, string>([["threads/pull-requests-read", "1"]]);
  readonly threads: Threads;
  watch: ThreadPullRequests;
  readonly store: Store;

  /** Whether the workspace has a GitHub sign-in, and whether the agent has one of its own. */
  signedIn = true;
  ownAccount = false;
  /** The threads whose pull requests changed, as the dashboard hears it. */
  readonly told: string[] = [];

  constructor(public repositories: string[] | null = ["catervas/site", "catervas/docs"]) {
    const marksOf = (id: string) => this.marks.get(id) ?? { personAt: 0, handledAt: 0, nudges: 0, beforeThreads: false, from: null, reported: false, personSettledAt: 0 };
    this.store = {
      listSessions: () => [...this.sessions.values()],
      getSession: (_agent: string, id: string) => this.sessions.get(id) ?? null,
      setSessionRemote: (_agent: string, id: string, remote: SessionRemote) => void this.sessions.set(id, { ...this.sessions.get(id)!, remote }),
      hostSetting: (key: string) => this.settings.get(key) ?? null,
      setHostSetting: (key: string, value: string) => void this.settings.set(key, value),
      openingCalls: (_agent: string, id: string) => ({ events: this.events.get(id) ?? [], next: null }),
      unrecordedThreads: () =>
        [...this.sessions.keys()].flatMap((id) => {
          const { personAt, handledAt } = marksOf(id);
          const recorded = [...this.requests.values()].some((request) => request.sessionId === id);
          return personAt > handledAt && !recorded ? [{ sessionId: id, personAt }] : [];
        }),
      requestReview: () => undefined,
      setRequestReview: () => undefined,
      threadRequests: (_agent: string, id?: string) => [...this.requests.values()].filter((request) => id === undefined || request.sessionId === id),
      threadRequest: (_agent: string, id: string) => this.requests.get(id) ?? null,
      insertThreadRequest: (request: ThreadRequest) => void this.requests.set(request.id, request),
      updateThreadRequest: (request: ThreadRequest) => void this.requests.set(request.id, request),
      threadMarks: (_agent: string, id: string) => marksOf(id),
      setThreadMarks: (_agent: string, id: string, next: Partial<ThreadMarks>) => void this.marks.set(id, { ...marksOf(id), ...next }),
    } as unknown as Store;
    this.threads = new Threads(
      this.store,
      {
        liveFacts: () => quiet,
        sessionPullRequest: (_agent, id) => this.sessions.get(id)?.remote?.pullRequest ?? null,
        sessionPullRequests: (_agent, id) => pullsOf(this.sessions.get(id)?.remote),
        canSee: (agent, repo, number) => this.watch.canSee(agent, "launch", repo, number),
        waitForUnseen: () => this.waitForUnseen,
        changed: () => undefined,
        fault: (_agent, _id, key) => void this.faults.push(key),
      },
      () => this.now,
    );
    this.watch = this.start();
  }

  /** Catervas starts again: what it held in memory is gone. */
  start(): ThreadPullRequests {
    return (this.watch = new ThreadPullRequests(
      this.store,
      this.threads,
      {
        agents: () => [{ agentId: "alice", groupId: "launch" }],
        account: () => (this.signedIn ? { accountId: "acct", repositories: this.repositories, login: "catervas-bot" } : null),
        own: () => (this.ownAccount ? { accountId: "own", repositories: null } : null),
        changed: (_agent, id) => void this.told.push(id),
        get: async (account, route, etag) => {
          // The workspace's sign-in may not read "elsewhere", and the agent's own one may.
          const answer = account === "acct" && route.includes("/elsewhere/") ? { status: 404, body: { message: "Not Found" } } : this.answer(route);
          if (answer.status !== 200 || !route.includes("/check-runs") || !this.marks304) return answer;
          const mark = `W/"${JSON.stringify(answer.body)}"`;
          if (etag !== mark) return { ...answer, etag: mark };
          this.asked.pop();
          return { status: 304, body: null };
        },
      },
      () => this.now,
    ));
  }

  session(id: string): string {
    this.sessions.set(id, { id, agentId: "alice", harnessSessionId: id, title: id, epoch: 1, createdAt: this.now, lastActiveAt: this.now, remote: null } as SessionRecord);
    return id;
  }

  open(number: number, branch: string, more: Partial<Listed> & { repo?: string } = {}): Listed {
    const { repo = "catervas/site", ...rest } = more;
    const at = new Date(this.now).toISOString();
    const pull: Listed = {
      number, html_url: url(number, repo), title: `Change ${number}`, state: "open", merged_at: null, created_at: at, updated_at: at,
      user: { login: "catervas-bot" }, head: { ref: branch, sha: `sha${number}`, repo: { full_name: repo } }, base: { repo: { full_name: repo } }, ...rest,
    };
    this.pulls.push(pull);
    return pull;
  }

  change(number: number, to: "merged" | "closed" | "open", repo = "catervas/site"): void {
    const pull = this.pulls.find((each) => each.html_url === url(number, repo))!;
    const at = new Date(this.now).toISOString();
    Object.assign(pull, { state: to === "open" ? "open" : "closed", merged_at: to === "merged" ? at : null, updated_at: at });
  }

  private answer(route: string): { status: number | null; body: unknown } {
    this.asked.push(route);
    if (this.down) return { status: null, body: null };
    const { pathname, searchParams } = new URL(route, "https://api.github.com");
    const [, , owner, name, , number] = pathname.split("/");
    for (const [part, status] of this.refuses) if (route.includes(part)) return { status, body: { message: status === 403 ? this.refusal : "No" } };
    if (pathname.endsWith("/check-runs")) return { status: 200, body: { check_runs: this.checks.get(pathname.split("/").at(-2)!) ?? [] } };
    const own = this.pulls.filter((pull) => pull.base.repo.full_name === `${owner}/${name}`);
    if (number) {
      const pull = own.find((each) => each.number === Number(number));
      return pull ? { status: 200, body: pull } : { status: 404, body: { message: "Not Found" } };
    }
    const head = searchParams.get("head");
    const listed = own
      .filter((pull) => head === null || `${pull.head.repo?.full_name.split("/")[0]}:${pull.head.ref}` === head)
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const page = Number(searchParams.get("page") ?? 1);
    return { status: 200, body: listed.slice((page - 1) * 100, page * 100) };
  }

  /** Two minutes later, Catervas looks. */
  async look(): Promise<void> {
    this.now += 120_000;
    await this.watch.tick();
  }

  numbers(id: string): number[] {
    return pullsOf(this.sessions.get(id)?.remote).map((pull) => pull.number);
  }

  states(id: string): string[] {
    return pullsOf(this.sessions.get(id)?.remote).map((pull) => `${pull.number} ${pull.state}`);
  }
}

describe("sessionOfBranch", () => {
  it("knows the thread's own branch, and that name with an ending, and nothing else", () => {
    for (const branch of ["catervas/ses_6bc8b961d9", "catervas/ses_6bc8b961d9-round2", "catervas/ses_6bc8b961d9/docs", "catervas/ses_6bc8b961d9_b"]) expect(sessionOfBranch(branch)).toBe("ses_6bc8b961d9");
    for (const branch of ["main", "catervas/fix", "x/catervas/ses_6bc8b961d9", "catervas/ses_6bc8b961d9a"]) expect(sessionOfBranch(branch)).not.toBe("ses_6bc8b961d9");
  });
});

describe("what a thread keeps, as GitHub tells it", () => {
  let world: World;
  let s: string;
  beforeEach(() => {
    world = new World();
    s = world.session("ses_aaaaaaaaaa");
  });

  it("the audit thread: keeps those opened after the merge that settled its request, and waits for them", async () => {
    const request = world.threads.add("alice", s, "Audit the product", true);
    world.open(507, `catervas/${s}`);
    await world.look();
    world.change(507, "merged");
    await world.look();
    expect(world.threads.view("alice", s).requests[0]?.state).toBe("settled");
    for (const [number, ending] of [[509, "bridges"], [511, "remote"], [512, "iso"], [513, "round2"]] as const) {
      world.now += 1000;
      world.open(number, `catervas/${s}-${ending}`);
    }
    await world.look();
    expect(world.numbers(s)).toEqual([507, 509, 511, 512, 513]);
    let view = world.threads.view("alice", s);
    expect(view.requests[0]?.id).toBe(request.id);
    expect(view.otherPullRequests.map((pull) => pull.number)).toEqual([509, 511, 512, 513]);
    expect(view.state).toEqual({ settled: false, reason: "merge", detail: "Waiting for the merge of PR 509, PR 511, PR 512, PR 513." });
    for (const number of [509, 511, 512]) world.change(number, "merged");
    world.change(513, "closed");
    await world.look();
    view = world.threads.view("alice", s);
    expect(world.states(s)).toEqual(["507 merged", "509 merged", "511 merged", "512 merged", "513 closed"]);
    expect(view.state).toEqual({ settled: true });
  });

  it("gives a second pull request to the request that is still open, so that it settles only at both merges", async () => {
    world.threads.add("alice", s, "Fix both", true);
    world.open(1, `catervas/${s}`);
    world.open(2, `catervas/${s}-docs`, { repo: "catervas/docs" });
    world.change(1, "merged");
    await world.look();
    expect(world.threads.view("alice", s).requests[0]).toMatchObject({ state: "merge", pullRequests: [{ number: 1 }, { number: 2 }] });
    world.change(2, "merged", "catervas/docs");
    await world.look();
    expect(world.threads.view("alice", s).state).toEqual({ settled: true });
  });

  it("does not guess between two plain requests, but still shows the pull request", async () => {
    world.threads.add("alice", s, "Write the notes", false);
    world.threads.add("alice", s, "Read the report", false);
    world.open(3, `catervas/${s}-x`);
    await world.look();
    const view = world.threads.view("alice", s);
    expect(view.requests.flatMap((request) => request.pullRequests)).toEqual([]);
    expect(view.otherPullRequests.map((pull) => pull.number)).toEqual([3]);
  });

  it("gives a pull request to none of several open code requests, so that its merge settles none of them", async () => {
    for (let each = 1; each <= 8; each++) world.threads.add("alice", s, `Group ${each}`, true);
    world.now += 1000;
    world.open(20, `catervas/${s}`);
    world.open(21, `catervas/${s}-docs`);
    world.open(22, "catervas/helper");
    world.threads.linkFromSession("alice", s, url(22), "open");
    await world.look();
    let view = world.threads.view("alice", s);
    expect(view.requests.flatMap((request) => request.pullRequests)).toEqual([]);
    expect(view.otherPullRequests.map((pull) => pull.number)).toEqual([20, 21]);
    for (const number of [20, 21, 22]) world.change(number, "merged");
    await world.look();
    view = world.threads.view("alice", s);
    expect(view.requests.map((request) => request.state)).toEqual(Array(8).fill("open"));
  });

  it("gives a pull request on the thread's branch to no second request, when one holds it already", async () => {
    const first = world.threads.add("alice", s, "Add the tax", true);
    world.threads.add("alice", s, "Show the prices", true);
    world.now += 1000;
    world.open(23, `catervas/${s}`);
    world.threads.linkPullRequest("alice", s, first.id, url(23));
    world.change(23, "merged");
    await world.look();
    expect(world.threads.view("alice", s).requests.map((request) => [request.state, request.pullRequests.length])).toEqual([["settled", 1], ["open", 0]]);
  });

  it("gives a pull request to the newest code request, when each earlier one has its own", async () => {
    const first = world.threads.add("alice", s, "Add the tax", true);
    world.threads.linkPullRequest("alice", s, first.id, url(24));
    world.now += 1000;
    world.threads.add("alice", s, "Show the prices", true);
    world.now += 1000;
    world.open(24, "tax");
    world.open(25, `catervas/${s}`);
    await world.look();
    expect(world.threads.view("alice", s).requests.map((request) => request.pullRequests.map((pull) => pull.number))).toEqual([[24], [25]]);
  });

  it("lets the agent say which pull request belongs to a request, and adds no other one to it", async () => {
    const first = world.threads.add("alice", s, "Add the tax", true);
    world.threads.add("alice", s, "Show the prices", true);
    world.now += 1000;
    world.open(26, `catervas/${s}`);
    world.open(27, `catervas/${s}-prices`);
    await world.look();
    expect(() => world.threads.settle("alice", s, first.id, "Added.")).toThrow(/no request holds PR 26 and PR 27 yet/);
    expect(world.threads.settle("alice", s, first.id, "Added.", [url(26)]).pullRequests.map((pull) => pull.number)).toEqual([26]);
  });

  it("does not give an earlier pull request to a later request", async () => {
    world.open(4, `catervas/${s}-x`);
    world.now += 60_000;
    world.threads.add("alice", s, "Something new", true);
    await world.look();
    expect(world.threads.view("alice", s)).toMatchObject({ requests: [{ pullRequests: [] }], otherPullRequests: [{ number: 4 }] });
  });

  it("shows a reopened pull request as open again", async () => {
    world.open(5, `catervas/${s}-x`);
    await world.look();
    world.change(5, "closed");
    await world.look();
    expect(world.states(s)).toEqual(["5 closed"]);
    world.change(5, "open");
    await world.look();
    expect(world.states(s)).toEqual(["5 open"]);
  });

  it("leaves out a stranger's pull request from a copy of the repository with the thread's branch name", async () => {
    world.open(6, `catervas/${s}-x`, { user: { login: "stranger" }, head: { ref: `catervas/${s}-x`, sha: "s6", repo: { full_name: "stranger/site" } } });
    world.open(7, `catervas/${s}-y`, { user: { login: "stranger" }, head: { ref: `catervas/${s}-y`, sha: "s7", repo: null } });
    // The person's own copy of a repository is theirs.
    world.open(8, `catervas/${s}-z`, { head: { ref: `catervas/${s}-z`, sha: "s8", repo: { full_name: "catervas-bot/site" } } });
    await world.look();
    expect(world.numbers(s)).toEqual([8]);
  });

  it("never gives one thread's pull request to another", async () => {
    const other = world.session("ses_bbbbbbbbbb");
    world.open(9, `catervas/${s}-x`);
    world.open(10, `catervas/${other}-x`);
    world.open(11, "catervas/ses_cccccccccc-x");
    await world.look();
    expect([world.numbers(s), world.numbers(other)]).toEqual([[9], [10]]);
  });

  it("misses nothing while GitHub is down or Catervas is off", async () => {
    await world.look();
    world.down = true;
    world.open(12, `catervas/${s}-x`);
    await world.look();
    expect(world.numbers(s)).toEqual([]);
    world.down = false;
    await world.look();
    expect(world.numbers(s)).toEqual([12]);
    world.now += 3 * 24 * 3_600_000;
    world.open(13, `catervas/${s}-y`);
    world.start();
    await world.look();
    expect(world.numbers(s)).toEqual([12, 13]);
  });

  it("finds one behind more than a hundred newer changes of others", async () => {
    world.open(1000, `catervas/${s}-x`);
    for (let number = 1; number <= 250; number++) {
      world.now += 1000;
      world.open(number, `other-${number}`);
    }
    await world.look();
    expect(world.numbers(s)).toEqual([1000]);
    // After that, one page for each repository is enough.
    world.asked.length = 0;
    await world.look();
    expect(world.asked.filter((route) => route.includes("sort=updated"))).toHaveLength(2);
  });

  it("asks no more for many threads than for one", async () => {
    await world.look();
    for (let each = 0; each < 200; each++) world.session(`ses_${String(each).padStart(10, "0")}`);
    world.asked.length = 0;
    await world.look();
    expect(world.asked).toHaveLength(2);
  });

  it("does not wait for ever for a pull request that GitHub never told about", async () => {
    const request = world.threads.add("alice", s, "Write the notes", false);
    world.threads.settle("alice", s, request.id, "Notes");
    world.store.setSessionRemote("alice", s, afterCommand(null, read("gh pr create")!, true, url(1, "elsewhere/private"), world.now)!);
    expect(world.threads.view("alice", s)).toMatchObject({ state: { settled: true }, otherPullRequests: [{ number: 1 }] });
  });

  it("keeps a thread settled that the person settled by hand or whose requests they closed", async () => {
    const request = world.threads.add("alice", s, "Fix it", true);
    world.threads.settleByPerson("alice", s);
    world.open(14, `catervas/${s}-x`);
    await world.look();
    expect(world.threads.view("alice", s).state).toEqual({ settled: true });
    const other = world.session("ses_bbbbbbbbbb");
    world.threads.close("alice", other, world.threads.add("alice", other, "Not wanted", true).id);
    world.open(15, `catervas/${other}-x`);
    await world.look();
    expect(world.threads.view("alice", other).state).toEqual({ settled: true });
    expect(request.id).toBeTruthy();
  });

  it("still waits for the merge after the agent closed the request, until the pull request ends", async () => {
    const request = world.threads.add("alice", s, "Add messages", true);
    world.open(4, `catervas/${s}`);
    await world.look();
    expect(world.threads.view("alice", s).state).toMatchObject({ reason: "merge" });
    world.threads.close("alice", s, request.id, "agent");
    expect(world.threads.view("alice", s)).toMatchObject({ state: { settled: false, reason: "merge" }, otherPullRequests: [{ number: 4, state: "open" }] });
    world.change(4, "merged");
    await world.look();
    expect(world.threads.view("alice", s).state).toEqual({ settled: true });
  });

  it("waits for the merge when the agent recorded no request at all", async () => {
    world.threads.personMessage("alice", s);
    world.store.setSessionRemote("alice", s, afterCommand(null, read("gh pr create")!, true, url(6), world.now)!);
    world.open(6, "messages");
    await world.look();
    expect(world.threads.view("alice", s).state).toMatchObject({ settled: false, reason: "merge" });
  });

  it.each(["", "-x"])("does not settle a request that the person opened again from its old merge, on the branch with the ending '%s'", async (ending) => {
    const request = world.threads.add("alice", s, "Fix it", true);
    world.open(16, `catervas/${s}${ending}`);
    await world.look();
    world.change(16, "merged");
    await world.look();
    world.threads.reopen("alice", s, request.id);
    await world.look();
    await world.look();
    expect(world.threads.view("alice", s).requests[0]).toMatchObject({ state: "open", pullRequests: [] });
  });

  it("ends quietly when Catervas closes while GitHub answers, and reads nothing after that", async () => {
    world.settings = new Map();
    world.open(18, `catervas/${s}-x`);
    const inner = world as unknown as { answer: (route: string) => unknown };
    const answer = inner.answer.bind(world);
    inner.answer = (route) => {
      world.watch.close();
      return answer(route);
    };
    await world.look();
    expect(world.numbers(s)).toEqual([]);
    world.asked.length = 0;
    await world.look();
    expect(world.asked).toEqual([]);
  });

  it("goes on with the other repositories when one refuses", async () => {
    const answer = (world as unknown as { answer: (route: string) => unknown }).answer.bind(world);
    (world as unknown as { answer: (route: string) => unknown }).answer = (route) => (route.includes("/catervas/site/") ? { status: 404, body: {} } : answer(route));
    world.open(17, `catervas/${s}-x`, { repo: "catervas/docs" });
    await world.look();
    expect(world.numbers(s)).toEqual([17]);
  });
});

describe("a command whose output does not settle which pull requests it opened", () => {
  let world: World;
  let s: string;
  beforeEach(() => {
    world = new World();
    s = world.session("ses_aaaaaaaaaa");
  });

  it("finds one whose address was not printed, by its title or its branch, on any branch", async () => {
    world.watch.expect("alice", s, 'gh pr create --title "Tell the person of each passkey change" --body-file x.md > /dev/null', world.now, world.now + 5000);
    world.watch.expect("alice", s, "git push origin security/website-round2 && gh pr create --head security/website-round2 --fill &", world.now, world.now + 5000);
    world.now += 3000;
    world.open(1, "security/accounts", { title: "Tell the person of each passkey change" });
    world.open(2, "security/website-round2");
    world.open(3, "security/website-round");
    world.open(4, "someone-else", { title: "Another change" });
    await world.look();
    expect(world.numbers(s)).toEqual([1, 2]);
  });

  it.each([[1, 2], [2, 1]])("keeps two of the same second in the order of their numbers, when GitHub lists %i before %i", async (...order) => {
    const at = world.now;
    world.sessions.set(s, { ...world.sessions.get(s)!, remote: withOpened(null, pullRequestsIn(`${url(1)}\n${url(2)}`), false, at) });
    world.now += 3000;
    for (const number of order) world.open(number, `part-${number}`);
    await world.look();
    expect(world.numbers(s)).toEqual([1, 2]);
    world.change(1, "merged");
    await world.look();
    expect(world.states(s)).toEqual(["1 merged", "2 open"]);
  });

  it("finds one that the last look passed while the command still ran", async () => {
    const since = world.now;
    world.open(1, "security/accounts-review");
    world.now += 5000;
    world.open(2, "newer");
    await world.look();
    world.watch.expect("alice", s, "gh pr create --head security/accounts-review --fill | tail -0", since, world.now);
    await world.look();
    expect(world.numbers(s)).toEqual([1]);
  });

  it("does not guess when the commands of two threads fit, or when the pull request is older or a stranger's", async () => {
    const other = world.session("ses_bbbbbbbbbb");
    world.open(1, "security/older-branch");
    world.now += 600_000;
    for (const id of [s, other]) world.watch.expect("alice", id, "gh pr create --head security/both-branches", world.now, world.now);
    world.watch.expect("alice", s, "gh pr create --head security/older-branch", world.now, world.now);
    world.watch.expect("alice", s, "gh pr create --head security/strange-branch", world.now, world.now);
    world.open(2, "security/both-branches");
    world.open(3, "security/strange-branch", { user: { login: "stranger" }, head: { ref: "security/strange-branch", sha: "s3", repo: { full_name: "stranger/site" } } });
    await world.look();
    expect([world.numbers(s), world.numbers(other)]).toEqual([[], []]);
  });

  it("keeps only the new ones when a command also printed older ones, and all of a loop", async () => {
    world.open(1, "older");
    world.now += 3_600_000;
    const since = world.now;
    for (const number of [2, 3, 4]) world.open(number, `loop-${number}`);
    await world.watch.sortOut("alice", s, "launch", pullRequestsIn([1, 2, 3, 4].map((number) => url(number)).join("\n")), since);
    expect(world.numbers(s)).toEqual([2, 3, 4]);
  });

  it("leaves out one of a repository that is not connected, whose age it cannot learn", async () => {
    world.open(1, "fresh");
    await world.watch.sortOut("alice", s, "launch", pullRequestsIn(`${url(1)}\n${url(9, "catervas/secret")}`), world.now);
    expect(world.numbers(s)).toEqual([1]);
  });

  it("keeps all of them when GitHub does not answer", async () => {
    world.down = true;
    await world.watch.sortOut("alice", s, "launch", pullRequestsIn(`${url(1)}\n${url(2)}`), world.now);
    expect(world.numbers(s)).toEqual([1, 2]);
  });
});

describe("conversations from before", () => {
  it("reads once which pull requests they opened, also those on other branches", async () => {
    const world = new World();
    const s = world.session("ses_aaaaaaaaaa");
    world.settings = new Map();
    const call = (id: string, command: string, output: string, ts: number): StoredEvent[] => [
      { seq: ts, sessionId: s, ts, event: { type: "tool.call", id, name: "Terminal", kind: "execute", input: {} } },
      { seq: ts + 1, sessionId: s, ts: ts + 1, event: { type: "tool.update", id, status: "running", input: { command } } },
      { seq: ts + 2, sessionId: s, ts: ts + 2, event: { type: "tool.update", id, status: "ok", output: { raw: output } } },
    ];
    world.open(268, "security/accounts-review");
    world.open(269, "security/sign-in-relay");
    world.events.set(s, call("a", "cd accounts\ngh pr create --fill\ncd ../relay\ngh pr create --fill", `${url(268)}\n${url(269)}`, START));
    await world.look();
    expect(world.states(s)).toEqual(["268 open", "269 open"]);
    world.sessions.set(s, { ...world.sessions.get(s)!, remote: null });
    await world.look();
    expect(world.numbers(s)).toEqual([]);
  });
});

/** What Catervas asks at each look, which GitHub limits to 5,000 questions an hour for one sign-in. */
describe("the questions to GitHub", () => {
  let world: World;
  let s: string;
  const repositories = ["catervas/site", "catervas/docs", "catervas/api"];
  beforeEach(() => {
    world = new World(repositories);
    s = world.session("ses_aaaaaaaaaa");
  });
  const own = (id = s) => `catervas/${id}`;
  const stateOf = (id = s) => world.threads.view("alice", id).requests[0]!;
  /** What one look asks. */
  async function asks(): Promise<string[]> {
    world.asked.length = 0;
    await world.look();
    return [...world.asked];
  }

  it("are one for each repository, whatever the number of open requests", async () => {
    for (let each = 0; each < 20; each++) world.threads.add("alice", world.session(`ses_${String(each).padStart(10, "0")}`), "Fix it", true);
    // The first look searches the branch of each request.
    expect(await asks()).toHaveLength(3 + 20 * 3);
    for (let look = 0; look < 5; look++) expect(await asks()).toHaveLength(3);
  });

  it("are not more for open pull requests, because GitHub does not count the checks that did not change", async () => {
    for (let each = 0; each < 20; each++) {
      const id = world.session(`ses_${String(each).padStart(10, "0")}`);
      world.threads.add("alice", id, "Fix it", true);
      world.open(100 + each, own(id));
      world.checks.set(`sha${100 + each}`, [{ name: "test", conclusion: null }]);
    }
    await world.look();
    expect(await asks()).toHaveLength(3);
    for (const checks of world.checks.values()) checks[0]!.conclusion = "success";
    expect(await asks()).toHaveLength(3 + 20);
    for (let look = 0; look < 30; look++) expect(await asks()).toHaveLength(3);
    // A GitHub that gives no mark is asked in full at each look.
    world.marks304 = false;
    world.start();
    await world.look();
    expect(await asks()).toHaveLength(3 + 20);
  });

  it("still find a pull request opened hours after its branch, and a second one in another repository", async () => {
    world.threads.add("alice", s, "Fix both", true);
    for (let look = 0; look < 90; look++) await world.look();
    world.open(1, own());
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1, state: "open" }] });
    for (let look = 0; look < 90; look++) await world.look();
    world.open(2, own(), { repo: "catervas/docs" });
    world.change(1, "merged");
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1, state: "merged" }, { number: 2, state: "open" }] });
    world.change(2, "merged", "catervas/docs");
    await world.look();
    expect(stateOf().state).toBe("settled");
  });

  it("still follow a pull request that is closed and opened again", async () => {
    world.threads.add("alice", s, "Fix it", true);
    world.open(1, own());
    await world.look();
    world.change(1, "closed");
    await world.look();
    expect(stateOf()).toMatchObject({ state: "open", pullRequests: [{ number: 1, state: "closed" }] });
    for (let look = 0; look < 40; look++) await world.look();
    world.change(1, "open");
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1, state: "open" }] });
    world.change(1, "merged");
    await world.look();
    expect(stateOf().state).toBe("settled");
  });

  it("still follow a linked pull request on a branch with another name", async () => {
    const request = world.threads.add("alice", s, "Fix it", true);
    world.open(1, "fix/footer");
    world.threads.linkPullRequest("alice", s, request.id, url(1));
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1, title: "Change 1", state: "open" }] });
    expect((await asks()).filter((route) => route.endsWith("/pulls/1"))).toEqual([]);
    world.change(1, "merged");
    await world.look();
    expect(stateOf().state).toBe("settled");
  });

  it.each([250, 1200])("miss nothing when %i others changed since the last look", async (others) => {
    world.threads.add("alice", s, "Fix it", true);
    const linked = world.session("ses_bbbbbbbbbb");
    world.threads.add("alice", linked, "Fix this too", true);
    world.open(5001, own(linked));
    await world.look();
    world.open(5000, own());
    world.change(5001, "merged");
    for (let number = 1; number <= others; number++) {
      world.now += 1000;
      world.open(number, `other-${number}`);
    }
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 5000 }] });
    expect(stateOf(linked).state).toBe("settled");
    expect(await asks()).toHaveLength(3);
  });

  it("ask a repository without access one time in each look, and find its pull requests once the access is there", async () => {
    world.refuses.set("/catervas/docs/", 404);
    world.threads.add("alice", s, "Fix it", true);
    world.open(1, own());
    world.open(2, own(), { repo: "catervas/docs" });
    await world.look();
    expect(stateOf().pullRequests).toMatchObject([{ number: 1 }]);
    world.checks.set("sha1", [{ name: "test", conclusion: "success" }]);
    await world.look();
    expect((await asks()).filter((route) => route.includes("/catervas/docs/"))).toHaveLength(1);
    // What cannot be read can hold another open pull request, so the merge of the first settles nothing yet.
    world.change(1, "merged");
    await world.look();
    expect(stateOf().state).toBe("merge");
    world.refuses.clear();
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1, state: "merged" }, { number: 2, state: "open" }] });
  });

  it("search the branch at each look while GitHub cannot make the list", async () => {
    world.threads.add("alice", s, "Fix it", true);
    await world.look();
    world.refuses.set("sort=updated", 502);
    world.open(1, own());
    await world.look();
    expect(stateOf().pullRequests).toMatchObject([{ number: 1, state: "open" }]);
    world.change(1, "merged");
    await world.look();
    expect(stateOf().state).toBe("settled");
  });

  it("miss nothing over a restart, or while GitHub is down", async () => {
    world.threads.add("alice", s, "Fix it", true);
    await world.look();
    world.now += 3 * 24 * 3_600_000;
    world.open(1, own());
    world.start();
    await world.look();
    expect(stateOf()).toMatchObject({ state: "merge", pullRequests: [{ number: 1 }] });
    world.down = true;
    world.change(1, "closed");
    await world.look();
    expect(stateOf().pullRequests).toMatchObject([{ state: "open" }]);
    world.down = false;
    world.start();
    await world.look();
    expect(stateOf().pullRequests).toMatchObject([{ state: "closed" }]);
  });

  it("still count the failed checks of each new commit, and those of a second try", async () => {
    world.threads.add("alice", s, "Fix it", true);
    const pull = world.open(1, own());
    world.checks.set("sha1", [{ name: "test", conclusion: "success" }]);
    await world.look();
    Object.assign(pull, { updated_at: new Date(world.now).toISOString(), head: { ...pull.head, sha: "sha2" } });
    world.checks.set("sha2", [{ name: "test", conclusion: "failure" }]);
    await world.look();
    expect(world.faults).toEqual(["check failed: catervas/site: test"]);
    world.checks.set("sha2", [{ name: "test", conclusion: "success" }, { name: "lint", conclusion: "failure" }]);
    await world.look();
    expect(world.faults).toEqual(["check failed: catervas/site: test", "check failed: catervas/site: lint"]);
  });

  it.each([true, false])("count at the next look a check that fails after all others ended (GitHub says 'not changed': %s)", async (marks) => {
    world.marks304 = marks;
    world.threads.add("alice", s, "Fix it", true);
    world.open(1, own());
    world.checks.set("sha1", [{ name: "test", conclusion: "success" }]);
    for (let look = 0; look < 3; look++) await world.look();
    world.checks.set("sha1", [{ name: "test", conclusion: "success" }, { name: "lint", conclusion: null }]);
    await world.look();
    world.checks.set("sha1", [{ name: "test", conclusion: "success" }, { name: "lint", conclusion: "failure" }]);
    // GitHub refuses for a time, and Catervas starts again.
    world.refuses.set("/check-runs", 403);
    await world.look();
    expect(world.faults).toEqual([]);
    world.refuses.clear();
    await world.look();
    expect(world.faults).toEqual(["check failed: catervas/site: lint"]);
    world.start();
    for (let look = 0; look < 3; look++) await world.look();
    expect(world.faults).toEqual(["check failed: catervas/site: lint"]);
    world.checks.set("sha1", [{ name: "test", conclusion: "timed_out" }, { name: "lint", conclusion: "success" }]);
    await world.look();
    expect(world.faults).toEqual(["check failed: catervas/site: lint", "check failed: catervas/site: test"]);
  });

  describe("read the checks one last time, when a check fails after all others ended", () => {
    const lint = ["check failed: catervas/site: lint"];
    let pull: Listed;
    const push = (sha: string) => Object.assign(pull, { updated_at: new Date(world.now).toISOString(), head: { ...pull.head, sha } });
    const checksRead = (asked: string[]) => asked.filter((route) => route.includes("/check-runs")).map((route) => route.split("/").at(-2));
    beforeEach(async () => {
      world.threads.add("alice", s, "Fix it", true);
      pull = world.open(1, own());
      world.checks.set("sha1", [{ name: "test", conclusion: "success" }]);
      world.checks.set("sha2", [{ name: "test", conclusion: "success" }]);
      await world.look();
      expect(checksRead(await asks())).toEqual([]);
      world.checks.get("sha1")!.push({ name: "lint", conclusion: "failure" });
    });

    it.each(["merged", "closed"] as const)("and the pull request is %s", async (to) => {
      world.change(1, to);
      expect(checksRead(await asks())).toEqual(["sha1"]);
      expect(world.faults.filter((each) => each.startsWith("check"))).toEqual(lint);
      expect(stateOf().state).toBe(to === "merged" ? "settled" : "open");
      expect(checksRead(await asks())).toEqual([]);
    });

    it("and a new commit comes, also when the branch goes back to the earlier commit", async () => {
      push("sha2");
      expect(checksRead(await asks())).toEqual(["sha1", "sha2"]);
      expect(world.faults).toEqual(lint);
      expect(checksRead(await asks())).toEqual([]);
      push("sha1");
      await world.look();
      expect(world.faults).toEqual(lint);
    });

    it("and the pull request becomes a draft", async () => {
      Object.assign(pull, { draft: true, updated_at: new Date(world.now).toISOString() });
      await world.look();
      expect(world.faults).toEqual(lint);
    });

    it("and the person settles the thread", async () => {
      world.threads.settleByPerson("alice", s);
      expect(checksRead(await asks())).toEqual(["sha1"]);
      expect(world.faults).toEqual(lint);
      expect(checksRead(await asks())).toEqual([]);
    });

    it("and the access to the repository is away for some time", async () => {
      world.threads.settleByPerson("alice", s);
      world.refuses.set("/catervas/site/", 404);
      for (let look = 0; look < 15; look++) expect((await asks()).filter((route) => route.includes("/catervas/site/"))).toHaveLength(1);
      world.refuses.clear();
      await world.look();
      expect(world.faults).toEqual(lint);
    });

    it.each(["merge", "commit"])("and GitHub does not answer about them at first, after a %s", async (after) => {
      world.refuses.set("/check-runs", 502);
      if (after === "merge") world.change(1, "merged");
      else push("sha2");
      await world.look();
      expect(world.faults).toEqual([]);
      world.refuses.clear();
      await world.look();
      expect(world.faults).toEqual(lint);
    });

    it("but not for ever when GitHub never answers, and not in a repository that is no longer connected", async () => {
      world.refuses.set("/check-runs", 502);
      world.change(1, "merged");
      for (let look = 0; look < 15; look++) await world.look();
      expect(checksRead(await asks())).toEqual([]);

      world.refuses.clear();
      const other = world.session("ses_bbbbbbbbbb");
      world.threads.add("alice", other, "Fix this too", true);
      world.open(2, own(other));
      await world.look();
      world.threads.settleByPerson("alice", other);
      repositories.splice(0, 1);
      try {
        expect(checksRead(await asks())).toEqual([]);
      } finally {
        repositories.unshift("catervas/site");
      }
    });
  });

  it("find after some hours what GitHub's list left out", async () => {
    world.threads.add("alice", s, "Fix it", true);
    const at = new Date(world.now).toISOString();
    for (let number = 1; number <= 120; number++) {
      world.now += 1000;
      world.open(number, `other-${number}`);
    }
    await world.look();
    // It is in the list only now, behind a hundred others that the last look read already.
    world.open(5000, own(), { created_at: at, updated_at: at });
    await world.look();
    expect(stateOf().pullRequests).toEqual([]);
    world.now += 6 * 3_600_000;
    await world.look();
    expect(stateOf().pullRequests).toMatchObject([{ number: 5000 }]);
  });
});

describe("a question with the mark of the last answer", () => {
  it("goes to GitHub with the mark, and the answer brings the new one", async () => {
    const sent: (string | null)[] = [];
    const answers = [
      new Response('{"check_runs":[]}', { status: 200, headers: { etag: 'W/"one"' } }),
      new Response(null, { status: 304, headers: { etag: 'W/"one"' } }),
      new Response("{}", { status: 200 }),
      new Response("too many", { status: 429 }),
    ];
    const github = new GitHub(
      {
        clientId: null, webUrl: "https://github.com", apiUrl: "https://api.github.com",
        fetch: (async (_url: string, init: RequestInit) => {
          sent.push(new Headers(init.headers).get("if-none-match"));
          const answer = answers.shift();
          if (!answer) throw new TypeError("no connection");
          return answer;
        }) as typeof fetch,
      },
      {} as never,
      { get: (name: string) => (name === "account/acct/token" ? "made-up" : undefined) } as never,
    );
    expect(await github.apiGet("acct", "/checks")).toEqual({ status: 200, body: { check_runs: [] }, etag: 'W/"one"' });
    expect(await github.apiGet("acct", "/checks", 'W/"one"')).toMatchObject({ status: 304, body: null });
    expect(await github.apiGet("acct", "/checks")).toEqual({ status: 200, body: {} });
    expect(await github.apiGet("acct", "/checks", "x")).toEqual({ status: 429, body: null });
    expect(await github.apiGet("acct", "/checks", "x")).toEqual({ status: null, body: null });
    expect(sent).toEqual([null, 'W/"one"', null, "x", "x"]);
  });
});

// Found on the live Catervas on 29 December 2026: pull requests that were merged long before stayed "open" for ever,
// because their repository was not one of the workspace's repositories.
describe("a pull request that Catervas cannot read", () => {
  let world: World;
  let s: string;
  const idle = (words: string) => ({ settled: false, reason: "idle", detail: words });
  const cannotSee = (number: number) => `Catervas cannot see PR ${number}. Settle the thread when it is merged or closed.`;
  const view = () => world.threads.view("alice", s);
  /** A request whose pull request the agent linked. */
  function linked(number: number, repo = "catervas/site"): string {
    const request = world.threads.add("alice", s, "Fix it", true);
    world.threads.linkPullRequest("alice", s, request.id, url(number, repo));
    return request.id;
  }
  beforeEach(() => {
    world = new World();
    world.waitForUnseen = true;
    s = world.session("ses_aaaaaaaaaa");
  });

  it("is not called open when its repository is not one of the workspace's repositories", async () => {
    world.open(2, "fix", { repo: "elsewhere/private" });
    linked(2, "elsewhere/private");
    world.change(2, "merged", "elsewhere/private");
    await world.look();
    expect(view().state).toEqual(idle(cannotSee(2)));
    expect(view().requests[0]).toMatchObject({ state: "merge", pullRequests: [{ number: 2, unseen: true }] });
    // Nothing of it is kept: once the person chooses the repository, GitHub's answer counts.
    expect(world.requests.get(view().requests[0]!.id)?.pullRequests[0]).not.toHaveProperty("unseen");
  });

  it("keeps no thread open unless the person wants that, and is waited for again once Catervas can read it", async () => {
    world.waitForUnseen = false;
    world.open(1, "fix");
    linked(1);
    world.refuses.set("/catervas/site/", 404);
    await world.look();
    expect(view()).toMatchObject({ state: { settled: true }, requests: [{ state: "merge", result: null, pullRequests: [{ unseen: true }] }] });
    world.refuses.clear();
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge", detail: "Waiting for the merge of PR 1." });
  });

  it("is not called open while the workspace has no GitHub sign-in", async () => {
    world.signedIn = false;
    linked(2);
    await world.look();
    expect(view().state).toEqual(idle(cannotSee(2)));
  });

  it.each([[404], [401], [403]])("is not called open after GitHub refused it with %i, and is followed again once GitHub shows it", async (status) => {
    world.open(1, "fix");
    linked(1);
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge", detail: "Waiting for the merge of PR 1." });
    world.refuses.set("/catervas/site/", status);
    world.told.length = 0;
    await world.look();
    expect(view().state).toEqual(idle(cannotSee(1)));
    expect(world.told).toContain(s);
    world.refuses.clear();
    world.change(1, "merged");
    await world.look();
    expect(view().state).toEqual({ settled: true });
  });

  it("is not called open when GitHub knows no such number, although it shows the repository", async () => {
    linked(77);
    await world.look();
    expect(view().state).toEqual(idle(cannotSee(77)));
  });

  it("keeps its last known state while GitHub cannot be reached or takes no more questions", async () => {
    world.open(1, "fix");
    linked(1);
    await world.look();
    world.down = true;
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge" });
    world.down = false;
    world.refusal = "API rate limit exceeded for user ID 1.";
    world.refuses.set("/catervas/site/", 403);
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge" });
    world.refuses.set("/catervas/site/", 429);
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge" });
  });

  it("is read with the agent's own GitHub sign-in when the workspace has none or may not read it", async () => {
    world.ownAccount = true;
    world.open(2, "fix", { repo: "elsewhere/private" });
    linked(2, "elsewhere/private");
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge", detail: "Waiting for the merge of PR 2." });
    world.signedIn = false;
    world.change(2, "merged", "elsewhere/private");
    await world.look();
    expect(view().state).toEqual({ settled: true });
    expect(view().requests[0]?.result).toContain("(merged)");
  });

  it("holds a thread no more when no request holds it, and says so", async () => {
    world.threads.settle("alice", s, world.threads.add("alice", s, "Write the notes", false).id, "Notes");
    world.open(3, `catervas/${s}-x`);
    await world.look();
    expect(view().state).toMatchObject({ reason: "merge" });
    world.repositories = ["catervas/docs"];
    expect(view()).toMatchObject({ state: idle(cannotSee(3)), otherPullRequests: [{ number: 3, unseen: true }] });
  });

  it("is never called merged when the person settles the thread", async () => {
    linked(2, "elsewhere/private");
    const settled = world.threads.settleByPerson("alice", s);
    expect(settled.state).toEqual({ settled: true });
    expect(settled.requests[0]?.result).toBe("Settled by the person. Catervas could not see whether PR 2 was merged.");
  });
});

it("records the work of a thread whose agent recorded nothing, once its pull request on any branch is known", async () => {
  const world = new World();
  const s = world.session("ses_aaaaaaaaaa");
  world.threads.personMessage("alice", s);
  world.now += 1000;
  world.open(6, "messages", { title: "Add messages" });
  world.store.setSessionRemote("alice", s, afterCommand(null, read("gh pr create")!, true, url(6), world.now)!);
  await world.look();
  await world.look();
  expect(world.threads.view("alice", s)).toMatchObject({ state: { reason: "merge", detail: "Waiting for the merge of PR 6." }, requests: [{ words: "Add messages", pullRequests: [{ number: 6 }] }] });
  world.change(6, "merged");
  await world.look();
  expect(world.threads.view("alice", s).state).toEqual({ settled: true });
});
