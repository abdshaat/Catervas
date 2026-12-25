import fs from "node:fs";
import path from "node:path";
import { agentPaths } from "@catervas/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DesignEntry, DesignSystemView } from "../src/design-system.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * An agent gives the code of an item, or a font or a picture, by naming a file of its project folder (25 December 2026),
 * so that it writes each component one time: in the project.
 */

let home: string;
let client: Client;
let group: GroupView;
let agent: AgentView;
let project: string;
let server: { url: string; headers: { name: string; value: string }[] };
let systemId: string;

async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : (JSON.parse(text.split("\n\n---")[0]!) as Record<string, any>);
}
const write = (section: string, items: Record<string, unknown>[]) => tool("edit_artifact", { artifact: systemId, section, items });
const put = (file: string, content: string | Uint8Array) => {
  fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
  fs.writeFileSync(path.join(project, file), content);
};
const item = async (name: string): Promise<DesignEntry | undefined> =>
  (await client.call<DesignSystemView>("GET", `/api/groups/${group.id}/design-systems/${systemId}`)).entries.find((each) => each.name === name);

const BUTTON = "export function Button({ children }: { children: React.ReactNode }) {\n  return <button className=\"btn\">{children}</button>;\n}\n";

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  group = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: group.id });
  project = agentPaths(agent.id, home).workspace;
  const session = await client.newSession(agent.id);
  const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
  server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(async () => {
  systemId = (await client.call<{ id: string }>("POST", `/api/groups/${group.id}/design-systems`, {})).id;
});

