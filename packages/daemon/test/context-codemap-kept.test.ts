import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextCenter } from "../src/context/context-center.js";
import { CodemapBuilder, CodemapCheck, type CodeParser, type RepoFile } from "../src/context/codemap/index.js";
import { KeptParses, MOST_KEPT_BYTES } from "../src/context/codemap/kept.js";
import { treeSitterParser } from "../src/context/codemap/tree-sitter.js";
import { startDaemon, type GroupView } from "../src/index.js";
import { Store } from "../src/store.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// After a merge, the code map parses only the files whose text changed. What the parser read in the others is kept on
// the disk between builds. The map must always equal the map of a full parse. These tests count the parsed files.

const SHOP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true }),
  "packages/api/package.json": JSON.stringify({ name: "@shop/api", main: "src/index.ts" }),
  "packages/api/src/index.ts": 'import { price } from "@shop/core";\nexport function serve(): number { return price(1); }\nexport class Server {}\n',
  "packages/api/src/orders.ts": 'import { serve } from "./index.js";\nexport const orders = () => serve();\n',
  "packages/core/package.json": JSON.stringify({ name: "@shop/core", main: "src/index.ts" }),
  "packages/core/src/index.ts": "export function price(n: number): number { return n; }\n",
  "tools/report.py": "import os\n\ndef build():\n    return 1\n",
  "tools/same.py": "def twice():\n    return 2\n",
  "tools/same_again.py": "def twice():\n    return 2\n",
};
/** The code files of SHOP with a text of their own. */
const SOURCES = 5;
const GROUP = "grp_shop";
const REPOSITORY = "me/Shop";

let home: string;
let folder: string;
let stores: Store[];
let code: Record<string, string>;
let tip: number;
let connected: string[] | null;
/** The paths that were parsed since `parsed` was last emptied. */
let parsed: string[];

beforeEach(() => {
  home = tempHome();
  folder = path.join(home, "codemap");
  stores = [];
  code = { ...SHOP };
  tip = 1;
  connected = [REPOSITORY];
  parsed = [];
});

afterEach(() => {
  for (const store of stores) store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const source = {
  commitOf: async () => tip.toString(16).padStart(40, "0"),
  files: async (): Promise<RepoFile[]> => Object.entries(code).map(([file, text]) => ({ path: file, size: Buffer.byteLength(text), text })),
};

/** The real parser, which writes down each file it parses. */
async function counting(change: Partial<CodeParser> = {}): Promise<CodeParser> {
  const real = await treeSitterParser();
  return {
    version: real.version,
    grammarOf: (file) => real.grammarOf(file),
    parse: (file, text) => {
      parsed.push(file);
      return real.parse(file, text);
    },
    close: () => real.close?.(),
    ...change,
  };
}

/** A Catervas that just started, on a database of its own. `kept` null makes one that keeps nothing. */
function start(options: { kept?: string | null; parser?: () => Promise<CodeParser> } = {}) {
  const store = new Store(path.join(home, `${stores.length}.db`));
  stores.push(store);
  for (const id of [GROUP, "grp_two"]) store.saveGroup({ id, ownerId: "local", name: id, connectors: [], skills: [], github: null } as never);
  const context = new ContextCenter(store.context);
  const kept = options.kept === undefined ? folder : options.kept;
  const builder = new CodemapBuilder({
    context,
    connection: () => ({ accountId: "acc", repositories: connected }),
    source: () => source,
    parser: options.parser ?? (() => counting()),
    ...(kept !== null && { kept }),
  });
  const map = () =>
    context
      .list(GROUP)
      .files.map((file) => context.read(GROUP, file.id))
      .map((file) => [file.kind, file.name, file.text, file.describesCommit, file.old])
      .sort();
  return { context, builder, map };
}

/** The map that a full parse of the present code makes. It is not counted. */
async function fullMap() {
  const before = parsed;
  const full = start({ kept: null });
  await full.builder.build(GROUP, REPOSITORY);
  parsed = before;
  return full.map();
}

/** Every file in the kept folder. */
const keptFiles = () => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [path.join(entry.parentPath, entry.name)] : [])) : []);

