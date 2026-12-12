import type { EmailWake } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { type JobBook, parseJobSave, scheduleWords, type JobDetail, type JobSummary } from "./job-book.js";

/**
 * Jobs, for the agents of a workspace, which an agent can list, read, make,
 * change and delete when the person asks it to in a chat. A job is kept on its
 * own and needs no whiteboard; it is drawn on one only when asked, and the same
 * checks decide whether it is ready. A job an agent sets up is switched on, so
 * it wakes up on its schedule; see job-book.ts for jobs and job-runs.ts for how
 * a run goes.
 */

export const HOW_JOBS_RUN =
  "A job that is switched on wakes up on its schedule, in the time of the computer Catervas runs on, and Catervas takes the agent that runs it through its steps, starting that agent first if it is stopped. A job you set up is switched on unless you say otherwise. A code step (kind \"code\") is run by Catervas itself in your project folder, with no conversation and no model, so it runs even with no model credit left. A job of only code steps does not wait for you and can wake every few minutes. Catervas must be running at the time: a wake-up missed by less than twelve hours is caught up on when Catervas is back. The person can switch a job off, run it now, change it or stop a run in Catervas.";

const job = { type: "string", description: "The job's id, or its exact name." };
const target = { type: "string", description: 'The key of the step to go to, or "end" for an End that Catervas adds.' };
const effort = {
  type: "string",
  description:
    'How hard the agent thinks in the job\'s runs, where the agent\'s program offers that choice: for Claude Code "low", "medium", "high" or "xhigh" (extra high). A new job runs at "low". read_job lists the levels the job\'s agent offers; a program that offers none runs the job as the agent is set.',
};
const model = {
  type: ["string", "null"],
  description:
    "The model the job's runs use, where the agent's program offers a choice of model, such as \"claude-haiku-5-5\". Null for the agent's own model, which is what a new job uses. read_job lists the models the agent offers once it has had a conversation.",
};
const connectors = {
  type: "array",
  items: { type: "string" },
  description:
    "Connectors from the workspace's shelf (Connectors and skills), by name, that the job's runs alone are given, on top of the agent's own, so that their cost stays with this job. The list replaces what the job had; an empty list gives it none. A connector signed in through the browser cannot be given to a job. A connector that needs a key gets it from the person, on the job's screen.",
};
const skills = {
  type: "array",
  items: { type: "string" },
  description: "Skills from the shelf, by name, that the job's runs alone are given. The list replaces what the job had.",
};
const drawOn = {
  type: "string",
  description:
    "The name or id of a whiteboard of the workspace to draw the job on as well, so that the person sees it there. Only when the person asks for that: a job needs no whiteboard. A drawing shows the job itself, so a change to either changes the job.",
};
const jobSchema = {
  name: { type: "string", description: "The job's name, such as \"Morning ticket check\"." },
  schedule: {
    type: "object",
    description:
      'When the job wakes up, in the time of the computer Catervas runs on, such as {"days": "weekdays", "time": "09:00"}, or, for a job made only of Run code steps, every few minutes, such as {"days": "every day", "everyMinutes": 5}.',
    properties: {
      days: {
        description:
          'Days of the week: a list of names such as ["monday", "thursday"] or of numbers (0 is Sunday), or one of the words "every day", "weekdays" or "weekends".',
      },
      time: { type: "string", description: "Hours and minutes on a 24-hour clock, such as 07:00." },
      everyMinutes: {
        type: "number",
        description:
          "Instead of a time: wake every this many minutes on those days, counted from midnight, so 5 wakes at 10:00, 10:05 and so on. From 1 to 720. Only for a job made only of Run code steps.",
      },
    },
    required: ["days"],
  },
  card: {
    type: "object",
    description:
      'Instead of a schedule: wake up each time a card lands in this column of the workspace\'s board, that is, someone makes it there or moves it there, such as {"column": "To do"}. A card that this job\'s own agent puts there starts no run. Give only one of "schedule", "card", "pullRequestComment" and "email".',
    properties: {
      column: { type: "string", description: "The column's name, such as \"To do\"." },
      perHour: { type: "number", description: "The most runs it starts in an hour; 20 if left out." },
    },
    required: ["column"],
  },
  pullRequestComment: {
    type: "object",
    description:
      'Instead of a schedule: wake up each time someone comments on a pull request in a repository the person chose for the workspace, such as {"repository": "acme/website"}, or {} for every chosen repository. Only comments from the repository\'s owner, members of the organisation that owns it and people invited to work on it count, and never a comment from the workspace\'s own GitHub account, which is the account its agents use. Catervas looks for new comments once a minute, and the new comments on one pull request start one run together. Only in Catervas on a person\'s own computer for now. Give only one of "schedule", "card", "pullRequestComment" and "email".',
    properties: {
      repository: { type: "string", description: 'The repository, as "owner/name", one of those chosen for the workspace. Left out, every chosen repository.' },
      perHour: { type: "number", description: "The most runs it starts in an hour; 20 if left out." },
    },
  },
  email: {
    type: "object",
    description:
      'Instead of a schedule: wake up once for each email that arrives in the workspace\'s mailbox. For an address of the workspace\'s own domains, give it, such as {"address": "support@acme.com"}: Catervas starts the run within seconds of the email arriving, and the agent that runs the job must be one of those allowed to read that address. Without "address", the job watches the Outlook mailbox an Owner connected on the Email place, in "folder", and Catervas looks once a minute. Each run is told which email started it. A run started by an email cannot send an email without the person\'s yes. Catervas Cloud has no Outlook mailbox, so there give an address of the own domains. Give only one of "schedule", "card", "pullRequestComment" and "email".',
    properties: {
      address: { type: "string", description: "An address of the workspace's own domains, from list_domain_aliases, such as support@acme.com. Left out, the Outlook mailbox." },
      folder: { type: "string", description: 'Only for the Outlook mailbox: the folder to watch, such as "inbox" (the Inbox, if left out) or a folder\'s name.' },
      from: { type: "array", items: { type: "string" }, description: 'Only emails from these senders: addresses such as "ana@acme.com", or whole company domains such as "acme.com". Every sender, if left out.' },
      subject: { type: "array", items: { type: "string" }, description: "Only emails whose subject holds one of these words. Every subject, if left out." },
      perHour: { type: "number", description: "The most runs it starts in an hour; 20 if left out. More emails wait for the next hour, and the person is told." },
    },
  },
  steps: {
    type: "array",
    description:
      "The steps after Wake up, which Catervas adds itself and joins to the first step listed. A task goes on to the step listed after it unless it says otherwise, and the last one ends the run.",
    items: {
      type: "object",
      properties: {
        key: { type: "string", description: "A short name of your own for the step, used to point at it, such as \"fix\"." },
        kind: {
          type: "string",
          enum: ["task", "check", "ask", "end", "note", "code"],
          description:
            "task: the agent does something. check: the agent answers a yes-or-no question. ask: a person approves, rejects or asks for changes. end: the run finishes. note: a comment on the board with no arrows. code: Run code, a piece of code that Catervas runs by itself with sh in the agent's project folder, with no conversation and no model; exit code 0 goes on to the next step, any other exit code fails the run.",
        },
        title: { type: "string", description: "A few words shown in the box." },
        instructions: {
          type: "string",
          description:
            "For a task, what the agent is told to do; for a check, the yes-or-no question; for an ask, what the person is asked; for a note, its text; for code, the shell code to run, such as \"python3 scripts/backup.py\". Put longer code in a file in the project folder and run that file.",
        },
        timeoutMinutes: { type: "number", description: "For code: the most minutes the code may run before Catervas stops it, from 1 to 240. 10 if left out." },
        allowChanges: { type: "boolean", description: "For an ask: whether the person can also ask for changes." },
        next: target,
        yes: target,
        no: target,
        approve: target,
        reject: { ...target, description: "For an ask: where a rejection goes. Left out, a rejection ends the run." },
        changes: { ...target, description: "For an ask with allowChanges: the earlier step that redoes the work." },
        repeat: {
          type: "array",
          items: { type: "string" },
          description:
            'The ways out whose arrows are Repeat arrows, such as ["no"]: they point back to an earlier step and start the next pass there. Every way round must pass a check.',
        },
      },
      required: ["key", "kind"],
    },
  },
} as const;

