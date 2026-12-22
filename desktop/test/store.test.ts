import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error A script of the build, without types.
import { storeVersion } from "../scripts/store-version.mjs";

describe("the package for the Microsoft Store", () => {
  it("has a version that the Store takes, and that rises with each release", () => {
    expect(storeVersion("0.1.11")).toBe("1.1.11");
    expect(storeVersion("0.2.0")).toBe("1.2.0");
    expect(storeVersion("1.0.0")).toBe("2.0.0");
    expect(() => storeVersion("0.1.12-next.1")).toThrow("not a release");
  });

  it("starts with Windows only after the person switched that on, and then without a window", () => {
    const manifest = fs.readFileSync(path.join(import.meta.dirname, "..", "store", "AppxManifest.xml"), "utf8");
    expect(manifest).toMatch(/<desktop:StartupTask [^>]*Enabled="false"/);
    expect(manifest).toMatch(/Category="windows\.startupTask"[^>]*uap10:Parameters="--hidden"/);
  });
});
