import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtinAdapters, getAdapter, loadManifests, manifestAdapter, registerAdapter, retiredProgram, retiredProgramWords } from "../src/index.js";

describe("the agent programs that come with Catervas", () => {
  it("keep Claude Code first and offer Gemini after Codex", () => {
    expect(builtinAdapters.map((adapter) => adapter.displayName)).toEqual(["Claude Code", "Codex", "Gemini"]);
  });

  it("take only the Model center kinds they can think with", () => {
    expect(Object.keys(getAdapter("claude-code")!.modelKinds!).sort()).toEqual(["anthropic", "claude"]);
    expect(Object.keys(getAdapter("codex")!.modelKinds!)).toEqual(["chatgpt"]);
    expect(getAdapter("gemini")?.modelKinds).toEqual({ google: { env: "GEMINI_API_KEY", proxy: { hostEnv: "GOOGLE_GEMINI_BASE_URL", upstream: "https://generativelanguage.googleapis.com", auth: "x-goog-api-key", keyStart: "AIza" } } });
  });

  it("read a skill that is put in their folder while they run", () => {
    expect(builtinAdapters.map((adapter) => adapter.readsNewSkills)).toEqual([true, true, true]);
    // Nobody measured it of a program that Catervas does not know, so there a skill waits for a restart.
    const own = { id: "own", displayName: "Own", binaries: ["own"], launch: { kind: "binary" as const, args: [] }, skillsDir: "{{profile}}/skills" };
    expect(manifestAdapter(own).readsNewSkills).toBeUndefined();
    expect(manifestAdapter({ ...own, readsNewSkills: true }).readsNewSkills).toBe(true);
  });
});

describe("a program file of a person's own", () => {
  it("still loads with the settings of earlier versions, which do nothing now", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-programs-"));
    try {
      const program = { id: "personal", displayName: "Personal", binaries: ["personal"], launch: { kind: "binary", args: [] } };
      const earlier = {
        keyEnv: "KEY",
        keyEnvFor: [{ prefix: "x-", env: "X_KEY" }],
        keyHelp: "Paste a key.",
        keyExtraEnv: { SERVICE: "x" },
        signIns: [
          { id: "openrouter", name: "OpenRouter", description: "Sign in.", via: "openrouter" },
          { id: "chatgpt", name: "ChatGPT", description: "Sign in.", via: "harness", request: { method: "sign-in", params: {} }, pageOrigin: "https://example.com", signedInFile: "{{profile}}/x", env: {} },
        ],
        modelEnv: "MODEL",
        reopenOptions: { provider: "SERVICE" },
        fallbackEnv: { SKIP: "1" },
        hideOptions: ["provider"],
        modelKinds: {
          openai: { env: "KEY", extraEnv: { SERVICE: "x" }, helpers: [{ package: "x", version: "1.0.0" }], models: [{ value: "m", name: "M" }], notWith: ["xai"] },
          chatgpt: { signIn: "chatgpt", models: [{ value: "m", name: "M" }] },
        },
        install: { download: { binary: "x", assets: { "linux-x64": { url: "https://example.com/x.tar.gz", sha256: "a".repeat(64) } } }, docs: "https://example.com" },
      };
      fs.writeFileSync(path.join(folder, "personal.json"), JSON.stringify({ ...program, ...earlier }));
      const { adapters, problems } = loadManifests(folder);
      expect(problems).toEqual([]);
      expect(adapters.map((adapter) => adapter.id)).toEqual(["personal"]);
      expect(adapters[0]!.modelKinds!.openai).toEqual({ env: "KEY" });
      // An archive to download is no command to run, so the program gets no install button.
      expect(adapters[0]!.install).toBeUndefined();
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("an agent program that left Catervas", () => {
  it("is known by the name people knew it by, and the words say what to do", () => {
    expect(retiredProgram("goose")).toBe("Cato");
    expect(retiredProgram("hermes")).toBe("Hermes");
    expect(retiredProgram("claude-code")).toBeNull();
    expect(retiredProgram("never-heard-of")).toBeNull();
    expect(retiredProgramWords("Cato")).toContain("make a new agent on Claude Code or Codex");
  });

  it("runs again when a person describes it in a manifest of their own", () => {
    registerAdapter(manifestAdapter({ id: "openclaw", displayName: "My OpenClaw", binaries: ["openclaw"], launch: { kind: "binary", args: ["acp"] } }));
    expect(retiredProgram("openclaw")).toBeNull();
  });

  it("is named nowhere else in the product or its guide", () => {
    const root = path.join(import.meta.dirname, "..", "..", "..");
    // Files whose words must stay: the list itself, credits for text and pictures, and what the guide tells their owners.
    const allowed = new Set(["packages/adapters/src/builtin.ts", "packages/core/src/soul.ts", "packages/web/src/logos.ts", "site/guide/signing-in.md"]);
    const files = [...["packages", "site/guide", "scripts"].flatMap((folder) => listed(root, folder)), "README.md"];
    const named = files
      .filter((file) => /\.(ts|tsx|mjs|css|md|mts)$/.test(file) && !/\/(test|dist|node_modules|skill-catalog)\//.test(file) && !allowed.has(file))
      .filter((file) => /goose|hermes|openclaw/i.test(fs.readFileSync(path.join(root, file), "utf8")));
    expect(named).toEqual([]);
  });
});

/** The files of a folder that belong to the repository, or every file where there is no git, as in a clean copy. */
function listed(root: string, folder: string): string[] {
  try {
    const out = execFileSync("git", ["ls-files", "--", folder], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const files = out.split("\n").filter((file) => file !== "" && fs.existsSync(path.join(root, file)));
    if (files.length > 0) return files;
  } catch {
    // No git here: every file under the folder is read instead.
  }
  return (fs.readdirSync(path.join(root, folder), { recursive: true }) as string[])
    .map((file) => path.join(folder, file).split(path.sep).join("/"))
    .filter((file) => !file.includes("node_modules/") && fs.statSync(path.join(root, file)).isFile());
}
