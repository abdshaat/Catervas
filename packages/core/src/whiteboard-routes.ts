import type { BoardNode, BoardPoint, Whiteboard } from "./whiteboard.js";

type Point = BoardPoint;
type Rect = Pick<BoardNode, "x" | "y" | "width" | "height">;
type Segment = { a: Point; b: Point };
export interface BoardRoute {
  id: string;
  points: Point[];
  label: Point;
  caption: string;
  path: string;
  tip: string;
}
const between = (a: number, b: number, c: number) => Math.min(a, b) <= c && Math.max(a, b) >= c;
const overlaps = (a: number, b: number, c: number, d: number) => Math.min(a, b) < Math.max(c, d) && Math.min(c, d) < Math.max(a, b);
const intersects = (a: Point, b: Point, r: Rect, pad = 0) =>
  a.x === b.x
    ? between(r.x - pad, r.x + r.width + pad, a.x) && overlaps(a.y, b.y, r.y - pad, r.y + r.height + pad)
    : between(r.y - pad, r.y + r.height + pad, a.y) && overlaps(a.x, b.x, r.x - pad, r.x + r.width + pad);
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const middle = (n: Rect) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });
const sides = ["right", "bottom", "left", "top"] as const;
type Side = (typeof sides)[number];
function sideOf(n: Rect, p: Point): Side {
  const c = middle(n),
    dx = p.x - c.x,
    dy = p.y - c.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}

function port(n: BoardNode, side: Side, t: number) {
  const h = side === "right" || side === "left";
  const sign = side === "right" || side === "bottom" ? 1 : -1;
  const c = middle(n);
  const ratio = n.type === "decision" ? 1 - Math.abs(t) : n.type === "ellipse" ? Math.sqrt(1 - t * t) : 1;
  const dx = h ? sign : 0,
    dy = h ? 0 : sign;
  const at = { x: c.x + (n.width / 2) * (h ? sign * ratio : t), y: c.y + (n.height / 2) * (h ? t : sign * ratio) };
  const out = { x: at.x + dx * (22 + ((1 - ratio) * n.width) / 2), y: at.y + dy * (22 + ((1 - ratio) * n.height) / 2) };
  return { at, out, dx, dy };
}

function simplify(path: Point[]) {
  const result: Point[] = [];
  for (const p of path) {
    const a = result.at(-2),
      b = result.at(-1);
    if (b && distance(b, p) < 0.001) continue;
    if (a && b && ((a.x === b.x && p.x === b.x && between(a.y, p.y, b.y)) || (a.y === b.y && p.y === b.y && between(a.x, p.x, b.x))))
      result.pop();
    result.push(p);
  }
  return result;
}

function lanes(a: Point, b: Point, via?: Point | null): Point[][] {
  const vertical = (x: number) => [a, { x, y: a.y }, { x, y: b.y }, b];
  const horizontal = (y: number) => [a, { x: a.x, y }, { x: b.x, y }, b];
  if (via)
    return [
      [a, { x: a.x, y: via.y }, via, { x: b.x, y: via.y }, b],
      [a, { x: via.x, y: a.y }, via, { x: via.x, y: b.y }, b],
      [a, { x: via.x, y: a.y }, via, { x: b.x, y: via.y }, b],
      [a, { x: a.x, y: via.y }, via, { x: via.x, y: b.y }, b],
    ];
  return [vertical((a.x + b.x) / 2), horizontal((a.y + b.y) / 2), [a, { x: a.x, y: b.y }, b], [a, { x: b.x, y: a.y }, b]];
}
function segments(path: Point[]): Segment[] {
  return path.slice(1).map((b, i) => ({ a: path[i]!, b }));
}

