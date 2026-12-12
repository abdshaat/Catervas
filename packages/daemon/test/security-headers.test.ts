import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudHeadersFile, inlineScriptHashes, securityHeaders } from "../src/security-headers.js";
import { Client, boot, tempHome } from "./helpers.js";

describe("the protective headers", () => {
  it("allow the page's own small script by its fingerprint, and no other inline script", () => {
    const body = "\n  document.documentElement.dataset.theme = 'light';\n";
    const page = `<html><head><script>${body}</script><script type="module" src="/a.js"></script></head></html>`;
    const hash = `sha256-${createHash("sha256").update(body, "utf8").digest("base64")}`;
    expect(inlineScriptHashes(page)).toEqual([hash]);
    const policy = securityHeaders(page)["content-security-policy"];
    expect(policy).toContain(`script-src 'self' '${hash}'`);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it("refuse framing, guessing and sending the address elsewhere", () => {
    const headers = securityHeaders(null);
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["permissions-policy"]).toContain("camera=()");
  });

  it("match the script in the dashboard's real page", () => {
    const page = fs.readFileSync(path.join(import.meta.dirname, "../../web/index.html"), "utf8");
    expect(inlineScriptHashes(page)).toHaveLength(1);
  });
});

describe("the cloud's headers file", () => {
  it("lists the same headers for every address, in Cloudflare's _headers form", () => {
    const page = fs.readFileSync(path.join(import.meta.dirname, "../../web/index.html"), "utf8");
    const lines = cloudHeadersFile(page).trimEnd().split("\n");
    expect(lines[0]).toBe("/*");
    const listed = Object.fromEntries(lines.slice(1).map((line) => {
      expect(line).toMatch(/^ {2}[a-z-]+: \S/);
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }));
    expect(listed).toEqual(securityHeaders(page));
    // A frame may load only Catervas's own addresses, so a mockup cannot take its frame elsewhere.
    expect(listed["content-security-policy"]).toContain("default-src 'self'");
    expect(listed["content-security-policy"]).not.toContain("frame-src");
  });

  it("is written by the dashboard's build beside index.html", () => {
    const config = fs.readFileSync(path.join(import.meta.dirname, "../../web/vite.config.ts"), "utf8");
    expect(config).toContain("cloudHeadersFile(indexHtml)");
    expect(config).toMatch(/plugins: \[[^\]]*cloudHeaders\(\)/);
  });
});

describe("answers from Catervas", () => {
  let client: Client;
  beforeAll(async () => {
    client = await boot(tempHome());
  });
  afterAll(async () => {
    await client.daemon.close();
  });

  it("carry the protective headers, whether signed in or not", async () => {
    for (const route of ["/api/health", "/api/agents"]) {
      const response = await fetch(client.daemon.url + route);
      expect(response.headers.get("x-frame-options"), route).toBe("DENY");
      expect(response.headers.get("content-security-policy"), route).toContain("frame-ancestors 'none'");
      expect(response.headers.get("x-content-type-options"), route).toBe("nosniff");
    }
  });
});

describe("a page with a stricter rule of its own", () => {
  it("keeps its rule, and gets the other protective headers too", async () => {
    const { boot, tempHome } = await import("./helpers.js");
    const client = await boot(tempHome());
    try {
      // The sign-in callback sets a policy that allows nothing; the general one must not loosen it.
      const response = await fetch(`${client.daemon.url}/api/oauth/callback?state=nothing&code=nothing`);
      expect(response.headers.get("content-security-policy")).toMatch(/^default-src 'none'/);
      expect(response.headers.get("x-frame-options")).toBe("DENY");
    } finally {
      await client.daemon.close();
    }
  });
});