describe("an item from files of the project", () => {
  it("takes its React code and its CSS from them, and says where they are", async () => {
    put("src/ui/button.tsx", BUTTON);
    put("src/ui/button.css", ".btn { color: teal; }");
    const saved = await write("components", [{ name: "Button", files: { react: "src/ui/button.tsx", css: "./src/ui/button.css" }, examples: [{ name: "Main", code: "<Button>Save</Button>" }] }]);
    expect(saved).toMatchObject({ saved: ["Button"] });
    expect(saved.problems ?? []).toEqual([]);
    expect((await item("Button"))!.data).toMatchObject({ react: BUTTON, css: ".btn { color: teal; }", files: { react: "src/ui/button.tsx", css: "src/ui/button.css" }, parts: { exports: ["Button"] } });
    expect((await tool("read_artifact", { artifact: systemId, item: "Button" })).item.files).toEqual({ react: "src/ui/button.tsx", css: "src/ui/button.css" });

    // The same call after a change of the file brings the change.
    put("src/ui/button.css", ".btn { color: red; }");
    await write("components", [{ name: "Button", files: { css: "src/ui/button.css" } }]);
    expect((await item("Button"))!.data).toMatchObject({ react: BUTTON, css: ".btn { color: red; }", files: { react: "src/ui/button.tsx", css: "src/ui/button.css" } });
  });

  it("works with the older tool, and for HTML", async () => {
    put("card.html", "<article>Card</article>");
    await tool("write_design_system", { system: systemId, section: "components", items: [{ name: "Card", files: { html: "card.html" } }] });
    expect((await item("Card"))!.data.html).toBe("<article>Card</article>");
  });

  it("takes the place of a file that stands where its code goes, as agents write it", async () => {
    put("src/ui/button.tsx", BUTTON);
    put("src/ui/button.css", ".btn { color: teal; }");
    put("src/index.css", ":root { --ink: #111; }");
    put("public/logo.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    const saved = await write("components", [{ name: "Button", react: "src/ui/button.tsx", css: " ./src/ui/button.css ", examples: [{ name: "Main", code: "<Button>Save</Button>" }] }]);
    expect(saved).toMatchObject({ saved: ["Button"] });
    expect((await item("Button"))!.data).toMatchObject({ react: BUTTON, css: ".btn { color: teal; }", files: { react: "src/ui/button.tsx", css: "src/ui/button.css" } });
    await write("assets", [{ name: "Logo", kind: "logo", svg: "public/logo.svg" }]);
    expect((await item("Logo"))!.data).toMatchObject({ svg: expect.stringContaining("<svg"), files: { file: "public/logo.svg" } });
    await tool("edit_artifact", { artifact: systemId, section: "overview", fields: { styles: "src/index.css" } });
    const view = await client.call<DesignSystemView>("GET", `/api/groups/${group.id}/design-systems/${systemId}`);
    expect(view.sections.overview.data).toMatchObject({ styles: ":root { --ink: #111; }", files: { styles: "src/index.css" } });
    expect((await write("components", [{ name: "Gone", react: "src/gone.tsx" }])).error).toMatch(/"Gone": There is no file at "src\/gone.tsx"/);
    // Code stays code.
    await write("components", [{ name: "Tag", html: "<b>index.html</b>", css: ".a{}" }]);
    expect((await item("Tag"))!.data).toMatchObject({ html: "<b>index.html</b>", css: ".a{}" });
  });

  it("does not ask for a file that is a component already", async () => {
    put("src/ui/button.tsx", BUTTON);
    put("src/ui/card.tsx", 'import { Button } from "./button";\nimport { words } from "./words";\nexport const Card = () => <Button>{words}</Button>;\n');
    put("src/ui/words.ts", 'export const words = "Save";\n');
    const saved = await write("components", [
      { name: "Button", files: { react: "src/ui/button.tsx" }, examples: [{ name: "Main", code: "<Button>Save</Button>" }] },
      { name: "Card", files: { react: "src/ui/card.tsx" }, examples: [{ name: "Main", code: "<Card />" }] },
    ]);
    expect(saved).toMatchObject({ saved: ["Button", "Card"], filesTaken: ["Card: src/ui/words.ts"] });
  });

  it("names the components beside it that the design system does not have yet", async () => {
    put("shop/Button.tsx", BUTTON);
    put("shop/Card.tsx", "export const Card = () => <p>Card</p>;\n");
    put("shop/Card.test.tsx", "");
    put("shop/words.ts", "");
    const one = await write("components", [{ name: "Button", files: { react: "shop/Button.tsx" }, examples: [{ name: "Main", code: "<Button>Save</Button>" }] }]);
    expect(one.componentsLeft).toEqual(["shop/Card.tsx"]);
    expect(one.nextStep).toMatch(/^The files in componentsLeft/);
    const all = await write("components", [{ name: "Card", files: { react: "shop/Card.tsx" }, examples: [{ name: "Main", code: "<Card />" }] }]);
    expect(all).not.toHaveProperty("componentsLeft");
  });

  it("does not hold the style sheet of the project again", async () => {
    put("src/index.css", ":root { --ink: #111; }");
    put("src/ui/button.tsx", BUTTON);
    await tool("edit_artifact", { artifact: systemId, section: "overview", fields: { files: { styles: "src/index.css" } } });
    await write("components", [{ name: "Button", files: { react: "src/ui/button.tsx", css: "src/index.css" }, examples: [{ name: "Main", code: "<Button>Save</Button>" }] }]);
    const { data } = (await item("Button"))!;
    expect(data).not.toHaveProperty("css");
    expect(data.files).toEqual({ react: "src/ui/button.tsx" });
  });

  it("takes a font, a picture and a drawing", async () => {
    put("fonts/Inter.woff2", Buffer.from("wOF2 made up"));
    put("public/shop.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    put("public/logo.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    const saved = await write("assets", [
      { name: "Inter", family: "Inter", files: { file: "fonts/Inter.woff2" } },
      { name: "Shop", kind: "picture", files: { file: "public/shop.png" } },
      { name: "Logo", kind: "logo", files: { file: "public/logo.svg" } },
    ]);
    expect(saved).toMatchObject({ saved: ["Inter", "Shop", "Logo"] });
    expect((await item("Inter"))!.data).toMatchObject({ kind: "font", dataUrl: `data:font/woff2;base64,${Buffer.from("wOF2 made up").toString("base64")}` });
    expect((await item("Shop"))!.data.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await item("Logo"))!.data).toMatchObject({ kind: "logo", svg: expect.stringContaining("<svg") });
  });

  it("is refused with the item's name for a file that is outside, missing, too long or of another kind", async () => {
    put("notes.txt", "Hello");
    put("long.css", "a".repeat(130_000));
    const refused = async (files: unknown, section = "components") => (await write(section, [{ name: "Thing", files }])).error;
    expect(await refused({ css: "../../secret.css" })).toMatch(/"Thing".*(not inside your project folder|no file)/s);
    expect(await refused({ react: "src/none.tsx" })).toMatch(/"Thing": There is no file at "src\/none.tsx"/);
    expect(await refused({ css: "long.css" })).toMatch(/"Thing".*120,000/);
    expect(await refused({ file: "notes.txt" }, "assets")).toMatch(/"Thing".*picture.*font/);
    expect(await refused({ python: "notes.txt" })).toMatch(/"Thing".*react, html, css, js/);
    expect(await refused("src/ui/button.tsx")).toMatch(/"Thing".*files/);
    expect(await refused({ css: "x.css" }, "colours")).toMatch(/"Thing".*Colours/);
    expect(await item("Thing")).toBeUndefined();
  });

  it("does not follow a link that leads out of the project folder", async () => {
    const outside = path.join(home, "outside.css");
    fs.writeFileSync(outside, "secret");
    fs.mkdirSync(project, { recursive: true });
    fs.symlinkSync(outside, path.join(project, "inside.css"));
    expect((await write("components", [{ name: "Thing", html: "<b>x</b>", files: { css: "inside.css" } }])).error).toMatch(/not inside your project folder/);
  });
});

describe("a file of the project that changed after its item was saved", () => {
  const read = (args: Record<string, unknown> = {}) => tool("read_artifact", { artifact: systemId, ...args });
  const all = async () => {
    put("src/words.ts", 'export const words = { save: "Save" };\n');
    put("src/ui/button.tsx", 'import { words } from "../words";\nexport const Button = () => <button className="btn">{words.save}</button>;\n');
    put("src/ui/button.css", ".btn { color: teal; }");
    put("public/logo.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
    put("public/shop.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    put("src/index.css", ":root { --ink: #111; }");
    const saved = await write("components", [{ name: "Button", files: { react: "src/ui/button.tsx", css: "src/ui/button.css" }, examples: [{ name: "Main", code: "<Button />" }] }, { name: "Note", html: "<p>Note</p>" }]);
    expect(saved.saved).toEqual(["Button", "Note"]);
    await write("assets", [{ name: "Logo", kind: "logo", files: { file: "public/logo.svg" } }, { name: "Shop", kind: "picture", files: { file: "public/shop.png" } }]);
    await tool("edit_artifact", { artifact: systemId, section: "overview", fields: { summary: "A shop.", files: { styles: "src/index.css" } } });
  };

  it("is named once, for the component that it is, and not for each item that imports it", async () => {
    put("deck/Button.tsx", BUTTON);
    put("deck/Card.tsx", 'import { Button } from "./Button";\nexport const Card = () => <Button>Save</Button>;\n');
    await write("components", [
      { name: "Button", files: { react: "deck/Button.tsx" }, examples: [{ name: "Main", code: "<Button>Save</Button>" }] },
      { name: "Card", files: { react: "deck/Card.tsx" }, examples: [{ name: "Main", code: "<Card />" }] },
    ]);
    put("deck/Button.tsx", BUTTON.replace("btn", "button"));
    expect((await read()).changedInProject).toEqual(["Button: deck/Button.tsx"]);
  });

  it("is not named while every file is as it was", async () => {
    await all();
    for (const answer of [await read(), await read({ section: "components" }), await read({ item: "Button" })]) {
      expect(answer.error).toBeUndefined();
      expect(answer).not.toHaveProperty("changedInProject");
    }
  });

  it("is named with its item when an agent reads the design system, also a file that came with the item", async () => {
    await all();
    put("src/words.ts", 'export const words = { save: "Keep" };\n');
    put("src/ui/button.css", ".btn { color: red; }");
    put("public/shop.png", Buffer.from([0x89, 0x50, 0x4e, 0x48]));
    put("src/index.css", ":root { --ink: #222; }");
    fs.rmSync(path.join(project, "public/logo.svg"));
    const answer = await read();
    expect(answer.changedInProject).toEqual(["Overview: src/index.css", "Button: src/ui/button.css, src/words.ts", "Logo: public/logo.svg (no longer there)", "Shop: public/shop.png"]);
    expect(answer.nextStep).toMatch(/changedInProject/);
    // A section and an item speak of their own files alone, and so does the older tool.
    expect((await read({ section: "assets" })).changedInProject).toEqual(["Logo: public/logo.svg (no longer there)", "Shop: public/shop.png"]);
    expect((await read({ item: "Button" })).changedInProject).toEqual(["Button: src/ui/button.css, src/words.ts"]);
    expect(await read({ item: "Note" })).not.toHaveProperty("changedInProject");
    expect((await tool("read_design_system", { system: systemId, section: "overview" })).changedInProject).toEqual(["Overview: src/index.css"]);
  });

  it("is one of five at most on a line", async () => {
    const parts = [1, 2, 3, 4, 5, 6, 7].map((n) => `part${n}`);
    for (const part of parts) put(`src/${part}.ts`, `export const ${part} = 1;\n`);
    put("src/All.tsx", `${parts.map((part) => `import { ${part} } from "./${part}";`).join("\n")}\nexport const All = () => <b>{${parts.join(" + ")}}</b>;\n`);
    await write("components", [{ name: "All", files: { react: "src/All.tsx" }, examples: [{ name: "Main", code: "<All />" }] }]);
    for (const part of parts) put(`src/${part}.ts`, `export const ${part} = 2;\n`);
    expect((await read()).changedInProject).toEqual(["All: src/part1.ts, src/part2.ts, src/part3.ts, src/part4.ts, src/part5.ts and 2 more"]);
  });

  it("is no longer named after the agent gives the files again", async () => {
    await all();
    put("src/words.ts", 'export const words = { save: "Keep" };\n');
    expect((await read()).changedInProject).toEqual(["Button: src/words.ts"]);
    await write("components", [{ name: "Button", files: { react: "src/ui/button.tsx" } }]);
    expect(await read()).not.toHaveProperty("changedInProject");
  });

  it("is not named for an agent whose project has none of the files", async () => {
    await all();
    fs.rmSync(project, { recursive: true });
    fs.mkdirSync(project);
    expect(await read()).not.toHaveProperty("changedInProject");
  });
});
