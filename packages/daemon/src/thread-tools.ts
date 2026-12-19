import { CatervasError } from "./errors.js";
import { requestLine, stateLine, type Threads } from "./threads.js";

/**
 * The tools of threads (owner, 19 December 2026): the agent records each request of the person, settles it with its
 * result, and Catervas works out whether the thread is settled. They act only on the conversation the call came from.
 */

type Args = Record<string, unknown>;

/** The part of the caller these tools read: the agent and the checked conversation the call came from. */
export interface ThreadCaller {
  agentId: string;
  /** The call's conversation, when it is one of this agent's in its current run; null when Catervas cannot tell. */
  thread?: string | null;
}

const REQUEST = { type: "string", description: "The request's id, as add_request or read_requests gave it, such as req_1a2b3c4d5e." } as const;

export const THREAD_TOOLS = [
  {
    name: "add_request",
    description:
      "Record one request of the person in this thread, before you start its work: a short line in the person's own terms, such as \"Add a dark mode to the settings page\". Record each request of a message, one call each, and also a short question that you answer at once. Set code to true for a feature, a bug fix or any other change to a codebase: such a request settles only when its pull request is merged. The thread is not settled while a request is open. Answers with the request's id.",
    inputSchema: {
      type: "object",
      properties: {
        words: { type: "string", description: "The request in a short line, at most 300 characters." },
        code: { type: "boolean", description: "True when the request changes code. Left out, false." },
      },
      required: ["words"],
    },
  },
  {
    name: "settle_request",
    description:
      "Settle a request of this thread when its work is finished, with its result: one or two sentences on what came of it, with the links, such as a page's name or a pull request. A request that changes code does not settle here: with its pull request it waits for the merge, and Catervas settles it by itself when GitHub says the pull request is merged. Refused while a question waits for the person in this thread.",
    inputSchema: {
      type: "object",
      properties: {
        request: REQUEST,
        result: { type: "string", description: "What came of the request, with its links, at most 2,000 characters." },
        pull_requests: { type: "array", items: { type: "string" }, description: "The addresses of the request's pull requests on GitHub, if the work made any." },
      },
      required: ["request", "result"],
    },
  },
  {
    name: "reopen_request",
    description: "Open a finished request of this thread again, when the person says that its result is wrong or not finished.",
    inputSchema: { type: "object", properties: { request: REQUEST }, required: ["request"] },
  },
  {
    name: "close_request",
    description:
      "Close a request of this thread that the person no longer wants, only because the person asked for it, such as \"forget it\". It closes with no result.",
    inputSchema: { type: "object", properties: { request: REQUEST }, required: ["request"] },
  },
  {
    name: "no_new_request",
    description:
      "Say that the person's newest message in this thread asks for nothing new, such as \"thanks\" or an answer to your question about a request already recorded. The thread is not settled until each message of the person has a request or this call.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_requests",
    description: "Read this thread's requests with their states and results, and whether the thread is settled. Read it again after a long pause in the work.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "link_pull_request",
    description:
      "Link a pull request to a request of this thread by hand, only when Catervas did not find it by itself. The request then changes code and settles when the pull request is merged.",
    inputSchema: {
      type: "object",
      properties: { request: REQUEST, pull_request: { type: "string", description: "The pull request's address on GitHub." } },
      required: ["request", "pull_request"],
    },
  },
];

export const THREAD_TOOL_NAMES = new Set(THREAD_TOOLS.map((tool) => tool.name));

/**
 * Whether a tool's own name is one of the thread tools of the workspace connection. They ask nobody first: they only
 * keep the list of the person's requests, and an approval for each would put the bookkeeping on Waiting on you.
 */
export function isThreadToolName(name: string | undefined): boolean {
  if (typeof name !== "string") return false;
  const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name);
  return match !== null && match[1] === "catervas-workspace" && THREAD_TOOL_NAMES.has(match[2]!);
}

/** The words the connector's instructions give about threads. */
export const THREAD_INSTRUCTIONS =
  "Each conversation is a thread. Record each request of the person with add_request before you start it, and settle it with settle_request when it is finished; a request that changes code settles when its pull request is merged.";

function text(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim() === "") throw new CatervasError(400, `Give "${key}".`);
  return value;
}

export function callThreadTool(threads: Threads, caller: ThreadCaller, name: string, args: Args): string {
  const sessionId = caller.thread ?? null;
  if (sessionId === null) {
    throw new CatervasError(409, "Catervas cannot tell which thread this call came from, so it cannot record requests. Tell the person in your reply what you did.");
  }
  const { agentId } = caller;
  const answer = (first: string) => {
    const view = threads.view(agentId, sessionId);
    return `${first}\n${stateLine(view.state)}`;
  };
  switch (name) {
    case "add_request": {
      const request = threads.add(agentId, sessionId, text(args, "words"), args.code === true);
      return answer(`Recorded the request ${request.id}${request.code ? ", which changes code" : ""}. Settle it with settle_request when it is finished.`);
    }
    case "settle_request": {
      const pulls = Array.isArray(args.pull_requests) ? args.pull_requests.filter((value): value is string => typeof value === "string") : [];
      const request = threads.settle(agentId, sessionId, text(args, "request"), text(args, "result"), pulls);
      return answer(
        request.state === "settled"
          ? `Settled the request "${request.words}".`
          : `The request "${request.words}" waits for the merge of its pull request. Catervas settles it by itself when GitHub says it is merged.`,
      );
    }
    case "reopen_request": {
      const request = threads.reopen(agentId, sessionId, text(args, "request"));
      return answer(`The request "${request.words}" is open again.`);
    }
    case "close_request": {
      const request = threads.close(agentId, sessionId, text(args, "request"));
      return answer(`Closed the request "${request.words}" because the person asked for it.`);
    }
    case "no_new_request":
      threads.noNewRequest(agentId, sessionId);
      return answer("Noted: the person's newest message asks for nothing new.");
    case "read_requests": {
      const view = threads.view(agentId, sessionId);
      const lines = view.requests.map(requestLine);
      return `${lines.length === 0 ? "This thread has no requests yet." : lines.join("\n")}\n${stateLine(view.state)}`;
    }
    case "link_pull_request": {
      const request = threads.linkPullRequest(agentId, sessionId, text(args, "request"), text(args, "pull_request"));
      return answer(`Linked the pull request to "${request.words}". It settles when every linked pull request is merged.`);
    }
    default:
      throw new CatervasError(404, `There is no thread tool "${name}".`);
  }
}