// A segment only meets shapes in its own row or column. Keep the index narrow
// even for very long paths on large boards.
class Bands<T> {
  private slots = new Map<number, T[]>();
  private wide: T[] = [];
  add(item: T, a: number, b: number, pad = 9) {
    const start = Math.floor((Math.min(a, b) - pad) / 96),
      end = Math.floor((Math.max(a, b) + pad) / 96);
    if (end - start > 100) {
      this.wide.push(item);
      return;
    }
    for (let i = start; i <= end; i++) {
      let slot = this.slots.get(i);
      if (!slot) this.slots.set(i, (slot = []));
      slot.push(item);
    }
  }
  at(position: number) {
    const slot = this.slots.get(Math.floor(position / 96)) ?? [];
    return this.wide.length ? slot.concat(this.wide) : slot;
  }
}
class Obstacles {
  readonly horizontal = new Bands<BoardNode>();
  readonly vertical = new Bands<BoardNode>();
  readonly rows = new Bands<Segment>();
  readonly columns = new Bands<Segment>();
  constructor(
    readonly boxes: BoardNode[],
    readonly dense: boolean,
  ) {
    for (const n of boxes) {
      this.horizontal.add(n, n.y, n.y + n.height);
      this.vertical.add(n, n.x, n.x + n.width);
    }
  }
  place(path: Point[]) {
    for (const line of segments(path)) {
      this.rows.add(line, line.a.y, line.b.y, 12);
      this.columns.add(line, line.a.x, line.b.x);
    }
  }
}
function score(path: Point[], grid: Obstacles, from: BoardNode, to: BoardNode, best: number) {
  let cost = 18 * path.length;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!,
      b = path[i]!;
    const vertical = a.x === b.x;
    const position = vertical ? a.x : a.y;
    cost += distance(a, b);
    if (cost > best) break;
    for (const box of (vertical ? grid.vertical : grid.horizontal).at(position)) {
      const endpoint = box.id === from.id || box.id === to.id;
      if (endpoint && ((i === 1 && box.id === from.id) || (i === path.length - 1 && box.id === to.id))) continue;
      if (intersects(a, b, box, endpoint ? -1 : 8)) cost += 100000;
    }
    if (cost > best) break;
    for (const s of (vertical ? grid.columns : grid.rows).at(position)) {
      if (vertical !== (s.a.x === s.b.x)) {
        if (vertical ? between(a.y, b.y, s.a.y) && between(s.a.x, s.b.x, a.x) : between(a.x, b.x, s.a.x) && between(s.a.y, s.b.y, a.y))
          cost += 30;
      } else if (
        vertical ? Math.abs(a.x - s.a.x) < 7 && overlaps(a.y, b.y, s.a.y, s.b.y) : Math.abs(a.y - s.a.y) < 7 && overlaps(a.x, b.x, s.a.x, s.b.x)
      )
        cost += 500;
      else if (distance(a, s.a) < 9 || distance(a, s.b) < 9 || distance(b, s.a) < 9 || distance(b, s.b) < 9) cost += 150;
    }
    // Doubling back would hide a bend or put an arrowhead on top of a line.
    const prev = path[i - 2];
    if (prev && ((prev.x === a.x && vertical) || (prev.y === a.y && !vertical))) cost += 2000;
  }
  return cost;
}

