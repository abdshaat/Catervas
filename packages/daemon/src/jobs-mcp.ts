import type { RouteTable } from "./routes.js";
import { JOBS_CONNECTOR, type JobRunner } from "./job-runs.js";
import { parseLoopSave, type LoopBook, type LoopView } from "./loop-book.js";
import { READS, registerMcpServer, type McpTool } from "./mcp-server.js";

/**
 * The connection through which an agent tells Catervas that a step of a job is
 * finished. Every agent is given it. Its tool finish_step only does something
 * while Catervas is taking the agent through a job's run, or a loop's round.
 * Its tools save_loop and list_loops write and read the loops on the agent's
 * own Loops tab, as when the person describes a loop there in words.
 */

const INSTRUCTIONS = `This connector is how you report a step of a job that Catervas is running with you. A job is work the person set up to happen on a schedule; when it wakes up, Catervas opens a conversation and sends you its steps one at a time.
Each step's message gives a short code. When the step is finished, call finish_step with that code, a result, and a short summary written for the person: what you did or found, in exact technical terms, with any link they need, such as a pull request. For a task the result is "done", or "failed" if it could not be done. For a yes-or-no check it is "yes" or "no", or "failed" if you cannot tell.
Then end your reply. Catervas sends the next step as a new message. Do not use finish_step in an ordinary conversation: outside a run it records nothing.`;

/** Said too where loops are offered. */
const LOOP_INSTRUCTIONS = `A loop is a piece of work that you repeat in rounds, which the person starts from your Loops tab: each round Catervas sends you the work as a step and then a yes-or-no question, whether to go on. Write a loop with save_loop when the person asks for one, and read yours with list_loops. Saving a loop does not start it; only the person starts it.`;

const TOOLS: readonly McpTool[] = [
  {
    name: "finish_step",
    description:
      "Report that the step of a job Catervas sent you is finished. Give the code from the step's message, the result, and a short summary for the person. Use it only for a step Catervas sent as part of a job.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "The code given in the step's message." },
        result: {
          type: "string",
          enum: ["done", "yes", "no", "failed"],
          description: 'For a task: "done", or "failed" if it could not be done. For a yes-or-no check: "yes" or "no", or "failed" if you cannot tell.',
        },
        summary: { type: "string", description: "What you did or found, in a few sentences for the person, with any link they need." },
      },
      required: ["code", "result", "summary"],
    },
  },
  {
    name: "save_loop",
    description:
      "Write a loop on your own Loops tab, or change one by its id: its name, the work you do each round, and the yes-or-no question you answer after each round, where yes goes on and no ends the loop. It is saved stopped; only the person starts it.",
    inputSchema: {
      type: "object",
      properties: {
        loop_id: { type: "string", description: "The id of the loop to change, from list_loops. Leave it out to write a new loop." },
        name: { type: "string", description: "A short name, in a few words." },
        work: { type: "string", description: 'What you do in one round, as an instruction to yourself, such as "Take the oldest open issue and fix it."' },
        go_on: { type: "string", description: 'The yes-or-no question you answer after each round, where yes means there is more to do, such as "Is there still an open issue?"' },
        rounds: { type: "integer", description: "How many rounds it goes before it asks the person whether to go on. Leave it out to follow Settings." },
        minutes: { type: "integer", description: "How many minutes of work before it asks the person whether to go on. Leave it out to follow Settings." },
        conversations: { type: "string", enum: ["each", "one"], description: '"each" (the default for a new loop) gives each round a new conversation, "one" keeps all rounds in one. Leave it out to keep it.' },
      },
      required: ["name", "work", "go_on"],
    },
  },
  {
    name: "list_loops",
    annotations: READS,
    description: "List the loops on your own Loops tab, with their ids, words, limits and how each stands.",
    inputSchema: { type: "object", properties: {} },
  },
];

/** A loop as the agent's tools tell it. */
function loopForAgent(loop: LoopView): Record<string, unknown> {
  return {
    loop_id: loop.id,
    name: loop.name,
    work: loop.work,
    go_on: loop.goOn,
    limit: loop.limits.words,
    conversations: loop.conversations,
    own_limits: loop.rounds !== null || loop.minutes !== null ? { rounds: loop.rounds, minutes: loop.minutes } : "as in Settings",
    state: loop.state,
    ...(loop.run && { round: loop.run.round }),
  };
}

/** What agents read of this connector, with loops or without: its instructions and its tools. Kept for the tests of their size. */
export const JOBS_TEXT = {
  instructions: (loops: boolean) => (loops ? `${INSTRUCTIONS}\n${LOOP_INSTRUCTIONS}` : INSTRUCTIONS),
  tools: (loops: boolean) => (loops ? TOOLS : TOOLS.filter((tool) => tool.name === "finish_step")),
};

/** The agent that calls, and what to do once it saved a new loop. */
export interface JobsCaller {
  agentId: string;
  loopSaved: () => void;
}

export async function registerJobsMcp(
  app: RouteTable,
  jobs: JobRunner,
  authorise: (agentId: string, secret: string | undefined, conversation: string | undefined) => JobsCaller,
  loops?: LoopBook,
): Promise<void> {
  await registerMcpServer<JobsCaller>(app, {
    path: "/agent/:agentId/jobs",
    name: JOBS_CONNECTOR,
    title: "Catervas jobs",
    instructions: JOBS_TEXT.instructions(loops !== undefined),
    tools: () => JOBS_TEXT.tools(loops !== undefined),
    authorise,
    call: async ({ agentId, loopSaved }, name, args) => {
      if (name === "save_loop" && loops) {
        const input = parseLoopSave({
          name: args.name,
          work: args.work,
          goOn: args.go_on,
          ...(args.rounds !== undefined && { rounds: args.rounds }),
          ...(args.minutes !== undefined && { minutes: args.minutes }),
          ...(args.conversations !== undefined && { conversations: args.conversations }),
        });
        const id = typeof args.loop_id === "string" && args.loop_id.trim() !== "" ? args.loop_id.trim() : null;
        const saved = id === null ? loops.create(agentId, input) : loops.save(agentId, id, input);
        if (id === null) loopSaved();
        return {
          message: `${id === null ? "Saved" : "Changed"} the loop "${saved.name}" on your Loops tab, stopped. It asks the person whether to go on after ${saved.limits.words}. The person starts it there.`,
          data: loopForAgent(saved),
        };
      }
      if (name === "list_loops" && loops) {
        const all = loops.list(agentId);
        return { message: all.length === 0 ? "You have no loops yet." : `You have ${all.length === 1 ? "1 loop" : `${all.length} loops`}.`, data: all.map(loopForAgent) };
      }
      return { message: jobs.finishStep(agentId, { code: args.code, result: args.result, summary: args.summary }) };
    },
  });
}
