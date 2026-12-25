import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hmac = (key: string, words: string) => createHmac("sha256", key).update(words).digest("hex");

// Security audit of 25 December 2026: the cookie alone opens nothing, so each request shows the page's own proof.
describe("the page's own key", () => {
  let saved: Map<string, string>;
  let start = "one";
  let asked: { url: string; proof: string | null }[];
  beforeEach(() => {
    vi.resetModules();
    saved = new Map();
    start = "one";
    asked = [];
    vi.stubGlobal("localStorage", { getItem: (name: string) => saved.get(name) ?? null, setItem: (name: string, value: string) => saved.set(name, value) });
    vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
      if (url === "/api/auth") return Response.json({ start });
      const proof = new Headers(options?.headers).get("x-catervas-page");
      asked.push({ url, proof });
      return proof === hmac("key", start) ? Response.json({ ok: true }) : Response.json({ error: "Not signed in", signedOut: true }, { status: 401 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("goes with no request, and only proofs made from it do", async () => {
    const page = await import("../src/pageKey.js");
    expect((await page.ownFetch("/api/agents")).status).toBe(401);
    expect(page.liveProtocols()).toEqual([]);
    expect(page.shownAddress("/api/x")).toBe("/api/x");
    await page.keepPageKey("key");
    expect(saved.get("catervas.page")).toBe("key");
    expect((await page.ownFetch("/api/agents", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(200);
    expect(page.liveProtocols()).toEqual(["catervas", `page.${hmac("key", "one")}`]);
    expect(page.shownAddress("/api/groups/g/files/f?download")).toBe(`/api/groups/g/files/f?download&look=${hmac("key", "one look file")}`);
    expect(page.shownAddress("/api/groups/g/export/download")).toBe(`/api/groups/g/export/download?look=${hmac("key", "one look export")}`);
    expect(page.shownAddress("/api/groups/g/design-systems/d/frame/e?theme=dark")).toBe(`/api/groups/g/design-systems/d/frame/e?theme=dark&look=${hmac("key", "one look frame")}`);
    expect(JSON.stringify(asked)).not.toContain('"key"');
  });

  it("proves the page again after Catervas started again, and sends the request once more", async () => {
    saved.set("catervas.page", "key");
    const page = await import("../src/pageKey.js");
    expect((await page.ownFetch("/api/agents")).status).toBe(200);
    start = "two";
    expect((await page.ownFetch("/api/agents")).status).toBe(200);
    expect(asked.map((each) => each.proof)).toEqual([hmac("key", "one"), hmac("key", "one"), hmac("key", "two")]);
  });

  it("gives the proof to no other address", async () => {
    saved.set("catervas.page", "key");
    const page = await import("../src/pageKey.js");
    await page.provePage();
    await page.ownFetch("https://example.com/api/agents");
    await page.ownFetch("//example.com/api/agents");
    expect(asked.map((each) => each.proof)).toEqual([null, null]);
  });

  it("is behind every request of the dashboard to Catervas", () => {
    const src = path.join(import.meta.dirname, "../src");
    const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && !/^(dashboard|preview)[\\/]/.test(file));
    const plain = files.filter((file) => file !== "pageKey.ts" && /(?<![\w.])fetch\((?!"\/api\/health")/.test(fs.readFileSync(path.join(src, file), "utf8")));
    expect(plain).toEqual([]);
  });
});
