import { AGENT_WITHOUT, AgentName, type AgentWithout, type ApprovalPolicy, type MadeConnector } from "@catervas/core";
import { z } from "zod";
import { PROFILE_EFFORTS, PROFILE_PROGRAMS, type ProfileProgram } from "./agent-profile.js";
import { CatervasError } from "./errors.js";
import { READS, registerMcpServer, type McpTool } from "./mcp-server.js";
import type { RouteTable } from "./routes.js";

/**
 * The connection with which an agent makes other agents of its workspace, each for one job, and changes the ones made
 * this way. An agent for which the person switched off "Can make agents", and one that an agent made, is not given it, so
 * that its text costs it no token. agent-maker.ts does the work.
 */

export const AGENTS_CONNECTOR = "catervas-agents";

const INSTRUCTIONS = `Make and set up other agents of this workspace, each for one job, such as sales research or testing. Such an agent appears in the person's sidebar with its own chat, folder and sign-ins, and stays. For help inside your own task use a subagent, and for work an agent here can do use hand_to_agent.
Make one only when the person asks for it. First settle its job with them: what it does, what a good result is, when it stops, and what it must never do. Then call find_agent_parts, choose few parts, and call save_agent.
Fewer parts give better and cheaper work: one job, one to three skills, only the services the job needs, and without the kinds of tools it never uses.
You cannot delete an agent, start its loop or sign it in. Tell the person what is left for them, as save_agent's answer says.`;

const PURPOSE_MOST = 300;
const ROLE_MOST = 12_000;
const CONNECTORS_MOST = 10;
const SKILLS_MOST = 20;

const TOOLS: McpTool[] = [
  {
    name: "read_agents",
    annotations: READS,
    description: "List the agents of this workspace: program, state, purpose, and which you can change. With agent, one in full, with its role. Also says which of your requests still wait for the person.",
    inputSchema: { type: "object", properties: { agent: { type: "string", description: "One agent's name or id." } } },
  },
  {
    name: "find_agent_parts",
    annotations: READS,
    description: "Find what an agent can be made of: the installed programs with their known models, the ecosystems (ready-made sets of skills with instructions), and the skills that fit your words.",
    inputSchema: { type: "object", properties: { words: { type: "string", description: 'What the job needs, such as "seo audit". Left out, no skills are listed.' } } },
  },
  {
    name: "save_agent",
    description:
      "Make an agent for one job, or change one made this way: give agent and only the fields that change. The person is asked first unless you have full access. An agent the person made, or one with more rights than you, cannot be changed. A change restarts the agent, and is refused while it works.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "The agent to change, by name or id. Left out, a new one is made." },
        name: { type: "string", description: "Its name in the sidebar." },
        program: { type: "string", enum: [...PROFILE_PROGRAMS], description: "The program it runs on. It cannot change later." },
        purpose: { type: "string", description: "One sentence for the person: what it is for." },
        role: {
          type: "string",
          description:
            "Who it is and how it works, written to it as direct orders: its job, the steps in order, the skill to read first, what a good result is, when to stop, what it never does, and its tone. Up to 12,000 characters; under 2,000 is best. On Claude Code it replaces the programmer's prompt.",
        },
        ecosystem: { type: "string", description: "An ecosystem's id: gives its instructions, and its main skills unless you give skills." },
        skills: { type: "array", items: { type: "string" }, description: "Exactly the skills it has, by name. An empty list for none." },
        connectors: {
          type: "array",
          description: "Exactly the services it is connected to (MCP servers): name with url, or name with command and args. Never a key: the person signs in through the agent.",
          items: {
            type: "object",
            properties: { name: { type: "string" }, url: { type: "string" }, command: { type: "string" }, args: { type: "array", items: { type: "string" } } },
            required: ["name"],
          },
        },
        loop: {
          type: "object",
          description: "Work it repeats in rounds. Saved stopped; the person starts it.",
          properties: {
            name: { type: "string" },
            work: { type: "string", description: "What it does in one round." },
            go_on: { type: "string", description: "The yes-or-no question after each round; yes goes on." },
            rounds: { type: "integer", description: "Rounds before it asks the person." },
            minutes: { type: "integer", description: "Minutes of work before it asks the person." },
          },
          required: ["name", "work", "go_on"],
        },
        model: { type: "string", description: "A model from find_agent_parts. Left out, the program's usual one." },
        effort: { type: "string", enum: [...PROFILE_EFFORTS], description: "How hard it thinks. medium when left out." },
        without: {
          type: "array",
          items: { type: "string", enum: [...AGENT_WITHOUT] },
          description: "Exactly the kinds of tools it goes without. Claude Code: any (file-changes needs commands too). Codex: web, subagents. Gemini: commands, file-changes.",
        },
        approvals: { type: "string", enum: ["ask", "auto-read", "auto-all"], description: "What it does without asking the person: ask (the default), auto-read, or auto-all for everything. Never more than you may." },
      },
    },
  },
];

