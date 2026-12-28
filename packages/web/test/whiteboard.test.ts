import { expect, it } from "vitest";
import { artifactsDashboard } from "../src/pagesDashboardLogic";
import { itemHits, matchesQuery } from "../src/itemSearch";
import { cannotMoveInto } from "../src/pageTree";
import { itemLabel } from "../src/workspaceItems";
import { changeWhiteboard, whiteboardRoutes } from "@catervas/core";
import { enclosed, translateBoard, duplicateParts, changesBetween, zoomAt, partNames, duringMove } from "../src/whiteboardActions";
import { phoneConnections } from "../src/phonePlaces";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { libraryGroups, Part } from "../src/WhiteboardParts";

it("finds a pinned whiteboard and prevents a move into its child", () => {
  const board = { id: "w", name: "Uploads", kind: "whiteboard" as const, createdAt: 1, updatedAt: 1, updatedBy: null };
  const items = [board, { ...board, kind: "page" as const, id: "p", parentId: "w", name: "Plan" }];
  const view = artifactsDashboard(items, { pins: [{ kind: "item", id: "w" }], kind: "whiteboard", query: "", agentNames: new Map() });
  expect(view.pinned.map((x) => x.page.id)).toEqual(["w"]);
  expect(view.counts.whiteboard).toBe(1);
  expect(itemLabel(board)).toBe("Whiteboard");
  expect(cannotMoveInto(items, "w").has("p")).toBe(true);
  expect(itemHits("Catervas", items).some((hit) => matchesQuery(hit, "whiteboard uploads"))).toBe(true);
});

it("moves a frame, enclosed pen lines and only the bends between members", () => {
  const b = changeWhiteboard({
    nodes: [
      { id: "zone", type: "frame", x: 0, y: 0 },
      { id: "a", x: 20, y: 40 },
      { id: "b", x: 310, y: 40 },
      { id: "out", x: 570, y: 20 },
    ],
    edges: [{ id: "e", from: "a", to: "b", bend: { x: 222, y: 80 } }],
    strokes: [
      {
        id: "s",
        points: [
          { x: 4, y: 2 },
          { x: 9, y: 3 },
        ],
      },
    ],
  });
  const ids = enclosed(b, ["zone"]);
  expect(ids.sort()).toEqual(["a", "b", "s", "zone"]);
  const next = translateBoard(b, ids, { x: 40, y: 60 });
  expect(next.edges[0]?.bend).toEqual({ x: 262, y: 140 });
  expect(next.nodes[3]!.x).toBe(570);
  expect(next.strokes[0]?.points[1]).toEqual({ x: 49, y: 63 });
  const copy = duplicateParts(next, ids);
  expect(copy.nodes).toHaveLength(7);
  expect(copy.edges[1]?.from).toBe(copy.nodes[5]?.id);
  expect(changeWhiteboard(changesBetween(copy, b), copy)).toEqual(b);
});
it("keeps the pointer on the same part during zoom", () => {
  expect(zoomAt({ x: 20, y: 10, k: 1 }, { x: 80, y: 60 }, 2)).toEqual({ x: -40, y: -40, k: 2 });
});

it("restores the keyboard and paint order when undo brings a middle part back", () => {
  const original = changeWhiteboard({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
    edges: [
      { id: "b1", from: "b", to: "a" },
      { id: "a1", from: "a", to: "c" },
    ],
  });
  const deleted = changeWhiteboard({ removeIds: ["b"] }, original);
  expect(changeWhiteboard(changesBetween(deleted, original), deleted)).toEqual(original);
});

it("distinguishes two stores by region, then by number inside the same region", () => {
  const board = changeWhiteboard({
    nodes: [
      { id: "east", type: "frame", label: "East", x: 0, y: 0 },
      { id: "west", type: "frame", label: "West", x: 800, y: 0 },
      { id: "a", label: "Images", x: 40, y: 80 },
      { id: "b", label: "Images", x: 840, y: 80 },
      { id: "c", label: "Images", x: 840, y: 180 },
    ],
  });
  const names = partNames(board.nodes);
  expect(names.get("a")).toBe("Images · East");
  expect(names.get("b")).toBe("Images · West 1");
  expect(names.get("c")).toBe("Images · West 2");
});

it("lets a reader on a paired phone retrace an incoming arrow and follow a cycle", () => {
  const board = {
    id: "one",
    name: "Orders",
    picture: "",
    parts: [
      { id: "a", label: "Shop" },
      { id: "b", label: "Orders" },
    ],
    arrows: [
      { id: "e", from: "a", to: "b", label: "Buy" },
      { id: "r", from: "b", to: "a", label: "Accept" },
    ],
  };
  expect(phoneConnections(board).links[0]).toMatchObject({ name: "Shop → Buy → Orders", next: "b" });
  expect(phoneConnections(board, "b").links.map((e) => e.next)).toEqual(["a", "a"]);
  expect(phoneConnections(board, "a").links.map((e) => e.next)).toEqual(["b", "b"]);
});

it("redraws the live connections during a large drag and keeps unrelated paths stable", () => {
  const b = changeWhiteboard({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
    edges: [
      { id: "one", from: "a", to: "b" },
      { id: "two", from: "c", to: "d" },
    ],
  });
  const routes = whiteboardRoutes(b);
  const draft = translateBoard(b, ["a"], { x: 70, y: 14 });
  const preview = duringMove(b, draft, routes);
  expect(preview[1]).toBe(routes[1]);
  expect(preview[0]?.points[0]?.x).toBe(routes[0]!.points[0]!.x + 70);
  expect(preview[0]?.points[0]?.y).toBe(routes[0]!.points[0]!.y + 14);
  expect(whiteboardRoutes(draft)).toEqual(preview);
});

it("places the exact component name before an alias or group name", () => {
  for (const [query, key] of [
    ["API", "api"],
    ["Network", "network"],
    ["SQL database", "sql"],
    ["redis", "cache"],
    ["dlq", "dead-letter"],
    ["ETL", "data-pipeline"],
    ["NAT gateway", "nat"],
    ["service discovery", "discovery"],
    ["Feature flag", "flag"],
    ["Pub/Sub", "topic"],
    ["RDBMS", "sql"],
    ["timeseries", "time-series"],
  ]) {
    expect(libraryGroups(query!, []).flatMap(([, items]) => items)[0]).toBe(key);
  }
});

it("keeps the saved position of an alert or search index independent of dashboard controls", () => {
  const { nodes } = changeWhiteboard({
    nodes: [
      { id: "a", type: "alert", x: 240, y: 96 },
      { id: "s", type: "search", x: 500, y: 96 },
    ],
  });
  for (const n of nodes) {
    const markup = renderToStaticMarkup(
      createElement("svg", null, createElement(Part, { node: n, selected: false, highlight: false, connect: false, zoom: 1 })),
    );
    expect(markup).toContain(`transform="translate(${n.x} ${n.y})"`);
    expect(markup).not.toContain("wb-alert");
    expect(markup).not.toContain("wb-search");
  }
});
