import type { AgentEvent, ToolKind } from "@catervas/core";

/**
 * What a conversation has done in a repository away from this machine: whether
 * it pushed anything, and the pull requests it opened. Catervas learns both by
 * reading the commands the agent ran, so that it works for every harness and
 * needs nothing from the agent.
 */
export type PullRequestState = "draft" | "open" | "merged" | "closed";

export interface PullRequestMark {
  url: string;
  /** "owner/name", as GitHub writes it. */
  repo: string;
  number: number;
  state: PullRequestState;
  /** When GitHub was last asked what state it is in. Zero when it never was. */
  checkedAt: number;
  /** When it was opened, as GitHub says, or when the command that opened it ended. Left out in older records. */
  openedAt?: number;
  /** GitHub itself gave the state. Without it the state is only what the command said, and can stay "open" for ever. */
  confirmed?: true;
}

/** A branch that a push made on GitHub and that has no pull request yet. */
export interface PushedBranch {
  /** "owner/name", as GitHub writes it. */
  repo: string;
  name: string;
  /** The page on GitHub that opens a pull request for it. */
  url: string;
  /** When GitHub was last asked whether it has one, or when it was pushed. */
  checkedAt: number;
}

export interface SessionRemote {
  pushed: boolean;
  /** The newest pushed branch without a pull request. */
  branch?: PushedBranch;
  /** The newest pull request. */
  pullRequest: PullRequestMark | null;
  /** The ones opened before it, oldest first. Records from before 25 December 2026 kept only the newest. */
  earlier?: PullRequestMark[];
}

/** Every pull request of a conversation, oldest first. */
export function pullsOf(remote: SessionRemote | null | undefined): PullRequestMark[] {
  return remote ? [...(remote.earlier ?? []), ...(remote.pullRequest ? [remote.pullRequest] : [])] : [];
}

