import { describe, expect, it } from "vitest";
import { startingModel } from "../src/thread-model.js";
import { connectedServices, instructionsAbove, namedModel, savedPermissions, usesOwnAddress, withoutPermission } from "../src/program-settings.js";

/**
 * What an agent's program keeps in its own files, which the agent's pages show (user test of 29 December 2026): the
 * model it names (F3), the permissions that ask no more (F128) and the services it connected (F131).
 */
const files = (all: Record<string, unknown>) => (place: string) => {
  const found = all[place];
  return found === undefined ? null : typeof found === "string" ? found : JSON.stringify(found);
};

describe("the model that an agent's own settings name", () => {
  const settings = ".claude/settings.json";
  it("is read from Claude Code's variable first, then from its setting", () => {
    expect(namedModel("claude-code", files({ [settings]: { model: "haiku", env: { ANTHROPIC_MODEL: "sonnet" } } }))).toBe("sonnet");
    expect(namedModel("claude-code", files({ [settings]: { model: "haiku" } }))).toBe("haiku");
    expect(namedModel("claude-code", files({ [settings]: {} }))).toBeUndefined();
    expect(namedModel("claude-code", files({ [settings]: "{ not json" }))).toBeUndefined();
    expect(namedModel("claude-code", files({}))).toBeUndefined();
  });

  it("is read from Codex's file only above its first table", () => {
    expect(namedModel("codex", files({ ".codex/config.toml": '# mine\nmodel = "gpt-6.1-sol" # cheaper\n[profiles.x]\nmodel = "other"\n' }))).toBe("gpt-6.1-sol");
    expect(namedModel("codex", files({ ".codex/config.toml": '[profiles.x]\nmodel = "other"\n' }))).toBeUndefined();
  });

  it("wins over the model that Catervas starts new threads on, and loses to a choice in Catervas", () => {
    const offered = ["default", "claude-opus-5-6", "sonnet", "haiku"].map((value) => ({ value, name: value }));
    expect(startingModel("claude-code", offered, undefined, "sonnet")).toBe("sonnet");
    expect(startingModel("claude-code", offered, "haiku", "sonnet")).toBe("haiku");
    // The program can know a name that is not in its list. It keeps its own choice then, and Opus is not put over it.
    expect(startingModel("claude-code", offered, undefined, "claude-sonnet-5-5")).toBeUndefined();
    expect(startingModel("claude-code", offered)).toBe("claude-opus-5-6");
  });
});

describe("a model address of the agent's own", () => {
  it("is told from Claude Code's settings", () => {
    expect(usesOwnAddress("claude-code", files({ ".claude/settings.json": { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8080" } } }))).toBe(true);
    expect(usesOwnAddress("claude-code", files({ ".claude/settings.json": { env: {} } }))).toBe(false);
    expect(usesOwnAddress("codex", files({}))).toBe(false);
    // The maker's own address, written out, is no address of the agent's own.
    expect(usesOwnAddress("claude-code", files({ ".claude/settings.json": { env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com/" } } }))).toBe(false);
  });
});

describe("the permissions that ask no more", () => {
  const local = { permissions: { allow: ["Bash(npm test:*)", "WebFetch(domain:example.com)", 7], deny: ["Read(.env)"] }, other: 1 };
  const rules = 'prefix_rule(pattern=["git", "push"], decision="allow")\n# a note\nprefix_rule(pattern=["rm"], decision="forbidden")\nnetwork_rule(host="api.example.com", protocol="https", decision="allow")\n';

  it("are listed as the program wrote them, without those that only forbid", () => {
    expect(savedPermissions("claude-code", local)).toEqual(["Bash(npm test:*)", "WebFetch(domain:example.com)"]);
    expect(savedPermissions("codex", rules)).toEqual(["git push", "https://api.example.com"]);
    expect(savedPermissions("claude-code", null)).toEqual([]);
    expect(savedPermissions("codex", null)).toEqual([]);
  });

  it("can each be taken away, and everything else in the file stays", () => {
    expect(withoutPermission("claude-code", local, "Bash(npm test:*)")).toEqual({ permissions: { allow: ["WebFetch(domain:example.com)", 7], deny: ["Read(.env)"] }, other: 1 });
    expect(withoutPermission("codex", rules, "git push")).toBe('# a note\nprefix_rule(pattern=["rm"], decision="forbidden")\nnetwork_rule(host="api.example.com", protocol="https", decision="allow")\n');
    expect(withoutPermission("codex", rules, "rm")).toBeNull();
    expect(withoutPermission("claude-code", local, "Bash(ls)")).toBeNull();
  });
});

describe("the services that an agent connected with its own program", () => {
  it("are listed with their name and the computer they are on, and never with a key", () => {
    const claude = files({
      ".claude/.claude.json": {
        mcpServers: { notion: { type: "http", url: "https://user:pass@mcp.notion.com/mcp?token=abc", headers: { Authorization: "Bearer secret" } } },
        projects: { "/w": { mcpServers: { local: { command: "npx", args: ["-y", "tool", "--key", "secret"], env: { KEY: "secret" } } } }, "/other": { mcpServers: { not: { url: "https://x.example" } } } },
      },
      "/w/.mcp.json": { mcpServers: { shared: { type: "sse", url: "https://mcp.vercel.com" } } },
    });
    const found = connectedServices("claude-code", claude, "/w");
    expect(found).toEqual([
      { name: "local", at: null },
      { name: "notion", at: "mcp.notion.com" },
      { name: "shared", at: "mcp.vercel.com" },
    ]);
    expect(JSON.stringify(found)).not.toMatch(/secret|pass|abc/);
    expect(connectedServices("codex", files({ ".codex/config.toml": '[mcp_servers.linear]\nurl = "https://mcp.linear.app/sse"\n[mcp_servers.linear.env]\nKEY = "secret"\n[mcp_servers."my tool"]\ncommand = "x"\n' }), "/w")).toEqual([
      { name: "linear", at: "mcp.linear.app" },
      { name: "my tool", at: null },
    ]);
    expect(connectedServices("gemini", files({ ".gemini/config/mcp_config.json": { mcpServers: { docs: { serverUrl: "https://docs.example/mcp" } } } }), "/w")).toEqual([{ name: "docs", at: "docs.example" }]);
    expect(connectedServices("claude-code", files({}), "/w")).toEqual([]);
  });
});

describe("instructions in the folders above an agent's own", () => {
  it("are kept away from the agent, up to the top folder, and its own are not", () => {
    const above = instructionsAbove("/home/maya/.catervas/agents/ag_1/workspace");
    expect(above).toContain("/home/maya/CLAUDE.md");
    expect(above).toContain("/home/maya/CLAUDE.local.md");
    expect(above).toContain("/home/maya/.claude/CLAUDE.md");
    expect(above).toContain("/home/maya/.claude/rules/**");
    expect(above).toContain("/CLAUDE.md");
    expect(above.some((each) => each.startsWith("/home/maya/.catervas/agents/ag_1/workspace"))).toBe(false);
    // The folder of the agent's own instructions lies beside its project folder and not above it.
    expect(above.some((each) => each.startsWith("/home/maya/.catervas/agents/ag_1/home"))).toBe(false);
  });
});
