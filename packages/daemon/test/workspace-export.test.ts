import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { daemonPaths } from "@catervas/core";
import { type GroupView } from "../src/index.js";
import { S3Bucket, signingKey } from "../src/s3.js";
import { Vault } from "../src/vault.js";
import { buildExport, fileSafe, threadsText, unlockExport, type ExportManifest, type ExportSource } from "../src/workspace-export.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * A workspace's export into storage that speaks S3. A small stand-in for the storage keeps what it is sent, so that
 * the tests can open every file the export wrote: check that it holds the workspace, and that it holds no key.
 */

/** A stand-in for S3: objects by key, the four calls the export makes, and a switch to refuse every call. */
class FakeS3 {
  readonly objects = new Map<string, Buffer>();
  refuse = false;
  readonly signed: string[] = [];
  private server = http.createServer((request, response) => void this.answer(request, response));
  origin = "";

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async answer(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const auth = request.headers.authorization ?? "";
    this.signed.push(auth);
    if (this.refuse || !/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(auth)) {
      response.writeHead(403, { "content-type": "application/xml" }).end("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>");
      return;
    }
    const url = new URL(request.url!, this.origin);
    const [, bucket, ...rest] = url.pathname.split("/");
    if (bucket !== "exports") {
      response.writeHead(404).end("<Error><Code>NoSuchBucket</Code></Error>");
      return;
    }
    const key = rest.map(decodeURIComponent).join("/");
    if (request.method === "PUT") {
      this.objects.set(key, Buffer.concat(chunks));
      response.writeHead(200).end();
    } else if (request.method === "DELETE") {
      this.objects.delete(key);
      response.writeHead(204).end();
    } else if (request.method === "GET" && key === "") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const found = [...this.objects].filter(([each]) => each.startsWith(prefix));
      const items = found.map(([each, body]) => `<Contents><Key>${each.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</Key><Size>${body.length}</Size></Contents>`).join("");
      response.writeHead(200, { "content-type": "application/xml" }).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`);
    } else if (request.method === "GET") {
      const body = this.objects.get(key);
      if (body) response.writeHead(200).end(body);
      else response.writeHead(404).end();
    } else response.writeHead(405).end();
  }

  /** The folders of exports under a prefix, and one export's files by their paths inside its folder. */
  folders(): string[] {
    return [...new Set([...this.objects.keys()].map((key) => key.split("/").slice(0, 3).join("/")))].sort();
  }

  filesOf(folder: string): Map<string, Uint8Array> {
    return new Map([...this.objects].filter(([key]) => key.startsWith(`${folder}/`)).map(([key, body]) => [key.slice(folder.length + 1), new Uint8Array(body)]));
  }
}

let home: string;
let client: Client;
let s3: FakeS3;
let group: GroupView;

/** A picture of one point, as a design system keeps it. */
const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const settings = (more: Record<string, unknown> = {}) => ({
  endpoint: s3.origin,
  region: "auto",
  bucket: "exports",
  prefix: "catervas",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "THE-STORAGE-SECRET-ACCESS-KEY",
  ...more,
});
const run = () => client.call<{ folder: string; files: number }>("POST", `/api/groups/${group.id}/export/run`);

beforeAll(async () => {
  s3 = new FakeS3();
  await s3.start();
  home = tempHome();
  client = await boot(home, undefined, { exportCheckMs: 3_600_000, threadContinueMs: 600_000 });
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Catervas Solutions" });
  // Content of every kind.
  const page = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" });
  const read = await client.call<{ revision: number }>("GET", `/api/items/${page.id}`);
  await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "# Plan\n\nOpen the shop in March.", blocks: null }, revision: read.revision });
  await client.call("POST", `/api/groups/${group.id}/whiteboards`, {
    name: "Checkout flow",
    content: { nodes: [{ id: "cart", type: "service", label: "Cart" }, { id: "db", type: "database", label: "Orders" }], edges: [{ id: "save", from: "cart", to: "db", label: "Save order" }] },
  });
  client.daemon.manager.items.createSheet(group.id, "Prices", {
    columns: [{ id: "item", name: "Item", type: "text" }, { id: "cost", name: "Cost", type: "number" }],
    rows: [{ id: "one", cells: { item: "Cardboard box", cost: 4 } }],
  }, null);
  const design = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/design-systems`, { name: "Shop look" });
  const entry = (section: string, name: string, data: Record<string, unknown>) => client.call("POST", `/api/groups/${group.id}/design-systems/${design.id}/entries`, { section, name, data });
  await entry("colours", "Brand blue", { light: "#1144aa", usage: "For the main button" });
  await entry("components", "Buy button", { html: "<button>Buy</button>", css: "button { color: red; }" });
  await entry("assets", "Logo", { kind: "logo", svg: "<svg xmlns='http://www.w3.org/2000/svg'><title>Shop logo</title></svg>" });
  await entry("assets", "Dot", { kind: "picture", dataUrl: DOT });
  // A thread with two requests, one settled with its result.
  const agent = await client.createAgent({ name: "packer", groupId: group.id });
  const session = await client.newSession(agent.id);
  const tool = (name: string, args: unknown) => client.ask(agent.id, session.id, `workspace-tool ${name} ${JSON.stringify(args)}`);
  await client.ask(agent.id, session.id, "Order the boxes");
  await tool("add_request", { words: "Order the boxes" });
  const counted = /req_[a-z0-9]+/.exec(await tool("add_request", { words: "Count the old ones" }))![0];
  await tool("settle_request", { request: counted, review: "unchanged", result: "Ask two suppliers." });
  // A file the agent gave the person (give_file); before threads a person attached it to a card.
  await client.daemon.manager.files.give(group.id, "quote.txt", new TextEncoder().encode("Quote: 120 boxes."), agent.name);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await s3.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the workspace export", () => {
  it("signs its calls to the storage as AWS Signature Version 4 says", () => {
    // The example key of AWS's own documentation for deriving a signing key.
    expect(signingKey("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20120215", "us-east-1", "iam").toString("hex")).toBe(
      "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d",
    );
  });

