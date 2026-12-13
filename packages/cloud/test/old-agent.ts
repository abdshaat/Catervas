import { env, runInDurableObject } from "cloudflare:test";
import type { AgentSpec } from "@catervas/core";

/**
 * Turn an agent the tests just made into one made before 12 December 2026 on Claude Code, which the cloud no longer
 * makes: its program is written back to Claude Code, without the Catervas guide Cato agents get, and its workspace is
 * told. It moves to Cato at its next start (`moveToCato`).
 */
export async function makeOldClaudeCodeAgent(agentId: string, more: (object: OldAgent) => void = () => undefined): Promise<void> {
  const stub = env.AGENTS.get(env.AGENTS.idFromName(agentId));
  await runInDurableObject(stub, async (instance) => {
    const object = instance as unknown as OldAgent;
    const spec = object.record().spec;
    object.store.updateSpec({ ...spec, harness: { id: "claude-code" }, skills: (spec.skills ?? []).filter((each) => each !== "catervas-guide") });
    object.kv("agent.cato-guide", null);
    more(object);
    await object.tellWorkspace();
  });
}

/** The parts of an agent's object the tests reach into to make an old agent. */
export interface OldAgent {
  record(): { spec: AgentSpec };
  store: { updateSpec(spec: AgentSpec): void };
  kv(key: string, value: unknown): void;
  tellWorkspace(): Promise<void>;
}
