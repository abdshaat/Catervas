import { describe, expect, it } from "vitest";
import { AGENT_COLOURS, agentColours, programOf } from "../src/cato";

function agent(id: string, createdAt: number, group: string | null = null) {
  return { id, createdAt, group: group === null ? null : { id: group } };
}

describe("Cato's body colour", () => {
  it("follows the agent program, and a program without a colour of its own gets the quiet grey", () => {
    expect(programOf("claude-code")).toBe("claude");
    expect(programOf("codex")).toBe("codex");
    // An agent whose program left Catervas (21 December 2026) turns grey.
    expect(programOf("goose")).toBe("other");
    expect(programOf("some-new-harness")).toBe("other");
  });
});

describe("each agent's own colour", () => {
  it("is the same every time for the same agents", () => {
    const agents = [agent("ag_1", 1, "grp_a"), agent("ag_2", 2, "grp_a"), agent("ag_3", 3)];
    expect(agentColours(agents)).toEqual(agentColours([...agents].reverse()));
  });

  it("differs between agents of one workspace while there are enough colours", () => {
    const agents = AGENT_COLOURS.map((_, index) => agent(`ag_${index}`, index, "grp_a"));
    const colours = agentColours(agents);
    expect(new Set(colours.values()).size).toBe(AGENT_COLOURS.length);
  });

  it("lets two agents in different workspaces share a colour, because they are never side by side", () => {
    // Twenty agents in twenty workspaces: each gets the colour its id asks for.
    const agents = Array.from({ length: 20 }, (_, index) => agent(`ag_${index}`, index, `grp_${index}`));
    const colours = agentColours(agents);
    expect(colours.size).toBe(20);
    expect(new Set(colours.values()).size).toBeLessThanOrEqual(AGENT_COLOURS.length);
  });

  it("keeps the colours of the agents that remain when a later agent is deleted", () => {
    const agents = [agent("ag_1", 1, "grp_a"), agent("ag_2", 2, "grp_a"), agent("ag_3", 3, "grp_a")];
    const before = agentColours(agents);
    const after = agentColours(agents.slice(0, 2));
    expect(after.get("ag_1")).toBe(before.get("ag_1"));
    expect(after.get("ag_2")).toBe(before.get("ag_2"));
  });

  it("still gives every agent a colour when a workspace has more agents than colours", () => {
    const agents = Array.from({ length: 8 }, (_, index) => agent(`ag_${index}`, index, "grp_a"));
    const colours = agentColours(agents);
    expect(colours.size).toBe(8);
    for (const colour of colours.values()) expect(AGENT_COLOURS).toContain(colour);
  });
});
