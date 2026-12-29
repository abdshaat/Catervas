import { describe, expect, it } from "vitest";
import { AgentName, workspaceAgentName } from "../src/index.js";

describe("the name of a new workspace's agent", () => {
  it("is the workspace's name followed by -agent", () => {
    expect(workspaceAgentName("Catervas")).toBe("Catervas-agent");
    expect(workspaceAgentName("My first workspace")).toBe("My first workspace-agent");
  });

  it("leaves out the punctuation only a workspace's name may hold", () => {
    expect(workspaceAgentName("R&D")).toBe("RD-agent");
    expect(workspaceAgentName("Bark & Co website")).toBe("Bark and Co website-agent");
    expect(workspaceAgentName("Sales (EU)")).toBe("Sales EU-agent");
    expect(workspaceAgentName("O'Brien, Ltd")).toBe("OBrien Ltd-agent");
    expect(workspaceAgentName("(Clients)")).toBe("Clients-agent");
    expect(workspaceAgentName("&&")).toBe("Workspace-agent");
  });

  it("stays within 64 characters and is always a name an agent may have", () => {
    for (const name of ["x".repeat(64), "Ünïcode café (Paris)", "日本の会社", "a, b & c", "9 to 5"]) {
      const made = workspaceAgentName(name);
      expect(made.length).toBeLessThanOrEqual(64);
      expect(made.endsWith("-agent")).toBe(true);
      expect(AgentName.safeParse(made).success).toBe(true);
    }
  });

  it("adds a number when the name is taken", () => {
    expect(workspaceAgentName("Catervas", new Set(["Catervas-agent"]))).toBe("Catervas-agent-2");
    expect(workspaceAgentName("Catervas", new Set(["Catervas-agent", "Catervas-agent-2"]))).toBe("Catervas-agent-3");
    expect(workspaceAgentName("x".repeat(64), new Set(["x".repeat(58) + "-agent"])).length).toBe(64);
  });
});
