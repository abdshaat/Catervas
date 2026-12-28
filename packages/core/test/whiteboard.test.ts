import { describe, expect, it } from "vitest";
import { boardLines, changeWhiteboard, whiteboardRoutes, whiteboardSvg, whiteboardTypes } from "../src/index.js";

const nodes = [
  { id: "a", type: "browser", label: "Gallery", x: 0, y: 0 },
  { id: "b", type: "service", label: "API", x: 600, y: 0 },
];
const edges = [{ id: "e", from: "a", to: "b", label: "POST" }];
describe("system diagrams", () => {
  it("places new components without moving earlier ones and keeps connections on a rename", () => {
    const first = changeWhiteboard({ nodes, edges });
    const next = changeWhiteboard(
      {
        nodes: [
          { id: "b", label: "Upload" },
          { id: "c", type: "queue" },
        ],
      },
      first,
    );
    expect(next.nodes[1]).toMatchObject({ x: 600, label: "Upload" });
    expect(next.nodes[2]?.x !== 0 || next.nodes[2]?.y !== 0).toBe(true);
    expect(next.edges).toMatchObject(edges);
    expect(changeWhiteboard({ removeIds: ["a"] }, next).edges).toEqual([]);
    expect(first.nodes[1]?.label).toBe("API");
  });
  it("rejects invalid batches without changing the draft", () => {
    const first = changeWhiteboard({ nodes, edges });
    for (const patch of [
      { nodes: [nodes[0], nodes[0]] },
      { nodes: [{ id: "a", x: Infinity }] },
      { edges: [{ id: "a", from: "b", to: "a" }] },
      { removeIds: ["missing"] },
      { nodes: [{ id: "a", label: "Changed" }], edges: [{ id: "e", to: "gone" }] },
      { strokes: [{ id: "s", points: [] }] },
      { nodes: [{ id: "a", label: "x".repeat(5000) }] },
    ])
      expect(() => changeWhiteboard(patch, first)).toThrow();
    expect(first.nodes[0]?.label).toBe("Gallery");
  });
  it("routes around an obstruction and separates both directions", () => {
    const board = changeWhiteboard({
      nodes: [...nodes, { ...nodes[0], id: "middle", x: 280 }],
      edges: [...edges, { id: "r", from: "b", to: "a" }],
    });
    const routes = whiteboardRoutes(board);
    for (const route of routes) {
      expect(route.points.some((p) => p.y < 0 || p.y > 68)).toBe(true);
      route.points.slice(1).forEach((p, i) => {
        const q = route.points[i]!;
        expect(p.x === q.x || p.y === q.y).toBe(true);
        if (p.y === q.y && p.y >= 0 && p.y <= 68) expect(Math.max(p.x, q.x) <= 280 || Math.min(p.x, q.x) >= 448).toBe(true);
      });
    }
    expect(routes[0]?.points).not.toEqual([...routes[1]!.points].reverse());
  });
  it("exports escaped labels, negative positions, hand drawings and loops", () => {
    const board = changeWhiteboard({
      nodes: [{ ...nodes[0], x: -420, label: "<script>&" }],
      edges: [{ id: "r", from: "a", to: "a", label: "retry" }],
      strokes: [
        {
          id: "s",
          points: [
            { x: 0, y: 0 },
            { x: 8, y: 9 },
          ],
        },
      ],
    });
    const svg = whiteboardSvg(board);
    expect(svg).toContain("&lt;script&gt;&amp;");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("retry");
    expect(svg).toContain("8,9");
    expect(whiteboardRoutes(board)[0]!.points.length).toBeGreaterThan(3);
  });
});

it("separates paths that turn down past the same side of another component", () => {
  const drawing = changeWhiteboard({
    nodes: [
      { id: "source", x: 906, y: 112 },
      { id: "store", x: 604, y: 292 },
      { id: "state", x: 302, y: 292 },
      { id: "queue", x: 604, y: 112 },
      { id: "api", x: 302, y: 112 },
    ],
    edges: [
      { id: "save", from: "api", to: "store" },
      { id: "receive", from: "queue", to: "source" },
      { id: "read", from: "source", to: "store" },
      { id: "done", from: "source", to: "state" },
    ],
  });
  const routes = whiteboardRoutes(drawing);
  const vertical = routes.flatMap((r) =>
    r.points.slice(1).flatMap((p, i) => {
      const prev = r.points[i]!;
      return p.x === prev.x ? [{ x: p.x, min: Math.min(p.y, prev.y), max: Math.max(p.y, prev.y), id: r.id }] : [];
    }),
  );
  for (const a of vertical)
    for (const b of vertical) if (a.id !== b.id && a.x === b.x) expect(Math.min(a.max, b.max) - Math.max(a.min, b.min)).toBeLessThan(0);
});

