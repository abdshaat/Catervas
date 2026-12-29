import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AskedStep } from "../src/AskedStep";

describe("a question beside its answers on Home and on Waiting on you", () => {
  const drawn = (permission: Parameters<typeof AskedStep>[0]["permission"]) => renderToStaticMarkup(createElement(AskedStep, { permission, className: "max-h-40", children: permission.tool }));

  it("holds all of a long step", () => {
    const html = drawn({ tool: `${"git status && ".repeat(200)}the end` });
    expect(html).toContain("the end");
    expect(html).not.toContain("line-clamp");
  });

  it("shows what goes to a service", () => {
    expect(drawn({ tool: "mail: send_email", toolKind: "other", input: '{"to":"ann@example.com"}' })).toContain("ann@example.com");
  });

  it("adds nothing to a question that says it all", () => {
    expect(drawn({ tool: "run ls", toolKind: "execute", input: '{"command":"ls"}' })).not.toContain("<dl");
  });

  it("says each danger in words, not only with a symbol", () => {
    const html = drawn({ tool: "git push --force", toolKind: "execute", warnings: ["This replaces the history of a branch on GitHub."] });
    expect(html).toContain("Warning:");
    expect(html).toContain("This replaces the history of a branch on GitHub.");
    expect(drawn({ tool: "git status", toolKind: "execute" })).not.toContain("Warning");
  });
});
