import { describe, expect, it } from "vitest";
import { ContextCenter } from "../src/context/context-center.js";
import { findNames, guideCodeNames } from "../src/context/codemap/guide-names.js";
import { codeGraph, type GraphFile } from "../src/context/codemap/map.js";
import { PLACE_LIMITS, placeLines, placesFor } from "../src/context/codemap/places.js";
import { startOf } from "../src/relevance.js";
import { Store } from "../src/store.js";
import { WorkspaceItems } from "../src/items.js";

/*
 * What the first message of a conversation takes from the code map (30 December 2026): the files whose names fit the
 * request, each with a test and files that use it, and the names of a guide that left the code.
 */

const GRAPH: GraphFile[] = [
  ["src/invoice/printer.ts", ["InvoicePrinter", "printInvoice"], [3]],
  ["src/till.ts", ["Till", "openDrawer"], [0, 3]],
  ["test/printer.test.ts", ["prints"], [0]],
  ["src/utils.ts", ["round"], []],
  ["test/other/utils.test.ts", ["helpers"], []],
  ["src/openapi/spec/schema.ts", ["Schema"], []],
  ["docs/invoice.ts", ["invoice"], []],
];

describe("the files that fit a request", () => {
  it("are found by the words of their paths and names, with a test and the files that use them", () => {
    const places = placesFor(GRAPH, "The invoice printer cuts the last line");
    expect(places[0]).toMatchObject({ path: "src/invoice/printer.ts", tests: ["test/printer.test.ts"], users: ["src/till.ts"] });
    expect(places.map((place) => place.path)).not.toContain("docs/invoice.ts");
    expect(placeLines([{ repository: "catervas/shop", graph: GRAPH }], "The invoice printer cuts the last line").get("catervas/shop")![0]).toBe(
      "- `src/invoice/printer.ts`: test `test/printer.test.ts`; used by `src/till.ts`",
    );
  });

  it("start with a file whose name of code the request writes out", () => {
    expect(placesFor(GRAPH, "`openDrawer` runs two times")[0]!.path).toBe("src/till.ts");
  });

  it("are none when no name fits, or when there is no request", () => {
    expect(placesFor(GRAPH, "Hello there")).toEqual([]);
    expect(placesFor(GRAPH, "")).toEqual([]);
    expect(placesFor([], "invoice")).toEqual([]);
  });

  it("follow the start of the request, not the words on how to work", () => {
    const asked = "The invoice printer cuts the last line of a page.\n\nDo not change the schema of the openapi spec. Run `pnpm test --filter utils`.";
    expect(placesFor(GRAPH, asked)[0]!.path).toBe("src/invoice/printer.ts");
    expect(startOf(asked).start).toBe("The invoice printer cuts the last line of a page.");
    expect(startOf(asked).rest).not.toContain("pnpm test");
    // A greeting is not what the work is about.
    expect(startOf("Hi!\n\nThe invoice printer cuts the last line.\n\nThank you.").start).toContain("invoice printer");
  });

  it("give a test that uses the file before one that only has its name, and stay within the limits", () => {
    const graph: GraphFile[] = [["a/utils.ts", ["roundPrice"], []], ["b/utils.ts", ["roundWeight"], []], ["test/utils.test.ts", ["x"], [1]]];
    const tests = Object.fromEntries(placesFor(graph, "roundPrice and roundWeight are wrong").map((place) => [place.path, place.tests]));
    expect(tests).toEqual({ "a/utils.ts": [], "b/utils.ts": ["test/utils.test.ts"] });
    const many: GraphFile[] = Array.from({ length: 300 }, (_, at) => [`src/${"deep/".repeat(12)}invoice${at}.ts`, ["Invoice"], []]);
    const lines = placeLines([{ repository: "catervas/shop", graph: many.concat(GRAPH) }], "Invoice invoice printer").get("catervas/shop")!;
    expect(lines.length).toBeLessThanOrEqual(PLACE_LIMITS.files);
    expect(lines.join("\n").length).toBeLessThanOrEqual(PLACE_LIMITS.characters);
  });
});

describe("the names of code in a guide", () => {
  const guide = "Use when: x.\n\nChange `src/till.ts:12`, `Till.open()` and `src/old/`. Run `pnpm test --all`. Set `12` or `ab`. The option `oldOption` helps, `src/gone.ts` too.";
  const files = [
    { path: "src/till.ts", size: 10, text: "class Till { open() {} }" },
    { path: "README.md", size: 1, text: "x" },
  ];

  it("are its paths and names between backticks, without commands", () => {
    expect(guideCodeNames(guide)).toEqual(["src/till.ts", "Till.open", "src/old/", "oldOption", "src/gone.ts"]);
  });

  it("are gone when an earlier build found them and this one does not, or when a path leads to nothing", async () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_shop", ownerId: "local", name: "Shop", connectors: [], skills: [], github: null } as never);
    const center = new ContextCenter(store.context);
    const page = new WorkspaceItems(store).createPage("grp_shop", "Till", null, guide).id;
    const names = guideCodeNames(guide);
    const build = async (text: string) => {
      const read = await findNames([{ ...files[0]!, text }, files[1]!] as Parameters<typeof findNames>[0], new Set(names));
      center.saveGuideNames("grp_shop", "catervas/shop", [{ id: page, names, ...read }]);
    };
    await build("class Till { open() {} } const oldOption = 1;");
    expect(center.goneNames("grp_shop").get(page)).toEqual(["src/old/", "src/gone.ts"]);
    expect([...center.guidesNaming("grp_shop", [{ repository: "catervas/shop", path: "src/till.ts" }])]).toEqual([[page, 2]]);
    expect(center.guidesNaming("grp_shop", [{ repository: "catervas/other", path: "src/till.ts" }]).size).toBe(0);
    await build("class Till { open() {} }");
    expect(center.goneNames("grp_shop").get(page)).toContain("oldOption");
    await build("class Till { open() {} } const oldOption = 1;");
    expect(center.goneNames("grp_shop").get(page)).not.toContain("oldOption");
  });
});

describe("the graph that a build keeps", () => {
  it("is given back for its repository, moves with it, and names each file one time", () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_shop", ownerId: "local", name: "Shop", connectors: [], skills: [], github: null } as never);
    const center = new ContextCenter(store.context);
    expect(center.hasCode("grp_shop", "catervas/shop")).toBe(false);
    expect(center.codeGraphs("grp_shop")).toEqual([]);
    center.saveCode("grp_shop", "catervas/shop", "abc", GRAPH);
    expect(center.codeGraphs("grp_shop")).toEqual([{ repository: "catervas/shop", graph: GRAPH }]);
    // A new build at the same commit replaces what was read before.
    center.saveCode("grp_shop", "catervas/shop", "abc", GRAPH.slice(0, 1));
    expect(center.codeGraphs("grp_shop")[0]!.graph).toHaveLength(1);
    expect(codeGraph([], new Map() as never)).toEqual([]);
  });
});
