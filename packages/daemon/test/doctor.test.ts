import { describe, expect, it } from "vitest";
import { runChecks } from "../src/doctor.js";

/** What the setup check says on a new computer that has no agent program yet (launch check, 23 December 2026). */
describe("the setup check without an agent program", () => {
  it("says what to press, and uses no word that only programmers know", async () => {
    const manager = { harnesses: async () => [{ name: "Claude Code", installed: false, supported: true }], list: () => [] };
    const findings = await runChecks(manager as never, { available: true } as never, { status: () => ({ state: "off", problem: null }) } as never, true);
    const problem = findings.find((finding) => finding.level === "problem" && /agent program/.test(finding.text));
    expect(problem?.text).toContain("Install Claude Code");
    expect(findings.map((finding) => finding.text).join("\n")).not.toMatch(/harness/i);
  });
});

/** What is left to do on a computer where Catervas works (friction report, 26 December 2026). */
describe("the setup check with an agent that cannot answer yet", () => {
  const center = (more: object) => ({ sources: [], agent: { kinds: ["anthropic", "claude"], sourceId: null, answered: false, ...more } });
  const check = async (centers: Record<string, object>, signedIn: string[] = []) => {
    const list = Object.keys(centers).map((name) => ({ id: name, name, state: "running", jobsOnly: false, group: { id: "g", name: "Shop" } }));
    const manager = {
      harnesses: async () => [{ name: "Claude Code", installed: true, supported: true, version: "2.1" }],
      list: () => list,
      modelCenterView: (id: string) => centers[id],
      claudeConnectors: { view: (id: string) => ({ account: signedIn.includes(id) ? { email: "x" } : null }) },
    };
    return runChecks(manager as never, { available: true } as never, { status: () => ({ state: "off", problem: null }) } as never, true);
  };

  it("names the agent without a model as a thing to do, and no other agent", async () => {
    const findings = await check(
      {
        Scout: center({}),
        Ada: center({ sourceId: "s1" }),
        Bo: center({ answered: true }),
        Cy: { ...center({}), sources: [{ kind: "anthropic" }] },
        Di: center({}),
        Ed: center({ kinds: [] }),
      },
      ["Di"],
    );
    const model = findings.filter((finding) => /has no model/.test(finding.text));
    expect(model).toHaveLength(1);
    expect(model[0]).toMatchObject({ level: "todo", text: expect.stringMatching(/^Scout has no model/) });
    expect(findings.filter((finding) => finding.level === "problem")).toEqual([]);
  });

  it("says what a missing gh prevents", async () => {
    const before = process.env.PATH;
    process.env.PATH = "/nowhere";
    try {
      const gh = (await check({})).find((finding) => /\bgh\b/.test(finding.text));
      expect(gh).toMatchObject({ level: "todo", text: expect.stringMatching(/pull request/) });
    } finally {
      process.env.PATH = before;
    }
  });
});