/** Whether two addresses name the same pull request. GitHub does not tell capitals apart in names. */
export function samePull(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The most pull requests that a thread keeps, the newest ones. Each change reads and writes all of them. */
export const MOST_KEPT = 100;

/**
 * The marks with a pull request added, or with its news. Returns the same object when nothing but the time changed, or
 * when a full list holds only newer ones.
 */
export function withPull(before: SessionRemote | null, mark: PullRequestMark): SessionRemote {
  const pulls = pullsOf(before);
  const at = pulls.findIndex((pull) => samePull(pull.url, mark.url));
  const known = pulls[at];
  if (before && known) {
    const next = { ...known, ...mark, url: known.url, repo: known.repo };
    if (next.state === known.state && next.openedAt === known.openedAt && next.confirmed === known.confirmed) return before;
    // One that gets its time from GitHub goes after those with the same time, as a new one does.
    if (next.openedAt === known.openedAt) {
      pulls[at] = next;
    } else {
      pulls.splice(at, 1);
      pulls.push(next);
    }
  } else {
    pulls.push(mark);
  }
  pulls.sort((a, b) => (a.openedAt ?? 0) - (b.openedAt ?? 0));
  if (before && !known && pulls.length > MOST_KEPT && pulls[0] === mark) return before;
  pulls.splice(0, pulls.length - MOST_KEPT);
  const newest = pulls.pop()!;
  // A new pull request in the repository of the pushed branch is the one of that branch.
  const branch = before?.branch && (known || before.branch.repo.toLowerCase() !== mark.repo.toLowerCase()) ? before.branch : undefined;
  return { pushed: true, ...(branch && { branch }), pullRequest: newest, ...(pulls.length > 0 && { earlier: pulls }) };
}

/** What one command the agent started would do, as far as the marks care. */
export interface RemoteCommand {
  /** It sends commits to a repository elsewhere. */
  pushes: boolean;
  /** It opens a pull request. */
  opens: boolean;
  /** How many times its text opens one. A loop opens more than its text says. */
  creates: number;
  /** The pull request it opens is a draft. */
  draft: boolean;
  /** It changes a pull request's state, so the state is worth asking for again. */
  changes: boolean;
  /** What it runs, as text. */
  text: string;
}

/**
 * Whether a text holds "git push", also with options between the two words, but not "git stash push". Each command of
 * the text is looked at one time. One pattern for the whole tried each "git" with all that follows it, and a long
 * command stopped Catervas for minutes.
 */
function hasPush(text: string): boolean {
  // A line that ends in a backslash goes on in the next one.
  return text.replace(/\\\r?\n/g, " ").split(/[|;&\n]/).some((command) => {
    let after = 0;
    for (const stash of command.matchAll(/\bstash\b/g)) after = stash.index + stash[0].length;
    const rest = command.slice(after);
    const git = /\bgit\b/.exec(rest);
    return git !== null && /\spush\b/.test(rest.slice(git.index + 3));
  });
}

/** An option of a command, such as "--repo" or "--repo=catervas/site". */
const FLAG = /^--?[\w-]+(=\S*)?$/;
const OPENS = /^(?:create|new)\b/;

/**
 * Each "gh pr create" of a text, with what follows it in the same command. Options of gh can stand anywhere, such as
 * "gh -R catervas/site pr create". The words are looked at one after the other: a pattern for the options tried them in
 * every way that they can be read, so a command with forty of them stopped Catervas for hours.
 */
function openings(text: string): string[] {
  const found: string[] = [];
  for (const command of text.split(/[|;&\n]/)) {
    const words = command.split(/\s+/);
    let first = true;
    const afterFlags = (at: number) => {
      for (let flag = FLAG.exec(words[at] ?? ""); flag; flag = FLAG.exec(words[at] ?? "")) {
        at += 1;
        const value = words[at];
        // The word after an option is its value, unless it is the next word of "gh pr create".
        if (flag[1] === undefined && value && !value.startsWith("-") && !/^(?:pr|create|new)\b/.test(value)) at += 1;
      }
      return at;
    };
    for (let at = 0; at < words.length; at += 1) {
      if (!/\bgh$/.test(words[at]!)) continue;
      const pr = afterFlags(at + 1);
      const create = words[pr] === "pr" ? afterFlags(pr + 1) : pr;
      if (create > pr && OPENS.test(words[create] ?? "")) {
        // The first one of a command has all the options after it.
        found.push(first ? words.slice(at).join(" ") : "");
        first = false;
      }
      // The words up to here are read, and none of them begins another one.
      at = Math.max(at, create - 1);
    }
  }
  return found;
}
const DRAFT = /\s(?:--draft|-d)\b/;
const CHANGE = /\bgh\s+pr\s+(?:ready|merge|close|reopen)\b/;
// GitHub's API, straight: a POST to a repository's pulls, and not to one pull request, which "/pulls/" names.
const API = /\b(?:gh\s+api|curl)\b/;
const API_PULLS = /\/pulls(?![\w/?])/;
const API_SENDS = /\s(?:-f|-F|-d|--field|--raw-field|--input|--json|--data(?:-\w+)?)\b|(?:-X|--method|--request)[=\s]*["']?POST\b/i;
const API_OTHER = /(?:-X|--method|--request)[=\s]*["']?(?:GET|PATCH|PUT|DELETE)\b/i;
/** Each line that calls GitHub's API for a repository's pulls, from that call to the end of the line. */
function apiCalls(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    let start = 0;
    for (const command of line.split(/[|;&]/)) {
      const tool = API.exec(command);
      if (tool && API_PULLS.test(command.slice(tool.index))) return [line.slice(start + tool.index)];
      start += command.length + 1;
    }
    return [];
  });
}
/** A connector's own tool that opens one, such as GitHub's create_pull_request. */
const TOOL = /(?:^|[^a-z])create[_-]pull[_-]request$/im;

const PULL_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g;
/** The most pull requests that are read from what one command printed. */
const MOST_PULLS = MOST_KEPT;
const URL_LINE = /^\s*https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?\s*$/;

/** The most characters of a command, and of what it printed, that are read. The address of a pull request comes at the end. */
const MOST_READ = 1_000_000;

/** Every text inside a value, each whole. JSON would write a new line as the letters "\n", which hides where a word begins. */
function textsIn(value: unknown, depth = 0): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object" || depth > 8) return [];
  return Object.values(value).flatMap((each) => textsIn(each, depth + 1));
}