/** The steps of a job, as create_job takes them; Visibility's create_visibility_job takes the same. */
export const JOB_STEPS_SCHEMA = jobSchema.steps;

export const JOB_TOOLS = [
  {
    name: "list_jobs",
    description:
      "List the jobs of the workspace, with their ids, schedules, the agent that runs each, its effort, whether each is switched on, whether each is ready to run, and the whiteboard each is drawn on, if any. Also lists the whiteboards a job can be drawn on.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_job",
    description:
      "Read one job in the form create_job takes, with each step's key being its id, and its effort with the levels its agent offers. Give it back to update_job to change the job.",
    inputSchema: { type: "object", properties: { job }, required: ["job"] },
  },
  {
    name: "create_job",
    description:
      `Set up a new job of the workspace, described as steps; Catervas keeps it and switches it on, so that it wakes up on its schedule. Use it whenever the person asks for something to happen on a schedule, never a scheduler of your own or of this computer, because the person sees and changes jobs in Catervas's list of jobs. If the person has not said when it should wake up or what a step should do, ask before you make it. Describe the steps and Catervas lays them out. It is saved only when it is ready to run; otherwise you are told what to fix. Its runs are at low effort unless the person asks for more. It is drawn on no whiteboard unless the person asks for that and you give draw_on. ${HOW_JOBS_RUN} For a cron job, or code that must run on a schedule by itself, write the code into a file in the project folder, try it once, and make a job of code steps that runs it. Tell the person when it will first wake up. Example: {"name": "Morning ticket check", "schedule": {"days": "weekdays", "time": "09:00"}, "steps": [{"key": "fix", "kind": "task", "instructions": "Read the tickets opened since yesterday and fix the easy ones."}]}. A code job: {"name": "Price check", "schedule": {"days": "every day", "everyMinutes": 15}, "steps": [{"key": "run", "kind": "code", "instructions": "python3 check_prices.py"}]}.`,
    inputSchema: {
      type: "object",
      properties: {
        ...jobSchema,
        runner: { type: "string", description: "The name of the workspace's agent that runs the job: you, or an agent that only runs jobs. You, if left out." },
        on: { type: "boolean", description: "Whether the job is switched on, so that it wakes up on its schedule. True if left out; give false only when the person wants it set up but not running yet." },
        effort,
        model,
        connectors,
        skills,
        draw_on: drawOn,
      },
      required: ["name", "steps"],
    },
  },
  {
    name: "update_job",
    description:
      "Change a job. To change its name, schedule or steps, give all three, as read_job gives them, and they replace what it had; a job that is drawn is laid out again in the same place. The other settings can be given alone: runner, on, effort, draw_on, and remove_drawing.",
    inputSchema: {
      type: "object",
      properties: {
        job,
        ...jobSchema,
        runner: { type: "string", description: "The name of the workspace's agent that runs the job: you, or an agent that only runs jobs. Unchanged if left out." },
        on: { type: "boolean", description: "Switch the job on or off. Unchanged if left out." },
        effort,
        model,
        connectors,
        skills,
        draw_on: { ...drawOn, description: `${drawOn.description} A job drawn on another whiteboard moves there.` },
        remove_drawing: {
          type: "boolean",
          description: "True to take the job's drawing off its whiteboard. The job itself is kept as it is and goes on running.",
        },
      },
      required: ["job"],
    },
  },
  {
    name: "delete_job",
    description:
      "Delete a job for good, with its drawing if it has one. Unless the owner has given you full access, the owner is asked first and it is deleted only if they say yes.",
    inputSchema: { type: "object", properties: { job }, required: ["job"] },
  },
] as const;

