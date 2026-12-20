import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HarnessManifest } from "../src/manifest.js";

const guide = fs.readFileSync(
  fileURLToPath(new URL("../../../docs/ADDING_A_HARNESS.md", import.meta.url)),
  "utf8",
);

describe("the guide for adding a harness", () => {
  it("gives an example that Catervas accepts as it is written", () => {
    const example = /```json\n([\s\S]*?)```/.exec(guide)?.[1];
    expect(example).toBeDefined();
    const manifest = HarnessManifest.parse(JSON.parse(example!));
    expect(manifest.id).toBe("sample");
  });

  it("describes every part a manifest can have", () => {
    for (const part of Object.keys(HarnessManifest.shape)) {
      // The protocol has only one possible value, so there is nothing to explain.
      if (part === "protocol") continue;
      expect(guide, `the guide does not mention "${part}"`).toContain(`\`${part}\``);
    }
  });
});
