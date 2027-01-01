import type { AgentSpec, AgentWithout, ApprovalPolicy, MadeAgent, MadeConnector } from "@catervas/core";
import { CAN_GO_WITHOUT, EFFORT_OPTION, isProfileProgram, profileFiles, ProfileProblem, PROFILE_EFFORTS, PROFILE_PROGRAMS, roleOf, type AgentProfile, type ProfileFile, type ProfileProgram } from "./agent-profile.js";
import type { AgentsCaller, AgentSave } from "./agents-mcp.js";
import { skillCatalogEntries } from "./catalog.js";
import { ECOSYSTEMS } from "./ecosystems.js";
import { CatervasError } from "./errors.js";
import { parseLoopSave, type LoopBook, type LoopSave } from "./loop-book.js";

/**
 * What an agent does with the connection catervas-agents: it makes other agents of its workspace, each for one job, and
 * changes the ones made this way. An agent made here is an ordinary agent, with its own folder, chat and sign-ins.
 *
 * What holds it in: an agent whose switch "Can make agents" is off cannot call it, and the switch is off for each agent
 * made here; it never makes one that may do more than itself; the person is asked first unless they gave the maker full
 * access, and always for an agent with full access; an agent that the person made is never touched; and nothing is made
 * in a run of a job or a loop, or in a thread that another agent handed over, where nobody reads along.
 */

/** The most agents made by agents that one workspace holds at a time. */
export const MADE_MOST = 10;

/** How long save_agent waits for the person's answer. An agent is never held longer than 45 seconds. */
const ANSWER_WAIT_MS = 40_000;

const SKILLS_FOUND = 15;

const PROGRAM_NAMES: Record<ProfileProgram, string> = { "claude-code": "Claude Code", codex: "Codex", gemini: "Gemini" };
const RANK: Record<ApprovalPolicy, number> = { ask: 0, "auto-read": 1, "auto-all": 2 };
const APPROVAL_WORDS: Record<ApprovalPolicy, string> = {
  ask: "it asks you before it acts",
  "auto-read": "it reads without asking, and asks you before anything else",
  "auto-all": "it does everything without asking you",
};

/** What the maker needs from the rest of Catervas. */
export interface AgentMakerHost {
  spec(agentId: string): AgentSpec | null;
  members(groupId: string): AgentSpec[];
  /** The agent of this name, in any workspace: a name is given once. */
  named(name: string): AgentSpec | null;
  /** How an agent stands: its state, and whether it works or waits for the person now. */
  standing(agentId: string): { state: string; idle: boolean };
  programs(): Promise<{ id: string; installed: boolean; supported: boolean; reason: string | null }[]>;
  /** The models that a program offers, as an agent on it last said, or null while none did. */
  models(program: ProfileProgram): { value: string; label: string }[] | null;
  /** The skills of the shelf that this workspace is shown. */
  shelf(groupId: string): { name: string; description: string }[];
  /** Where the call came from: a run of a job or a loop, a handed thread, or a thread the person reads. Null when nobody can tell. */
  place(agentId: string, conversation: string | undefined): { kind: "run" | "handed" | "thread"; session: string } | null;
  create(maker: AgentSpec, input: { name: string; program: ProfileProgram; approvals: ApprovalPolicy; settings: Record<string, string> }, made: MadeAgent): Promise<string>;
  destroy(agentId: string): Promise<void>;
  update(agentId: string, change: { name?: string; approvals?: ApprovalPolicy; settings?: Record<string, unknown> }): void;
  setMade(agentId: string, made: MadeAgent): void;
  /** Give the agent exactly these skills, from the shelf or the ready-made ones. */
  setSkills(agentId: string, names: string[]): void;
  /** Write an ecosystem's instructions for the agent, and note that it has it. */
  addEcosystem(agentId: string, id: string): Promise<void>;
  /** Read a file of the agent's home folder without following a link out of it. */
  read(agentId: string, place: string): string | null;
  write(agentId: string, files: ProfileFile[]): void;
  start(agentId: string): Promise<void>;
  stop(agentId: string): Promise<void>;
  loops: Pick<LoopBook, "create" | "save" | "list">;
  /** Ask the person. Null when the question was withdrawn. */
  ask(agentId: string, session: string, question: string): Promise<"allow" | "reject" | null>;
  /** Tell the thread that asked something it could not wait for. */
  tell(agentId: string, session: string, text: string): void;
}

