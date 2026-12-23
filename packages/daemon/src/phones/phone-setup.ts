import { z } from "zod";
import { CreateGroupInput, WorkspaceColour, type ModelCenterView } from "@catervas/core";
import type { PhoneArtifact, PhonePlan, PhoneService } from "@catervas/remote";
import { CATALOG, addableBySignIn } from "../catalog.js";
import { CatervasError } from "../errors.js";
import type { Library } from "../library.js";
import type { AgentManager } from "../manager.js";
import type { RouteRequest, RouteTable } from "../routes.js";

/**
 * What a person sets up from their phone (owner, 22 December 2026): an agent's sign-in to its Claude or ChatGPT plan,
 * and the workspace's connectors that sign in through the browser. The dashboard's own routes for these also give out
 * keys' names, take pasted keys and remove things. These do only what the phone's screens need, so a phone is allowed
 * these and not those. No key and no sign-in ever passes here: only the page to open, a code, and who signed in.
 */

/** How long a start of a sign-in waits for its page, so that most answers hold it. It comes with a later look otherwise. */
const PAGE_MS = 12_000;
const Code = z.object({ code: z.string().trim().min(4).max(2_000) });
/** A new workspace as the phone asks for one. Everything else of it is decided here, so that a phone cannot ask for more. */
const NewWorkspace = z.strictObject({ name: z.string().max(200), colour: WorkspaceColour, program: z.string().min(1).max(100) });
/** What the service gave the browser on its way back, read by the phone from the address. */
const Back = z.object({ state: z.string().min(8).max(500), code: z.string().min(1).max(4_000), iss: z.string().max(500).optional() });

/** What went wrong in an agent's last ChatGPT sign-in, until the next one starts. */
const problems = new Map<string, string>();
const STOPPED = "The sign-in was stopped.";

/** The kinds of plan that an agent can sign in to from a phone. */
function planKind(center: ModelCenterView): PhonePlan["kind"] {
  if (center.agent.claudeSignIn) return "claude";
  return center.agent.kinds.includes("chatgpt") ? "chatgpt" : null;
}

export function planOf(manager: AgentManager, agentId: string): PhonePlan {
  const none: PhonePlan = { kind: null, connected: false, needed: false, account: null, signingIn: null, problem: null };
  if (manager.get(agentId).group === null) return none;
  const center = manager.modelCenterView(agentId);
  const kind = planKind(center);
  if (kind === null) return none;
  const own = center.sources.find((each) => each.kind === kind) ?? null;
  // While an agent starts, the Model center names no source that it uses. One that it can use is there all the same.
  const connected = center.agent.sourceId !== null || center.sources.some((each) => center.agent.kinds.includes(each.kind));
  // An agent that finished a reply before had a model, possibly by a sign-in that Catervas does not see.
  const needed = !connected && center.agent.answered !== true;
  if (kind === "claude") {
    // The other page of Claude's hands the sign-in back to a program on the computer, which a phone's browser cannot reach.
    const { account, signingIn, problem } = manager.claudeConnectors.view(manager.claudeAgent(agentId));
    return { kind, connected, needed, account: account?.email ?? null, signingIn: signingIn && { page: signingIn.codePage, code: null, asksCode: true }, problem };
  }
  const { signingIn } = center;
  return { kind, connected, needed, account: own?.label ?? null, signingIn: signingIn && { page: signingIn.page, code: signingIn.code ?? null, asksCode: false }, problem: signingIn ? null : (problems.get(agentId) ?? null) };
}

/** Whether the page of a sign-in is there, with what the person needs on it. */
const ready = ({ kind, signingIn, problem }: PhonePlan): boolean => problem !== null || signingIn === null || (signingIn.page !== null && (kind === "claude" || signingIn.code !== null));

async function beginPlan(manager: AgentManager, agentId: string): Promise<PhonePlan> {
  const { kind, signingIn } = planOf(manager, agentId);
  if (kind === null) throw new CatervasError(400, "This agent signs in on your computer.");
  let over = false;
  if (kind === "claude") await manager.claudeConnectors.signIn(manager.claudeAgent(agentId));
  else if (!signingIn) {
    problems.delete(agentId);
    // The sign-in goes on for minutes, long after this answer. The phone hears of its end in the live stream.
    void manager
      .addModelChatGptPlan(agentId, undefined, "code")
      .then(
        // An agent that does not start says why itself, so that is no fault of the sign-in.
        () => manager.startOnNewPlan(agentId).catch(() => undefined),
        (error: Error) => {
          if (error.message !== STOPPED) problems.set(agentId, error.message);
          const groupId = manager.get(agentId).group?.id;
          if (groupId) manager.emit("model-center", groupId, agentId);
        },
      )
      // The agent was deleted meanwhile.
      .catch(() => undefined)
      .finally(() => (over = true));
  }
  for (const end = Date.now() + PAGE_MS; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const plan = planOf(manager, agentId);
    if (kind === "chatgpt" && plan.signingIn === null && !over) continue;
    if (ready(plan)) return plan;
  }
  return planOf(manager, agentId);
}

