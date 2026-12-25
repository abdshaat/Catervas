import fs from "node:fs";
import path from "node:path";
import { agentPaths } from "@catervas/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DesignEntry, DesignSystemView } from "../src/design-system.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * An item that an agent gives as a file of its project brings the files that it imports (25 December 2026), so that a
 * component goes into the design system as the project has it, with its hooks, its words and its small helpers.
 */

let home: string;
let client: Client;
let group: GroupView;
let agent: AgentView;
let project: string;
let server: { url: string; headers: { name: string; value: string }[] };
let systemId: string;
let base: string;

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
const write = (section: string, given: Record<string, unknown>) => tool("edit_artifact", { artifact: systemId, section, ...given });
const item = async (name: string): Promise<DesignEntry | undefined> => (await client.call<DesignSystemView>("GET", base)).entries.find((each) => each.name === name);
const frame = async (name: string, query = "") =>
  (await fetch(`${client.daemon.url}${base}/frame/${(await item(name))!.id}${query}`, { headers: { authorization: `Bearer ${client.daemon.token}` } })).text();
const put = (files: Record<string, string | Uint8Array>) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), content);
  }
};
const take = (section: string, name: string, react: string, example?: string) => write(section, { items: [{ name, files: { react }, ...(example && { examples: [{ name: "Main", code: example }] }) }] });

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
  base = `/api/groups/${group.id}/design-systems/${systemId}`;
  fs.rmSync(project, { recursive: true, force: true });
  fs.mkdirSync(project, { recursive: true });
});

