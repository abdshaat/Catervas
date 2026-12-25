import fs from "node:fs";
import path from "node:path";
import { agentPaths } from "@catervas/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DesignEntry, DesignSystemView } from "../src/design-system.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { checkStyles, classWords, sheetOf, stylesFor } from "../src/design-system-styles.js";
import { Client, tempHome } from "./helpers.js";

/*
 * The code of a real project shows in a design system as it shows in the project (25 December 2026): its style sheet,
 * with Tailwind when it uses it, its lucide icons, and the small packages that components are often written with.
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
const save = async (name: string, react: string, code: string) => write("components", { items: [{ name, react, examples: [{ name: "Main", code }] }] });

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
});

const TAILWIND = '@import "tailwindcss";\n@import "tw-animate-css";\n@plugin "@tailwindcss/typography";\n@theme { --color-brand: #123456; }\n@layer base { body { @apply bg-white; } }';

describe("the project's style sheet", () => {
  it("makes the Tailwind classes that an item uses, with the design system's own values", async () => {
    await write("colours", { items: [{ name: "Ink", light: "#14161a", dark: "#f7f4ee" }] });
    const saved = await write("overview", { fields: { styles: TAILWIND } });
    expect(saved.problems ?? []).toEqual([]);
    // What the preview cannot load is said, so that the agent can give those rules in another way.
    expect(saved.notLoaded).toEqual(["tw-animate-css", "@tailwindcss/typography"]);
    await save("Button", "export const Button = ({ on }: { on?: boolean }) => <button className={`flex bg-brand text-ink dark:underline [&>svg]:size-4 ${on ? 'w-[13px]' : \"p-3\"}`}>Save</button>;", "<Button />");
    await write("components", { items: [{ name: "Card", html: '<div class="rounded-lg">Card</div>' }] });
    const html = await frame("Button", "?theme=dark");
    expect(html).toContain('class="dark"');
    for (const rule of [".flex {", ".bg-brand {", "#123456", ".text-ink {", "var(--ds-color-ink)", "w-\\[13px\\]", ".p-3 {", "\\[\\&\\>svg\\]\\:size-4", "dark\\:underline"]) expect(html).toContain(rule);
    // Only the classes that the item uses.
    expect(html).not.toContain(".rounded-lg {");
    expect(await frame("Card")).toContain(".rounded-lg {");
    // On a canvas, the background of the project's page does not hide what is under the item.
    expect(await frame("Card", "?bare=1")).toContain("background: transparent !important");
  });

  it("is read in one go, however strange it is, because all of Catervas waits meanwhile", () => {
    const many = 100_000;
    const texts = [
      `@import ${" ".repeat(many)}{`,
      `@import ${"a".repeat(many)}{`,
      `${"@import ".repeat(many / 8)}}`,
      `${"@import ".repeat(many / 8)}{${"a".repeat(many)}`,
      "/* ".repeat(many / 3),
    ];
    const start = performance.now();
    for (const text of texts) sheetOf(text);
    classWords(`(${"-".repeat(many)}`);
    // Each of them took from seconds to hours before 25 December 2026.
    expect(performance.now() - start).toBeLessThan(500);
    expect(sheetOf('/* a */@import url("x.css") screen;.a{}@source not inline("b");@plugin "p" { c: d }@import "tailwindcss/theme";@import {{}').css).toBe('.a{}@import "tailwindcss/theme";@import {{}');
    expect(sheetOf('@import url("x.css") screen;@plugin "p" { c: d }').notLoaded).toEqual(["x.css", "p"]);
  });

  it("cannot make very many rules with one line, in the style sheet or in the CSS of an item", async () => {
    const many = '@source inline("{{a,b},{1..300000000}}");';
    await expect(checkStyles({ styles: `@import "tailwindcss";\n${many}` }, [])).rejects.toThrow(/@source/);
    await expect(stylesFor('@import "tailwindcss";', [], "", `.a{@apply flex} ${many}`)).rejects.toThrow(/@source/);
    // The words in a comment are no rule.
    await expect(stylesFor('@import "tailwindcss";', [], "", ".a{@apply flex} /* @source */")).resolves.toContain("display: flex");
  });

  it("goes into every preview as it is when it has no Tailwind", async () => {
    await write("overview", { fields: { styles: '@import url("https://fonts.example.com/a.css");\n.btn { color: teal; }' } });
    await save("Button", 'export const Button = () => <button className="btn flex">Save</button>;', "<Button />");
    const html = await frame("Button");
    expect(html).toContain(".btn { color: teal; }");
    expect(html).not.toContain("fonts.example.com");
    expect(html).not.toContain(".flex {");
    // An item's own rules come after it, so they win.
    await write("components", { items: [{ name: "Button", css: ".btn { color: red; }" }] });
    const again = await frame("Button");
    expect(again.indexOf("color: red")).toBeGreaterThan(again.indexOf("color: teal"));
  });

  it("reads a Tailwind 3 style sheet too", async () => {
    await write("overview", { fields: { styles: "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n@layer components { .card { @apply p-4; } }" } });
    await save("Card", 'export const Card = () => <div className="card flex">Card</div>;', "<Card />");
    const html = await frame("Card");
    expect(html).toContain(".flex {");
    expect(html).toContain(".card {");
    expect(html).not.toContain("@tailwind");
  });

  it("lets the CSS of an item use Tailwind too", async () => {
    await write("overview", { fields: { styles: TAILWIND } });
    await write("components", { items: [{ name: "Tag", html: '<i class="tag">New</i>', css: '@reference "../index.css";\n.tag { @apply bg-brand; }' }] });
    const html = await frame("Tag");
    expect(html).toMatch(/\.tag \{\s*background-color: var\(--color-brand\)/);
    expect(html).not.toContain("@apply");
    expect(html).not.toContain("@reference");
  });

  it("comes from a file of the project, and is not in the short answer", async () => {
    fs.mkdirSync(path.join(project, "src"), { recursive: true });
    fs.writeFileSync(path.join(project, "src/index.css"), TAILWIND);
    const saved = await write("overview", { fields: { summary: "A shop", files: { styles: "src/index.css" } } });
    expect(saved.problems ?? []).toEqual([]);
    const view = await client.call<DesignSystemView>("GET", base);
    expect(view.sections.overview.data).toMatchObject({ summary: "A shop", styles: TAILWIND, files: { styles: "src/index.css" } });
    const short = await tool("read_artifact", { artifact: systemId });
    expect(short.sections.overview.fields.styles).toBe(`${TAILWIND.length} characters. Read section overview for them.`);
    expect((await tool("read_artifact", { artifact: systemId, section: "overview" })).fields.styles).toBe(TAILWIND);
    expect((await write("overview", { fields: { files: { styles: "src/none.css" } } })).error).toMatch(/There is no file at "src\/none.css"/);
  });

  it("is asked for when an item uses Tailwind classes that nothing gives rules to", async () => {
    const react = 'export const Card = () => <div className="flex items-center rounded-lg p-4 text-sm btn">Card</div>;';
    const saved = await save("Card", react, "<Card />");
    expect(saved.classesWithoutRules).toEqual(["Card: flex, items-center, p-4, rounded-lg, text-sm"]);
    expect(saved.nextStep).toContain('@import "tailwindcss"');
    await write("overview", { fields: { styles: TAILWIND } });
    expect((await save("Card", react, "<Card />")).classesWithoutRules).toBeUndefined();
  });

  it("is refused when Tailwind cannot read it, for an agent and for a person", async () => {
    const wrong = '@import "tailwindcss";\n.btn { @apply nothing-like-this; }';
    expect((await write("overview", { fields: { styles: wrong } })).error).toMatch(/style sheet.*nothing-like-this/i);
    await expect(client.call("PUT", `${base}/sections/overview`, { data: { styles: wrong } })).rejects.toThrow(/nothing-like-this/);
    expect((await client.call<DesignSystemView>("GET", base)).sections.overview.data.styles).toBeUndefined();
  });
});

