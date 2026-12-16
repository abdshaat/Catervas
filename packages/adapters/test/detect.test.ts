import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { agentPaths, PR_SIGNATURE, type AgentSpec } from "@catervas/core";
import { builtinAdapters, detectBinary, manifestAdapter } from "../src/index.js";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-detect-"));
const bin = path.join(scratch, "bin");
const home = path.join(scratch, "home");
fs.mkdirSync(bin);
fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });

function program(file: string, versionLine: string): void {
  fs.writeFileSync(file, `#!/bin/sh\necho "${versionLine}"\n`, { mode: 0o755 });
}
program(path.join(bin, "onpath"), "onpath 2.3.4 (Some Harness)");
program(path.join(home, ".local", "bin", "offpath"), "v0.9.1-beta.2");
fs.writeFileSync(path.join(bin, "notrunnable"), "just a file");

afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const host = { env: { PATH: bin }, home };

describe("finding an installed harness", () => {
  it("finds a program on PATH and reads its version", async () => {
    expect(await detectBinary(["onpath"], ["--version"], host)).toEqual({
      path: path.join(bin, "onpath"),
      version: "2.3.4",
    });
  });

  it("looks in the usual install folders under the home directory too", async () => {
    const found = await detectBinary(["offpath"], ["--version"], host);
    expect(found?.path).toBe(path.join(home, ".local", "bin", "offpath"));
    expect(found?.version).toBe("0.9.1-beta.2");
  });

  it("reports nothing for a harness that is not installed", async () => {
    expect(await detectBinary(["missing"], ["--version"], host)).toBeNull();
  });

  it("ignores a file that cannot be run", async () => {
    expect(await detectBinary(["notrunnable"], ["--version"], host)).toBeNull();
  });
});