describe("the files that an item imports", () => {
  it("come with it: helpers, words, style sheets, pictures and data", async () => {
    put({
      "src/pages/Prices.tsx": `import { useOpen } from "../hooks/useOpen";
import { euro } from "@/lib/format.js";
import words from "./words.json";
import mark from "../mark.svg";
import styles from "./Prices.module.css";
import type { Plan } from "../types";
export default function Prices({ plans = [] }: { plans?: Plan[] }) {
  const [open] = useOpen(true);
  return <main className={styles.page}><img src={mark} alt="" />{open && words.title}{euro(12)}{plans.length}</main>;
}`,
      "src/hooks/useOpen.ts": 'import { useState } from "react";\nexport const useOpen = (first: boolean) => useState<boolean>(first);',
      "src/lib/format.ts": 'import { sign } from "./sign";\nexport function euro(value: number): string { return `${sign} ${value}`; }',
      "src/lib/sign.ts": 'export const sign = "EUR";',
      "src/pages/words.json": '{ "title": "Our prices" }',
      "src/mark.svg": '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>',
      "src/pages/Prices.module.css": ".page { color: teal; }",
      "src/types.ts": "export type Plan = { name: string };",
    });
    const saved = await take("mockups", "Prices", "src/pages/Prices.tsx");
    expect(saved.problems ?? []).toEqual([]);
    expect(saved.filesTaken).toEqual(["Prices: src/hooks/useOpen.ts, src/lib/format.ts, src/pages/words.json, src/mark.svg, src/pages/Prices.module.css, src/lib/sign.ts"]);
    const html = await frame("Prices");
    for (const part of ['"file:src/lib/sign.ts"', '"EUR"', "Our prices", "data:image/svg+xml", ".page { color: teal; }"]) expect(html).toContain(part);
    // The screen and an agent get the names of the files, not their code.
    const data = (await item("Prices"))!.data as { modules: unknown };
    expect(JSON.stringify(data.modules)).not.toContain("EUR");
    expect((await tool("read_artifact", { artifact: systemId, item: "Prices" })).item.modules).toContain("src/lib/sign.ts");
  });

  it("are not taken when the design system has the component, also when it comes later", async () => {
    put({
      "src/ui/index.ts": 'export * from "./Button";\nexport * from "./Badge";',
      "src/ui/Button.tsx": "export type ButtonProps = { children?: React.ReactNode };\nexport const Button = ({ children }: ButtonProps) => <button className=\"file-button\">{children}</button>;",
      "src/ui/Badge.tsx": 'import { Button, ButtonProps } from "./Button";\nexport const Badge = (props: ButtonProps) => <Button {...props} />;',
      "src/Home.tsx": 'import { Button, Badge } from "@/ui";\nexport default () => <Button><Badge>New</Badge></Button>;',
    });
    const first = await take("mockups", "Home", "src/Home.tsx");
    expect(first.problems ?? []).toEqual([]);
    expect(first.filesTaken).toEqual(["Home: src/ui/index.ts, src/ui/Button.tsx, src/ui/Badge.tsx"]);
    expect(await frame("Home")).toContain("file-button");

    await write("components", { items: [{ name: "Button", react: "export const Button = ({ children }: { children?: React.ReactNode }) => <button className=\"system-button\">{children}</button>;", examples: [{ name: "Main", code: "<Button>Save</Button>" }] }] });
    const html = await frame("Home");
    expect(html).toContain("system-button");
    expect(html).not.toContain("file-button");
    // Taken again, it leaves out what the design system has, and says what it is made of.
    const again = await take("mockups", "Home", "src/Home.tsx");
    expect(again.filesTaken).toEqual(["Home: src/ui/index.ts, src/ui/Badge.tsx"]);
    expect((await item("Home"))!.data.parts).toMatchObject({ uses: [(await item("Button"))!.id] });
  });

  it("finds them by the short names of tsconfig.json, and through import()", async () => {
    put({
      "tsconfig.json": '{\n  // where things are\n  "compilerOptions": { "baseUrl": ".", "paths": { "#kit/*": ["packages/kit/src/*"], }, },\n}',
      "packages/kit/src/Late.tsx": "export default () => <i>late words</i>;",
      "packages/kit/src/mode.ts": "export const mode = import.meta.env.MODE ?? process.env.NODE_ENV;",
      "app/Page.tsx": 'import { lazy, Suspense } from "react";\nimport { mode } from "#kit/mode";\nconst Late = lazy(() => import("#kit/Late"));\nexport default () => <Suspense fallback={mode}><Late /></Suspense>;',
    });
    const saved = await take("mockups", "Page", "app/Page.tsx");
    expect(saved.problems ?? []).toEqual([]);
    const html = await frame("Page");
    expect(html).toContain("late words");
    expect(html).not.toContain("import.meta");
  });

  it("say which file is wrong, and stop at a number that nobody can read", async () => {
    put({
      "src/A.tsx": 'import { b } from "./b";\nexport default () => <i>{b}</i>;',
      "src/b.ts": "export const b = {\n  c: 1,,\n};",
      "src/C.tsx": 'import { gone } from "./d";\nexport default () => <i>{gone}</i>;',
      "src/d.ts": "export const here = 1;",
      "src/E.tsx": 'import { e } from "./none";\nexport default () => <i>{e}</i>;',
      "src/F.tsx": `${Array.from({ length: 90 }, (_, at) => `import { n${at} } from "./many/n${at}";`).join("\n")}\nexport default () => <i>{n1}</i>;`,
      ...Object.fromEntries(Array.from({ length: 90 }, (_, at) => [`src/many/n${at}.ts`, `export const n${at} = ${at};`])),
    });
    const wrong = async (file: string) => {
      const answer = await take("mockups", "Wrong", file);
      return (answer.error as string | undefined) ?? (answer.problems as string[])[0];
    };
    expect(await wrong("src/A.tsx")).toMatch(/"Wrong": file src\/b.ts: Line 2: /);
    expect(await wrong("src/C.tsx")).toMatch(/imports gone from ".\/d", but src\/d.ts exports here/);
    expect(await wrong("src/E.tsx")).toMatch(/imports ".\/none"/);
    expect(await wrong("src/F.tsx")).toMatch(/more than 80 files/);
    expect(await item("Wrong")).toBeUndefined();
  });

  it("can name a package that is not there, which only fails where something uses it", async () => {
    put({ "src/A.tsx": 'import { b } from "./b";\nexport default () => <i>{b}</i>;', "src/b.ts": 'import { motion } from "framer-motion";\nexport const b = "words";\nexport const c = motion;' });
    const saved = await take("mockups", "Far", "src/A.tsx");
    expect(saved.problems ?? []).toEqual([]);
    expect(saved.notLoaded).toEqual(["src/b.ts: framer-motion"]);
    expect(await frame("Far")).toContain('{"missing":"framer-motion"}');
    // In the item's own file it is refused, because the item shows it.
    put({ "src/D.tsx": 'import { motion } from "framer-motion";\nexport default () => <motion.i />;' });
    expect((await take("mockups", "Near", "src/D.tsx")).problems[0]).toMatch(/"Near": line 1 imports "framer-motion"/);
  });

  it("never leave the project folder", async () => {
    fs.writeFileSync(path.join(home, "secret.ts"), 'export const secret = "do not read";');
    put({ "src/A.tsx": `import { secret } from "${path.relative(path.join(project, "src"), path.join(home, "secret"))}";\nexport default () => <i>{secret}</i>;` });
    const answer = await take("mockups", "Leak", "src/A.tsx");
    expect(JSON.stringify(answer)).not.toContain("do not read");
    expect(await item("Leak")).toBeUndefined();
  });

  it("stay when a person changes the code by hand", async () => {
    put({ "src/A.tsx": 'import { b } from "./b";\nexport default () => <i>{b}</i>;', "src/b.ts": 'export const b = "first words";' });
    await take("mockups", "Hand", "src/A.tsx");
    await client.call("PUT", `${base}/entries/${(await item("Hand"))!.id}`, { data: { react: 'import { b } from "./b";\nexport default () => <b>{b}</b>;' } });
    expect(await frame("Hand")).toContain("first words");
    expect((await client.call<DesignSystemView>("GET", base)).checks.names).toEqual({});
  });
});
