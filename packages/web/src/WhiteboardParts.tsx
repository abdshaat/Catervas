import { memo, useState, type ReactNode } from "react";
import {
  Activity,
  Archive,
  ArrowDownUp,
  Bell,
  Braces,
  Bot,
  Box,
  Boxes,
  Cable,
  CalendarClock,
  ChartNoAxesCombined,
  Circle,
  Cloud,
  Container,
  Cpu,
  Database,
  DatabaseBackup,
  Diamond,
  FileJson,
  Flag,
  Files,
  Fingerprint,
  Folder,
  Frame,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListFilter,
  ListOrdered,
  Lock,
  Mail,
  MemoryStick,
  Monitor,
  Network,
  PanelTop,
  Radio,
  RectangleHorizontal,
  Router,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Square,
  SquareFunction,
  StickyNote,
  Table,
  Type,
  User,
  Waypoints,
  Webhook,
  Wifi,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { boardLines, whiteboardLibrary, whiteboardTypes, type BoardNode } from "@catervas/core";

const icons: Record<string, LucideIcon> = {
  user: User,
  browser: PanelTop,
  mobile: Smartphone,
  desktop: Monitor,
  device: Wifi,
  external: Globe,
  dns: Globe,
  cdn: Network,
  firewall: Shield,
  proxy: ArrowDownUp,
  "load-balancer": Workflow,
  gateway: Waypoints,
  "rate-limiter": Gauge,
  identity: Fingerprint,
  secrets: KeyRound,
  router: Router,
  vpn: Lock,
  socket: Cable,
  network: Network,
  nat: Router,
  discovery: Search,
  mesh: Waypoints,
  server: Server,
  service: Server,
  api: Braces,
  function: SquareFunction,
  container: Container,
  vm: Cpu,
  cluster: Boxes,
  schedule: CalendarClock,
  worker: Box,
  batch: Boxes,
  processor: Workflow,
  cloud: Cloud,
  database: Database,
  sql: Table,
  document: FileJson,
  graph: Waypoints,
  "key-value": KeyRound,
  vector: Layers,
  "time-series": Activity,
  replica: DatabaseBackup,
  shard: Layers,
  "event-store": ListOrdered,
  "data-pipeline": Workflow,
  cache: MemoryStick,
  search: Search,
  storage: Folder,
  files: Files,
  warehouse: Archive,
  lake: HardDrive,
  backup: DatabaseBackup,
  queue: ListOrdered,
  "dead-letter": Archive,
  bus: ArrowDownUp,
  topic: Radio,
  stream: Activity,
  broker: Network,
  webhook: Webhook,
  notification: Bell,
  email: Mail,
  logs: ListFilter,
  metrics: ChartNoAxesCombined,
  tracing: Workflow,
  alert: Bell,
  pipeline: Workflow,
  registry: Boxes,
  configuration: SlidersHorizontal,
  flag: Flag,
  dashboard: LayoutDashboard,
  model: Cpu,
  agent: Bot,
  embedding: Layers,
  frame: Frame,
  note: StickyNote,
  text: Type,
  custom: Square,
  rectangle: RectangleHorizontal,
  ellipse: Circle,
  decision: Diamond,
};
const aliases: Record<string, string> = {
  user: "person actor customer",
  browser: "client website web app",
  mobile: "client phone tablet ios android",
  desktop: "client pc computer",
  device: "iot sensor",
  dns: "domain name system",
  cdn: "content delivery network edge",
  firewall: "waf security",
  "load-balancer": "lb balancer load balancing",
  "rate-limiter": "throttling quota",
  secrets: "vault key management kms",
  nat: "network address translation",
  discovery: "service registry consul",
  mesh: "sidecar",
  socket: "ws realtime",
  server: "web host",
  service: "microservice backend app",
  api: "rest graphql",
  gateway: "ingress",
  database: "db postgres mysql database",
  sql: "relational rdbms sqlite",
  "key-value": "dynamodb kv",
  "time-series": "timeseries tsdb",
  "event-store": "event sourcing",
  "data-pipeline": "etl elt transform",
  shard: "partition sharding",
  replica: "read only mirror secondary",
  "dead-letter": "dlq failed messages",
  topic: "pub/sub pubsub publisher subscriber",
  bus: "events eventbridge",
  processor: "flink stream processing",
  batch: "mapreduce",
  worker: "async consumer background job",
  document: "mongodb nosql",
  cache: "redis memcached",
  queue: "sqs rabbitmq kafka fifo",
  storage: "s3 bucket blob",
  function: "lambda serverless",
  container: "docker pod",
  configuration: "config settings",
  flag: "toggle rollout",
  dashboard: "grafana",
  tracing: "trace telemetry",
  logs: "logging",
  cluster: "kubernetes k8s",
  schedule: "cron",
  identity: "auth oauth login",
  frame: "region vpc boundary zone network group subnet",
  stream: "kafka",
  model: "llm inference",
  embedding: "rag",
  custom: "other",
  pipeline: "ci cd",
  metrics: "monitoring prometheus",
  search: "elasticsearch",
  notification: "push sms",
  decision: "diamond condition",
  ellipse: "circle",
};
export function Action({
  name,
  icon: Icon,
  active,
  children,
  ...props
}: { name: string; icon?: LucideIcon; active?: boolean; children?: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" title={name} aria-label={name} aria-pressed={active} {...props}>
      {Icon && <Icon size={17} strokeWidth={1.75} aria-hidden />}
      {children}
    </button>
  );
}
export function libraryGroups(query: string, recent: string[]) {
  const words = query.trim().toLowerCase().split(/\s+/);
  const groups: [string, string[]][] = Object.entries(whiteboardLibrary).map(([name, collection]) => [
    name,
    Object.keys(collection).filter((key) =>
      words.every((w) => (name + " " + key + " " + whiteboardTypes[key] + " " + (aliases[key] ?? "")).toLowerCase().includes(w)),
    ),
  ]);
  if (!query && recent.length) groups.unshift(["Recent", recent]);
  const normalized = query.trim().toLowerCase();
  const match = Object.keys(whiteboardTypes).find((key) => key === normalized || whiteboardTypes[key]!.toLowerCase() === normalized);
  if (match) {
    for (const group of groups) group[1] = group[1].filter((key) => key !== match);
    groups.unshift(["Exact match", [match]]);
  }
  return groups;
}
export function Library({ add, close, recent }: { add: (type: string, name?: string) => void; close: () => void; recent: string[] }) {
  const [query, setQuery] = useState("");
  const groups = libraryGroups(query, recent);
  const first = groups.find(([, items]) => items.length)?.[1][0];
  const custom = () => add("custom", query.trim());
  return (
    <section
      aria-label="Component library"
      className="wb-library wb-panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
        if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          if (first) add(first);
          else custom();
        }
      }}
    >
      <div className="wb-search">
        <Search size={16} />
        <input
          maxLength={500}
          placeholder="Find a component"
          aria-label="Find a component"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Action icon={X} name="Close library" onClick={close} />
      </div>
      <div className="wb-catalog">
        {groups.map(
          ([name, items]) =>
            items.length > 0 && (
              <section key={name}>
                <h3>{name}</h3>
                {items.map((key) => {
                  const Icon = icons[key] ?? Square;
                  return (
                    <button
                      type="button"
                      key={key}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("application/x-catervas-component", key);
                        e.dataTransfer.effectAllowed = "copy";
                      }}
                      onClick={() => add(key)}
                    >
                      <Icon size={17} aria-hidden strokeWidth={1.7} />
                      {whiteboardTypes[key]}
                    </button>
                  );
                })}
              </section>
            ),
        )}
        {!first && (
          <button type="button" onClick={custom}>
            <Square size={17} aria-hidden strokeWidth={1.7} />
            <span className="truncate">Add “{query.trim()}”</span>
          </button>
        )}
      </div>
    </section>
  );
}

