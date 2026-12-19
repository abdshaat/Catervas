import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The agent's tab area has a fixed height, so each tab must scroll on its own. On 6 December 2026 the owner could
// not scroll the cloud's lists of connectors and skills, because their tabs had no scrolling area of their own.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

describe("the tabs of an agent's page", () => {
  for (const file of ["AgentConnectors.tsx", "Skills.tsx", "LoopsView.tsx"]) {
    it(`gives ${file} a scrolling area of its own`, () => {
      expect(source(file)).toContain('className="min-h-0 flex-1 overflow-y-auto"');
    });
  }
});
