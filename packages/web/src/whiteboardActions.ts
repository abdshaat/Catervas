import { changeWhiteboard, whiteboardRoutes, type BoardRoute, type BoardPoint, type BoardNode, type Whiteboard } from "@catervas/core";

export type View = BoardPoint & { k: number };
export type Tool = "select" | "hand" | "connect" | "text" | "pen" | "frame";
export const uid = () => crypto.randomUUID();
export const atWorld = (v: View, p: BoardPoint) => ({ x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k });
export function zoomAt(v: View, p: BoardPoint, scale: number): View {
  const k = Math.max(0.05, Math.min(4, scale)),
    point = atWorld(v, p);
  return { x: p.x - point.x * k, y: p.y - point.y * k, k };
}
export const difference = (a: BoardPoint, b: BoardPoint) => ({ x: a.x - b.x, y: a.y - b.y });
export const plus = (a: BoardPoint, b: BoardPoint) => ({ x: a.x + b.x, y: a.y + b.y });
export function within(n: Pick<BoardNode, "x" | "y" | "width" | "height">, p: BoardPoint) {
  return p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height;
}

export function enclosed(board: Whiteboard, selection: string[]) {
  const frames = board.nodes.filter((n) => n.type === "frame" && selection.includes(n.id));
  const ids = new Set(selection);
  for (const f of frames) {
    for (const n of board.nodes) if (within(f, n) && within(f, { x: n.x + n.width, y: n.y + n.height })) ids.add(n.id);
    for (const s of board.strokes) if (s.points.every((p) => within(f, p))) ids.add(s.id);
  }
  return Array.from(ids);
}
export function translateBoard(board: Whiteboard, ids: string[], delta: BoardPoint): Whiteboard {
  const selected = new Set(ids);
  return {
    nodes: board.nodes.map((n) => (selected.has(n.id) ? { ...n, ...plus(n, delta) } : n)),
    edges: board.edges.map((e) => (e.bend && selected.has(e.from) && selected.has(e.to) ? { ...e, bend: plus(e.bend, delta) } : e)),
    strokes: board.strokes.map((s) => (selected.has(s.id) ? { ...s, points: s.points.map((p) => plus(p, delta)) } : s)),
  };
}
export function duplicateParts(board: Whiteboard, ids: string[]) {
  const fresh = new Map(ids.map((id) => [id, uid()]));
  const moved = translateBoard(board, ids, { x: 32, y: 32 });
  return changeWhiteboard(
    {
      nodes: moved.nodes.filter((n) => fresh.has(n.id)).map((n) => ({ ...n, id: fresh.get(n.id) })),
      edges: moved.edges
        .filter((e) => fresh.has(e.from) && fresh.has(e.to))
        .map((e) => ({ ...e, id: uid(), from: fresh.get(e.from), to: fresh.get(e.to) })),
      strokes: moved.strokes.filter((s) => fresh.has(s.id)).map((s) => ({ ...s, id: fresh.get(s.id) })),
    },
    board,
  );
}

/** Save the changes since the last acknowledged snapshot, even after undo or a delayed reply. */
export function changesBetween(before: Whiteboard, after: Whiteboard) {
  const old = new Map([...before.nodes, ...before.edges, ...before.strokes].map((n) => [n.id, n]));
  const changed = (n: { id: string }) => {
    const previous = old.get(n.id);
    old.delete(n.id);
    return n !== previous && JSON.stringify(n) !== JSON.stringify(previous);
  };
  const nodes = after.nodes.filter(changed),
    edges = after.edges.filter(changed),
    strokes = after.strokes.filter(changed);
  const order = [...after.nodes, ...after.edges, ...after.strokes].map((n) => n.id);
  const natural = ["nodes", "edges", "strokes"].flatMap((k) => {
    const key = k as keyof Whiteboard;
    const prior = new Set(before[key].map((n) => n.id));
    return [...prior].filter((id) => !old.has(id)).concat(after[key].filter((n) => !prior.has(n.id)).map((n) => n.id));
  });
  return { nodes, edges, strokes, removeIds: [...old.keys()], ...(order.some((id, i) => natural[i] !== id) ? { order } : {}) };
}

export function exampleBoard(upload: boolean) {
  return changeWhiteboard(
    upload
      ? {
          nodes: [
            { id: "image", type: "frame", label: "Image service", x: 240, y: -60, width: 764, height: 350 },
            { id: "client", type: "browser", label: "Gallery", x: 0, y: 0 },
            { id: "api", type: "service", label: "Upload API", x: 270, y: 0 },
            { id: "queue", type: "queue", label: "Image queue", x: 540, y: 0 },
            { id: "worker", type: "worker", label: "Resizer", x: 810, y: 0 },
            { id: "raw", type: "storage", label: "Originals", x: 270, y: 184 },
            { id: "small", type: "storage", label: "Previews", x: 810, y: 184 },
          ],
          edges: [
            { id: "post", from: "client", to: "api", label: "POST" },
            { id: "publish", from: "api", to: "queue", label: "publish" },
            { id: "consume", from: "queue", to: "worker", label: "consume" },
            { id: "save", from: "api", to: "raw", label: "save original" },
            { id: "fetch", from: "worker", to: "raw", label: "fetch original", bend: { x: 640, y: 124 } },
            { id: "put", from: "worker", to: "small", label: "save preview" },
          ],
        }
      : {
          nodes: [
            { id: "client", type: "browser", label: "Browser" },
            { id: "api", type: "service", label: "Catalog API" },
            { id: "db", type: "database", label: "Books" },
          ],
          edges: [
            { id: "request", from: "client", to: "api", label: "GET /books" },
            { id: "select", from: "api", to: "db", label: "SELECT" },
          ],
        },
  );
}

export { partNames } from "@catervas/core";

/** While the pointer is down only connected wires need new paths. Recheck all obstacles on release. */
export function duringMove(before: Whiteboard, draft: Whiteboard, routes: BoardRoute[]): BoardRoute[] {
  const changed = new Set(draft.nodes.filter((n, i) => n !== before.nodes[i]).map((n) => n.id));
  const moving = draft.edges.filter((e, i) => changed.has(e.from) || changed.has(e.to) || e !== before.edges[i]);
  if (!moving.length) return routes;
  const updates = whiteboardRoutes({ ...draft, edges: moving });
  const byId = new Map(updates.map((r) => [r.id, r]));
  return routes.map((r) => byId.get(r.id) ?? r);
}
