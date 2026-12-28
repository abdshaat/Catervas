import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { designCss, FRAME_POLICY, slugOf, type DesignComment, type DesignEntry, type DesignLibraryView, type DesignSystemSummary, type DesignSystemView } from "../src/design-system.js";
import { DESIGN_LIBRARY_STEP, Store } from "../src/store.js";
import { isDesignSystemToolName } from "../src/manager.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { workspaceToolGuide } from "../src/briefing.js";
import { Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let launch: GroupView;
let agent: AgentView;
let server: { url: string; headers: { name: string; value: string }[] };

/** The first design system, which the agent's first write makes. */
let systemId: string;

/** A thread the Design System opened with the workspace's agent: its title and the first message Catervas sent there. */
async function threadOf(sessionId: string): Promise<{ title: string | null; first: string }> {
  const sessions = await client.call<{ id: string; title: string | null }[]>("GET", `/api/agents/${agent.id}/sessions`);
  const events = await client.events(agent.id);
  const first = events
    .filter((each) => each.sessionId === sessionId && each.event.type === "message.delta" && each.event.role === "user")
    .map((each) => (each.event as { text: string }).text)
    .join("");
  return { title: sessions.find((each) => each.id === sessionId)?.title ?? null, first };
}
const library = () => `/api/groups/${launch.id}/design-systems`;
const base = () => `${library()}/${systemId}`;

/** Call a workspace tool as the agent's harness would. A refusal comes back as `{ error }`. */
async function tool(name: string, args: Record<string, unknown>): Promise<{ data?: Record<string, unknown>; error?: string }> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  if (result.isError) return { error: text };
  return { data: JSON.parse(text.split("\n\n---")[0]!) as Record<string, unknown> };
}

