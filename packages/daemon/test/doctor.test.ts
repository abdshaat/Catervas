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