/** What agents read of this connection. Kept for the tests of its size. */
export const AGENTS_TEXT = { instructions: INSTRUCTIONS, tools: TOOLS as readonly McpTool[] };

/**
 * Whether a program's question is about one of this connection's own tools. The program of an agent that asks does not
 * ask about them too: two only read, and save_agent puts one question to the person itself, which says all it will do.
 *
 * Claude Code gives the tool's own name. Codex and Antigravity CLI give it only in the call's input, and only an input
 * that holds the server, the tool and its arguments and nothing else counts: one of a shell command has the command in
 * it too, whatever else an agent puts there. The words a program shows are never read, because an agent can write them.
 */
export function isAgentsCall(question: { toolName?: string; input?: unknown }): boolean {
  const ours = (server: unknown, tool: unknown) => server === AGENTS_CONNECTOR && TOOLS.some((each) => each.name === tool);
  if (question.toolName !== undefined) {
    const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(question.toolName);
    return match !== null && ours(match[1], match[2]);
  }
  if (typeof question.input !== "object" || question.input === null) return false;
  const input = question.input as Record<string, unknown>;
  const keys = Object.keys(input).sort().join();
  return (keys === "arguments,server,tool" && ours(input.server, input.tool)) || (keys === "Arguments,ServerName,ToolName" && ours(input.ServerName, input.ToolName));
}

/** What save_agent was asked, checked in its form. */
export interface AgentSave {
  agent?: string;
  name?: string;
  program?: ProfileProgram;
  purpose?: string;
  role?: string;
  ecosystem?: string;
  skills?: string[];
  connectors?: MadeConnector[];
  loop?: { name: string; work: string; goOn: string; rounds?: number; minutes?: number };
  model?: string;
  effort?: string;
  without?: AgentWithout[];
  approvals?: ApprovalPolicy;
}