async function raw(method: string, path: string, body?: unknown) {
  return fetch(client.daemon.url + path, {
    method,
    headers: { authorization: `Bearer ${client.daemon.token}`, ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  launch = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: launch.id });
  const session = await client.newSession(agent.id);
  const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
  server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the Design System's tools", () => {
  it("are offered to a workspace's agent, named apart from the design tools, and ask nobody", () => {
    const names = WORKSPACE_TEXT.tools().map((each) => each.name);
    expect(names).toEqual(expect.arrayContaining(["read_design_system", "write_design_system", "comment_on_design_system"]));
    // Since the plan "Artifacts" (19 December 2026) the instructions teach read_artifact for a design system, and say
    // that the older design system tools still work.
    expect(WORKSPACE_TEXT.instructions()).toMatch(/read its design system with read_artifact/);
    expect(WORKSPACE_TEXT.instructions()).toMatch(/the older design system tools; use the artifact tools/);
    // Claude Code cuts a connection's instructions at 4,096 characters.
    expect(WORKSPACE_TEXT.instructions().length).toBeLessThan(4096);
    expect(isDesignSystemToolName("mcp__catervas-workspace__write_design_system")).toBe(true);
    expect(isDesignSystemToolName("mcp__catervas-workspace__create_design")).toBe(false);
    expect(isDesignSystemToolName("mcp__other__write_design_system")).toBe(false);
  });

  it("are what every agent is told to use before it designs a website or a screen, where the host offers them", () => {
    const guide = workspaceToolGuide({ designSystem: true }).join("\n");
    expect(guide).toMatch(/A website, an app, a screen or anything else people will see: read the design system with\n {2}read_artifact before you design or build it, and follow it\./);
    expect(guide).toMatch(/fill it first\n {2}with edit_artifact/);
    expect(workspaceToolGuide({}).join("\n")).not.toMatch(/design_system|design system/);
    expect(WORKSPACE_TEXT.instructions()).toContain("Before you design a site, app or screen: read its design system with read_artifact");
  });

  it("make no design system for a comment, when there is none yet", async () => {
    const answer = await tool("comment_on_design_system", { section: "colours", text: "Hello" });
    expect(answer.error).toMatch(/no design system yet, so there is nothing to comment on/);
  });

  it("say that there is no design system yet, and give the link to the library, before anything is written", async () => {
    const { data } = await tool("read_design_system", {});
    expect(data!.designSystems).toEqual([]);
    expect(data!.nextStep).toMatch(/no design system yet.*make one first with write_design_system/);
    expect((data!.open as { link: string }).link).toBe(`[Open the Design System](/workspaces/${launch.id}/design-system)`);
    expect((await client.call<DesignLibraryView>("GET", library())).systems).toEqual([]);
  });

  it("fill a section's fields and notes, and add and change items by name", async () => {
    const overview = await tool("write_design_system", {
      section: "overview",
      notes: "Calm and exact.",
      fields: { name: "Launch", summary: "A tool to plan rocket launches.", personality: ["calm", "exact"] },
    });
    expect(overview.data!.saved).toEqual(["Overview fields"]);
    // The first write made the workspace's first design system, which takes the overview's name.
    const made = overview.data!.system as { id: string; name: string };
    systemId = made.id;
    expect(made).toEqual({ id: expect.stringMatching(/^dsy_/), name: "Launch" });
    expect(overview.data!.created).toMatch(/A new design system "Launch" was made/);
    expect((overview.data!.open as { link: string }).link).toBe(`[Open Launch in the Design System](/workspaces/${launch.id}/design-system/${systemId})`);
    // While sections are empty, the answer names them and says to fill them when the person asked for the whole design system.
    expect(overview.data!.nextStep).toMatch(/fill each section in emptySections too: Colours, Typography/);
    const colours = await tool("write_design_system", {
      section: "colors",
      items: [
        { name: "Paper", light: "#ffffff", dark: "#111111", usage: "The page" },
        { name: "Ink", value: "#14161a", dark_value: "#f7f4ee", on: "Paper" },
      ],
    });
    expect(colours.data!.saved).toEqual(["Paper", "Ink"]);
    // Only what changes is given; the rest stays.
    await tool("write_design_system", { section: "colours", items: [{ name: "paper", usage: "Every page" }] });
    const view = await client.call<DesignSystemView>("GET", base());
    const paper = view.entries.find((entry) => entry.name === "Paper")!;
    expect(paper.data).toMatchObject({ light: "#ffffff", dark: "#111111", usage: "Every page" });
    expect(view.entries.find((entry) => entry.name === "Ink")!.data).toMatchObject({ light: "#14161a", dark: "#f7f4ee", on: "Paper" });
    expect(view.sections.overview.data).toMatchObject({ name: "Launch", personality: ["calm", "exact"] });
    expect(view.sections.overview.changedBy).toBe("alice");
    expect(view.css).toContain("--ds-color-paper: #ffffff;");
    expect(view.css).toMatch(/\[data-theme="dark"\] \{\n {2}--ds-color-paper: #111111;/);
  });

  it("keep the order of the items and each change, when one call saves many", async () => {
    const names = Array.from({ length: 12 }, (_, at) => `Row ${12 - at}`);
    await tool("write_design_system", { section: "spacing", items: names.map((name) => ({ name, value: "4px" })) });
    await tool("write_design_system", { section: "spacing", items: [{ name: "Row 7", value: "9px" }, { name: "Row 7", usage: "Between rows" }] });
    const rows = async () => (await client.call<DesignSystemView>("GET", base())).entries.filter((entry) => entry.section === "spacing");
    expect((await rows()).map((entry) => entry.name)).toEqual(names);
    expect((await rows()).find((entry) => entry.name === "Row 7")!.data).toMatchObject({ value: "9px", usage: "Between rows" });
    await tool("write_design_system", { section: "spacing", remove: names });
    expect(await rows()).toEqual([]);
  });

  it("refuse a value that could break out of its own variable, and say why", async () => {
    const answer = await tool("write_design_system", { section: "colours", items: [{ name: "Bad", light: "red; } body { display: none" }] });
    expect(answer.data!.problems).toEqual([expect.stringMatching(/"Bad": light: A value may not hold/)]);
    const view = await client.call<DesignSystemView>("GET", base());
    expect(view.entries.some((entry) => entry.name === "Bad")).toBe(false);
  });

  it("keep components, animations and mockups, and lay components out on a canvas by name", async () => {
    await tool("write_design_system", {
      section: "components",
      items: [{ name: "Primary button", html: "<button class='b'>Go</button>", css: ".b { background: var(--ds-color-ink); }", description: "The main action" }],
    });
    await tool("write_design_system", { section: "animations", items: [{ name: "Fade in", html: "<div class='f'>Hi</div>", css: "@keyframes f { from { opacity: 0 } }", duration: "200ms" }] });
    const canvas = await tool("write_design_system", {
      section: "mockups",
      items: [{ name: "Start screen", canvas: { width: 800, height: 600, placed: [{ component: "Primary button", x: 20, y: 30, w: 200, h: 80 }] } }],
    });
    expect(canvas.data!.saved).toEqual(["Start screen"]);
    const missing = await tool("write_design_system", { section: "mockups", items: [{ name: "Empty" }] });
    expect(missing.data!.problems).toEqual([expect.stringMatching(/needs its code, as react or html, or components placed on a canvas/)]);
    const read = await tool("read_design_system", { section: "components" });
    expect((read.data!.items as { html: string }[])[0]!.html).toContain("<button");
  });

  it("keep speeds and easings for small movements as CSS variables in Animations, and ask for them until there are some", async () => {
    const before = await tool("write_design_system", { section: "spacing", items: [{ name: "Tiny", value: "2px" }] });
    expect(before.data!.nextStep).toContain('kind "speed"');
    const answer = await tool("write_design_system", {
      section: "animations",
      items: [
        { name: "Fast", kind: "speed", value: "120ms", usage: "Hover and press" },
        { name: "Slow", kind: "speed", duration: "0.4s" },
        { name: "Ease out", kind: "easing", value: "cubic-bezier(0.2, 0, 0, 1)" },
        { name: "Odd", kind: "speed", value: "quick" },
        { name: "Bump", kind: "easing", value: "bounce" },
      ],
    });
    expect(answer.data!.saved).toEqual(["Fast", "Slow", "Ease out"]);
    expect(answer.data!.problems).toEqual([expect.stringMatching(/"Odd": a speed needs value/), expect.stringMatching(/"Bump": an easing needs value/)]);
    expect(answer.data!.nextStep).not.toContain('kind "speed"');
    const read = await tool("read_design_system", {});
    expect(read.data!.css).toContain("--ds-motion-fast: 120ms;");
    expect(read.data!.css).toContain("--ds-motion-slow: 0.4s;");
    expect(read.data!.css).toContain("--ds-ease-out: cubic-bezier(0.2, 0, 0, 1);");
    // An animation's own duration is free text and never becomes a variable.
    expect(read.data!.css).not.toContain("200ms");
    const items = (read.data!.sections as Record<string, { items: Record<string, unknown>[] }>).animations.items;
    expect(items.find((item) => item.name === "Fast")).toMatchObject({ kind: "speed", value: "120ms", variable: "var(--ds-motion-fast)", usage: "Hover and press" });
    expect(items.find((item) => item.name === "Ease out")).toMatchObject({ kind: "easing", variable: "var(--ds-ease-out)" });
    expect(items.find((item) => item.name === "Fade in")).not.toHaveProperty("variable");
    // A speed is a value, not code, so it has no preview in the closed frame.
    const view = await client.call<DesignSystemView>("GET", base());
    const fast = view.entries.find((entry) => entry.name === "Fast")!;
    expect(fast.data).toEqual({ kind: "speed", value: "120ms", usage: "Hover and press" });
    expect((await raw("GET", `${base()}/frame/${fast.id}`)).status).toBe(404);
  });

  it("name each movement in saved code whose time or easing is not a speed or an easing of the design system", async () => {
    const answer = await tool("write_design_system", {
      section: "components",
      items: [
        {
          name: "Moving card",
          html: "<div class='m' style='transition: opacity 0.3s ease-in'>Hi</div><span style=\"animation: spin 1s linear infinite\"></span>",
          css: ".m { transition: transform var(--ds-motion-fast) var(--ds-ease-out), box-shadow 120ms cubic-bezier(0.2,0,0,1); } .n { transition: none; animation-duration: 0s; }",
        },
      ],
    });
    expect(answer.data!.motionOutside).toEqual([
      "Moving card: transition: opacity 0.3s ease-in (outside: 0.3s, ease-in)",
      "Moving card: animation: spin 1s linear infinite (outside: 1s, linear)",
    ]);
    expect(answer.data!.nextStep).toMatch(/^The movements in motionOutside use a time or an easing that is not a speed/);
    const fixed = await tool("write_design_system", { section: "components", items: [{ name: "Moving card", html: "<div class='m'>Hi</div>" }] });
    expect(fixed.data).not.toHaveProperty("motionOutside");
  });

  it("still ask for an animation to show when a design system holds only speeds and easings, and ask for speeds on a read too", async () => {
    const made = await tool("write_design_system", { system: "Motion only", create: true, section: "animations", items: [{ name: "Fast", kind: "speed", value: "100ms" }] });
    expect(made.data!.emptySections).toContain("Animations");
    await tool("write_design_system", { system: "Motion only", section: "components", items: [{ name: "Box", html: "<div>Box</div>" }] });
    const read = await tool("read_design_system", { system: "Motion only" });
    expect(read.data!.nextStep).toContain('kind "easing"');
    const all = await client.call<DesignLibraryView>("GET", library());
    await raw("DELETE", `${library()}/${all.systems.find((each) => each.name === "Motion only")!.id}`);
  });

  it("name the colours, fonts and names in saved code that the design system does not have", async () => {
    const answer = await tool("write_design_system", { section: "components", items: [{ name: "Loose tag", html: "<b class='t'>New</b>", css: ".t { color: var(--ds-color-gone); background: #ff00aa; font-family: Lobster }" }] });
    expect(answer.data!.unknownNames).toEqual(["Loose tag: --ds-color-gone"]);
    expect(answer.data!.outsideDesign).toEqual(["Loose tag: colour #ff00aa, font Lobster"]);
    expect(answer.data!.nextStep).toMatch(/names in unknownNames are not in this design system/);
    const view = await client.call<DesignSystemView>("GET", base());
    const loose = view.entries.find((entry) => entry.name === "Loose tag")!;
    expect(view.checks.names[loose.id]).toEqual(["--ds-color-gone"]);
    const fixed = await tool("write_design_system", { section: "components", items: [{ name: "Loose tag", css: ".t { color: var(--ds-color-ink) }" }] });
    expect(fixed.data).not.toHaveProperty("unknownNames");
    expect(fixed.data).not.toHaveProperty("outsideDesign");
  });

  it("take a size as agents write it, and one that is too small for a frame as the smallest", async () => {
    const saved = await tool("write_design_system", { section: "components", items: [{ name: "Sized", html: "<b>x</b>", width: "320px", height: 24 }, { name: "Wide", html: "<b>x</b>", width: "100%", height: "auto" }] });
    expect(saved.data!.saved).toEqual(["Sized", "Wide"]);
    const { entries } = await client.call<DesignSystemView>("GET", base());
    expect(entries.find((each) => each.name === "Sized")!.data).toMatchObject({ width: 320, height: 40 });
    expect(entries.find((each) => each.name === "Wide")!.data).not.toHaveProperty("width");
    // A long text in place of a number is read once.
    const start = performance.now();
    await tool("write_design_system", { section: "components", items: [{ name: "Wide", html: "<b>x</b>", width: `1${" ".repeat(300_000)}x` }] });
    expect(performance.now() - start).toBeLessThan(10_000);
    await tool("write_design_system", { section: "components", remove: ["Sized", "Wide"] });
  });

  it("take the name of a colour for a stroke as its value, in both looks", async () => {
    await tool("write_design_system", { section: "colours", items: [{ name: "Edge", light: "#dcdccf", dark: "#313c34" }] });
    await tool("write_design_system", { section: "strokes", items: [{ name: "Thin", width: "1px", colour: "Edge", dark: "Edge (dark)" }, { name: "Thick", width: "2px", colour: "var(--ds-color-edge)" }, { name: "Own", width: "1px", colour: "#eee", dark: "rgb(1 2 3)" }] });
    const { entries } = await client.call<DesignSystemView>("GET", base());
    const stroke = (name: string) => entries.find((each) => each.section === "strokes" && each.name === name)!.data;
    expect(stroke("Thin")).toMatchObject({ colour: "#dcdccf", dark: "#313c34" });
    expect(stroke("Thick")).toMatchObject({ colour: "#dcdccf", dark: "#313c34" });
    expect(stroke("Own")).toMatchObject({ colour: "#eee", dark: "rgb(1 2 3)" });
    await tool("write_design_system", { section: "strokes", remove: ["Thin", "Thick", "Own"] });
    await tool("write_design_system", { section: "colours", remove: ["Edge"] });
  });

  it("keep the state of a mockup, and leave approval to people", async () => {
    const proposed = await tool("write_design_system", { section: "mockups", items: [{ name: "Sign in", html: "<h1>Sign in</h1>", state: "proposal" }] });
    expect(proposed.data!.saved).toEqual(["Sign in"]);
    const refused = await tool("write_design_system", { section: "mockups", items: [{ name: "Sign in", state: "approved" }] });
    expect(refused.data!.problems).toEqual([expect.stringMatching(/"Sign in": only a person approves a mockup/)]);
    const find = async () => (await client.call<DesignSystemView>("GET", base())).entries.find((entry) => entry.name === "Sign in")!;
    const mockup = await find();
    expect(mockup.data.state).toBe("proposal");
    await client.call("PUT", `${base()}/entries/${mockup.id}`, { data: { state: "approved" } });
    expect((await find()).data.state).toBe("approved");
    // Words about the screen leave the approval. A change of the screen itself needs a new one.
    await tool("write_design_system", { section: "mockups", items: [{ name: "Sign in", description: "The first screen", html: "<h1>Sign in</h1>" }] });
    expect((await find()).data.state).toBe("approved");
    const changed = await tool("write_design_system", { section: "mockups", items: [{ name: "Sign in", html: "<h1>Welcome</h1>" }] });
    expect((await find()).data.state).toBe("proposal");
    expect(changed.data!.approvalEnded).toEqual(["Sign in"]);
    // A person's own change keeps the state they gave.
    await client.call("PUT", `${base()}/entries/${mockup.id}`, { data: { state: "approved" } });
    await client.call("PUT", `${base()}/entries/${mockup.id}`, { data: { html: "<h1>Hello</h1>" } });
    expect((await find()).data.state).toBe("approved");
    const read = await tool("read_design_system", {});
    const items = (read.data!.sections as Record<string, { items: Record<string, unknown>[] }>).mockups.items;
    expect(items.find((item) => item.name === "Sign in")).toMatchObject({ state: "approved" });
    // An agent that builds the screen says so, and that ends no approval.
    for (const args of [{ section: "mockups" }, { item: "Sign in" }]) expect((await tool("read_design_system", args)).data!.nextStep).toMatch(/write the mockup again with state "built"/);
    const built = await tool("write_design_system", { section: "mockups", items: [{ name: "Sign in", html: "<h1>Hello, you</h1>", state: "built" }] });
    expect(built.data).not.toHaveProperty("approvalEnded");
    expect((await find()).data.state).toBe("built");
    expect((await tool("read_design_system", { item: "Sign in" })).data).not.toHaveProperty("nextStep");
    await tool("write_design_system", { section: "mockups", remove: ["Sign in"] });
  });

  it("list a section of code that is too long for one answer, with the size of each item", async () => {
    const long = `<p>${"x".repeat(30_000)}</p>`;
    await tool("write_design_system", { system: "Long one", create: true, section: "components", items: [{ name: "First", description: "The first", html: long }, { name: "Second", html: long }] });
    const read = await tool("read_design_system", { system: "Long one", section: "components" });
    const items = read.data!.items as Record<string, unknown>[];
    expect(items.map((item) => [item.name, item.description, item.characters])).toEqual([["First", "The first", long.length], ["Second", undefined, long.length]]);
    expect(items[0]).not.toHaveProperty("html");
    expect(read.data!.nextStep).toMatch(/one item at a time with item/);
    const one = await tool("read_design_system", { system: "Long one", item: "First" });
    expect((one.data!.item as { html: string }).html).toBe(long);
    const all = await client.call<DesignLibraryView>("GET", library());
    await raw("DELETE", `${library()}/${all.systems.find((each) => each.name === "Long one")!.id}`);
  });

  it("remove items by name", async () => {
    await tool("write_design_system", { section: "spacing", items: [{ name: "Small", value: "4px" }, { name: "Large", value: "24px" }] });
    const answer = await tool("write_design_system", { section: "spacing", remove: ["Large"] });
    expect(answer.data!.removed).toEqual(["Large"]);
  });
});

describe("the closed frame", () => {
  it("runs a component with the design's values, under a policy that reaches nothing outside", async () => {
    const view = await client.call<DesignSystemView>("GET", base());
    const button = view.entries.find((entry) => entry.name === "Primary button")!;
    const response = await raw("GET", `${base()}/frame/${button.id}?theme=dark`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(FRAME_POLICY);
    expect(FRAME_POLICY).toContain("sandbox allow-scripts");
    expect(FRAME_POLICY).not.toContain("allow-same-origin");
    expect(FRAME_POLICY).toContain("default-src 'none'");
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const html = await response.text();
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain("--ds-color-ink: #14161a;");
    expect(html).toContain("<button class='b'>Go</button>");
  });

  it("tells how wide its content is, and holds an animation still on its card", async () => {
    const view = await client.call<DesignSystemView>("GET", base());
    const button = view.entries.find((entry) => entry.name === "Primary button")!;
    const fade = view.entries.find((entry) => entry.name === "Fade in")!;
    const html = await (await raw("GET", `${base()}/frame/${button.id}`)).text();
    expect(html).toContain('dsFrame:"width"');
    // Content that its own CSS hides on a narrow screen asks for a computer's width.
    expect(html).toContain("innerWidth<1024");
    // Room that the item's CSS gives the body counts, so its foot is not cut.
    expect(html).toContain("document.body.offsetHeight");
    // Content wider than the frame starts at its left edge, so that none of it is out of reach.
    expect(html).toContain("justify-content: safe center");
    expect(html).not.toContain("getAnimations");
    const still = await (await raw("GET", `${base()}/frame/${fade.id}?still=1`)).text();
    expect(still).toContain("getAnimations");
    // The timers stop before the item's own script runs.
    expect(still.indexOf("requestAnimationFrame=")).toBeLessThan(still.indexOf("getAnimations"));
  });

  it("never lets an agent's script end its own tag early", async () => {
    const saved = await client.call<DesignEntry>("POST", `${base()}/entries`, {
      section: "components",
      name: "Tricky",
      data: { html: "<p>x</p>", js: "const a = '</script><script>alert(1)</script>';" },
    });
    const html = await (await raw("GET", `${base()}/frame/${saved.id}`)).text();
    expect(html).not.toContain("</script><script>alert(1)");
  });

  it("shows an asset as a picture where the HTML names it as asset:NAME or var(--ds-asset-NAME)", async () => {
    await client.call("POST", `${base()}/entries`, { section: "assets", name: "Logo", data: { kind: "logo", svg: "<svg xmlns='http://www.w3.org/2000/svg'/>" } });
    const saved = await client.call<DesignEntry>("POST", `${base()}/entries`, {
      section: "components",
      name: "Header",
      data: { html: `<img src="asset:logo" alt="a"><img src='var(--ds-asset-logo)' alt="b"><img src="asset:missing" alt="c"><img src="asset:Logo " alt="d">` },
    });
    const html = await (await raw("GET", `${base()}/frame/${saved.id}`)).text();
    expect(html.match(/src="data:image\/svg\+xml;charset=utf-8,/g)).toHaveLength(2);
    expect(html.match(/src='data:image\/svg\+xml;charset=utf-8,/g)).toHaveLength(1);
    expect(html).toContain('src="asset:missing"');
  });

  it("holds only the pictures that it uses", async () => {
    for (const name of ["Forest", "Harbour"]) await client.call("POST", `${base()}/entries`, { section: "assets", name, data: { kind: "picture", dataUrl: `data:image/png;base64,${name}` } });
    const frame = async (name: string, data: object) => {
      const saved = await client.call<DesignEntry>("POST", `${base()}/entries`, { section: "components", name, data });
      return (await raw("GET", `${base()}/frame/${saved.id}`)).text();
    };
    expect(await frame("Plain", { html: "<p>x</p>" })).not.toContain("--ds-asset-");
    const one = await frame("Card", { html: "<div class=card></div>", css: ".card { background: var(--ds-asset-forest); }" });
    expect(one).toContain('--ds-asset-forest: url("data:image/png;base64,Forest")');
    expect(one).not.toContain("--ds-asset-harbour:");
    const all = await frame("Slides", { html: "<p>x</p>", js: 'for (const each of ["forest", "harbour"]) document.body.style.background = `var(--ds-asset-${each})`;' });
    expect(all).toContain("--ds-asset-forest:");
    expect(all).toContain("--ds-asset-harbour:");
  });

  it("is not served for a colour, which has no code", async () => {
    const view = await client.call<DesignSystemView>("GET", base());
    const paper = view.entries.find((entry) => entry.name === "Paper")!;
    expect((await raw("GET", `${base()}/frame/${paper.id}`)).status).toBe(404);
  });

  it("is the one answer that may sit in a frame: the dashboard's own pages keep their rule", async () => {
    const response = await raw("GET", base());
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});

describe("people in the app", () => {
  it("change the order of a section by dragging", async () => {
    const small = await client.call<DesignEntry>("POST", `${base()}/entries`, { section: "radius", name: "Small", data: { value: "4px" } });
    const large = await client.call<DesignEntry>("POST", `${base()}/entries`, { section: "radius", name: "Large", data: { value: "16px" } });
    const order = await client.call<DesignEntry[]>("PUT", `${base()}/entries/${large.id}/place`, { before: small.id });
    expect(order.map((entry) => entry.name)).toEqual(["Large", "Small"]);
  });

  it("comment on a spot of a preview, and the agent reads the comment, replies and closes it", async () => {
    const view = await client.call<DesignSystemView>("GET", base());
    const button = view.entries.find((entry) => entry.name === "Primary button")!;
    const comment = await client.call<DesignComment>("POST", `${base()}/comments`, { target: button.id, kind: "suggestion", text: "Make it rounder.", x: 0.4, y: 1.7 });
    expect(comment).toMatchObject({ kind: "suggestion", author: "Owner", x: 0.4, y: 1, state: "open" });
    const read = await tool("read_design_system", {});
    expect(read.data!.openComments).toEqual([expect.objectContaining({ id: comment.id, kind: "suggestion", text: "Make it rounder." })]);
    const answer = await tool("comment_on_design_system", { reply_to: comment.id, text: "Done: 12px corners.", close: true });
    expect(answer.data).toMatchObject({ closed: comment.id });
    const after = await client.call<DesignSystemView>("GET", base());
    expect(after.comments.find((each) => each.id === comment.id)).toMatchObject({ state: "done", closedBy: "alice" });
    expect(after.comments.find((each) => each.parentId === comment.id)).toMatchObject({ text: "Done: 12px corners.", byAgent: true });
  });

  it("send a suggestion to the workspace's agent in a new thread, once", async () => {
    const comment = await client.call<DesignComment>("POST", `${base()}/comments`, { target: "section:colours", kind: "suggestion", text: "Add a warning colour." });
    const sent = await client.call<{ threadId: string; agent: string }>("POST", `${base()}/ask`, { commentId: comment.id });
    expect(sent.agent).toBe("alice");
    // The screen opens the thread with these.
    expect(sent).toMatchObject({ agentId: agent.id, threadId: expect.any(String) });
    expect((await client.call<DesignSystemView>("GET", base())).agentId).toBe(agent.id);
    // Since threads (19 December 2026) the request opens a thread named after it, not a card; threadId is the thread's id.
    const thread = await threadOf(sent.threadId);
    expect(thread.title).toBe("Design System: Add a warning colour.");
    expect(thread.first).toContain(comment.id);
    expect((await client.call<DesignSystemView>("GET", base())).comments.find((each) => each.id === comment.id)?.threadId).toBe(sent.threadId);
    const again = await raw("POST", `${base()}/ask`, { commentId: comment.id });
    expect(again.status).toBe(409);
  });

  it("see a new stamp after any change, so the screen knows to read again", async () => {
    const before = (await client.call<{ stamp: number }>("GET", `${library()}/stamp`)).stamp;
    await client.call("PUT", `${base()}/sections/voice`, { data: { density: 2, tone: "Warm", use: ["you"] } });
    const after = (await client.call<{ stamp: number }>("GET", `${library()}/stamp`)).stamp;
    expect(after).toBeGreaterThan(before);
    const view = await client.call<DesignSystemView>("GET", base());
    expect(view.sections.voice.data).toEqual({ density: 2, tone: "Warm", use: ["you"] });
  });

  it("lose a deleted component from every canvas, with its comments", async () => {
    const view = await client.call<DesignSystemView>("GET", base());
    const button = view.entries.find((entry) => entry.name === "Primary button")!;
    await client.call("DELETE", `${base()}/entries/${button.id}`);
    const after = await client.call<DesignSystemView>("GET", base());
    const screen = after.entries.find((entry) => entry.name === "Start screen")!;
    expect((screen.data.canvas as { placed: unknown[] }).placed).toEqual([]);
    expect(after.comments.some((comment) => comment.target === button.id)).toBe(false);
  });
});

describe("the library of design systems", () => {
  let second: DesignSystemSummary;

  it("lists each design system as a card, with its colours and what it holds", async () => {
    const shown = await client.call<DesignLibraryView>("GET", library());
    expect(shown.agent).toBe("alice");
    expect(shown.systems).toHaveLength(1);
    expect(shown.systems[0]).toMatchObject({ id: systemId, name: "Launch", summary: "A tool to plan rocket launches.", colours: ["#ffffff", "#14161a"] });
    expect(shown.systems[0]!.counts.colours).toBe(2);
    expect(shown.systems[0]!.filled).toBeGreaterThanOrEqual(8);
  });

  it("makes a new, empty design system with a name of its own, and refuses a name that is taken", async () => {
    second = await client.call<DesignSystemSummary>("POST", library(), {});
    expect(second).toMatchObject({ name: "Design system", colours: [], filled: 0, counts: {}, createdBy: "Owner" });
    const third = await client.call<DesignSystemSummary>("POST", library(), {});
    expect(third.name).toBe("Design system 2");
    expect((await raw("POST", library(), { name: "launch" })).status).toBe(409);
    const renamed = await client.call<DesignSystemSummary>("PUT", `${library()}/${third.id}`, { name: "Marketing site" });
    expect(renamed.name).toBe("Marketing site");
    const view = await client.call<DesignSystemView>("GET", `${library()}/${third.id}`);
    expect(view.system).toEqual({ id: third.id, name: "Marketing site" });
    expect(view.entries).toEqual([]);
    expect((await client.call<DesignLibraryView>("GET", library())).systems.map((each) => each.name)).toEqual(["Launch", "Design system", "Marketing site"]);
  });

  it("gives each card the first two font families of its text styles, for the Artifacts place", async () => {
    await client.call("POST", `${library()}/${second.id}/entries`, { section: "typography", name: "Heading", data: { family: "'Schibsted Grotesk', sans-serif", size: "32px" } });
    await client.call("POST", `${library()}/${second.id}/entries`, { section: "typography", name: "Title", data: { family: "\"Schibsted Grotesk\"", size: "20px" } });
    await client.call("POST", `${library()}/${second.id}/entries`, { section: "typography", name: "Body", data: { family: "Geist, system-ui", size: "15px" } });
    await client.call("POST", `${library()}/${second.id}/entries`, { section: "typography", name: "Code", data: { family: "monospace", size: "13px" } });
    const shown = await client.call<DesignLibraryView>("GET", library());
    expect(shown.systems.find((each) => each.id === second.id)!.fonts).toEqual(["Schibsted Grotesk", "Geist"]);
    expect(shown.systems.find((each) => each.id === systemId)!.fonts).toEqual(expect.any(Array));
  });

  it("keeps each design system's items, values and previews apart", async () => {
    const red = await client.call<DesignEntry>("POST", `${library()}/${second.id}/entries`, { section: "colours", name: "Paper", data: { light: "#ff0000" } });
    const card = await client.call<DesignEntry>("POST", `${library()}/${second.id}/entries`, { section: "components", name: "Card", data: { html: "<div>card</div>" } });
    expect(red.name).toBe("Paper");
    const html = await (await raw("GET", `${library()}/${second.id}/frame/${card.id}`)).text();
    expect(html).toContain("--ds-color-paper: #ff0000;");
    expect(html).not.toContain("#ffffff");
    // A preview is served only from its own design system.
    expect((await raw("GET", `${base()}/frame/${card.id}`)).status).toBe(404);
    expect((await raw("DELETE", `${base()}/entries/${card.id}`)).status).toBe(404);
    const first = await client.call<DesignSystemView>("GET", base());
    expect(first.entries.find((entry) => entry.name === "Paper")!.data.light).toBe("#ffffff");
  });

  it("makes the Overview's name and the design system's name one and the same", async () => {
    await client.call("PUT", `${library()}/${second.id}/sections/overview`, { data: { name: "Mobile app", summary: "The phone app." } });
    const view = await client.call<DesignSystemView>("GET", `${library()}/${second.id}`);
    expect(view.system.name).toBe("Mobile app");
    expect(view.sections.overview.data).toMatchObject({ name: "Mobile app", summary: "The phone app." });
    await client.call("PUT", `${library()}/${second.id}`, { name: "Phone app" });
    expect((await client.call<DesignSystemView>("GET", `${library()}/${second.id}`)).sections.overview.data.name).toBe("Phone app");
  });

  it("asks an agent to name the design system once there are several, reads the first without a name, and makes one only when asked", async () => {
    const refused = await tool("write_design_system", { section: "spacing", items: [{ name: "Tiny", value: "2px" }] });
    expect(refused.error).toMatch(/several design systems: "Launch" \(dsy_.*\), "Phone app".*Say which one with system/);
    const named = await tool("write_design_system", { system: "phone app", section: "spacing", items: [{ name: "Tiny", value: "2px" }] });
    expect(named.data).toMatchObject({ system: { id: second.id, name: "Phone app" }, saved: ["Tiny"] });
    const unknown = await tool("write_design_system", { system: "Watch app", section: "spacing", items: [{ name: "Tiny", value: "2px" }] });
    expect(unknown.error).toMatch(/no design system "Watch app".*create true/);
    const made = await tool("write_design_system", { system: "Watch app", create: true, section: "colours", items: [{ name: "Ink", light: "#000000" }] });
    expect(made.data).toMatchObject({ system: { name: "Watch app" }, created: expect.stringMatching(/Watch app/), saved: ["Ink"] });
    const read = await tool("read_design_system", {});
    expect(read.data!.system).toMatchObject({ id: systemId, name: "Launch" });
    expect((read.data!.designSystems as { name: string }[]).map((each) => each.name)).toEqual(["Launch", "Phone app", "Marketing site", "Watch app"]);
    const other = await tool("read_design_system", { system: second.id, section: "spacing" });
    expect(other.data!.items).toEqual([expect.objectContaining({ name: "Tiny", value: "2px" })]);
  });

  it("keeps the other Overview fields when an agent gives a name that another design system has", async () => {
    const answer = await tool("write_design_system", { system: "Watch app", section: "overview", fields: { name: "Launch", summary: "The watch face." } });
    expect(answer.data!.saved).toEqual(["Overview fields"]);
    expect(answer.data!.problems).toEqual([expect.stringMatching(/kept its name "Watch app".*already has a design system called "Launch"/)]);
    const read = await tool("read_design_system", { system: "Watch app", section: "overview" });
    expect(read.data!.fields).toMatchObject({ name: "Watch app", summary: "The watch face." });
  });

  it("sends a request about one design system to the agent, naming it", async () => {
    const sent = await client.call<{ threadId: string }>("POST", `${library()}/${second.id}/ask`, { text: "Add a dark look." });
    const thread = await threadOf(sent.threadId);
    expect(thread.title).toBe("Design System: Add a dark look.");
    expect(thread.first).toContain(`system "${second.id}"`);
    expect(thread.first).toContain(`/workspaces/${launch.id}/design-system/${second.id}`);
  });

  it("deletes a design system with everything in it, into the Deleted list, and leaves the others", async () => {
    await client.call("POST", `${library()}/${second.id}/comments`, { target: "section:colours", text: "Too red." });
    await client.call("DELETE", `${library()}/${second.id}`);
    const gone = await raw("GET", `${library()}/${second.id}`);
    expect(gone.status).toBe(404);
    // It went to the Deleted list (plan "Artifacts"), and the words say so.
    expect(await gone.text()).toContain("Deleted list");
    const names = (await client.call<DesignLibraryView>("GET", library())).systems.map((each) => each.name);
    expect(names).toEqual(["Launch", "Marketing site", "Watch app"]);
    expect((await client.call<DesignSystemView>("GET", base())).entries.length).toBeGreaterThan(3);
  });
});

describe("a workspace's design system from before the library", () => {
  it("becomes the first design system of its library, once, with its items and comments", () => {
    const file = path.join(tempHome(), "catervas.db");
    new Store(file).close();
    const db = new Database(file);
    expect(DESIGN_LIBRARY_STEP).toBeGreaterThan(0);
    db.prepare(`INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, ?, ?, ?, ?)`).run("grp_a", "owner", "Alpha", JSON.stringify({ id: "grp_a" }), 1);
    db.prepare(`INSERT INTO design_system_sections (group_id, section, notes, data, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?)`).run("grp_a", "overview", "", JSON.stringify({ name: "Alpha look", summary: "Old." }), 5, "Owner");
    db.prepare(`INSERT INTO design_system_entries (id, group_id, section, name, position, data, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run("dse_1", "grp_a", "colours", "Ink", 1, JSON.stringify({ light: "#000" }), 7, "alice");
    db.prepare(
      `INSERT INTO design_system_comments (id, group_id, target, parent_id, kind, text, x, y, author, by_agent, state, created_at, closed_at, closed_by, card_id) VALUES (?, ?, ?, NULL, 'comment', ?, NULL, NULL, 'Owner', 0, 'open', 3, NULL, NULL, NULL)`,
    ).run("dsc_1", "grp_a", "dse_1", "Darker?");
    db.pragma(`user_version = ${DESIGN_LIBRARY_STEP}`);
    db.close();

    const check = () => {
      const store = new Store(file);
      expect(store.designSystems("grp_a")).toEqual([{ id: "dsy_grp_a", name: "Alpha look", position: 1, created_at: 3, created_by: null }]);
      expect(store.designSystemEntries("grp_a", "dsy_grp_a").map((row) => row.id)).toEqual(["dse_1"]);
      expect(store.designSystemComments("grp_a", "dsy_grp_a").map((row) => row.id)).toEqual(["dsc_1"]);
      expect(store.designSystemSections("grp_a", "dsy_grp_a").map((row) => row.section)).toEqual(["overview"]);
      store.close();
    };
    check();
    // Run again, as a later test that replays the steps does: nothing is copied twice.
    const again = new Database(file);
    again.pragma(`user_version = ${DESIGN_LIBRARY_STEP}`);
    again.close();
    check();
  });
});

describe("the design's values as CSS", () => {
  it("name each value after its item, and give a font file to the frame", () => {
    expect(slugOf("Brand Blue / 500")).toBe("brand-blue-500");
    const at = 0;
    const entry = (section: DesignEntry["section"], name: string, data: Record<string, unknown>): DesignEntry => ({ id: name, section, name, slug: slugOf(name), position: 1, data, changedAt: at, changedBy: null });
    const css = designCss([
      entry("typography", "Body", { family: "'Inter', sans-serif", size: "15px", weight: "400" }),
      entry("strokes", "Hairline", { width: "1px" }),
      entry("animations", "Fast", { kind: "speed", value: "120ms" }),
      entry("animations", "Motion slow", { kind: "speed", value: "400ms" }),
      entry("animations", "Ease out", { kind: "easing", value: "ease-out" }),
      entry("animations", "Standard", { kind: "easing", value: "cubic-bezier(0.2, 0, 0, 1)" }),
      entry("animations", "Fade in", { html: "<p>Hi</p>", duration: "250ms", easing: "ease-in" }),
      entry("assets", "Inter", { kind: "font", family: "'Inter'", dataUrl: "data:font/woff2;base64,AAAA" }),
    ]);
    expect(css).toContain("@font-face { font-family: 'Inter'; src: url(\"data:font/woff2;base64,AAAA\");");
    expect(css).toContain(".ds-text-body { font-family: 'Inter', sans-serif; font-size: 15px; font-weight: 400; }");
    expect(css).toContain("--ds-stroke-hairline: 1px solid currentColor;");
    expect(css).toContain("--ds-motion-fast: 120ms;");
    expect(css).toContain("--ds-motion-slow: 400ms;");
    expect(css).toContain("--ds-ease-out: ease-out;");
    expect(css).toContain("--ds-ease-standard: cubic-bezier(0.2, 0, 0, 1);");
    expect(css).not.toContain("250ms");
  });
});
