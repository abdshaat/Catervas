import { z } from "zod";

/** Stable names are shared by the library, agent edits and standalone drawings. */
export const whiteboardLibrary = {
  Clients: {
    user: "User",
    browser: "Browser",
    mobile: "Mobile app",
    desktop: "Desktop app",
    device: "Device",
    external: "External system",
  },
  Network: {
    dns: "DNS",
    cdn: "CDN",
    firewall: "Firewall",
    proxy: "Reverse proxy",
    "load-balancer": "Load balancer",
    gateway: "API gateway",
    "rate-limiter": "Rate limiter",
    identity: "Identity provider",
    secrets: "Secrets store",
    router: "Router",
    vpn: "VPN",
    socket: "WebSocket",
    network: "Network",
    nat: "NAT gateway",
    discovery: "Service discovery",
    mesh: "Service mesh",
  },
  Compute: {
    server: "Server",
    service: "Service",
    api: "API",
    function: "Function",
    container: "Container",
    vm: "Virtual machine",
    cluster: "Cluster",
    schedule: "Scheduled task",
    worker: "Worker",
    batch: "Batch job",
    processor: "Stream processor",
    cloud: "Cloud",
  },
  Data: {
    database: "Database",
    sql: "SQL database",
    document: "Document store",
    graph: "Graph database",
    "key-value": "Key-value store",
    vector: "Vector database",
    "time-series": "Time-series database",
    replica: "Replica",
    shard: "Shard",
    "event-store": "Event store",
    "data-pipeline": "Data pipeline",
    cache: "Cache",
    search: "Search index",
    storage: "Object storage",
    files: "File storage",
    warehouse: "Data warehouse",
    lake: "Data lake",
    backup: "Backup",
  },
  Messages: {
    queue: "Queue",
    "dead-letter": "Dead-letter queue",
    bus: "Event bus",
    topic: "Topic",
    stream: "Stream",
    broker: "Message broker",
    webhook: "Webhook",
    notification: "Notification",
    email: "Email",
  },
  Operations: {
    logs: "Logs",
    metrics: "Metrics",
    tracing: "Tracing",
    alert: "Alert",
    pipeline: "Build pipeline",
    registry: "Registry",
    configuration: "Configuration",
    flag: "Feature flag",
    dashboard: "Dashboard",
  },
  AI: { model: "Model", agent: "Agent", embedding: "Embedding service" },
  Drawing: { frame: "Frame", note: "Note", text: "Text", custom: "Custom", rectangle: "Rectangle", ellipse: "Ellipse", decision: "Decision" },
};
export const whiteboardTypes: Record<string, string> = Object.assign({}, ...Object.values(whiteboardLibrary));
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const coordinate = z.number().min(-100000).max(100000);
const point = z.strictObject({ x: coordinate, y: coordinate });
const dimension = z.number().max(20000);
const label = z
  .string()
  .max(500)
  .regex(/^[^\u0000-\u0008\u000B-\u001F\uD800-\uDFFF\uFFFE\uFFFF]*$/u);
const node = z.strictObject({
  id,
  type: z.string().refine((key) => Object.hasOwn(whiteboardTypes, key)),
  label: label.trim().min(1),
  x: coordinate,
  y: coordinate,
  width: dimension.min(100),
  height: dimension.min(48),
});
const edge = z.strictObject({ id, from: id, to: id, label: label.max(140), bend: point.nullable() });
const stroke = z.strictObject({ id, points: z.array(point).min(2).max(3000) });
const data = z.strictObject({
  nodes: z.array(node).max(500),
  edges: z.array(edge).max(1000),
  strokes: z.array(stroke).max(500),
});
const changes = z.strictObject({
  nodes: z
    .array(node.partial().required({ id: true }))
    .max(500)
    .optional(),
  edges: z
    .array(edge.partial().required({ id: true }))
    .max(1000)
    .optional(),
  strokes: data.shape.strokes.optional(),
  order: z.array(id).max(2000).optional(),
  removeIds: z.array(id).max(2000).optional(),
});
export type Whiteboard = z.infer<typeof data>;
export type BoardNode = z.infer<typeof node>;
export type BoardEdge = z.infer<typeof edge>;
export type BoardPoint = z.infer<typeof point>;
export type WhiteboardChanges = z.infer<typeof changes>;

export function boardSize(type: string) {
  if (type === "frame") return { width: 560, height: 336 };
  if (type === "note") return { width: 208, height: 136 };
  if (type === "decision") return { width: 168, height: 112 };
  return { width: 168, height: 68 };
}

/** Start a new flow beside its predecessor, then look for the nearest unoccupied row. */
function place(nodes: BoardNode[], w: number, h: number, origin: BoardPoint, fixedY: boolean) {
  const blocks = nodes.filter((n) => n.type !== "frame");
  let { x, y } = origin;
  for (let row = 0; row <= blocks.length; row++) {
    const hits = blocks.filter((n) => x < n.x + n.width + 24 && x + w + 24 > n.x && y < n.y + n.height + 24 && y + h + 24 > n.y);
    if (!hits.length) break;
    if (fixedY) x = Math.max(...hits.map((n) => n.x + n.width)) + 120;
    else y = Math.max(...hits.map((n) => n.y + n.height)) + 88;
  }
  return { x, y };
}

