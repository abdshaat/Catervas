import { readPersonQuestion, type ChatQuestion } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { READS } from "./mcp-server.js";
import { pullStateWords, requestLine, stateLine, type Threads } from "./threads.js";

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

const REVIEW = {
  type: "string",
  enum: ["updated", "proposed", "unchanged"],
  description: "Review what future tasks need. Save new workspace facts with add_knowledge or correct a guide, then report updated. For a code lesson use propose_context_change, then report proposed. If nothing needs a change, report unchanged. Never copy private chat into a guide.",
} as const;

function reviewOutcome(value: unknown): string {
  const found = REVIEW.enum.find(each => each === value);
  if (!found) throw new CatervasError(400, "Give a context review of updated, proposed or unchanged.");
  return found;
}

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
        review: REVIEW,
        result: { type: "string", description: "What came of the request, with its links, at most 2,000 characters." },
        pull_requests: { type: "array", items: { type: "string" }, description: "The addresses of the request's pull requests on GitHub, if the work made any." },
      },
      required: ["request", "result", "review"],
    },
  },
  {
    name: "review_request",
    description: "Record the context review for this request before a merge or after automatic completion. Use read_requests to find pending reviews. This does not settle a request or write shared memory.",
    inputSchema: { type: "object", properties: { request: REQUEST, review: REVIEW }, required: ["request", "review"] },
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
    annotations: READS,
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
    return `${first}\n${stateLine(view.state)}${unanswered()}`;
  };
  // While a reply goes on, the state says only that the work goes on.
  const unanswered = () =>
    threads.unanswered(agentId, sessionId)
      ? "\nThe person's newest message has no answer yet: call add_request for what it asks for, or no_new_request if it asks for nothing new."
      : "";
  switch (name) {
    case "add_request": {
      const { request, again } = threads.record(agentId, sessionId, text(args, "words"), args.code === true);
      if (again) return answer(`This request is recorded already as ${request.id}, so no second one was made. Settle it with settle_request when it is finished.`);
      return answer(`Recorded the request ${request.id}${request.code ? ", which changes code" : ""}. Settle it with settle_request when it is finished.`);
    }
    case "settle_request": {
      const review = reviewOutcome(args.review);
      const pulls = Array.isArray(args.pull_requests) ? args.pull_requests.filter((value): value is string => typeof value === "string") : [];
      const request = threads.settle(agentId, sessionId, text(args, "request"), text(args, "result"), pulls);
      threads.review(agentId, sessionId, request.id, review);
      return answer(
        request.state === "settled"
          ? `Settled the request "${request.words}".`
          : `The request "${request.words}" waits for the merge of its pull request. Catervas settles it by itself when GitHub says it is merged.`,
      );
    }
    case "review_request": {
      threads.review(agentId, sessionId, text(args, "request"), reviewOutcome(args.review));
      return answer("Recorded the context review.");
    }
    case "reopen_request": {
      const request = threads.reopen(agentId, sessionId, text(args, "request"));
      return answer(`The request "${request.words}" is open again.`);
    }
    case "close_request": {
      const request = threads.close(agentId, sessionId, text(args, "request"), "agent");
      return answer(`Closed the request "${request.words}". The person sees that you closed it. A pull request that is still open stays with them until it is merged or closed on GitHub.`);
    }
    case "no_new_request":
      threads.noNewRequest(agentId, sessionId);
      return answer("Noted: the person's newest message asks for nothing new.");
    case "read_requests": {
      const view = threads.view(agentId, sessionId);
      const lines = view.requests.map(request => {
        const status = threads.reviewStatus(request);
        return requestLine(request) + (status ? ` · Context review: ${status}` : "");
      });
      const others = view.otherPullRequests.map((pull) => `${pull.repo} PR ${pull.number} ${pullStateWords(pull)}`).join(", ");
      return `${lines.length === 0 ? "This thread has no requests yet." : lines.join("\n")}${others && `\nPull requests of this thread that no request holds: ${others}.`}\n${stateLine(view.state)}${unanswered()}`;
    }
    case "link_pull_request": {
      const request = threads.linkPullRequest(agentId, sessionId, text(args, "request"), text(args, "pull_request"));
      return answer(`Linked the pull request to "${request.words}". It settles when every linked pull request is merged.`);
    }
    default:
      throw new CatervasError(404, `There is no thread tool "${name}".`);
  }
}

/**
 * ask_the_person (threads, 19 December 2026). Before threads, each question became a card on the board given to the
 * person; now it waits in the thread it was asked from, on Waiting on you and in the chat, and the answer comes back
 * to that thread. The kinds and their words are the board's, so that agents ask as before.
 */