describe("a harness described by a manifest", () => {
  const agent: AgentSpec = {
    id: "ag_manifest",
    ownerId: "owner",
    name: "manifest",
    harness: { id: "sample" },
    runtime: { type: "local", packages: [] },
    settings: {},
    toolchains: null,
    approvals: "ask",
    autostart: false,
  };

  it("is launched from where it was found, with its state moved into the agent's profile", async () => {
    const adapter = manifestAdapter({
      id: "sample",
      displayName: "Sample",
      binaries: ["onpath"],
      launch: { kind: "binary", args: ["acp", "--dir", "{{workspace}}"] },
      env: { SAMPLE_HOME: "{{profile}}/.sample" },
      directories: ["{{profile}}/.sample"],
    });
    const paths = agentPaths(agent.id, path.join(scratch, "catervas"));
    const detected = await adapter.detect(host);
    const launch = await adapter.materialize({
      agent,
      paths,
      catervasHome: path.join(scratch, "catervas"),
      detected: detected!,
    });
    expect(launch).toEqual({
      command: path.join(bin, "onpath"),
      args: ["acp", "--dir", paths.workspace],
      env: { SAMPLE_HOME: path.join(paths.home, ".sample") },
      cwd: paths.workspace,
    });
    expect(fs.existsSync(path.join(paths.home, ".sample"))).toBe(true);
  });

  // Card kcard_6fee360a7c: Goose keeps its keys in the agent's own folder, and sends no usage data.
  it("starts the built-in Goose with its keys in the agent's folder and its usage data off", async () => {
    const goose = builtinAdapters.find((adapter) => adapter.id === "goose")!;
    const paths = agentPaths("ag_goose", path.join(scratch, "catervas"));
    const launch = await goose.materialize({
      agent: { ...agent, id: "ag_goose", harness: { id: "goose" } },
      paths,
      catervasHome: path.join(scratch, "catervas"),
      detected: { path: path.join(bin, "goose-acp"), version: "1.62.0" },
    });
    expect(launch.env).toMatchObject({ GOOSE_PATH_ROOT: path.join(paths.home, ".goose"), GOOSE_DISABLE_KEYRING: "1", GOOSE_TELEMETRY_OFF: "1" });
    // The Context center's files, which Catervas writes before each conversation (card kcard_82613e87d2).
    expect(JSON.parse(launch.env.CONTEXT_FILE_NAMES!)).toEqual([".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"]);
  });

  it("passes a settings file's form on, and ignores a form on a plain text file", () => {
    const form = [{ key: "theme", label: "Theme", kind: "choice" as const, choices: [{ value: "dark", label: "Dark" }] }];
    const adapter = manifestAdapter({
      id: "sample",
      displayName: "Sample",
      binaries: ["onpath"],
      launch: { kind: "binary" },
      files: [
        { path: "{{profile}}/settings.json", label: "Settings", description: "x", format: "json", form },
        { path: "{{profile}}/NOTES.md", label: "Notes", description: "x", form },
      ],
    });
    const files = adapter.files!(agentPaths(agent.id, path.join(scratch, "catervas")));
    expect(files[0]!.form).toEqual(form);
    expect(files[1]!.form).toBeUndefined();
  });

  it("fills in a settings file's defaults at each start, and never changes what is already set", async () => {
    const adapter = manifestAdapter({
      id: "sample",
      displayName: "Sample",
      binaries: ["onpath"],
      launch: { kind: "binary" },
      files: [
        {
          path: "{{profile}}/.sample/settings.json",
          label: "Settings",
          description: "x",
          format: "json",
          defaults: { outputStyle: "Concise" },
        },
      ],
    });
    const paths = agentPaths("ag_defaults", path.join(scratch, "catervas"));
    const file = path.join(paths.home, ".sample", "settings.json");
    const detected = (await adapter.detect(host))!;
    const start = () =>
      adapter.materialize({ agent, paths, catervasHome: path.join(scratch, "catervas"), detected });
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));

    // No file yet: it is made with the default.
    await start();
    expect(read()).toEqual({ outputStyle: "Concise" });

    // A file of the person's own gains the default and keeps the rest.
    fs.writeFileSync(file, JSON.stringify({ effortLevel: "high" }));
    await start();
    expect(read()).toEqual({ effortLevel: "high", outputStyle: "Concise" });

    // Their own choice of the same setting is kept.
    fs.writeFileSync(file, JSON.stringify({ outputStyle: "default" }));
    await start();
    expect(read()).toEqual({ outputStyle: "default" });

    // A file that is not valid is left alone.
    fs.writeFileSync(file, "{ not json");
    await start();
    expect(fs.readFileSync(file, "utf8")).toBe("{ not json");
  });

  it("gives Claude Code Catervas's pull request signature, and leaves its commit line and a person's own choice alone", async () => {
    const claude = builtinAdapters.find((each) => each.id === "claude-code")!;
    const paths = agentPaths("ag_signature", path.join(scratch, "catervas"));
    const file = path.join(paths.home, ".claude", "settings.json");
    const start = () =>
      claude.materialize({ agent, paths, catervasHome: path.join(scratch, "catervas"), detected: { path: path.join(bin, "onpath"), version: "2.3.4" } });
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));

    await start();
    // Only the pull request line is set, so Claude Code keeps its own line for commits.
    expect(read().attribution).toEqual({ pr: PR_SIGNATURE });

    fs.writeFileSync(file, JSON.stringify({ attribution: { pr: "" } }));
    await start();
    expect(read().attribution).toEqual({ pr: "" });
  });

  it("offers Claude Code's reply style in its settings form", () => {
    const claude = builtinAdapters.find((each) => each.id === "claude-code")!;
    const settings = claude.files!(agentPaths(agent.id, path.join(scratch, "catervas"))).find((file) => file.format === "json")!;
    const style = settings.form!.find((field) => field.key === "outputStyle")!;
    expect(style.choices!.map((choice) => choice.value)).toEqual(["Concise", "default", "Explanatory", "Learning"]);
  });

  it("refuses a form setting of a kind it does not know", () => {
    expect(() =>
      manifestAdapter({
        id: "sample",
        displayName: "Sample",
        binaries: ["onpath"],
        launch: { kind: "binary" },
        files: [
          {
            path: "{{profile}}/settings.json",
            label: "Settings",
            description: "x",
            format: "json",
            form: [{ key: "x", label: "X", kind: "slider" as never }],
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects a manifest with a malformed id", () => {
    expect(() =>
      manifestAdapter({
        id: "Not Valid",
        displayName: "x",
        binaries: ["x"],
        launch: { kind: "binary" },
      }),
    ).toThrow();
  });
});