/** What a tool call runs: its "command", which some harnesses give as a list of words, or else every text of its input. */
function commandText(input: unknown): string {
  const command = input !== null && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  const text = Array.isArray(command) ? textsIn(command).join(" ") : typeof command === "string" ? command : textsIn(input).join("\n");
  // A line that ends in "\" goes on in the next one.
  return text.slice(0, MOST_READ).replace(/\\\r?\n/g, " ");
}

function readText(text: string, tool: boolean): RemoteCommand | null {
  const opened = openings(text);
  const sent = apiCalls(text).filter((line) => API_SENDS.test(line) && !API_OTHER.test(line));
  const asked = text.match(/\bcreatePullRequest\s*\(/g) ?? [];
  const creates = opened.length + sent.length + asked.length + (tool ? 1 : 0);
  const command: RemoteCommand = {
    pushes: hasPush(text) || creates > 0,
    opens: creates > 0,
    creates,
    // Only the options of the command itself: another command on a later line has its own "-d".
    draft: opened.some((found) => DRAFT.test(found)),
    changes: CHANGE.test(text),
    text,
  };
  return command.pushes || command.changes ? command : null;
}

/**
 * Read a command the agent is about to run. Returns nothing when the command
 * has nothing to do with a repository elsewhere.
 */
export function readCommand(event: { name: string; kind: ToolKind; input?: unknown }): RemoteCommand | null {
  if (event.kind !== "execute" && event.kind !== "other") return null;
  // Harnesses put the command in different places: its name, or somewhere in its input.
  return readText(commandText(event.input), TOOL.test(event.name.slice(0, 1_000).trim())) ?? readText(event.name.slice(0, MOST_READ).replace(/\\\r?\n/g, " "), false);
}

export interface NamedPull {
  url: string;
  repo: string;
  number: number;
  /** The command said that the branch had this one already, so it is older than the command. */
  existing: boolean;
}

/**
 * The pull requests named in what a command printed, each once. `gh pr create` prints the address on a line of its own,
 * so when there are such lines, an address inside other text, such as a commit's message, does not count.
 */
export function pullRequestsIn(output: unknown): NamedPull[] {
  let left = MOST_READ;
  const texts = textsIn(output).reverse().flatMap((text) => {
    const read = left > 0 ? text.slice(-left) : "";
    left -= read.length;
    return read === "" ? [] : [read];
  });
  const lines = texts.reverse().flatMap((text) => text.replace(/\u001b\[[\d;]*m/g, "").split(/\r?\n/));
  const alone = lines.some((line) => URL_LINE.test(line));
  const found: NamedPull[] = [];
  lines.forEach((line, index) => {
    if (alone && !URL_LINE.test(line)) return;
    let existing: boolean | null = null;
    for (const [url, repo, number] of line.matchAll(PULL_URL)) {
      existing ??= /already exists/i.test(`${lines[index - 1] ?? ""}\n${line}`);
      const known = found.find((pull) => samePull(pull.url, url));
      if (known) known.existing ||= existing;
      else if (found.length < MOST_PULLS) found.push({ url, repo: repo!, number: Number(number), existing });
    }
  });
  return found;
}

const NEW_BRANCH = /Create a pull request for '([^'\s]{1,250})' on GitHub by visiting:[^\S\n]*\r?\n(?:remote:)?\s*(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/new\/\S{1,750})/g;

/** The branch that a push made on GitHub, which then names the page that opens a pull request for it. The last one of several. */
export function pushedBranchIn(output: unknown, at: number): PushedBranch | null {
  const found = textsIn(output).flatMap((text) => [...text.slice(-MOST_READ).matchAll(NEW_BRANCH)]).at(-1);
  return found ? { name: found[1]!, url: found[2]!, repo: found[3]!, checkedAt: at } : null;
}

/** The marks after a push, whose answer names a new branch or tells that the known one is deleted. */
function withBranch(before: SessionRemote, output: unknown, at: number): SessionRemote {
  const branch = pushedBranchIn(output, at);
  if (branch) return { ...before, branch };
  const { branch: known, ...rest } = before;
  const gone = known && textsIn(output).some((text) => text.split("\n").some((line) => line.includes("[deleted]") && line.trim().endsWith(` ${known.name}`)));
  return gone ? rest : before;
}

