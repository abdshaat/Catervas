import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DesignEntry, DesignSystemView } from "../src/design-system.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let launch: GroupView;
let agent: AgentView;
let server: { url: string; headers: { name: string; value: string }[] };
let base: string;

const BUTTON = {
  name: "Button",
  react: `
    import { useState } from "react";
    import styles from "./Button.module.css";
    export type ButtonProps = { kind?: "main" | "plain"; children: React.ReactNode };
    export function Button({ kind = "main", children }: ButtonProps) {
      const [count, setCount] = useState(0);
      return <button className={styles[kind]} onClick={() => setCount(count + 1)}>{children}</button>;
    }`,
  css: ".main { color: var(--ds-color-ink); }",
  examples: [
    { name: "Main", code: "<Button>Save</Button>" },
    { name: "Plain", code: '<Button kind="plain">Cancel</Button>' },
  ],
};

async function write(section: string, items: unknown[]): Promise<Record<string, any>> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_design_system", arguments: { section, items } } }),
  });
  return JSON.parse(((await response.json()).result.content[0].text as string).split("\n\n---")[0]!) as Record<string, any>;
}
const view = () => client.call<DesignSystemView>("GET", base);
const item = async (name: string): Promise<DesignEntry> => (await view()).entries.find((entry) => entry.name === name)!;
const frame = async (name: string, query = "") =>
  (await fetch(`${client.daemon.url}${base}/frame/${(await item(name)).id}${query}`, { headers: { authorization: `Bearer ${client.daemon.token}` } })).text();

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  launch = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: launch.id });
  const session = await client.newSession(agent.id);
  const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
  server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const made = await write("colours", [{ name: "Ink", light: "#14161a" }]);
  base = `/api/groups/${launch.id}/design-systems/${made.system.id}`;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a design system in React", () => {
  it("keeps a component as the project writes it, and reads its props from its type", async () => {
    const answer = await write("components", [BUTTON]);
    expect(answer.problems ?? []).toEqual([]);
    const button = await item("Button");
    expect(button.data.react).toBe(BUTTON.react);
    expect(button.data.examples).toEqual(BUTTON.examples);
    expect(button.data.parts).toMatchObject({ exports: ["Button"], props: [{ name: "kind", default: '"main"' }, { name: "children", required: true }] });
  });

  it("draws each example with its name, or one of them, with the library written into the frame", async () => {
    const all = await frame("Button");
    expect(all).toContain("dsReact.run(");
    expect(all).toContain('"named":true');
    expect(all).toContain('"name":"Main"');
    expect(all).toContain(".main { color: var(--ds-color-ink); }");
    // The frame still loads nothing, and TypeScript's own words are gone.
    expect(all).not.toMatch(/<script[^>]+src=/);
    expect(all).not.toContain("ButtonProps");
    const one = await frame("Button", "?example=Plain");
    expect(one).toContain('"named":false');
    expect(one).not.toContain('"name":"Main"');
    // On a canvas an example stands where it is put, with no room around it.
    expect(one).toContain("padding: 24px");
    expect(await frame("Button", "?example=Plain&bare=1")).not.toContain("padding: 24px");
  });

  it("builds a mockup from the components, wherever the project keeps them", async () => {
    const answer = await write("mockups", [
      { name: "Checkout", react: 'import { Button, type ButtonProps } from "@/components/ui/button";\nexport default function Checkout() { return <main><Button>Pay</Button></main>; }' },
      { name: "Cart", react: 'import { Button } from "../ui";\nexport default () => <Button>Buy</Button>;' },
    ]);
    expect(answer.problems ?? []).toEqual([]);
    const button = await item("Button");
    expect((await item("Checkout")).data.parts).toMatchObject({ uses: [button.id] });
    for (const name of ["Checkout", "Cart"]) {
      const html = await frame(name);
      expect(html).toContain(JSON.stringify(button.id));
      expect(html).toContain(".main { color: var(--ds-color-ink); }");
    }
    // A change to the component shows in the mockups at once.
    await write("components", [{ name: "Button", css: ".main { color: red; }" }]);
    expect(await frame("Checkout")).toContain(".main { color: red; }");
  });

  it("says what is wrong while its writer looks at it", async () => {
    const problems = async (section: string, given: Record<string, unknown>) => ((await write(section, [given])).problems as string[])[0];
    expect(await problems("components", { name: "Card", react: "export const Card = () => <div><b>hi</div>;", examples: [{ name: "Main", code: "<Card />" }] })).toBe('"Card": Line 1: </div> closes <b> of line 1. Close <b> first.');
    expect(await problems("components", { name: "Card", react: "export const Card = () => <div />;" })).toContain("needs examples");
    expect(await problems("components", { name: "Card", react: "export const Card = () => <div />;", examples: [{ name: "Main", code: "<Tag />" }] })).toContain('example "Main": <Tag> is not exported');
    expect(await problems("mockups", { name: "Home", react: 'import { Star } from "lucide-react";\nexport default () => <Star />;' })).toMatch(/line 1 imports "lucide-react".*Button.*write an icon as SVG/);
    expect(await problems("mockups", { name: "Home", react: 'import { Switch } from "./Button";\nexport default () => <Switch />;' })).toContain('imports Switch from "./Button", but "Button" exports Button.');
    expect(await problems("mockups", { name: "Home", react: "const a = 1;" })).toContain("exports no component");
    expect(await item("Home")).toBeUndefined();
  });

  it("tells when a component that others use is gone, in the list and in the frame", async () => {
    const button = await item("Button");
    await client.call("DELETE", `${base}/entries/${button.id}`);
    const checkout = await item("Checkout");
    expect((await view()).checks.names[checkout.id]).toEqual(['import "@/components/ui/button"']);
    expect(await frame("Checkout")).toContain("which this design system does not have");
    await write("components", [BUTTON]);
    expect((await view()).checks.names[checkout.id]).toBeUndefined();
  });

  it("changes from React to HTML and back, and names the examples of HTML too", async () => {
    await write("components", [{ name: "Tag", html: "<i>one</i>", examples: [{ name: "New <1>", code: "<i>new</i>" }, { name: "Old", code: "<i>old</i>" }] }]);
    const html = await frame("Tag");
    expect(html).toContain("<i>new</i><figcaption>New &lt;1></figcaption>");
    expect(html).not.toContain("dsReact");
    expect(await frame("Tag", "?example=Old")).not.toContain("<i>new</i>");
    await write("components", [{ name: "Tag", react: "export const Tag = () => <i>tag</i>;", examples: [{ name: "Main", code: "<Tag />" }] }]);
    expect((await item("Tag")).data.html).toBeUndefined();
    await write("components", [{ name: "Tag", html: "<i>one</i>", examples: null }]);
    expect((await item("Tag")).data).toMatchObject({ html: "<i>one</i>" });
    expect((await item("Tag")).data.react).toBeUndefined();
  });
});