describe("a build of the code map after a merge", () => {
  it("parses only the files whose text changed, also after a restart, and makes the map of a full parse", async () => {
    await start().builder.build(GROUP, REPOSITORY);
    // Two files with one text are parsed one time.
    expect(parsed).toHaveLength(SOURCES);

    parsed = [];
    tip = 2;
    code["packages/core/src/index.ts"] += "export function tax(n: number): number { return n; }\n";
    delete code["packages/api/src/orders.ts"];
    // The same text under another name is not parsed again.
    code["packages/api/src/requests.ts"] = SHOP["packages/api/src/orders.ts"]!;
    const again = start();
    await again.builder.build(GROUP, REPOSITORY);
    expect(parsed).toEqual(["packages/core/src/index.ts"]);
    const map = again.map();
    expect(JSON.stringify(map)).toContain("tax");
    expect(JSON.stringify(map)).not.toContain("orders.ts");
    expect(map).toEqual(await fullMap());
  });

  it("makes the map of a full parse after the history was rewritten to other files, and back", async () => {
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    tip = 9;
    code = { "main.go": "package main\n\nfunc Serve() {}\n", "lib/tool.py": SHOP["tools/report.py"]! };
    await catervas.builder.build(GROUP, REPOSITORY);
    const other = start();
    await other.builder.build(GROUP, REPOSITORY);
    expect(other.map()).toEqual(await fullMap());

    tip = 1;
    code = { ...SHOP };
    const back = start();
    await back.builder.build(GROUP, REPOSITORY);
    expect(back.map()).toEqual(await fullMap());
  });

  it("reads one text with the grammar of each file's own ending", async () => {
    // A cast between angle brackets is TypeScript, and in a .tsx file it starts an element.
    const text = "const a = <any>b;\nexport function after() {}\n";
    code = { "src/a.ts": text, "src/b.tsx": text };
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    expect(parsed).toEqual(["src/a.ts", "src/b.tsx"]);
    expect(catervas.map()).toEqual(await fullMap());
  });

  it("holds only what the last build used, so that it does not grow with each merge", async () => {
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    const size = () => keptFiles().reduce((sum, file) => sum + fs.statSync(file).size, 0);
    const first = size();
    expect(first).toBeGreaterThan(0);
    for (tip = 2; tip < 12; tip++) {
      code["tools/report.py"] = `import os\n\ndef build${tip}():\n    return 1\n`;
      await catervas.builder.build(GROUP, REPOSITORY);
    }
    expect(keptFiles()).toHaveLength(1);
    expect(size()).toBeLessThan(first + 20);
  });

  it("parses a file again that the parser gave up on, because the reason can be a slow moment", async () => {
    const slow = () => counting({ parse: async (file) => (parsed.push(file), null) });
    await start({ parser: slow }).builder.build(GROUP, REPOSITORY);
    parsed = [];
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    expect(parsed).toHaveLength(SOURCES);
    expect(catervas.map()).toEqual(await fullMap());
  });

  it("parses every file again when the parser changed, and also when an older version comes back", async () => {
    await start().builder.build(GROUP, REPOSITORY);
    for (const version of ["other", undefined]) {
      parsed = [];
      const catervas = start(version === undefined ? {} : { parser: () => counting({ version }) });
      await catervas.builder.build(GROUP, REPOSITORY);
      expect(parsed).toHaveLength(SOURCES);
      expect(catervas.map()).toEqual(await fullMap());
    }
  });

  it("keeps nothing for a parser that does not say its version", async () => {
    const nameless = () => counting({ version: undefined });
    await start({ parser: nameless }).builder.build(GROUP, REPOSITORY);
    expect(keptFiles()).toEqual([]);
    parsed = [];
    await start({ parser: nameless }).builder.build(GROUP, REPOSITORY);
    expect(parsed).toHaveLength(SOURCES + 1);
  });

  it("parses every file again when the kept file is cut off, changed or not readable", async () => {
    await start().builder.build(GROUP, REPOSITORY);
    const file = keptFiles()[0]!;
    const whole = fs.readFileSync(file);
    const text = whole.toString();
    const broken: Record<string, Buffer | string> = {
      empty: "",
      "cut off": whole.subarray(0, whole.length - 10),
      "cut in the first line": whole.subarray(0, 5),
      zeros: Buffer.alloc(whole.length),
      "one name changed": text.replace("serve", "swerve"),
      "not a kept file": "[]",
    };
    expect(text).toContain("serve");
    for (const [how, bytes] of Object.entries(broken)) {
      fs.writeFileSync(file, bytes);
      parsed = [];
      const catervas = start();
      await catervas.builder.build(GROUP, REPOSITORY);
      expect([how, parsed.length]).toEqual([how, SOURCES]);
      expect(catervas.map()).toEqual(await fullMap());
      // The next build has a good file again.
      parsed = [];
      await start().builder.build(GROUP, REPOSITORY);
      expect([how, parsed.length]).toEqual([how, 0]);
    }
    fs.rmSync(file);
    fs.mkdirSync(file);
    parsed = [];
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    expect(parsed).toHaveLength(SOURCES);
    expect(catervas.map()).toEqual(await fullMap());
  });

  it("still makes the map when nothing can be kept", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.writeFileSync(folder, "a file where the folder must be");
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    expect(catervas.map()).toEqual(await fullMap());
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("could not be kept"));
    warned.mockRestore();
  });

  it("keeps the last good file when a build stops in the middle", async () => {
    await start().builder.build(GROUP, REPOSITORY);
    tip = 2;
    code["tools/report.py"] += "\ndef more():\n    pass\n";
    const stops = () =>
      counting({
        parse: async () => {
          throw new Error("Catervas stopped");
        },
      });
    await expect(start({ parser: stops }).builder.build(GROUP, REPOSITORY)).rejects.toThrow("Catervas stopped");
    parsed = [];
    const catervas = start();
    await catervas.builder.build(GROUP, REPOSITORY);
    expect(parsed).toEqual(["tools/report.py"]);
    expect(catervas.map()).toEqual(await fullMap());
  });

  it("makes the right maps when two builds go on at once", async () => {
    connected = [REPOSITORY, "me/Other"];
    const catervas = start();
    const twin = start();
    await Promise.all([catervas.builder.build(GROUP, REPOSITORY), catervas.builder.build(GROUP, "me/Other"), catervas.builder.build("grp_two", REPOSITORY), twin.builder.build(GROUP, REPOSITORY)]);
    // Each workspace keeps its own, because nothing crosses between workspaces.
    expect(keptFiles()).toHaveLength(3);
    parsed = [];
    const again = start();
    await again.builder.build(GROUP, REPOSITORY);
    expect(parsed).toEqual([]);
    connected = [REPOSITORY];
    const alone = start();
    await alone.builder.build(GROUP, REPOSITORY);
    expect(alone.map()).toEqual(await fullMap());
  });
});