/** The first pull request named in a text, if it names one. */
export function pullRequestIn(output: unknown): { url: string; repo: string; number: number } | null {
  const first = pullRequestsIn(output)[0];
  return first ? { url: first.url, repo: first.repo, number: first.number } : null;
}

/** The marks with the pull requests that a command opened. Returns the same object when each was known. */
export function withOpened(before: SessionRemote | null, found: readonly NamedPull[], draft: boolean, at: number): SessionRemote | null {
  let next = before;
  for (const { url, repo, number } of found) {
    if (pullsOf(next).some((pull) => samePull(pull.url, url))) continue;
    next = withPull(next, { url, repo, number, state: draft ? "draft" : "open", checkedAt: 0, openedAt: at });
  }
  return next;
}

/**
 * The marks after a command has ended. `ok` says whether it succeeded. Returns
 * the same object when nothing changed.
 */
export function afterCommand(
  before: SessionRemote | null,
  command: RemoteCommand,
  ok: boolean,
  output: unknown,
  at: number = Date.now(),
): SessionRemote | null {
  const pushed = command.pushes && ok && !before?.pushed ? { ...before, pushed: true, pullRequest: before?.pullRequest ?? null } : before;
  const next = command.pushes && ok && pushed ? withBranch(pushed, output, at) : pushed;
  // A refused "gh pr create" still names the pull request when the branch already has one.
  return command.opens ? withOpened(next, pullRequestsIn(output), command.draft && ok, at) : next;
}

/** A command that ended, with what it printed. */
export interface EndedCommand {
  command: RemoteCommand;
  ok: boolean;
  output: unknown;
  /** When it began. */
  since: number;
}

interface StartedCall {
  name: string;
  kind: ToolKind;
  input: unknown;
  since: number;
}

/** The most calls kept while they run. A harness that never ends a call would leave it here. */
const CALLS_KEPT = 500;

/**
 * Follows an agent's tool calls from their start to their end, and tells of each that did something in a repository
 * elsewhere. Claude Code begins a call before its input is known and gives the command with a later update, so a call is
 * read only when it ends.
 */
export class RemoteCommands {
  private readonly calls = new Map<string, StartedCall>();

  /** `lookUp` finds the events of a call that began before Catervas started again, oldest first. */
  constructor(private readonly lookUp?: (id: string) => { event: AgentEvent; ts: number }[]) {}

  read(event: AgentEvent, ts: number): EndedCommand | null {
    if (event.type === "tool.call") {
      this.calls.set(event.id, { name: event.name, kind: event.kind, input: event.input, since: ts });
      if (this.calls.size > CALLS_KEPT) this.calls.delete(this.calls.keys().next().value!);
      return null;
    }
    if (event.type !== "tool.update") return null;
    if (event.status === "running") {
      this.refine(event);
      return null;
    }
    // Only an end that names a pull request is worth a search for a start that this run of Catervas never saw.
    if (!this.calls.has(event.id) && this.lookUp && pullRequestIn(event.output)) {
      for (const past of this.lookUp(event.id)) {
        if (past.event.type === "tool.call" || (past.event.type === "tool.update" && past.event.status === "running")) this.read(past.event, past.ts);
      }
    }
    this.refine(event);
    const call = this.calls.get(event.id);
    this.calls.delete(event.id);
    const command = call && readCommand(call);
    return command ? { command, ok: event.status === "ok", output: event.output, since: call.since } : null;
  }

  private refine(event: Extract<AgentEvent, { type: "tool.update" }>): void {
    const call = this.calls.get(event.id);
    if (!call) return;
    // A connector's tool keeps its own name, which a later title can replace with a sentence.
    if (event.name && !TOOL.test(call.name.trim())) call.name = event.name;
    if (event.input !== undefined) call.input = event.input;
  }
}

/** What GitHub says about a pull request, as one of the four states Catervas shows. */
export function stateFrom(answer: { state?: unknown; draft?: unknown; merged?: unknown; merged_at?: unknown }): PullRequestState {
  if (answer.merged === true || (typeof answer.merged_at === "string" && answer.merged_at !== "")) return "merged";
  if (answer.state === "closed") return "closed";
  return answer.draft === true ? "draft" : "open";
}