it("leaves room for labels on three arrows between the same parts", () => {
  const routes = whiteboardRoutes(
    changeWhiteboard({
      nodes: [nodes[0], { ...nodes[1], x: 332 }],
      edges: [
        { id: "post", from: "a", to: "b", label: "POST /upload" },
        { id: "get", from: "a", to: "b", label: "GET /status" },
        { id: "ok", from: "b", to: "a", label: "202 Accepted" },
      ],
    }),
  );
  for (const r of routes) for (const s of routes) if (r !== s) expect(Math.abs(r.label.y - s.points[0]!.y)).toBeGreaterThan(9);
});
it("keeps the arrowhead clear of the other part in a narrow gap", () => {
  const b = changeWhiteboard({ nodes: [nodes[0], { ...nodes[1], x: 194 }], edges: [{ ...edges[0], label: "" }] });
  expect(whiteboardRoutes(b)[0]?.points).toEqual([
    { x: 168, y: 34 },
    { x: 194, y: 34 },
  ]);
});
it("rejects incomplete paint orders", () => {
  expect(() => changeWhiteboard({ nodes, order: ["a", "a"] })).toThrow();
  expect(() => changeWhiteboard({ nodes, order: ["a"] })).toThrow();
});

it("routes into a frame without hiding its heading", () => {
  const drawing = changeWhiteboard({
    nodes: [
      { id: "frame", type: "frame", label: "West · Read-only mirror", x: -44, y: 478 },
      { id: "a", x: -332, y: 112 },
      { id: "b", x: 0, y: 554 },
    ],
    edges: [{ id: "fallback", from: "a", to: "b" }],
  });
  const points = whiteboardRoutes(drawing)[0]!.points;
  for (const [i, p] of points.slice(1).entries()) {
    const q = points[i]!;
    const clear = Math.max(p.x, q.x) < -44 || Math.min(p.x, q.x) > 145 || Math.max(p.y, q.y) < 478 || Math.min(p.y, q.y) > 510;
    expect(clear).toBe(true);
  }
});

it("keeps a long action off both adjacent components and stores its full text in SVG", () => {
  const label = "Copy the order and all its items to the replica";
  const board = changeWhiteboard({ nodes: [nodes[0], { ...nodes[1], x: 266 }], edges: [{ ...edges[0], label }] });
  const route = whiteboardRoutes(board)[0]!;
  const half = route.caption.length * 3.75;
  expect(route.label.x - half).toBeGreaterThan(168);
  expect(route.label.x + half).toBeLessThan(266);
  expect(whiteboardSvg(board)).toContain(label);
});

it("keeps a supplied axis when placing two parallel dependencies", () => {
  const b = changeWhiteboard({
    nodes: [{ id: "a" }, { id: "b", y: 0 }, { id: "c", y: 0 }],
    edges: [
      { id: "e", from: "a", to: "b" },
      { id: "f", from: "a", to: "c" },
    ],
  });
  const next = b.nodes[1]!,
    last = b.nodes[2]!;
  expect(last.y).toBe(0);
  expect(last.x).toBeGreaterThan(next.x + next.width);
});
it("uses the free side of a narrow gap, even for two touching parts", () => {
  for (const x of [168, 180]) {
    const b = changeWhiteboard({ nodes: [nodes[0], { ...nodes[1], x }], edges: [{ ...edges[0], label: "POST /document" }] });
    const r = whiteboardRoutes(b)[0]!;
    expect(r.label.y < 0 || r.label.y > 68).toBe(true);
    expect(r.caption).toBe("POST /document");
    expect(r.points.length).toBeGreaterThan(2);
  }
});
it("separates two loops and clears the neighboring part", () => {
  const b = changeWhiteboard({
    nodes: [nodes[0], { ...nodes[1], x: 180 }],
    edges: [
      { id: "r", from: "a", to: "a", label: "retry" },
      { id: "s", from: "a", to: "a", label: "poll" },
    ],
  });
  const [r, s] = whiteboardRoutes(b);
  expect(r!.points[2]!.x).not.toBe(s!.points[2]!.x);
  expect(r!.points[2]!.y).not.toBe(s!.points[2]!.y);
  for (const p of [...r!.points, ...s!.points]) expect(p.x).toBeLessThan(180);
});

it("preserves arrow annotations when the source changes in the same edit that deletes it", () => {
  const before = changeWhiteboard({ nodes, edges: [{ ...edges[0], bend: { x: 225, y: 231 } }] });
  const after = changeWhiteboard({ removeIds: ["a"], nodes: [{ id: "c" }], edges: [{ id: "e", from: "c" }] }, before);
  expect(after.edges).toEqual([{ id: "e", from: "c", to: "b", label: "POST", bend: { x: 225, y: 231 } }]);
});