/** Try simple paths first. For a blocked lane, test the clear sides of nearby obstacles. */
function connect(
  start: ReturnType<typeof port>,
  end: ReturnType<typeof port>,
  grid: Obstacles,
  from: BoardNode,
  to: BoardNode,
  bend: Point | null,
) {
  const a = start.out,
    b = end.out;
  let best = Infinity,
    chosen: Point[] = [];
  const consider = (candidate: Point[]) => {
    const path = simplify([start.at, ...candidate, end.at]);
    const value = score(path, grid, from, to, best);
    if (value < best) {
      best = value;
      chosen = path;
    }
  };
  if (
    !bend &&
    ((start.dx * end.dx === -1 && start.at.y === end.at.y && (end.at.x - start.at.x) * start.dx > 0) ||
      (start.dy * end.dy === -1 && start.at.x === end.at.x && (end.at.y - start.at.y) * start.dy > 0))
  ) {
    consider([]);
    if (best <= distance(start.at, end.at) + 36) return chosen;
  }
  for (const candidate of lanes(a, b, bend)) consider(candidate);
  if (!bend && best > distance(start.at, end.at) + 210) {
    const xs = new Set<number>(),
      ys = new Set<number>();
    for (const n of grid.boxes) {
      if (
        !overlaps(Math.min(a.x, b.x) - 1, Math.max(a.x, b.x) + 1, n.x - 12, n.x + n.width + 12) ||
        !overlaps(Math.min(a.y, b.y) - 1, Math.max(a.y, b.y) + 1, n.y - 12, n.y + n.height + 12)
      )
        continue;
      xs.add(n.x - 24);
      xs.add(n.x + n.width + 24);
      ys.add(n.y - 24);
      ys.add(n.y + n.height + 24);
    }
    const exits = (p: typeof start) =>
      (grid.dense ? [0] : [0, 18, -10]).map((offset) => ({ x: p.out.x + p.dx * offset, y: p.out.y + p.dy * offset }));
    const nearest = (set: Set<number>, x: number, y: number) =>
      [...set].sort((p, q) => Math.abs(p - x) + Math.abs(p - y) - Math.abs(q - x) - Math.abs(q - y)).slice(0, grid.dense ? 4 : 10);
    const detours = nearest(ys, a.y, b.y),
      bypasses = nearest(xs, a.x, b.x);
    for (const left of exits(start))
      for (const right of exits(end)) {
        if (start.dx && end.dx) {
          for (const y of [left.y - 30, right.y + 30, ...detours]) consider([left, { x: left.x, y }, { x: right.x, y }, right]);
        } else if (start.dy && end.dy) {
          for (const x of [left.x - 30, right.x + 30, ...bypasses]) consider([left, { x, y: left.y }, { x, y: right.y }, right]);
        } else {
          consider([left, { x: left.x, y: right.y }, right]);
          consider([left, { x: right.x, y: left.y }, right]);
        }
      }
  }
  return chosen;
}

const xy = (p: Point) => p.x + "," + p.y;
export function boardPath(points: Point[]) {
  let d = "M" + xy(points[0]!);
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!,
      p = points[i]!,
      next = points[i + 1]!;
    const r = Math.min(9, distance(prev, p) / 2, distance(p, next) / 2);
    const toward = (q: Point) => xy({ x: p.x + Math.sign(q.x - p.x) * r, y: p.y + Math.sign(q.y - p.y) * r });
    d += " L" + toward(prev) + " Q" + xy(p) + " " + toward(next);
  }
  return d + " L" + xy(points.at(-1)!);
}

export function boardLabel(label: string, max = 24) {
  const letters = Array.from(label);
  return letters.length > max ? letters.slice(0, max - 1).join("") + "…" : label;
}