describe("what is kept for the code map", () => {
  it("has a limit, over which nothing is kept", async () => {
    const kept = new KeptParses(folder);
    const save = async (bytes: number) => {
      const long = kept.parser({ version: "1", grammarOf: () => "go", parse: async () => ({ names: [], imports: ["x".repeat(bytes)] }) }, GROUP, REPOSITORY);
      await long.parser.parse("main.go", `package main // ${bytes}`);
      long.save();
    };
    await save(1000);
    expect(keptFiles()).toHaveLength(1);
    await save(MOST_KEPT_BYTES);
    expect(keptFiles()).toEqual([]);
  });

  it("is in the folder codemap of an installed Catervas, and leaves with the workspace", async () => {
    const github = new FakeGitHub();
    await github.start();
    const client = new Client(
      await startDaemon({ home, port: 0, github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin } }),
    );
    try {
      const attempt = await client.call<{ id: string; userCode: string }>("POST", "/api/github/sign-in");
      github.confirm(attempt.userCode, "me");
      let accountId: string | undefined;
      for (let tries = 0; tries < 100 && !accountId; tries++) {
        accountId = (await client.call<{ account?: { id: string } }>("GET", `/api/github/sign-in/${attempt.id}`)).account?.id;
        await sleep(20);
      }
      github.setRepositories("me", [{ fullName: REPOSITORY, private: true }]);
      github.setCode(REPOSITORY, "main", "1".repeat(40), SHOP);
      const space = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
      await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: accountId });
      await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: [REPOSITORY] });
      await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: REPOSITORY });
      expect(keptFiles()).toHaveLength(1);
      await client.daemon.manager.codemapCheck.sweep();
      expect(keptFiles()).toHaveLength(1);
      await client.call("DELETE", `/api/groups/${space.id}`);
      await client.daemon.manager.codemapCheck.sweep();
      expect(keptFiles()).toEqual([]);
    } finally {
      await client.daemon.close();
      await github.stop();
    }
  });

  it("goes away with its workspace, with its repository, and after a stop in the middle of a write", async () => {
    connected = [REPOSITORY, "me/Other"];
    const { builder, context } = start();
    let workspaces = [GROUP, "grp_two"];
    const check = new CodemapCheck({ context, builder, workspaces: () => workspaces, source: () => ({ ...source, tree: async () => null }) });
    await builder.build(GROUP, REPOSITORY);
    await builder.build(GROUP, "me/Other");
    await builder.build("grp_two", REPOSITORY);
    await check.sweep();
    expect(keptFiles()).toHaveLength(3);

    fs.writeFileSync(`${keptFiles()[0]!}.77.tmp`, "half");
    await check.sweep();
    expect(keptFiles()).toHaveLength(3);
    connected = [REPOSITORY];
    await check.sweep();
    expect(keptFiles()).toHaveLength(2);
    workspaces = [GROUP];
    await check.sweep();
    expect(keptFiles()).toHaveLength(1);
    parsed = [];
    await builder.build(GROUP, REPOSITORY);
    expect(parsed).toEqual([]);
    connected = null;
    await check.sweep();
    expect(keptFiles()).toEqual([]);
  });
});