/** An agent that was saved, and why it did not start when it did not. */
interface Saved {
  id: string;
  problem: string | null;
}

/** What a save will do, once every rule was checked. */
interface Plan {
  target: AgentSpec | null;
  program: ProfileProgram;
  name: string;
  approvals: ApprovalPolicy;
  /** The skills it is to have, or null to leave them. */
  skills: string[] | null;
  settings: Record<string, string>;
  loop: LoopSave | null;
}

/** What came of a save. `quiet` when nobody waits for it any more. */
interface Outcome {
  saved: boolean;
  message: string;
  agent?: unknown;
  quiet?: true;
}

const list = (items: readonly string[]) => (items.length === 0 ? "none" : items.join(", "));
/** Every line after the first stands in, so that no text of an agent looks like a line of Catervas. */
const inside = (text: string) => text.split("\n").join("\n    ");
const where = (each: MadeConnector) => ("url" in each ? each.url : `runs ${[each.command, ...each.args].join(" ")}`);

export class AgentMaker {
  /** The questions that wait for the person, by what they are about. */
  private readonly waiting = new Map<string, { groupId: string; what: string; asked: string }>();
  /** The last save of each workspace, so that two never check the same name or the same limit at once. */
  private readonly lines = new Map<string, Promise<unknown>>();

  constructor(
    private readonly host: AgentMakerHost,
    private readonly waitMs = ANSWER_WAIT_MS,
  ) {}

  caller(agentId: string, conversation: string | undefined): AgentsCaller {
    this.maker(agentId);
    return {
      readAgents: (agent) => this.read(agentId, agent),
      findParts: (words) => this.parts(agentId, words),
      saveAgent: (save) => this.save(agentId, conversation, save),
    };
  }

  /** The agent that calls, once it is sure that the person lets it make agents. */
  private maker(agentId: string): { spec: AgentSpec; groupId: string } {
    const spec = this.host.spec(agentId);
    if (!spec?.group || spec.makesAgents !== true) throw new CatervasError(403, "The person has not allowed this agent to make agents. They can switch on \"Can make agents\" in its settings.");
    return { spec, groupId: spec.group.groupId };
  }

  private member(groupId: string, wanted: string): AgentSpec {
    const members = this.host.members(groupId);
    const found = members.find((each) => each.id === wanted) ?? members.find((each) => each.name === wanted) ?? members.find((each) => each.name.toLowerCase() === wanted.toLowerCase());
    if (!found) throw new CatervasError(404, `This workspace has no agent "${wanted}". Its agents: ${list(members.map((each) => each.name))}.`);
    return found;
  }

  // ---- reading -------------------------------------------------------------