export const JOB_TOOL_NAMES: ReadonlySet<string> = new Set(JOB_TOOLS.map((tool) => tool.name));

/** Who is asking, as the job tools need to know. */
export interface JobCaller {
  agentId: string;
  agentName: string;
  groupId: string;
  fullAccess: boolean;
  /** Every job of Catervas, reached here only for the caller's own workspace. */
  book: JobBook;
  ask: (question: string) => Promise<boolean>;
  /** How long a delete waits for the owner before telling the agent it is still waiting. */
  waitMs: number;
}

type Args = Record<string, unknown>;


function text(args: Args, name: string, optional = false): string | undefined {
  const value = args[name];
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value;
}

function flag(args: Args, name: string): boolean | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new CatervasError(400, `"${name}" must be true or false.`);
  return value;
}

/** Find a job of the workspace by id or exact name. */
function findJob(caller: JobCaller, wanted: string): JobSummary {
  const jobs = caller.book.list({ groupId: caller.groupId });
  const byId = jobs.find((each) => each.id === wanted);
  if (byId) return byId;
  const named = jobs.filter((each) => each.name === wanted);
  if (named.length === 0) throw new CatervasError(404, `There is no job with the id or name "${wanted}" in this workspace. Use list_jobs to see them.`);
  if (named.length > 1) throw new CatervasError(409, `More than one job is called "${wanted}". Name it by its id; list_jobs gives them.`);
  return named[0]!;
}

