import { describe, expect, it } from "vitest";
import { missingKeyNotice } from "../src/workspaceKeys";

// On 6 December 2026 the owner found no "Sign in with ChatGPT" for a Goose agent in the cloud: it sat only in the
// agent's Settings, under Agent program, and the notice above the message box spoke only of the workspace's key.
// Since 13 December 2026 every model is the workspace's, so the notice names each kind the Model center takes.
describe("the notice above the message box for a Goose agent with no account", () => {
  it("sends an Owner to the Model center, and names the ChatGPT plan and OpenRouter beside a key", () => {
    const notice = missingKeyNotice({ saved: false }, "Gus", "Acme", true, true);
    expect(notice).toMatchObject({ action: "add" });
    expect(notice).not.toHaveProperty("signIn");
    expect(notice!.text).toContain("ChatGPT plan");
    expect(notice!.text).toContain("OpenRouter");
  });

  it("tells a Member to ask an Owner, and says nothing once the workspace has a key", () => {
    expect(missingKeyNotice({ saved: false }, "Gus", "Acme", false, true)).toMatchObject({ action: null });
    expect(missingKeyNotice({ saved: true }, "Gus", "Acme", true, true)).toBeNull();
    // Claude Code's notice does not change.
    expect(missingKeyNotice({ saved: false }, "Cleo", "Acme", true)).not.toHaveProperty("signIn");
  });
});