export function changeWhiteboard(input: unknown, previous: Whiteboard = { nodes: [], edges: [], strokes: [] }): Whiteboard {
  const result = changes.safeParse(input);
  if (!result.success) throw new Error("Check the whiteboard field " + result.error.issues[0]!.path.join(".") + ".");
  const { nodes = [], edges = [], strokes = [], removeIds = [] } = result.data;
  const touched = new Set<string>();
  for (const key of [...removeIds, ...[...nodes, ...edges, ...strokes].map((n) => n.id)]) {
    if (touched.has(key)) throw new Error("Use each ID only once per edit.");
    touched.add(key);
  }
  const parts = new Map(previous.nodes.map((n) => [n.id, n]));
  const arrows = new Map(previous.edges.map((n) => [n.id, n]));
  const lines = new Map(previous.strokes.map((n) => [n.id, n]));
  for (const key of removeIds) {
    if (!parts.delete(key) && !arrows.delete(key) && !lines.delete(key)) throw new Error("There is no such part to remove.");
  }
  // A replacement endpoint in this batch keeps the arrow and its annotations.
  for (const e of arrows.values()) if (!touched.has(e.id) && (!parts.has(e.from) || !parts.has(e.to))) arrows.delete(e.id);
  // Keep long automatic chains near their predecessors. Turn at the end of each row.
  // An explicit placement starts a new chain and never moves an earlier component.
  const columns = Math.max(8, Math.ceil(Math.sqrt(nodes.length)));
  const step = new Map<string, number>();
  const predecessors = new Map<string, string>();
  for (const e of edges) if (e.to && e.from && !predecessors.has(e.to)) predecessors.set(e.to, e.from);
  for (const n of nodes) {
    const existing = parts.get(n.id);
    const type = n.type ?? existing?.type ?? "custom";
    const size = boardSize(type);
    const source = predecessors.get(n.id);
    const before = source ? parts.get(source) : undefined;
    const index = !existing && n.x == null && n.y == null && before ? (step.get(before.id) ?? 0) + 1 : 0;
    step.set(n.id, index);
    const turn = index > 0 && index % columns === 0;
    const left = Math.floor(index / columns) % 2 === 1;
    let x = (parts.size % 4) * 288;
    let y = Math.floor(parts.size / 4) * 180;
    if (before) {
      x = before.x;
      y = before.y;
      if (turn) y += before.height + 88;
      else x += left ? -(n.width ?? size.width) - 120 : before.width + 120;
    }
    if (!existing && (n.x == null || n.y == null)) {
      ({ x, y } = place([...parts.values()], n.width ?? size.width, n.height ?? size.height, { x: n.x ?? x, y: n.y ?? y }, n.y != null));
    }
    parts.set(n.id, { type, label: whiteboardTypes[type]!, ...size, x, y, ...existing, ...n });
  }
  for (const e of edges) {
    const full = { label: "", bend: null, ...arrows.get(e.id), ...e };
    if (!full.from || !full.to || !parts.has(full.from) || !parts.has(full.to)) throw new Error("Each arrow needs two existing endpoints.");
    arrows.set(e.id, { ...full, from: full.from, to: full.to });
  }
  for (const line of strokes) lines.set(line.id, line);
  if (new Set([...parts.keys(), ...arrows.keys(), ...lines.keys()]).size !== parts.size + arrows.size + lines.size)
    throw new Error("Choose different IDs for parts, arrows and strokes.");
  // An undo can insert a part back between two other parts. Preserve its paint and keyboard order.
  const { order } = result.data;
  if (
    order &&
    (order.length !== parts.size + arrows.size + lines.size ||
      new Set(order).size !== order.length ||
      order.some((id) => !parts.has(id) && !arrows.has(id) && !lines.has(id)))
  )
    throw new Error("List every whiteboard ID once in the order.");
  function ordered<T extends object>(items: Map<string, T>) {
    return order ? order.flatMap((id) => items.get(id) ?? []) : [...items.values()];
  }
  const board = data.safeParse({ nodes: ordered(parts), edges: ordered(arrows), strokes: ordered(lines) });
  if (!board.success) throw new Error("Check the whiteboard size and the names of its parts.");
  if (board.data.strokes.reduce((sum, line) => sum + line.points.length, 0) > 50000)
    throw new Error("A whiteboard can hold up to 50,000 pen points.");
  return board.data;
}

/** Disambiguate identical labels only where a reader needs to choose an endpoint. */
export function partNames(nodes: BoardNode[]) {
  const counts = new Map<string, number>(),
    seen = new Map<string, number>();
  const frames = nodes.filter((n) => n.type === "frame").sort((a, b) => a.width * a.height - b.width * b.height);
  for (const n of nodes) counts.set(n.label, (counts.get(n.label) ?? 0) + 1);
  const names = new Map<string, string>();
  const totals = new Map<string, number>();
  for (const n of nodes) {
    const frame =
      counts.get(n.label)! > 1
        ? frames.find((f) => f !== n && f.x <= n.x && f.y <= n.y && n.x + n.width <= f.x + f.width && n.y + n.height <= f.y + f.height)
        : undefined;
    const name = frame ? n.label + " · " + frame.label : n.label;
    names.set(n.id, name);
    totals.set(name, (totals.get(name) ?? 0) + 1);
  }
  for (const [id, name] of names) {
    if (totals.get(name) === 1) continue;
    const index = (seen.get(name) ?? 0) + 1;
    seen.set(name, index);
    names.set(id, name + " " + index);
  }
  return names;
}