  it("keeps the storage's secret key out of what the dashboard reads", async () => {
    const view = await client.call<{ settings: Record<string, unknown> }>("PUT", `/api/groups/${group.id}/export`, settings());
    expect(view.settings).toMatchObject({ bucket: "exports", secretSaved: true, locked: false, keep: 30, frequency: "daily", time: "02:00" });
    expect(JSON.stringify(view)).not.toContain("THE-STORAGE-SECRET-ACCESS-KEY");
  });

  it("writes every kind of content in forms people open, checks that it all arrived, and holds no key", async () => {
    const made = await run();
    const files = s3.filesOf(made.folder);
    const names = [...files.keys()].sort();
    expect(names).toEqual(
      expect.arrayContaining(["README.txt", "threads.md", "catervas.json", "manifest.json", "people.csv", "pages/Plan.md", "pages/history.json", "files/quote.txt"]),
    );
    const textOf = (name: string) => Buffer.from(files.get(name)!).toString("utf8");
    expect(textOf("pages/Plan.md")).toContain("Open the shop in March.");
    expect(textOf("threads.md")).toContain("## Order the boxes");
    expect(textOf("threads.md")).toContain("- **Order the boxes**: open");
    expect(textOf("threads.md")).toContain("- **Count the old ones**: settled\n  > Ask two suppliers.");
    expect(textOf("files/quote.txt")).toBe("Quote: 120 boxes.");
    const machine = JSON.parse(textOf("catervas.json")) as Record<string, unknown>;
    expect(textOf("whiteboards/Checkout flow.svg")).toContain("Save order");
    expect(machine.whiteboards).toMatchObject([{ name: "Checkout flow", content: { edges: [{ from: "cart", to: "db" }] } }]);
    // A sheet is an Excel file, and a design system a folder with its words, values, code and pictures (29 December 2026).
    expect(textOf("sheets/Prices.xlsx").slice(0, 2)).toBe("PK");
    expect(textOf("sheets/Prices.xlsx")).toContain("Cardboard box");
    expect(machine.sheets).toMatchObject([{ name: "Prices", content: { rows: [{ cells: { item: "Cardboard box", cost: 4 } }] } }]);
    expect(textOf("design-systems/Shop look/README.md")).toContain("For the main button");
    expect(textOf("design-systems/Shop look/styles.css")).toContain("--ds-color-brand-blue: #1144aa;");
    expect(textOf("design-systems/Shop look/components/Buy button.html")).toBe("<button>Buy</button>");
    expect(textOf("design-systems/Shop look/components/Buy button.css")).toBe("button { color: red; }");
    expect(textOf("design-systems/Shop look/assets/Logo.svg")).toContain("Shop logo");
    expect(Buffer.from(files.get("design-systems/Shop look/assets/Dot.png")!).toString("base64")).toBe(DOT.split(",")[1]);
    expect(machine.designSystems).toMatchObject([{ name: "Shop look", entries: expect.arrayContaining([expect.objectContaining({ name: "Buy button" })]) }]);
    expect(textOf("README.txt")).toContain("sheets/");
    expect(textOf("README.txt")).toContain("design-systems/");
    expect(machine.threads).toEqual([expect.objectContaining({ title: "Order the boxes", settled: false })]);
    // The manifest lists every other file with its size.
    const manifest = JSON.parse(textOf("manifest.json")) as ExportManifest;
    expect(manifest.files.map((file) => file.path).sort()).toEqual(names.filter((name) => name !== "manifest.json"));

    // No secret Catervas keeps is in any file: not the storage's key, not any value of the vault, not the vault's own key.
    const secrets = ["THE-STORAGE-SECRET-ACCESS-KEY"];
    const paths = daemonPaths(home);
    for (const file of [paths.vault, `${paths.vault}.key`, path.join(home, "vault.key")]) {
      if (fs.existsSync(file)) secrets.push(fs.readFileSync(file).toString("base64").slice(0, 40));
    }
    for (const [name, bytes] of files) {
      const body = Buffer.from(bytes);
      for (const secret of secrets) expect(body.includes(Buffer.from(secret)), `${secret.slice(0, 12)}… in ${name}`).toBe(false);
    }
    expect((await client.call<{ lastSuccessAt: number | null; failures: number }>("GET", `/api/groups/${group.id}/export`)).failures).toBe(0);
  });

