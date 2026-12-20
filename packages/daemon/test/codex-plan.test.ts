import fs from "node:fs";
import path from "node:path";
import { it, expect } from "vitest";
import { tempHome } from "./helpers.js";
import { codexLogin, codexPlan } from "../src/codex-plan.js";

it("replaces only the managed copy on renewal and never shares the renewal secret", () => {
  const home = tempHome();
  const file = path.join(home, ".codex", "auth.json");
  const tokens = {
    access_token: "first",
    refresh_token: "only-in-center",
    id_token: "identity",
    account_id: "one",
    expires_at: "2030-01-01T00:00:00Z",
  };
  try {
    codexPlan(home, tokens);
    expect(fs.readFileSync(file, "utf8")).not.toContain(tokens.refresh_token);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    codexPlan(home, { ...tokens, access_token: "next" });
    expect(JSON.parse(fs.readFileSync(file, "utf8")).tokens.access_token).toBe("next");
    codexPlan(home, null);
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, "unrelated");
    expect(() => codexPlan(home, tokens)).toThrow("separate sign-in");
    codexPlan(home, null);
    expect(fs.readFileSync(file, "utf8")).toBe("unrelated");
  } finally {
    fs.rmSync(home, { force: true, recursive: true });
  }
});

it("discards a failed attempt and never relays arbitrary CLI output", async () => {
  const home = tempHome();
  try {
    const binary = path.join(home, "codex");
    fs.writeFileSync(binary, "#!/bin/sh\necho https://example.org\necho TEST-1234\nexit 1\n", { mode: 0o755 });
    const pages: string[] = [];
    await expect(codexLogin(home, binary, (prompt) => pages.push(prompt.page))).rejects.toThrow("did not complete");
    expect(pages).toEqual([]);
    expect(fs.readdirSync(home)).toEqual(["codex"]);
  } finally {
    fs.rmSync(home, { force: true, recursive: true });
  }
});