/** The job's own model, connectors and skills, as far as the tool call gives them. */
function extrasArgs(args: Args): { model?: string | null; connectors?: string[]; skills?: string[] } {
  const out: { model?: string | null; connectors?: string[]; skills?: string[] } = {};
  if (args.model === null || typeof args.model === "string") out.model = args.model === "" ? null : (args.model as string | null);
  if (Array.isArray(args.connectors)) out.connectors = args.connectors.map(String);
  if (Array.isArray(args.skills)) out.skills = args.skills.map(String);
  return out;
}

/** A runner given by name, as the agent knows the workspace's agents, or its id. */
function runnerArg(args: Args): string | undefined {
  return text(args, "runner", true);
}

function summary(job: JobSummary | JobDetail, problems?: string[]) {
  return {
    id: job.id,
    name: job.name,
    wakesUp: job.scheduleWords,
    runBy: job.agent?.name ?? null,
    effort: job.effort,
    model: job.model ?? "the agent's own",
    connectors: job.connectors,
    skills: job.skills,
    on: job.on,
    ready: job.ready,
    drawnOn: job.drawing?.boardName ?? null,
    ...(problems && problems.length > 0 && { toFix: problems }),
  };
}

function owner(caller: JobCaller) {
  return { groupId: caller.groupId };
}

