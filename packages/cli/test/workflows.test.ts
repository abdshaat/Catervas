import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const folder = path.resolve(import.meta.dirname, "../../../.github/workflows");
const files = fs.readdirSync(folder).map((name) => ({ name, text: fs.readFileSync(path.join(folder, name), "utf8") }));

// Every copy of Catervas takes its updates from the releases that these files make.
describe("the steps that GitHub runs", () => {
  it("name every action of another maker by its commit, which nobody can move", () => {
    for (const { name, text } of files)
      for (const [, action] of text.matchAll(/uses:\s*(\S+)/g)) if (!action!.startsWith("./")) expect(`${name}: ${action}`).toMatch(/@[0-9a-f]{40}$/);
  });

  it("run no code of other makers in a job that may write to the repository", () => {
    for (const { text } of files) {
      const jobs = text.slice(text.indexOf("\njobs:")).split(/\n(?= {2}[\w-]+:\n)/).slice(1);
      expect(jobs.length).toBeGreaterThan(0);
      for (const job of jobs) if (/contents:\s*write/.test(job)) expect(job).not.toMatch(/pnpm|npm |npx|setup-node/);
    }
  });
});