  private read(agentId: string, wanted?: string): unknown {
    const { groupId } = this.maker(agentId);
    const short = (spec: AgentSpec) => ({
      name: spec.name,
      id: spec.id,
      ...(spec.id === agentId && { you: true }),
      program: spec.harness.id,
      state: this.host.standing(spec.id).state,
      approvals: spec.approvals,
      ...(spec.made ? { made_by: spec.made.by, purpose: spec.made.purpose, can_change: true } : { can_change: false }),
    });
    if (wanted === undefined) {
      const waiting = [...this.waiting.values()].filter((each) => each.groupId === groupId).map((each) => each.what);
      return { agents: this.host.members(groupId).map(short), ...(waiting.length > 0 && { waiting }) };
    }
    const spec = this.member(groupId, wanted);
    const { made } = spec;
    const program = spec.harness.id;
    if (!made || !isProfileProgram(program)) return { ...short(spec), skills: spec.skills, ecosystems: spec.ecosystems ?? [] };
    const loop = this.loopOf(spec);
    return {
      ...short(spec),
      role: roleOf(program, (place) => this.host.read(spec.id, place)) ?? made.role,
      skills: spec.skills,
      ecosystems: spec.ecosystems ?? [],
      connectors: made.connectors,
      without: made.without,
      model: spec.settings.model ?? "the program's usual one",
      effort: spec.settings[EFFORT_OPTION[program]] ?? "the program's usual one",
      loop: loop && { name: loop.name, work: loop.work, go_on: loop.goOn, limit: loop.limits.words, state: loop.state },
    };
  }

  private loopOf(spec: AgentSpec) {
    return spec.made?.loopId ? (this.host.loops.list(spec.id).find((each) => each.id === spec.made!.loopId) ?? null) : null;
  }