  it("locks an export with a passphrase it does not keep, which opens it again", async () => {
    await client.call("PUT", `/api/groups/${group.id}/export`, settings({ secretAccessKey: undefined, passphrase: "correct horse battery staple" }));
    const made = await run();
    // The name of the workspace can be the name of a client, so the storage does not see it.
    expect(made.folder).toContain(`/${group.id}/`);
    expect(made.folder).not.toContain(`-${group.id}`);
    const files = s3.filesOf(made.folder);
    const manifest = JSON.parse(Buffer.from(files.get("manifest.json")!).toString("utf8")) as ExportManifest;
    expect(manifest.lock?.kind).toBe("x25519-aes256gcm");
    expect([...files.keys()].some((name) => name.endsWith(".md"))).toBe(false);
    for (const bytes of files.values()) expect(Buffer.from(bytes).includes(Buffer.from("Open the shop in March."))).toBe(false);
    files.delete("manifest.json");
    const opened = unlockExport(files, manifest, "correct horse battery staple");
    expect(Buffer.from(opened.get("pages/Plan.md")!).toString("utf8")).toContain("Open the shop in March.");
    expect(() => unlockExport(files, manifest, "wrong horse battery staple")).toThrow(/does not open/);
    // The command-line tool opens it too, from a folder copied out of the storage.
    const copied = path.join(home, "copied-export");
    for (const [name, bytes] of [...files, ["manifest.json", new TextEncoder().encode(JSON.stringify(manifest))] as const]) {
      fs.mkdirSync(path.dirname(path.join(copied, name)), { recursive: true });
      fs.writeFileSync(path.join(copied, name), bytes);
    }
    const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "dist", "main.js");
    const ran = spawnSync(process.execPath, [cli, "unlock-export", copied], { env: { ...process.env, CATERVAS_HOME: home, CATERVAS_EXPORT_PASSPHRASE: "correct horse battery staple" }, encoding: "utf8" });
    expect(ran.stdout).toContain("Opened");
    expect(fs.readFileSync(path.join(`${copied}-opened`, "pages", "Plan.md"), "utf8")).toContain("Open the shop in March.");
    // The passphrase is kept nowhere Catervas can read it.
    const db = fs.readFileSync(daemonPaths(home).db);
    expect(db.includes(Buffer.from("correct horse battery staple"))).toBe(false);
    await client.call("PUT", `/api/groups/${group.id}/export`, settings({ secretAccessKey: undefined, passphrase: null }));
  });

  it("keeps only the newest exports, as many as it is told to", async () => {
    await client.call("PUT", `/api/groups/${group.id}/export`, settings({ secretAccessKey: undefined, keep: 2 }));
    await run();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const last = await run();
    const folders = s3.folders();
    expect(folders).toHaveLength(2);
    expect(folders.at(-1)).toBe(last.folder);
  });

  it("counts the failures in a row, tells the person on Waiting on you after three, and takes the notice away once an export works", async () => {
    const notices = async () => (await client.call<{ notices: { id: string; title: string; text: string; action: string | null }[] }>("GET", `/api/groups/${group.id}/notices`)).notices;
    s3.refuse = true;
    for (let i = 0; i < 2; i++) await expect(run()).rejects.toMatchObject({ status: 502 });
    expect(await notices()).toEqual([]);
    await expect(run()).rejects.toMatchObject({ status: 502, message: expect.stringContaining("refused the access keys") });
    const failed = await client.call<{ failures: number; lastError: string }>("GET", `/api/groups/${group.id}/export`);
    expect(failed.failures).toBe(3);
    expect(failed.lastError).toContain("refused the access keys");
    expect(await notices()).toMatchObject([{ id: "export-failed", title: "The workspace's export failed three times in a row", action: "settings:export" }]);
    expect((await notices())[0]?.text).toContain("refused the access keys");
    s3.refuse = false;
    await run();
    expect((await client.call<{ failures: number }>("GET", `/api/groups/${group.id}/export`)).failures).toBe(0);
    expect(await notices()).toEqual([]);
  });

  it("lets the person dismiss a notice", async () => {
    s3.refuse = true;
    for (let i = 0; i < 3; i++) await expect(run()).rejects.toMatchObject({ status: 502 });
    await client.call("POST", `/api/groups/${group.id}/notices/export-failed/dismiss`);
    expect((await client.call<{ notices: unknown[] }>("GET", `/api/groups/${group.id}/notices`)).notices).toEqual([]);
    await expect(client.call("POST", `/api/groups/${group.id}/notices/export-failed/dismiss`)).rejects.toThrow(/no longer there/);
    s3.refuse = false;
    await run();
  });

  it("is refused without a secret key, and with a passphrase that is too short", async () => {
    const other = await client.call<GroupView>("POST", "/api/groups", { name: "Other" });
    await expect(client.call("PUT", `/api/groups/${other.id}/export`, settings({ secretAccessKey: undefined }))).rejects.toMatchObject({ status: 400 });
    await expect(client.call("PUT", `/api/groups/${other.id}/export`, settings({ passphrase: "short" }))).rejects.toMatchObject({ status: 400 });
  });
});