/** The person approves what they read, so no text holds a sign that nobody sees, or half a sign. */
const oneLine = (text: string) => !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(text);
/** Text of several lines. The two joiners stay, because some languages and emoji need them. */
const clear = (text: string) => !/(?![\n\t\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(text);
const UNCLEAR = "has a sign that nobody sees. Write it in plain characters.";

/** Text that looks like a key. A connector's fields are kept in a plain file and shown to the person, so no key may stand there. */
const KEY_VALUE = /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[abprs]|npm|whsec|lin_api|ntn|secret)[-_][A-Za-z0-9_-]{8,}|\bAIza[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{12,}|\beyJ[A-Za-z0-9_-]{16,}|\bBearer\s+\S{8,}/i;
const KEY_NAME = /(?:^|[-_.])(?:api[-_]?key|access[-_]?key|key|token|secret|passw(?:or)?d|pwd|auth|authorization|credentials?|signature|sig)$/i;
/** A name such as tavilyApiKey has its words apart in capitals only. */
const isKeyName = (name: string) => KEY_NAME.test(name.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));

/** Whether a text of a connector holds a key: by its own look, in an address, as a header or as a value with a name. */
function holdsKey(text: string): boolean {
  if (KEY_VALUE.test(text)) return true;
  for (const [address] of text.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi)) {
    if (!URL.canParse(address)) continue;
    const url = new URL(address);
    if (url.password !== "" || [...url.searchParams.keys()].some(isKeyName)) return true;
  }
  const header = /^\s*([A-Za-z0-9_-]+)\s*:\s*\S/.exec(text)?.[1];
  if (header !== undefined && isKeyName(header)) return true;
  return [...text.matchAll(/(?:^|[\s"';&?-])([A-Za-z0-9_.-]+)=[^\s=]/g)].some(([, name]) => isKeyName(name!));
}
const NO_KEY = "holds what looks like a key. A connector never holds one: leave it out, and the person signs in through the new agent.";

const ConnectorInput = z
  .strictObject({
    name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "a connector's name has only lowercase letters, digits and dashes."),
    url: z.string().max(500).optional(),
    command: z.string().max(200).optional(),
    args: z.array(z.string().max(500)).max(20).optional(),
  })
  .transform((each, context): MadeConnector => {
    const no = (message: string): never => {
      context.addIssue({ code: "custom", message: `the connector "${each.name}" ${message}` });
      return z.NEVER;
    };
    if (each.name.startsWith("catervas")) return no("has a name that belongs to Catervas's own connections.");
    if ((each.url === undefined) === (each.command === undefined)) return no("needs either url or command, and not both.");
    const all = [each.url, each.command, ...(each.args ?? [])].filter((text) => text !== undefined);
    if (!all.every(oneLine)) return no("has a line break or another sign that nobody sees.");
    // The programs put a variable of the agent, such as its own secret, in the place of ${NAME}.
    if (all.some((text) => /\$\{|\$[A-Z_]{3,}/.test(text))) return no("has a variable written with $, which is not allowed.");
    if (all.some(holdsKey)) return no(NO_KEY);
    if (each.url !== undefined) {
      if (each.args !== undefined) return no("has args, which go only with a command.");
      let url: URL;
      try {
        url = new URL(each.url);
      } catch {
        return no("needs an address that begins with https://.");
      }
      const here = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && here)) return no("needs an address that begins with https://.");
      if (url.username !== "") return no(NO_KEY);
      return { name: each.name, url: url.href };
    }
    if (each.command!.trim() === "") return no("needs a command.");
    const args = each.args ?? [];
    for (const [index, arg] of args.entries()) {
      // "--token abc": the name is one argument and the key the next.
      const name = /^-{1,2}([A-Za-z0-9_.-]+)$/.exec(arg)?.[1];
      if (name !== undefined && isKeyName(name) && args[index + 1] !== undefined && !args[index + 1]!.startsWith("-")) return no(NO_KEY);
    }
    return { name: each.name, command: each.command!.trim(), args };
  });

const words = (most: number, empty: string, long: string) => z.string().trim().min(1, empty).max(most, long);

const SaveInput = z.strictObject({
  agent: words(100, "name the agent to change.", "that is no agent's name.").optional(),
  name: AgentName.optional(),
  program: z.enum(PROFILE_PROGRAMS, `the program is one of: ${PROFILE_PROGRAMS.join(", ")}.`).optional(),
  purpose: words(PURPOSE_MOST, "say in one sentence what it is for.", `the purpose is at most ${PURPOSE_MOST} characters.`)
    .refine(oneLine, "the purpose is one line.")
    .optional(),
  role: words(ROLE_MOST, "write its role.", `the role is at most ${ROLE_MOST.toLocaleString("en")} characters. Put long knowledge in a skill.`)
    .transform((text) => text.replace(/\r\n?/g, "\n"))
    .refine(clear, `the role ${UNCLEAR}`)
    .optional(),
  ecosystem: z.string().max(100).optional(),
  skills: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "that is not the name of a skill.").max(100)).max(SKILLS_MOST, `an agent for one job has at most ${SKILLS_MOST} skills.`).optional(),
  connectors: z
    .array(ConnectorInput)
    .max(CONNECTORS_MOST, `an agent for one job has at most ${CONNECTORS_MOST} connectors.`)
    .refine((all) => new Set(all.map((each) => each.name)).size === all.length, "two connectors have the same name.")
    .optional(),
  loop: z
    .strictObject({ name: z.string().refine(oneLine, `it ${UNCLEAR}`), work: z.string().refine(clear, `it ${UNCLEAR}`), go_on: z.string().refine(clear, `it ${UNCLEAR}`), rounds: z.number().optional(), minutes: z.number().optional() })
    .transform(({ go_on, ...rest }) => ({ ...rest, goOn: go_on }))
    .optional(),
  model: words(200, "name a model.", "that is no model's name.").refine(oneLine, "that is no model's name.").optional(),
  effort: z.enum(PROFILE_EFFORTS, `the effort is one of: ${PROFILE_EFFORTS.join(", ")}.`).optional(),
  without: z.array(z.enum(AGENT_WITHOUT, `an agent can go without: ${AGENT_WITHOUT.join(", ")}.`)).transform((all) => [...new Set(all)]).optional(),
  approvals: z.enum(["ask", "auto-read", "auto-all"]).optional(),
});

/** Read a call of save_agent, and refuse it in plain sentences when it cannot be read. */
export function parseAgentSave(args: unknown): AgentSave {
  const read = SaveInput.safeParse(args);
  if (read.success) return read.data;
  const said = read.error.issues.slice(0, 5).map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
  throw new CatervasError(400, `Nothing was saved. ${said.join(" ")}`);
}

/** What the connection's tools do, for one agent that called. */
export interface AgentsCaller {
  readAgents: (agent?: string) => unknown;
  findParts: (words: string) => Promise<unknown>;
  saveAgent: (save: AgentSave) => Promise<unknown>;
}

const optionalText = (args: Record<string, unknown>, name: string): string | undefined => {
  const value = args[name];
  if (value !== undefined && typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value === undefined || value.trim() === "" ? undefined : value.trim();
};

export async function registerAgentsMcp(app: RouteTable, authorise: (agentId: string, secret: string | undefined, conversation: string | undefined) => AgentsCaller): Promise<void> {
  await registerMcpServer<AgentsCaller>(app, {
    path: "/agent/:agentId/agents",
    name: AGENTS_CONNECTOR,
    title: "Catervas agents",
    instructions: INSTRUCTIONS,
    tools: () => TOOLS,
    authorise,
    // The next call of the agent does not wait for the person's answer to this one.
    waits: new Set(["save_agent"]),
    call: async (caller, name, args) => {
      if (name === "read_agents") return caller.readAgents(optionalText(args, "agent"));
      if (name === "find_agent_parts") return caller.findParts(optionalText(args, "words") ?? "");
      if (name === "save_agent") return caller.saveAgent(parseAgentSave(args));
      throw new CatervasError(404, `There is no tool named "${name}".`);
    },
  });
}