describe("the packages of a component", () => {
  it("shows lucide icons, only those it uses", async () => {
    const saved = await save("Cart", 'import { ShoppingCart, Check as Tick, type LucideIcon } from "lucide-react";\nexport const Cart = ({ icon: Icon = ShoppingCart }: { icon?: LucideIcon }) => <button><Icon size={16} /><Tick /></button>;', "<Cart />");
    expect(saved.problems ?? []).toEqual([]);
    const html = await frame("Cart");
    expect(html).toContain('"name":"shopping-cart"');
    expect(html).toContain('"name":"check"');
    expect(html).not.toContain('"name":"trash');
  });

  it("names the icons that are like one that is not there", async () => {
    const saved = await save("Cart", 'import { ShopingCart } from "lucide-react";\nexport const Cart = () => <ShopingCart />;', "<Cart />");
    expect(saved.problems[0]).toMatch(/lucide-react has no icon ShopingCart.*ShoppingCart/);
    const all = await save("Cart", 'import * as Icons from "lucide-react";\nexport const Cart = () => <Icons.Check />;', "<Cart />");
    expect(all.problems[0]).toMatch(/one by one/);
  });

  it("runs a button as shadcn writes it, and the links and pictures of Next.js", async () => {
    const saved = await save(
      "Button",
      `import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
const buttonVariants = cva("inline-flex", { variants: { variant: { main: "bg-brand", plain: "border" } }, defaultVariants: { variant: "main" } });
function Button({ className, variant, asChild = false, ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, className }))} {...props} />;
}
export { Button, buttonVariants };`,
      "<Button>Save</Button>",
    );
    expect(saved.problems ?? []).toEqual([]);
    expect(await frame("Button")).toContain('"library":"class-variance-authority"');
    const link = await save("Nav", 'import Link from "next/link";\nimport Image from "next/image";\nexport const Nav = () => <Link href="/"><Image src="asset:Logo" alt="" width={20} height={20} />Home</Link>;', "<Nav />");
    expect(link.problems ?? []).toEqual([]);
    const other = await save("Move", 'import { motion } from "framer-motion";\nexport const Move = () => <motion.div />;', "<Move />");
    expect(other.problems[0]).toMatch(/imports "framer-motion".*lucide-react.*class-variance-authority/s);
    // A name that a package has but the frame does not give is said, and does not fail in the preview.
    const wrong = await save("Nav", 'import { useLinkStatus } from "next/link";\nexport const Nav = () => <i>{String(useLinkStatus())}</i>;', "<Nav />");
    expect(wrong.problems[0]).toMatch(/useLinkStatus.*next\/link/);
  });
});