it("forgets the storage key of a deleted workspace", async () => {
  const kept = () => {
    const { vault, vaultKey } = daemonPaths(home);
    return new Vault(vault, vaultKey);
  };
  const gone = await client.call<GroupView>("POST", "/api/groups", { name: "Gone" });
  await client.call("PUT", `/api/groups/${gone.id}/export`, settings());
  await client.call("PUT", `/api/groups/${group.id}/export`, settings());
  expect(kept().names(`export:${gone.id}:`)).toHaveLength(1);
  await client.call("DELETE", `/api/groups/${gone.id}`);
  expect(kept().names("export:")).toEqual([`export:${group.id}:secret`]);
});

it("forgets at its next start a storage key that an earlier version left, and no other", async () => {
  const place = tempHome();
  const { vault, vaultKey } = daemonPaths(place);
  try {
    const first = await boot(place);
    const stays = await first.call<GroupView>("POST", "/api/groups", { name: "Stays" });
    await first.daemon.close();
    const kept = new Vault(vault, vaultKey);
    kept.set(`export:${stays.id}:secret`, "used");
    kept.set("export:grp_left:secret", "left");
    await (await boot(place)).daemon.close();
    expect(new Vault(vault, vaultKey).names("export:")).toEqual([`export:${stays.id}:secret`]);
  } finally {
    fs.rmSync(place, { recursive: true, force: true });
  }
});

