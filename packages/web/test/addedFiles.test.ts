import { describe, expect, it } from "vitest";
import { addedFileName, addedFileProblem } from "../src/addedFiles";
import { agentTabsFor } from "../src/agentTabs";

describe("the name of an instruction file a person adds", () => {
  it("gets .md added when it was left out", () => {
    expect(addedFileName(" RULES ")).toBe("RULES.md");
    expect(addedFileName("style.MD")).toBe("style.MD");
    expect(addedFileName("  ")).toBe("");
  });

  it("is refused when it could lead into another folder or is not plain", () => {
    for (const name of ["../x.md", "a/b.md", ".hidden.md", "na*me.md"]) {
      expect(addedFileProblem(name, [])).not.toBeNull();
    }
    expect(addedFileProblem("RULES.md", [])).toBeNull();
  });

  it("is refused when a file already has it, whatever the capitals", () => {
    expect(addedFileProblem("rules.md", ["RULES.md"])).toContain("already");
  });
});

describe("an agent's tabs", () => {
  it("put Customize right after Terminal", () => {
    expect(agentTabsFor({ group: { id: "g" } })).toEqual(["chat", "skills", "loops", "terminal", "customize"]);
    expect(agentTabsFor({ group: null }).at(-1)).toBe("jobs");
  });
});