it("uses the requested bend without going through the middle service", () => {
  const routes = whiteboardRoutes(
    changeWhiteboard({
      nodes: [nodes[0], { ...nodes[1], x: 576 }, { id: "mid", x: 288, y: 0 }],
      edges: [{ ...edges[0], bend: { x: 380, y: 150 } }],
    }),
  );
  const pts = routes[0]!.points;
  expect(pts.some((p) => p.y === 150)).toBe(true);
  for (const [i, p] of pts.slice(1).entries()) {
    const q = pts[i]!;
    expect(Math.max(p.x, q.x) < 288 || Math.min(p.x, q.x) > 456 || Math.max(p.y, q.y) < 0 || Math.min(p.y, q.y) > 68).toBe(true);
  }
});

it("keeps action captions apart on six two-way requests", () => {
  const paths = whiteboardRoutes(
    changeWhiteboard({
      nodes: [nodes[0], { ...nodes[1], x: 288 }],
      edges: Array.from({ length: 6 }, (_, i) => ({ id: "e" + i, from: i % 2 ? "a" : "b", to: i % 2 ? "b" : "a", label: "load " + i })),
    }),
  );
  for (const a of paths)
    for (const b of paths) if (a !== b) expect(Math.abs(a.label.y - b.label.y) >= 20 || Math.abs(a.label.x - b.label.x) >= 60).toBe(true);
});

it("keeps text in a diamond and clips the small type line at the width of a narrow part", () => {
  const [choice, chart] = changeWhiteboard({
    nodes: [
      { id: "a", type: "decision", label: "Does the account have access to this private service?" },
      { id: "b", type: "time-series", label: "Telemetry", width: 100 },
    ],
  }).nodes;
  expect(boardLines(choice!).lines.length).toBeLessThanOrEqual(3);
  expect(boardLines(chart!).subtitle!.length).toBeLessThanOrEqual(8);
  expect(whiteboardSvg({ nodes: [chart!], edges: [], strokes: [] })).toContain("Telemetry");
});

it("centres an action above a small step without hiding the bend", () => {
  for (const y of [-12, 12]) {
    const b = changeWhiteboard({ nodes: [nodes[0], { ...nodes[1], x: 270, y }], edges: [{ ...edges[0], label: "consume" }] });
    const r = whiteboardRoutes(b)[0]!;
    expect(r.caption).toBe("consume");
    expect(r.label.x).toBe(219);
    for (const p of r.points) expect(Math.abs(r.label.y - p.y)).toBeGreaterThan(10);
  }
});

it("shows the full identity provider type on an ordinary part", () => {
  const [node] = changeWhiteboard({ nodes: [{ id: "a", type: "identity", label: "Sign-in" }] }).nodes;
  expect(boardLines(node!).subtitle).toBe("Identity provider");
});

it("keeps Unicode labels printable and rejects incomplete characters before export", () => {
  const good = changeWhiteboard({ nodes: [{ id: "a", label: "📷 Gallery" }] });
  expect(whiteboardSvg(good)).toContain("📷 Gallery");
  expect(() => changeWhiteboard({ nodes: [{ id: "a", label: "Broken \ud83d" }] })).toThrow();
  expect(() => changeWhiteboard({ edges: [{ id: "e", from: "a", to: "a", label: "\udc00" }] }, good)).toThrow();
});

it("wraps long automatic flows without overlaps or a change to manual positions", () => {
  const chain = Array.from({ length: 500 }, (_, i) => ({ id: "n" + i }));
  const flow = chain.slice(1).map((n, i) => ({ id: "link" + i, from: chain[i]!.id, to: n.id }));
  const b = changeWhiteboard({ nodes: chain, edges: flow });
  const xs = b.nodes.map((n) => n.x),
    ys = b.nodes.map((n) => n.y);
  expect(new Set(b.nodes.map((n) => n.x + "," + n.y)).size).toBe(500);
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(8000);
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(8000);
  const placed = changeWhiteboard({ nodes: [{ id: "n1", x: -400, y: 108 }] }, b);
  expect(placed.nodes[1]).toMatchObject({ x: -400, y: 108 });
  expect(placed.nodes[2]).toEqual(b.nodes[2]);
});

it("keeps every default component name on whole words, both in the editor and in SVG", () => {
  const nodes = Object.keys(whiteboardTypes).map((type) => ({ id: type, type }));
  for (const n of changeWhiteboard({ nodes }).nodes) {
    expect(boardLines(n).lines.join(" "), n.type).toBe(n.label);
  }
});