function labelPlace(points: Point[], label: string, boxes: Bands<Rect>, used: Bands<Segment>) {
  const candidates = segments(points);
  // Treat a small step as one span for the caption. Its short middle leg must stay visible.
  const first = points[0]!,
    last = points.at(-1)!;
  if (
    points.length === 4 &&
    first.y === points[1]!.y &&
    last.y === points[2]!.y &&
    Math.abs(first.y - last.y) <= 30 &&
    Math.abs(first.x - last.x) >= 60
  ) {
    const y = Math.min(first.y, last.y);
    candidates.unshift({ a: { x: first.x, y }, b: { x: last.x, y } });
  }
  const full = boardLabel(label.replaceAll("\n", " "));
  let caption = full,
    chosen = points[0]!,
    best = Infinity,
    chosenWidth = 0;
  // Only shorten a caption further when the full line would obscure a component or another label.
  for (const max of [24, 18, 14, 11, 8, 5]) {
    const text = boardLabel(full, max);
    if (max !== 24 && text === full) continue;
    const width = Array.from(text).length * 7.5 + 12;
    for (const { a, b } of candidates) {
      const vertical = a.x === b.x;
      for (const ratio of [0.5, 0.32, 0.68]) {
        const x = a.x + (b.x - a.x) * ratio,
          y = a.y + (b.y - a.y) * ratio;
        for (const offset of vertical ? [0, width / 2 + 8, -width / 2 - 8] : [-13, 13, 0]) {
          const p = { x: x + (vertical ? offset : 0), y: y + (vertical ? 0 : offset) };
          const rect = { x: p.x - width / 2, y: p.y - 10, width, height: 20 };
          let penalty = 200 / Math.max(1, distance(a, b)) + Math.abs(0.5 - ratio) * 4 + (offset === (vertical ? 0 : -13) ? 0 : 1);
          if (distance(a, b) < (vertical ? 38 : width)) penalty += 20;
          if (penalty >= best) continue;
          if (
            boxes
              .at(p.y)
              .some(
                (n) => overlaps(n.x, n.x + n.width, rect.x - 3, rect.x + width + 3) && overlaps(n.y, n.y + n.height, rect.y - 2, rect.y + 22),
              )
          )
            penalty += 1000;
          if (used.at(p.y).some((s) => intersects(s.a, s.b, rect))) penalty += 10;
          if (penalty < best) {
            chosen = p;
            best = penalty;
            caption = text;
            chosenWidth = width;
          }
        }
      }
    }
    if (best < 1000) break;
  }
  boxes.add({ x: chosen.x - chosenWidth / 2, y: chosen.y - 10, width: chosenWidth, height: 20 }, chosen.y - 10, chosen.y + 10, 12);
  return { label: chosen, caption };
}