export async function callJobTool(caller: JobCaller, name: string, args: Args): Promise<unknown> {
  const { book } = caller;
  const mine = owner(caller);
  switch (name) {
    case "list_jobs": {
      const jobs = book.list(mine).map((each) => summary(each, each.ready ? undefined : book.detail(each.id, mine).problems));
      return { jobs, whiteboards: caller.book.whiteboardsOf(mine).map((each) => each.name), note: HOW_JOBS_RUN };
    }
    case "read_job": {
      const found = book.detail(findJob(caller, text(args, "job")!).id, mine);
      return {
        id: found.id,
        runner: found.agent?.name ?? null,
        on: found.on,
        effort: found.effort,
        effortsOffered: found.efforts?.map((each) => `${each.value} (${each.label})`) ?? "none: the agent's program has no effort to choose",
        model: found.model,
        modelsOffered: found.models?.map((each) => `${each.value} (${each.label})`) ?? "not known until the agent has had a conversation",
        connectors: found.connectors,
        skills: found.skills,
        ...(Object.keys(found.missingKeys).length > 0 && {
          keysMissing: Object.entries(found.missingKeys).map(([name, keys]) => `${name}: ${keys.join(", ")}. The person gives these on the job's screen.`),
        }),
        shelf: found.shelf ? { connectors: found.shelf.connectors.filter((each) => !each.signIn).map((each) => each.name), skills: found.shelf.skills.map((each) => each.name) } : null,
        drawnOn: found.drawing?.boardName ?? null,
        name: found.name,
        ...(found.card
          ? { card: found.card }
          : found.pullRequestComment
            ? { pullRequestComment: { ...(found.pullRequestComment.repository && { repository: found.pullRequestComment.repository }), perHour: found.pullRequestComment.perHour } }
            : found.email
              ? { email: found.email }
              : { schedule: found.schedule ?? { days: [], time: "07:00" } }),
        steps: found.steps,
      };
    }
    case "create_job": {
      const wantedRunner = runnerArg(args);
      if (wantedRunner !== undefined) book.refuseHandOver(caller.groupId, wantedRunner, caller.agentId);
      if (wantedRunner !== undefined && hasCode(args.steps)) book.refuseCodeHandOver(caller.groupId, wantedRunner, caller.agentId);
      const input = parseJobSave({
        name: args.name,
        schedule: args.schedule,
        card: args.card,
        pullRequestComment: args.pullRequestComment,
        email: args.email,
        steps: args.steps,
        runner: runnerArg(args),
        effort: text(args, "effort", true),
        ...extrasArgs(args),
      });
      const on = flag(args, "on") ?? true;
      const made = book.create(mine, input, { on, drawOn: text(args, "draw_on", true) ?? null, defaultRunner: caller.agentId });
      const shown = book.summary(made);
      const where = made.drawing ? ` It is drawn on the whiteboard "${made.drawing.boardName}".` : " It is drawn on no whiteboard.";
      return {
        ...summary(shown),
        message: `The job "${shown.name}" was set up, at ${shown.effort} effort, and it is switched ${on ? `on: it wakes up ${shown.scheduleWords}` : "off, so it will not wake up until it is switched on"}.${where} ${HOW_JOBS_RUN}`,
      };
    }
    case "update_job": {
      const found = findJob(caller, text(args, "job")!);
      const replacing =
        args.name !== undefined || args.schedule !== undefined || args.card !== undefined ||
        args.pullRequestComment !== undefined ||
        args.email !== undefined ||
        args.steps !== undefined;
      const runner = runnerArg(args);
      if (runner !== undefined) book.refuseHandOver(caller.groupId, runner, caller.agentId);
      // A job keeps the agent it had when only its steps change, so code given to another agent's job is refused too.
      const runsAs = runner ?? book.detail(found.id, mine).agent?.id ?? caller.agentId;
      if (hasCode(args.steps ?? book.detail(found.id, mine).steps)) book.refuseCodeHandOver(caller.groupId, runsAs, caller.agentId);
      const effortWanted = text(args, "effort", true);
      if (replacing) {
        const input = parseJobSave({
          name: args.name,
          schedule: args.schedule,
          card: args.card,
          pullRequestComment: args.pullRequestComment,
          email: args.email,
          steps: args.steps,
          runner,
          effort: effortWanted,
        });
        book.save(found.id, input, mine);
      } else if (runner !== undefined) {
        // Only the agent changes: the job is saved again as it is, with the new agent.
        const current = book.detail(found.id, mine);
        book.save(found.id, parseJobSave({ ...wakeOfSummary(current), name: current.name, steps: current.steps, runner, effort: effortWanted }), mine);
      } else if (effortWanted !== undefined) {
        book.setEffort(found.id, effortWanted, mine);
      }
      const extras = extrasArgs(args);
      if (Object.keys(extras).length > 0) book.setExtras(found.id, extras, mine);
      const wanted = flag(args, "on");
      if (wanted !== undefined) book.setOn(found.id, wanted, mine);
      const drawTo = text(args, "draw_on", true);
      const remove = flag(args, "remove_drawing");
      if (drawTo !== undefined && remove) throw new CatervasError(400, 'Give either "draw_on" or "remove_drawing", not both.');
      if (drawTo !== undefined) book.drawOn(found.id, drawTo, mine);
      if (remove) book.removeDrawing(found.id, mine);
      const now = book.detail(found.id, mine);
      const where = now.drawing ? ` It is drawn on the whiteboard "${now.drawing.boardName}".` : " It is drawn on no whiteboard.";
      return {
        ...summary(now, now.problems),
        message: `The job "${now.name}" was changed. It runs at ${now.effort} effort and is switched ${now.on ? "on" : "off"}.${where} A run that is already going finishes with the steps it began with. ${HOW_JOBS_RUN}`,
      };
    }
    case "delete_job": {
      const found = findJob(caller, text(args, "job")!);
      const what = `the job "${found.name}"${found.drawing ? `, drawn on the whiteboard "${found.drawing.boardName}"` : ""}`;
      const remove = () => {
        try {
          book.delete(found.id, mine);
        } catch {
          // It was deleted meanwhile, and is gone either way.
        }
      };
      if (caller.fullAccess) {
        remove();
        return { deleted: true, message: `${what[0]!.toUpperCase()}${what.slice(1)} was deleted.` };
      }
      const answer = caller.ask(`delete ${what}`).then((allowed) => {
        if (allowed) remove();
        return allowed;
      });
      const waited = await Promise.race([
        answer,
        new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), caller.waitMs).unref()),
      ]);
      if (waited === "waiting") {
        return {
          deleted: false,
          message: `The owner has been asked whether to delete ${what} and has not answered yet. It will be deleted only if they say yes. Use list_jobs later to see whether it is gone.`,
        };
      }
      return waited
        ? { deleted: true, message: `The owner allowed it, and ${what} was deleted.` }
        : { deleted: false, message: `The owner said no, so ${what} was kept.` };
    }
    default:
      throw new CatervasError(404, `There is no tool named "${name}".`);
  }
}

export { scheduleWords };

/** Whether a job's steps, as a tool call gives them, hold a Run code step. */
function hasCode(steps: unknown): boolean {
  return Array.isArray(steps) && steps.some((step) => typeof step === "object" && step !== null && (step as { kind?: unknown }).kind === "code");
}

/** How a job read back wakes up, in the form a save takes: one of its schedule, its column, its pull request comments or its emails. */
function wakeOfSummary(found: {
  schedule: { days: number[]; time: string } | null;
  card: { column: string; perHour: number } | null;
  pullRequestComment: { repository: string | null; perHour: number } | null;
  email: EmailWake | null;
}) {
  if (found.card) return { card: found.card };
  if (found.email) return { email: found.email };
  if (found.pullRequestComment) {
    return { pullRequestComment: { ...(found.pullRequestComment.repository && { repository: found.pullRequestComment.repository }), perHour: found.pullRequestComment.perHour } };
  }
  return { schedule: found.schedule ?? { days: [], time: "07:00" } };
}
