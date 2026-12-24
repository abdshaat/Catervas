import { z } from "zod";
import { sameSource, threadChoices, type ThreadChoice } from "@catervas/core";
import type { PhoneChoice, PhoneCommands } from "@catervas/remote";
import { CatervasError } from "../errors.js";
import type { AgentManager, AgentView, SessionView } from "../manager.js";
import type { RouteTable } from "../routes.js";

/**
 * What the "/" menu of a phone needs: the names of the commands that the agent's program lists, and the model and the
 * effort of one thread. The dashboard's own routes for these also change the mode and the whole agent, so a phone is
 * allowed these and not those. What an agent may do without asking is chosen at the computer.
 */

/** The longest description of a command that a phone is sent, in letters. */
const DESCRIPTION = 200;
const Choose = z.strictObject({ what: z.enum(["model", "effort"]), value: z.string().min(1).max(500) });

/** The choices as a phone shows them. The models of another key are left out: that key would start the whole agent again. */
function phoneChoice(choice: ThreadChoice | null): PhoneChoice | null {
  if (!choice) return null;
  const { value, route } = choice;
  const choices = route.kind === "pick" ? choice.choices.filter((each) => sameSource(each.value, value)) : choice.choices;
  return choices.length === 0 ? null : { value, choices: choices.map((each) => ({ value: each.value, name: each.name, description: each.description ?? null })) };
}

export function phoneCommands(agent: Pick<AgentView, "commands" | "options" | "modelPicks">, session: SessionView | null): PhoneCommands {
  const { model, effort } = threadChoices(agent, session);
  return {
    listed: agent.commands.map(({ name, description, hint }) => ({ name, description: description.length > DESCRIPTION ? `${description.slice(0, DESCRIPTION)}…` : description, hint })),
    model: phoneChoice(model),
    effort: phoneChoice(effort),
  };
}

function threadOf(manager: AgentManager, agentId: string, sessionId: string): SessionView {
  const session = manager.sessions(agentId).find((each) => each.id === sessionId);
  if (!session) throw new CatervasError(404, "There is no conversation with that id.");
  return session;
}

/** Their rights are in ROUTE_ACCESS (access.ts), as those of every route. */
export function registerPhoneCommands(routes: RouteTable, manager: AgentManager): void {
  type OfAgent = { Params: { id: string } };
  type OfThread = { Params: { id: string; session: string } };
  const read = (id: string, session: string) => phoneCommands(manager.get(id), threadOf(manager, id, session));
  routes.get<OfAgent>("/api/agents/:id/commands", async (request) => phoneCommands(manager.get(request.params.id), null));
  routes.get<OfThread>("/api/agents/:id/sessions/:session/commands", async (request) => read(request.params.id, request.params.session));
  routes.put<OfThread>("/api/agents/:id/sessions/:session/choice", async (request) => {
    const { id, session } = request.params;
    const { what, value } = Choose.parse(request.body);
    if (!read(id, session)[what]?.choices.some((each) => each.value === value)) {
      throw new CatervasError(400, "That choice is not a model or an effort this agent's program offers.");
    }
    const route = threadChoices(manager.get(id), threadOf(manager, id, session))[what]!.route;
    if (route.kind === "pick") await manager.pickModel(id, value, session, true);
    else await manager.setSessionOption(id, session, route.option, value);
    return read(id, session);
  });
}