export const Part = memo(function Part({
  node: n,
  selected,
  highlight,
  connect,
  zoom,
}: {
  node: BoardNode;
  selected: boolean;
  highlight: boolean;
  connect: boolean;
  zoom: number;
}) {
  const { width: w, height: h, type: t } = n;
  const { lines, shape, subtitle } = boardLines(n);
  const Icon = icons[t] ?? Square;
  const frame = t === "frame",
    centered = ["decision", "ellipse", "rectangle"].includes(t);
  const y = frame || t === "note" ? 24 : h / 2 + 5 - (lines.length - 1) * 9 - (shape ? 0 : 10);
  const x = centered ? w / 2 : shape ? 14 : 44;
  return (
    <g
      data-part={n.id}
      data-part-type={t}
      className={"wb-part" + (selected ? " is-selected" : highlight ? " is-lit" : "")}
      transform={`translate(${n.x} ${n.y})`}
      role="button"
      tabIndex={0}
      aria-label={n.label + " · " + whiteboardTypes[t]}
      aria-pressed={selected}
    >
      <title>{n.label}</title>
      {t === "decision" ? (
        <polygon className="wb-box" points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} />
      ) : t === "ellipse" ? (
        <ellipse className="wb-box" cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} />
      ) : (
        <rect className="wb-box" width={w} height={h} rx={frame ? 16 : 10} />
      )}
      {!shape && <Icon x={13} y={h / 2 - 10} size={21} strokeWidth={1.6} color="var(--color-ink-2)" pointerEvents="none" />}
      {lines.map((line, i) => (
        <text key={i} x={x} y={y + i * 18} textAnchor={centered ? "middle" : "start"} fontSize={14} fontWeight={t === "note" ? 450 : 600}>
          {line}
        </text>
      ))}
      {!shape && (
        <text x={x} y={y + lines.length * 18} fontSize={12} fill="var(--color-ink-3)">
          {subtitle}
        </text>
      )}
      {selected && (
        <rect
          data-resize={n.id}
          x={w - 6 / zoom}
          y={h - 6 / zoom}
          width={12 / zoom}
          height={12 / zoom}
          rx={2 / zoom}
          fill="var(--color-raised)"
          stroke="var(--color-focus)"
          strokeWidth={1.6 / zoom}
          style={{ cursor: "nwse-resize" }}
        />
      )}
      {!frame && !connect && (
        <g className="wb-ports">
          {[
            [w, h / 2],
            [0, h / 2],
            [w / 2, 0],
            [w / 2, h],
          ].map(([cx, cy], i) => (
            <g key={i} data-port={n.id}>
              <circle cx={cx} cy={cy} r={10 / zoom} fill="transparent" />
              <circle cx={cx} cy={cy} r={4.5 / zoom} stroke="var(--color-focus)" fill="var(--color-raised)" strokeWidth={1.5 / zoom} />
            </g>
          ))}
        </g>
      )}
    </g>
  );
});