/** Stable port order prevents two arrows from sharing their first or last segment. */
export function whiteboardRoutes(board: Whiteboard): BoardRoute[] {
  const nodes = new Map(board.nodes.map((n) => [n.id, n]));
  // Only the title blocks a path into or out of a region.
  const boxes = board.nodes.map((n) =>
    n.type === "frame" ? { ...n, width: Math.min(n.width, 28 + Array.from(n.label).length * 8), height: 32 } : n,
  );
  const ports = new Map<string, { order: number; id: string }[]>();
  function reserve(n: BoardNode, p: Point, side: Side, id: string) {
    const key = n.id + ":" + side;
    const list = ports.get(key) ?? [];
    ports.set(key, list);
    const slot = { id, order: side === "right" || side === "left" ? p.y : p.x };
    list.push(slot);
    return () => port(n, side, (list.indexOf(slot) - (list.length - 1) / 2) * Math.min(0.71, 1.44 / Math.max(1, list.length - 1)));
  }
  const loops = new Map<string, number>();
  const parallels = new Map<string, number>();
  const jobs = board.edges.map((e) => {
    const n = nodes.get(e.from)!,
      m = nodes.get(e.to)!;
    const dest = e.bend ?? middle(m),
      src = e.bend ?? middle(n);
    let first = sideOf(n, dest),
      last = sideOf(m, src);
    let loop = 0,
      offset = 0;
    if (n === m) {
      loop = loops.get(n.id) ?? 0;
      loops.set(n.id, loop + 1);
      first = boxes.some((box) => box !== n && intersects(middle(n), { x: n.x + n.width + 50, y: n.y + n.height / 2 }, box, 8))
        ? "left"
        : "right";
      last = boxes.some((box) => box !== n && intersects(middle(n), { x: n.x + n.width / 2, y: n.y - 50 }, box, 8)) ? "bottom" : "top";
      // The inner loop leaves closest to its corner and returns closest to it too.
      if (!e.bend) {
        dest.y = last === "top" ? n.y + loop : n.y + n.height - loop;
        src.x = first === "right" ? n.x + n.width - loop : n.x + loop;
      }
    } else if (!e.bend) {
      const gapX = Math.max(n.x - m.x - m.width, m.x - n.x - n.width);
      const gapY = Math.max(n.y - m.y - m.height, m.y - n.y - n.height);
      const narrow = e.label ? Math.min(64, e.label.length * 8 + 20) : 20;
      const key = [n.id, m.id].sort().join(":");
      const order = parallels.get(key) ?? 0;
      parallels.set(key, order + 1);
      const tight = gapX < narrow && gapY < narrow;
      if (tight || order >= 3) {
        // Up to three lanes fit between ordinary boxes. Additional lanes alternate outside them.
        const lane = tight ? order : order - 3;
        offset = Math.floor(lane / 2) * 36;
        // Use two ports on the outside when there is no space for an arrowhead or a readable label.
        if (n.x === m.x && n.y === m.y) {
          first = "right";
          last = "top";
        } else if (gapX >= gapY) {
          const y = Math.min(n.y, m.y) - 22;
          first = last =
            boxes.some((box) => box !== n && box !== m && intersects({ x: src.x, y }, { x: dest.x, y }, box, 12)) !== (lane % 2 === 1)
              ? "bottom"
              : "top";
        } else {
          const x = Math.max(n.x + n.width, m.x + m.width) + 22;
          first = last =
            boxes.some((box) => box !== n && box !== m && intersects({ x, y: src.y }, { x, y: dest.y }, box, 12)) !== (lane % 2 === 1)
              ? "left"
              : "right";
        }
      }
    }
    const from = reserve(n, dest, first, e.id);
    const to = reserve(m, src, last, e.id);
    return { e, n, m, from, to, loop, offset };
  });
  for (const list of ports.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const grid = new Obstacles(boxes, board.edges.length > 140);
  const paths = jobs.map(({ e, n, m, from, to, loop, offset }) => {
    const start = from(),
      end = to();
    if (offset)
      for (const p of [start, end]) {
        p.out.x += p.dx * offset;
        p.out.y += p.dy * offset;
      }
    if (loop && !e.bend) {
      start.out.x += start.dx * loop * 22;
      end.out.y += end.dy * loop * 22;
    }
    const points =
      n === m && !e.bend ? [start.at, start.out, { x: start.out.x, y: end.out.y }, end.out, end.at] : connect(start, end, grid, n, m, e.bend);
    grid.place(points);
    const { at, dx, dy } = end;
    const tip = [-1, 1].map((sign) => xy({ x: at.x + dx * 10 + dy * sign * 5, y: at.y + dy * 10 + dx * sign * 5 }));
    return { id: e.id, points, path: boardPath(points), tip: "M" + tip[0] + " L" + xy(at) + " L" + tip[1] };
  });
  const occupied = new Bands<Rect>();
  for (const n of boxes) occupied.add(n, n.y, n.y + n.height, 12);
  return paths.map((path, i) => ({
    ...path,
    ...(board.edges[i]!.label ? labelPlace(path.points, board.edges[i]!.label, occupied, grid.rows) : { label: path.points[0]!, caption: "" }),
  }));
}

export function boardBounds(board: Whiteboard, routes = whiteboardRoutes(board)): Rect {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function include({ x, y }: Point, w = 0, h = 0) {
    left = Math.min(x, left);
    top = Math.min(y, top);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  board.nodes.forEach((n) => include(n, n.width, n.height));
  board.strokes.forEach((s) => s.points.forEach((p) => include(p)));
  routes.forEach((r, i) => {
    r.points.forEach((p) => include(p));
    if (board.edges[i]!.label) {
      const half = Array.from(r.caption).length * 4 + 4;
      include({ x: r.label.x - half, y: r.label.y - 12 }, half * 2, 24);
    }
  });
  if (!Number.isFinite(left)) return { x: 0, y: 0, width: 600, height: 320 };
  return { x: left - 32, y: top - 32, width: right - left + 64, height: bottom - top + 64 };
}