export const ASK_PERSON_TOOL = {
  name: "ask_the_person",
  description:
    'Ask the person you work for a question, a decision, or something they must do. It waits in this thread on Waiting on you, and shows in this chat too, and the person answers in place: in their own words ("text"), by picking one or more of a few choices ("choice"), by yes or no ("yes-no"), or by pressing a button once they have done what you asked ("action", such as making a Discord app, signing in somewhere or paying for something). On every kind the person can also write their own answer. Their answer comes back to you in this thread as a new message, also when it comes long after, so end your reply after asking and go on when it arrives. Ask one question per call, written so it can be answered without reading anything else; put what they need to know in "details", with your recommendation, and name pages in plain words. Never write "open questions" into a page, a report or a plan instead. A quick question while the person is talking with you may instead go to ask_in_chat.',
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: 'The question, in one plain sentence of at most 200 characters, such as "Should the free plan include the voice feature?"' },
      kind: {
        type: "string",
        enum: ["text", "choice", "yes-no", "action"],
        description: '"text" for an answer in their own words, "choice" to pick from "choices", "yes-no" for yes or no, and "action" for something they must do and then report done.',
      },
      details: { type: "string", description: "What the person needs to know to answer: the background, what each choice would mean, and your recommendation. Markdown, which the person sees formatted. Name a page in plain words, without square brackets." },
      choices: { type: "array", items: { type: "string" }, description: 'For "choice": two to ten short choices, each at most 120 characters.' },
      multiple: { type: "boolean", description: 'For "choice": true when several choices may be picked. Left out, one.' },
      button: { type: "string", description: 'For "action": the words on the button they press when it is done, such as "I made the Discord app". Left out, "Done".' },
    },
    required: ["question", "kind"],
  },
};

export async function callAskPerson(ask: (question: ChatQuestion) => Promise<{ id: string; thread: "this" | "new" }>, args: Args): Promise<string> {
  let question: ChatQuestion;
  try {
    question = readPersonQuestion(args);
  } catch (error) {
    throw new CatervasError(400, (error as Error).message);
  }
  const asked = await ask(question);
  return asked.thread === "this"
    ? `The person sees the question on Waiting on you and in this chat (question ${asked.id}). Their answer comes to you in this thread as a new message, so end your reply now rather than wait for it.`
    : `Catervas cannot tell which thread this call came from, so the question waits in a new thread of its own (question ${asked.id}), on Waiting on you. The answer goes to that thread.`;
}

/**
 * hand_to_agent (owner, 19 December 2026): the way agents of one workspace reach each other since card comments left
 * with the board. It opens a new thread in the other agent; its result comes back to this thread once it settles.
 */
export const HAND_TO_AGENT_TOOL = {
  name: "hand_to_agent",
  description:
    "Give a piece of work to another agent of this workspace. Catervas opens a new thread in that agent with the work as its request, and when that thread is settled, Catervas gives its result back to this thread as a message. Use it only for work the other agent is set up for, such as its own connections, skills or repository; do the rest yourself. When the person names another agent, use this, never a subagent of your own. Keep this thread's own request open until the result comes back. A thread that was handed to you cannot hand work on again, and at most five handed threads can be open in a workspace at once. When you run in a container and the other agent runs on the person's computer, the person is asked first, and the work goes over only if they say yes.",
  inputSchema: {
    type: "object",
    properties: {
      agent: { type: "string", description: "The other agent's name, as the workspace lists it." },
      request: { type: "string", description: "What the other agent is to do, written so that it can be done without reading this thread, at most 4,000 characters." },
    },
    required: ["agent", "request"],
  },
};

/** What became of a hand-over: the thread it opened, or that the person is asked first. */
export type HandedOver = { sessionId: string; agentName: string } | { asked: true; agentName: string };

export async function callHandToAgent(hand: (to: string, words: string) => Promise<HandedOver>, args: Args): Promise<string> {
  const handed = await hand(text(args, "agent"), text(args, "request"));
  if ("asked" in handed) {
    return `${handed.agentName} runs on the person's computer and you run in a container, so the person is asked first. ${handed.agentName} does not have the work yet. If they say yes, it goes over and its result comes back to this thread; if they say no, Catervas tells you here. Do not hand it over again. Go on with other work or end your reply now.`;
  }
  return `${handed.agentName} has the work in a new thread (${handed.sessionId}). Catervas gives its result back to this thread when it is settled, so go on with other work or end your reply now.`;
}