  private async parts(agentId: string, words: string): Promise<unknown> {
    const { groupId } = this.maker(agentId);
    const programs = await this.host.programs();
    const asked = [...new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
    // A word in a skill's name says more than one in its description.
    const score = (skill: { name: string; description: string }) => {
      const names = skill.name.split("-");
      const text = new Set(skill.description.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
      return asked.reduce((sum, word) => sum + (names.includes(word) ? 3 : 0) + (text.has(word) ? 1 : 0), 0);
    };
    const skills = [...this.skillsFor(groupId).values()]
      .map((skill) => ({ skill, score: score(skill) }))
      .filter((each) => each.score > 0)
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    return {
      programs: PROFILE_PROGRAMS.map((id) => {
        const found = programs.find((each) => each.id === id);
        const ready = found?.installed === true && found.supported;
        return {
          id,
          name: PROGRAM_NAMES[id],
          ready,
          ...(!ready && { why: found?.reason ?? "It is not installed on this computer. The person can install it in Settings." }),
          ...(ready && { models: this.host.models(id)?.map((each) => each.value) ?? "not known until an agent on it had a conversation" }),
          can_go_without: CAN_GO_WITHOUT[id],
        };
      }),
      efforts: PROFILE_EFFORTS,
      ecosystems: ECOSYSTEMS.map(({ id, description, skills: { core } }) => ({ id, description, main_skills: core.length })),
      skills: skills.slice(0, SKILLS_FOUND).map(({ skill }) => ({ name: skill.name, description: skill.description.length > 200 ? `${skill.description.slice(0, 199)}…` : skill.description })),
      ...(skills.length > SKILLS_FOUND && { more_skills: skills.length - SKILLS_FOUND }),
    };
  }

  /** Every skill an agent of this workspace can be given, by name. */
  private skillsFor(groupId: string): Map<string, { name: string; description: string }> {
    return new Map([...skillCatalogEntries(), ...this.host.shelf(groupId)].map(({ name, description }) => [name, { name, description }]));
  }

  // ---- making and changing -------------------------------------------------

  /** Check a save against everything that holds now. Throws the refusal. Run again when the person's yes comes later. */
  private async plan(agentId: string, input: AgentSave): Promise<Plan> {
    const { spec: maker, groupId } = this.maker(agentId);
    const target = input.agent === undefined ? null : this.member(groupId, input.agent);
    if (target && !target.made) throw new CatervasError(403, `${target.name} was made by the person, so only the person changes it.`);
    if (target && input.program !== undefined && input.program !== target.harness.id) throw new CatervasError(400, "An agent keeps its program. Make a new agent for another one.");
    if (target && Object.keys(input).every((key) => key === "agent" || key === "program")) throw new CatervasError(400, "Say what to change.");
    if (!target) {
      for (const field of ["name", "program", "purpose", "role"] as const) if (input[field] === undefined) throw new CatervasError(400, `Nothing was saved. A new agent needs a ${field}. To change an agent, give its name as "agent".`);
      if (this.host.members(groupId).filter((each) => each.made).length >= MADE_MOST) throw new CatervasError(409, `This workspace has ${MADE_MOST} agents made by agents, which is the most it can have. Ask the person to delete one, or change one of them.`);
    }
    const program = (target?.harness.id ?? input.program) as ProfileProgram;
    if (!target) {
      const found = (await this.host.programs()).find((each) => each.id === program);
      if (!found?.installed || !found.supported) throw new CatervasError(409, `${PROGRAM_NAMES[program]} cannot be used on this computer. ${found?.reason ?? ""}`.trim());
    }
    if (target && maker.runtime.type === "docker" && target.runtime.type !== "docker") {
      throw new CatervasError(403, `${target.name} runs on this computer and you run in a container, so only the person changes it.`);
    }
    if (target && RANK[target.approvals] > RANK[maker.approvals]) {
      throw new CatervasError(403, `${target.name} may do more without asking than you may, so only the person changes it.`);
    }
    const approvals = input.approvals ?? target?.approvals ?? "ask";
    if (RANK[approvals] > RANK[maker.approvals]) {
      throw new CatervasError(403, `An agent never gets more rights than the one that makes it. Yours are "${maker.approvals}". The person can give it more in its settings.`);
    }
    const cannot = (input.without ?? []).filter((each) => !CAN_GO_WITHOUT[program].includes(each));
    if (cannot.length > 0) {
      throw new CatervasError(400, `${PROGRAM_NAMES[program]} cannot go without ${list(cannot)}, only without ${list(CAN_GO_WITHOUT[program])}. ${program === "codex" ? "It reads its files and skills with commands. " : ""}Choose Claude Code for that, or say it in the role.`);
    }
    if (input.without?.includes("file-changes") && !input.without.includes("commands")) {
      throw new CatervasError(400, "An agent with commands can change files with them, so go without commands too, or leave out file-changes.");
    }
    const ecosystem = input.ecosystem === undefined ? null : ECOSYSTEMS.find((each) => each.id === input.ecosystem);
    if (ecosystem === undefined) throw new CatervasError(404, `There is no ecosystem "${input.ecosystem}". The ecosystems: ${list(ECOSYSTEMS.map((each) => each.id))}.`);
    const skills = input.skills ?? (ecosystem ? [...new Set([...(target?.skills ?? []), ...ecosystem.skills.core])] : target ? null : []);
    const known = this.skillsFor(groupId);
    const strange = (skills ?? []).filter((name) => !known.has(name) && !target?.skills.includes(name));
    if (strange.length > 0) throw new CatervasError(404, `There is no skill named ${list(strange)}. Find skills with find_agent_parts. A skill you made must be on the shelf first, with add_skill.`);
    const models = input.model === undefined ? null : this.host.models(program);
    if (models && !models.some((each) => each.value === input.model)) throw new CatervasError(400, `${PROGRAM_NAMES[program]} does not offer the model "${input.model}". It offers: ${list(models.map((each) => each.value))}.`);
    const effort = input.effort ?? (target ? undefined : "medium");
    const loop = input.loop ? parseLoopSave(input.loop) : null;
    return {
      target,
      program,
      name: input.name ?? target!.name,
      approvals,
      skills: skills && [...new Set(skills)],
      settings: { ...(input.model !== undefined && { model: input.model }), ...(effort !== undefined && { [EFFORT_OPTION[program]]: effort }) },
      loop,
    };
  }

  private refuseTaken(agentId: string, plan: Plan): void {
    const same = this.host.named(plan.name);
    if (!same || same.id === plan.target?.id) return;
    const here = same.made && same.group?.groupId === this.maker(agentId).groupId;
    throw new CatervasError(409, `An agent named "${plan.name}" already exists.${here ? ' To change it, give its name as "agent".' : " Choose another name."}`);
  }

  private async save(agentId: string, conversation: string | undefined, given: AgentSave): Promise<unknown> {
    const place = this.host.place(agentId, conversation);
    if (place === null) throw new CatervasError(409, "Catervas cannot tell which thread this call came from, so it makes and changes no agent.");
    if (place.kind === "run") throw new CatervasError(403, "Agents are not made in a run of a job or a loop, because nobody reads along. Do it in a thread with the person.");
    if (place.kind === "handed") throw new CatervasError(403, "This thread came from another agent, so no agent is made in it. The person can ask you for it themselves.");
    const plan = await this.plan(agentId, given);
    this.refuseTaken(agentId, plan);
    this.refuseBusy(plan);
    const { spec: maker, groupId } = this.maker(agentId);
    // From here on the agent is known by its id, so that a yes never reaches another one that took its name.
    const input = plan.target ? { ...given, agent: plan.target.id } : given;
    const what = `${plan.target ? "change" : "make"} ${plan.target?.name ?? plan.name}`;
    const alone = maker.approvals === "auto-all" && plan.approvals !== "auto-all";
    if (alone) {
      const work = this.inLine(groupId, () => this.apply(agentId, input, true));
      return this.within(agentId, place.session, what, work, `Catervas still works to ${what}. Do not call again: it tells you in this thread when it is done.`);
    }

    const key = `${groupId} ${plan.target?.id ?? `new ${plan.name.toLowerCase()}`}`;
    const asked = JSON.stringify(input);
    const before = this.waiting.get(key);
    if (before) return { saved: false, message: `${before.asked === asked ? "" : "An earlier version of this request waits for the person, and this one was not kept. "}${this.waitWords(what)}` };
    this.waiting.set(key, { groupId, what, asked });
    const work = this.host
      .ask(agentId, place.session, this.question(plan, input))
      .then(async (choice): Promise<Outcome> => {
        if (choice === "allow") return this.inLine(groupId, () => this.apply(agentId, input, false));
        // Closed because the agent stopped or is gone. News would start it again.
        if (choice === null) return { saved: false, quiet: true, message: `The question to ${what} was closed without an answer, so nothing was saved.` };
        return { saved: false, message: "The person said no, so nothing was saved. Do not ask for the same again. Ask them what they want instead." };
      })
      .finally(() => this.waiting.delete(key));
    return this.within(agentId, place.session, what, work, this.waitWords(what));
  }

  /** Wait for the work as long as an agent may be held. Work that takes longer goes on, and its thread is told the end. */
  private async within(agentId: string, session: string, what: string, work: Promise<Outcome>, meanwhile: string): Promise<unknown> {
    let left = false;
    work.then(
      (done) => left && done.quiet !== true && this.host.tell(agentId, session, `From Catervas: your request to ${what}: ${done.message}`),
      (error: Error) => left && this.host.tell(agentId, session, `From Catervas: Catervas could not ${what}. ${error.message}`),
    );
    let timer: NodeJS.Timeout | undefined;
    const over = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        left = true;
        resolve(null);
      }, this.waitMs).unref();
    });
    const done = await Promise.race([work, over]).finally(() => clearTimeout(timer));
    if (done === null) return { saved: false, message: meanwhile };
    const { quiet: _quiet, ...answer } = done;
    return answer;
  }

  private waitWords(what: string): string {
    return `The person has been asked whether you can ${what}, and has not answered yet. Do not ask again: Catervas does it when they say yes, and tells you in this thread. End your reply, or go on with other work.`;
  }

  private inLine<T>(groupId: string, work: () => Promise<T>): Promise<T> {
    const next = (this.lines.get(groupId) ?? Promise.resolve()).then(work, work);
    this.lines.set(groupId, next.catch(() => undefined));
    return next;
  }

  /** Everything the person says yes to, in their words. */
  private question(plan: Plan, input: AgentSave): string {
    const { target } = plan;
    const say = (label: string, value: string | undefined) => (value === undefined ? [] : [`${label}: ${inside(value)}`]);
    const { loop } = input;
    const limit = loop && [loop.rounds !== undefined && `${loop.rounds} rounds`, loop.minutes !== undefined && `${loop.minutes} minutes`].filter(Boolean).join(" or ");
    return [
      target ? `change the agent ${target.name}${input.name !== undefined && input.name !== target.name ? `, with the new name ${input.name}` : ""}` : `make the agent ${plan.name} on ${PROGRAM_NAMES[plan.program]} in this workspace`,
      ...say("For", input.purpose),
      ...say("Approvals", APPROVAL_WORDS[plan.approvals]),
      ...say("Connected to", input.connectors && list(input.connectors.map((each) => `${each.name} (${where(each)})`))),
      ...say("Ready-made set", input.ecosystem),
      ...say("Skills", plan.skills ? list(plan.skills) : undefined),
      ...say("Goes without", input.without && list(input.without)),
      ...say("Model", input.model),
      ...say("Effort", input.effort),
      ...say("Loop, saved stopped", loop && `${loop.name}${limit ? `, asks you after ${limit}` : ""}`),
      ...say("Each round of the loop", loop?.work),
      ...say("The loop goes on while this is yes", loop?.goOn),
      ...say("Role", input.role),
    ].join("\n");
  }

  private refuseBusy({ target }: Plan): void {
    if (target && !this.host.standing(target.id).idle) throw new CatervasError(409, `${target.name} works now or waits for the person, and a change restarts it. Change it when it is free.`);
  }

  private async apply(agentId: string, input: AgentSave, alone: boolean): Promise<Outcome> {
    // The person can answer much later, so everything is checked again.
    const plan = await this.plan(agentId, input);
    this.refuseTaken(agentId, plan);
    this.refuseBusy(plan);
    const { spec: maker } = this.maker(agentId);
    if (alone && (maker.approvals !== "auto-all" || plan.approvals === "auto-all")) throw new CatervasError(409, "The approvals changed meanwhile, so nothing was saved. Call save_agent again, and the person is asked.");
    const { id, problem } = plan.target ? await this.change(agentId, plan, plan.target.id, input) : await this.make(maker, plan, input);
    return { saved: true, message: this.left(id, plan, input, problem), agent: this.read(agentId, id) };
  }

  private async make(maker: AgentSpec, plan: Plan, input: AgentSave): Promise<Saved> {
    const made: MadeAgent = {
      byId: maker.id,
      by: maker.name,
      at: Date.now(),
      purpose: input.purpose!,
      role: input.role!,
      connectors: input.connectors ?? [],
      without: input.without ?? [],
      loopId: null,
    };
    let id: string | null = null;
    try {
      id = await this.host.create(maker, { name: plan.name, program: plan.program, approvals: plan.approvals, settings: plan.settings }, made);
      this.host.setSkills(id, plan.skills ?? []);
      if (input.ecosystem !== undefined) await this.host.addEcosystem(id, input.ecosystem);
      this.host.write(id, this.files(id, plan.program, made, null));
      if (plan.loop) this.host.setMade(id, { ...made, loopId: this.host.loops.create(id, plan.loop).id });
    } catch (error) {
      // Half an agent helps nobody. One whose folder could not be made is known by its name and its maker alone.
      const half = this.host.named(plan.name);
      const mine = id ?? (half?.made?.byId === made.byId && half.made.at === made.at ? half.id : null);
      if (mine !== null) await this.host.destroy(mine).catch(() => undefined);
      throw readable(error);
    }
    // An agent on Gemini starts only once it has its key.
    return { id, problem: plan.program === "gemini" ? null : await this.started(id) };
  }

  /** Start an agent, and say why when it did not start. */
  private async started(id: string): Promise<string | null> {
    return this.host.start(id).then(
      () => null,
      (error: Error) => error.message,
    );
  }

  private async change(agentId: string, plan: Plan, id: string, input: AgentSave): Promise<Saved> {
    const running = this.host.standing(id).state === "running";
    if (running) await this.host.stop(id);
    let problem: string | null = null;
    try {
      // To stop takes time, in which the person can change the agent or give its new name to another.
      this.refuseTaken(agentId, plan);
      const now = this.host.spec(id);
      if (!now?.made) throw new CatervasError(404, "That agent is gone.");
      const next: MadeAgent = {
        ...now.made,
        ...(input.purpose !== undefined && { purpose: input.purpose }),
        ...(input.role !== undefined && { role: input.role }),
        ...(input.connectors !== undefined && { connectors: input.connectors }),
        ...(input.without !== undefined && { without: input.without }),
      };
      // The files come first, because they are what an agent can make impossible to write.
      if (input.role !== undefined || input.connectors !== undefined || input.without !== undefined) {
        this.host.write(id, this.files(id, plan.program, { role: input.role ?? null, connectors: input.connectors ?? null, without: input.without ?? null }, now.made));
      }
      this.host.setMade(id, next);
      if (plan.loop) {
        const had = this.loopOf(now);
        this.host.setMade(id, { ...next, loopId: (had ? this.host.loops.save(id, had.id, plan.loop) : this.host.loops.create(id, plan.loop)).id });
      }
      this.host.update(id, {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.approvals !== undefined && { approvals: input.approvals }),
        ...(Object.keys(plan.settings).length > 0 && { settings: { ...now.settings, ...plan.settings } }),
      });
      if (plan.skills) this.host.setSkills(id, plan.skills);
      if (input.ecosystem !== undefined) await this.host.addEcosystem(id, input.ecosystem);
    } catch (error) {
      throw readable(error);
    } finally {
      if (running && this.host.spec(id)) problem = await this.started(id);
    }
    return { id, problem };
  }

  private files(id: string, program: ProfileProgram, profile: AgentProfile, before: AgentProfile | null): ProfileFile[] {
    return profileFiles(program, { role: profile.role, connectors: profile.connectors, without: profile.without }, before, (place) => this.host.read(id, place));
  }

  /** What was done and what is left for the person, for the agent to pass on. */
  private left(id: string, plan: Plan, input: AgentSave, problem: string | null): string {
    const spec = this.host.spec(id)!;
    const without: readonly AgentWithout[] = spec.made?.without ?? [];
    const services = (input.connectors ?? []).filter((each) => "url" in each).map((each) => each.name);
    return [
      plan.target ? `${spec.name} was changed. A new thread uses the change.` : `${spec.name} was made and is in the sidebar.`,
      ...(plan.target ? [] : [`The person opens ${spec.name} and connects a model in its Model center first: sign-ins and keys are never copied from another agent.`]),
      ...(services.length === 0
        ? []
        : without.includes("commands")
          ? [`If ${list(services)} needs a sign-in, ${spec.name} cannot start it, because it goes without commands. Use a service that needs none, or give it commands.`]
          : [`If ${list(services)} needs a sign-in, the person asks ${spec.name} for the link in its chat.`]),
      ...(problem === null ? [] : [`It did not start: ${problem}`]),
      ...(plan.loop ? [`Its loop "${plan.loop.name}" is saved stopped. The person starts it on the Loops tab.`] : []),
      ...(plan.target ? [] : ["Give it work with hand_to_agent once it has a model."]),
    ].join(" ");
  }
}

/** A problem of the agent's own files, in words for the agent that called. */
function readable(error: unknown): unknown {
  return error instanceof ProfileProblem ? new CatervasError(409, `Nothing was saved: ${error.message}`) : error;
}