/** The services of the workspace that sign in through the browser: those it has, and those of the library. */
export function servicesOf(manager: AgentManager, groupId: string): PhoneService[] {
  const held = manager.group(groupId).connectors.filter((each) => each.kind === "http" && each.signIn);
  const state = (name: string): PhoneService["state"] => {
    const own = held.find((each) => each.name === name);
    return own === undefined ? "offered" : own.signedIn ? "connected" : "sign-in";
  };
  const known = CATALOG.filter((entry) => addableBySignIn(entry.name) || held.some((each) => each.name === entry.name));
  return [
    ...held.filter((each) => !known.some((entry) => entry.name === each.name)).map((each) => ({ name: each.name, title: each.name, category: "Your own", description: "", state: state(each.name) })),
    ...known.map(({ name, title, category, description }) => ({ name, title, category, description, state: state(name) })),
  ];
}

/** Put a service of the library in the workspace when it is not there yet, then begin its sign-in. */
async function beginService(manager: AgentManager, library: Library, groupId: string, name: string, personId: string): Promise<{ url: string }> {
  let added = false;
  if (!manager.group(groupId).connectors.some((each) => each.name === name)) {
    const entry = addableBySignIn(name);
    if (!entry) throw new CatervasError(404, "Add this connector on your computer.");
    const shelved = library.listConnectors().find((each) => each.config.name === name);
    // A connector of the person's own can have the same name and lead somewhere else.
    if (shelved && !(shelved.config.kind === "http" && shelved.config.url === entry.url)) throw new CatervasError(409, `Your computer has another connector named ${name}. Add ${entry.title} there.`);
    await manager.attachGroupConnector(groupId, (shelved ?? library.addConnector(entry.connector)).id, {});
    added = true;
  }
  try {
    const url = await manager.beginGroupSignIn(groupId, name);
    if (added) manager.people.noteConnectionChange({ groupId }, name, "added", personId);
    return { url };
  } catch (error) {
    // A service that has no page to show now leaves nothing behind that the phone could not remove.
    if (added) manager.detachGroupConnector(groupId, name);
    throw error;
  }
}

/** The artifacts of a workspace. The guides are for its agents, and the dashboard keeps them in the Context center too. */
const artifactsOf = (manager: AgentManager, groupId: string) => (manager.group(groupId), manager.items.artifacts(groupId));

/** One artifact to read, only while it is among those that the phone lists. */
function artifactOf(manager: AgentManager, groupId: string, id: string): unknown {
  const kind = artifactsOf(manager, groupId).find((each) => each.id === id)?.kind satisfies PhoneArtifact["kind"] | undefined;
  if (kind === "page") return { page: manager.items.get(id, groupId) };
  if (kind === "sheet") return { sheet: manager.items.readSheet(id, groupId) };
  throw new CatervasError(404, kind === undefined ? "This is not in the workspace any more." : "Open this on your computer.");
}

/** Their rights are in ROUTE_ACCESS (access.ts), as those of every route. */
export function registerPhoneSetup(routes: RouteTable, manager: AgentManager, library: Library, personOf: (request: RouteRequest) => { id: string }): void {
  type OfAgent = { Params: { id: string } };
  type OfService = { Params: { id: string; name: string } };
  type OfArtifact = { Params: { id: string; artifact: string } };
  // The agent waits for its sign-in, which the phone asks for next.
  routes.post("/api/new-workspace", async (request, reply) => {
    const { name, colour, program } = NewWorkspace.parse(request.body);
    const input = CreateGroupInput.parse({ name, colour, firstAgent: true, agentHarness: program, startAgent: false, welcomePage: true });
    return reply.code(201).send(await manager.createWorkspace(input, personOf(request).id));
  });
  routes.get<OfAgent>("/api/agents/:id/plan", async (request) => planOf(manager, request.params.id));
  routes.post<OfAgent>("/api/agents/:id/plan/sign-in", async (request) => beginPlan(manager, request.params.id));
  routes.post<OfAgent>("/api/agents/:id/plan/code", async (request) => {
    manager.claudeConnectors.code(manager.claudeAgent(request.params.id), Code.parse(request.body).code);
    return planOf(manager, request.params.id);
  });
  routes.post<OfAgent>("/api/agents/:id/plan/stop", async (request) => {
    const { id } = request.params;
    if (planOf(manager, id).kind === "claude") manager.claudeConnectors.cancel(manager.claudeAgent(id));
    else await manager.stopModelSignIn(id);
    return planOf(manager, id);
  });
  routes.get<OfAgent>("/api/groups/:id/services", async (request) => servicesOf(manager, request.params.id));
  routes.post<OfService>("/api/groups/:id/services/:name/sign-in", async (request) => beginService(manager, library, request.params.id, request.params.name, personOf(request).id));
  // The way back from a service leads to this computer's own address, which a phone cannot open. The phone reads what
  // the service sent and passes it on. As on the way through a browser, the one-time state says which sign-in it is.
  routes.post("/api/services/signed-in", async (request) => {
    const { state, code, iss } = Back.parse(request.body);
    const { name } = await manager.completeSignIn(state, code, iss, false);
    return { name };
  });
  routes.get<OfAgent>("/api/groups/:id/artifacts", async (request) => artifactsOf(manager, request.params.id));
  routes.get<OfArtifact>("/api/groups/:id/artifacts/:artifact", async (request) => artifactOf(manager, request.params.id, request.params.artifact));
}