it("gives a page no name that leads to another folder", async () => {
  expect(fileSafe("..", "Page")).toBe("__");
  expect(fileSafe(" . . ", "Page")).toBe("___");
  expect(fileSafe("Plan ..", "Page")).toBe("Plan ..");
  const page = { id: "pg", content: "", emoji: null, updatedAt: 0, versions: [] };
  const source = { workspace: { id: "grp", name: "Shop" }, pages: [{ ...page, path: "../../evil", name: "evil" }], threads: [], jobs: [], files: [], people: [] } as unknown as ExportSource;
  const { files } = await buildExport(source, new Date(0));
  for (const name of files.keys()) expect(name.split("/")).not.toContain("..");
});

it("gives the client's copy the sheets and the design systems too, without those in the Deleted list", async () => {
  const gone = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/sheets`, { name: "Old prices" });
  await client.call("DELETE", `/api/items/${gone.id}`);
  const { body } = await client.daemon.manager.workspaces.exports.forClient(group.id);
  const zip = Buffer.from(await new Response(body).arrayBuffer()).toString("latin1");
  expect(zip).toContain("sheets/Prices.xlsx");
  expect(zip).toContain("design-systems/Shop look/assets/Logo.svg");
  expect(zip).not.toContain("Old prices");
});

it("leaves the workspace's note out of a thread's title, also when the title was cut in the middle of its mark", () => {
  const requests = [{ words: "Look", state: "settled", code: false, result: null, pullRequests: [] }] as unknown as Parameters<typeof threadsText>[0][number]["requests"];
  const thread = { agentName: "packer", createdAt: 0, settled: false, requests };
  const written = threadsText([
    { ...thread, title: "Which artifacts are here? <catervas-workspace> What is…" },
    { ...thread, title: "Which sheets are here? <catervas-wor…" },
    { ...thread, title: "Is 3 < 4…" },
    { ...thread, title: "<catervas-workspace> What is…" },
  ]);
  expect(written.split("\n").filter((line) => line.startsWith("## "))).toEqual(["## Which artifacts are here?", "## Which sheets are here?", "## Is 3 < 4…", "## New thread"]);
});

it("lists only the threads that have a request, and says how many others there are", () => {
  const thread = { agentName: "packer", createdAt: 0, settled: false, requests: [] };
  const requests = [{ words: "Write the menu", state: "settled", code: false, result: "Done.", pullRequests: [] }] as unknown as Parameters<typeof threadsText>[0][number]["requests"];
  const written = threadsText([{ ...thread, title: "hello" }, { ...thread, title: "The menu", requests }, { ...thread, title: null }]);
  expect(written.split("\n").filter((line) => line.startsWith("## "))).toEqual(["## The menu"]);
  expect(written).not.toContain("No requests");
  expect(written).toContain("2 more threads hold no request.");
  expect(threadsText([{ ...thread, title: "hello" }])).toContain("1 thread holds no request.");
  expect(threadsText([])).toContain("No threads.");
});

it("sends an export without encryption only to a storage in the same home or office", () => {
  const at = (endpoint: string) => () => new S3Bucket({ endpoint, region: "eu", bucket: "b", accessKeyId: "a", secretAccessKey: "s" } as never);
  for (const near of ["https://s3.example.com", "http://127.0.0.1:9000", "http://192.168.1.20:9000", "http://nas.local", "http://localhost:9000"]) expect(at(near)).not.toThrow();
  for (const far of ["http://s3.example.com", "http://8.8.8.8", "http://[2001:db8::1]", "http://10.example.com", "ftp://127.0.0.1", "http://"]) expect(at(far)).toThrow("https://");
});
