import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Pointer } from "react";
import {
  PanelTop as PanelIcon,
  Server as PartIcon,
  Database as DataIcon,
  ArrowRight,
  CornerDownRight,
  Hand,
  MousePointer2,
  Pencil,
  Type,
  Frame,
  Plus,
  Minus,
  Maximize,
  Undo2,
  Redo2,
  Copy,
  Trash2,
  Check,
  X,
  History,
  Download,
  AlignStartVertical,
  AlignStartHorizontal,
  Route,
  ChevronRight,
  Search,
  ArrowLeftRight,
} from "lucide-react";
import {
  boardBounds,
  boardSize,
  changeWhiteboard,
  whiteboardRoutes,
  whiteboardTypes,
  whiteboardSvg,
  type Whiteboard,
  type BoardPoint as Point,
  type WhiteboardChanges,
} from "@catervas/core";
import {
  atWorld,
  difference,
  duplicateParts,
  duringMove,
  enclosed,
  exampleBoard,
  partNames,
  plus,
  translateBoard,
  uid,
  within,
  zoomAt,
  type View,
  type Tool,
} from "./whiteboardActions";
import { Action, Library, Part } from "./WhiteboardParts";
import { useWhiteboard, type Version } from "./whiteboardSession";
import { call, store } from "./store";
import { useTitleWaits } from "./titleSave";
import "./whiteboard.css";

const tools = [
  ["select", "Select", MousePointer2],
  ["hand", "Pan", Hand],
  ["connect", "Connect", CornerDownRight],
  ["text", "Text", Type],
  ["pen", "Pen", Pencil],
  ["frame", "Frame", Frame],
] as const;
const empty: Whiteboard = { nodes: [], edges: [], strokes: [] };
type Drag = {
  mode: "move" | "pan" | "resize" | "arrow" | "bend" | "ink" | "frame" | "box" | "text";
  start: Point;
  last: Point;
  original: Whiteboard;
  ids: string[];
  pointer: number;
  view: View;
  moved: boolean;
  points: Point[];
};
const coords = (points: Point[]) => points.map((p) => p.x + "," + p.y).join(" ");
const area = (a: Point, b: Point) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
function fit(v: HTMLElement, w: Whiteboard, routes?: ReturnType<typeof whiteboardRoutes>) {
  const bounds = boardBounds(w, routes);
  const k = Math.max(0.05, Math.min(1, (v.clientWidth - 36) / bounds.width, (v.clientHeight - 170) / bounds.height));
  return { k, x: v.clientWidth / 2 - (bounds.x + bounds.width / 2) * k, y: v.clientHeight / 2 - (bounds.y + bounds.height / 2) * k };
}
const defaultView = { k: 1, x: 0, y: 0 };
const pointOf = (e: { clientX: number; clientY: number }, el: Element) => {
  const rect = el.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
};

export function WhiteboardEditor({ groupId, id, version }: { groupId: string; id: string; version?: number }) {
  const session = useWhiteboard(id, version);
  const titlePending = useTitleWaits(id);
  const [preview, setPreview] = useState<Whiteboard>();
  const [view, writeView] = useState<View>(defaultView);
  const fitted = useRef(true);
  const setView: typeof writeView = (next) => {
    fitted.current = false;
    writeView(next);
  };
  const [selection, select] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [panel, setPanel] = useState<"parts" | "history" | "find" | "trace" | null>(null);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [traceEnd, setTraceEnd] = useState<string>();
  const [source, setSource] = useState<string>();
  const [versions, setVersions] = useState<Version[]>([]);
  const [restore, setRestore] = useState<number>();
  useLayoutEffect(() => {
    setRestore(undefined);
  }, [session.revision]);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState(false);
  const [editing, setEditing] = useState<{ id: string; value: string }>();
  const [guide, setGuide] = useState<Drag>();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag>(undefined);
  const space = useRef(false);
  const touches = useRef(new Map<number, Point>());
  const initial = useRef(false);
  const readOnly = !!(session.conflict && (compare || session.writing)) || session.restoring;
  useLayoutEffect(() => {
    if (editing) return session.beginLabel();
  }, [session, editing?.id]);
  const currentBoard = (compare ? session.conflict?.content : undefined) ?? session.board ?? empty;
  const board = preview ?? currentBoard;
  const fixed = useMemo(() => whiteboardRoutes(currentBoard), [currentBoard]);
  const routes = useMemo(
    () => (!preview ? fixed : fixed.length < 80 ? whiteboardRoutes(preview) : duringMove(currentBoard, preview, fixed)),
    [currentBoard, preview, fixed],
  );
  const nodes = useMemo(() => new Map(board.nodes.map((n) => [n.id, n])), [board.nodes]);
  const names = useMemo(() => partNames(board.nodes), [board.nodes]);
  const edges = useMemo(() => new Map(board.edges.map((e) => [e.id, e])), [board.edges]);
  const primary = selection.length === 1 ? selection[0] : undefined;
  const node = primary ? nodes.get(primary) : undefined;
  const edge = primary ? edges.get(primary) : undefined;
  const selected = board.nodes.filter((n) => selection.includes(n.id));
  const blank = !board.nodes.length && !board.strokes.length;
  const busy = session.dirty || session.writing || titlePending;
  const surface = () => canvas.current?.focus({ preventScroll: true });
  const close = () => {
    setPanel(null);
    setRestore(undefined);
    surface();
  };
  const reset = () => {
    setTool("select");
    setSource(undefined);
    close();
  };
  function showAll(b = board) {
    if (stage.current) {
      fitted.current = true;
      writeView(fit(stage.current, b, b === board ? routes : undefined));
    }
  }
  function pick(ids: string[]) {
    select(ids);
    setTraceEnd(undefined);
    setPanel(null);
    setError("");
  }
  function useTool(t: Tool) {
    setSource(t === "connect" ? node?.id : undefined);
    setTool(t);
    close();
    setError("");
  }
  function zoom(k: number) {
    const root = stage.current!;
    setView(zoomAt(view, { x: root.clientWidth / 2, y: root.clientHeight / 2 }, k));
  }
  useLayoutEffect(() => {
    if (!session.board || !stage.current || initial.current) return;
    initial.current = true;
    showAll(session.board);
  }, [session.board]);
  useLayoutEffect(() => {
    const root = stage.current;
    if (!root) return;
    let w = root.clientWidth,
      h = root.clientHeight;
    const observer = new ResizeObserver(() => {
      const dx = root.clientWidth - w,
        dy = root.clientHeight - h;
      if (!dx && !dy) return;
      w = root.clientWidth;
      h = root.clientHeight;
      if (fitted.current) showAll(session.board);
      else writeView((v) => ({ ...v, x: v.x + dx / 2, y: v.y + dy / 2 }));
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [!!session.board]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = pointOf(e, el);
      setView((v) =>
        e.ctrlKey || e.metaKey || (!e.deltaX && Math.abs(e.deltaY) >= 50 && !e.shiftKey)
          ? zoomAt(v, p, v.k * Math.exp(-e.deltaY * 0.002))
          : { ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) },
      );
    };
    const release = () => {
      space.current = false;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", release);
    window.addEventListener("keyup", release);
    return () => {
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", release);
      window.removeEventListener("keyup", release);
    };
  }, [!!session.board]);
  useEffect(() => {
    if (!session.conflict) setCompare(false);
  }, [session.conflict]);
  function update(data: WhiteboardChanges, base = session.board) {
    if (!base || readOnly) return;
    try {
      session.edit(changeWhiteboard(data, base));
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function editBoard(next: Whiteboard) {
    if (readOnly) return;
    try {
      session.edit(changeWhiteboard(next));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function add(type: string, { at: pos, size: customSize, name }: { at?: Point; size?: { width: number; height: number }; name?: string } = {}) {
    if (!Object.hasOwn(whiteboardTypes, type) || readOnly) return;
    const root = stage.current!,
      size = customSize ?? boardSize(type),
      key = uid();
    const center = atWorld(view, { x: root.clientWidth / 2, y: root.clientHeight / 2 });
    let x = pos?.x ?? (node ? node.x + node.width + 110 : center.x - size.width / 2);
    let y = pos?.y ?? (node ? node.y : center.y - size.height / 2);
    if (!pos) {
      if (!node && blank) x -= Math.min(280, Math.max(0, root.clientWidth / 2 - 160));
      while (
        board.nodes.some(
          (n) =>
            n.type !== "frame" && n.x < x + size.width + 12 && n.x + n.width + 12 > x && n.y < y + size.height + 12 && n.y + n.height + 12 > y,
        )
      )
        y += size.height + 64;
      x = Math.round(x / 8) * 8;
      y = Math.round(y / 8) * 8;
    }
    const label = name || whiteboardTypes[type]!;
    if (!update({ nodes: [{ id: key, type, label, x, y, ...size }] })) return;
    if (
      !pos &&
      (x + size.width > center.x + (root.clientWidth / 2 - 30) / view.k || y + size.height > center.y + (root.clientHeight / 2 - 85) / view.k)
    )
      setView({ ...view, x: root.clientWidth / 2 - (x + size.width / 2) * view.k, y: root.clientHeight / 2 - (y + size.height / 2) * view.k });
    setRecent([type, ...recent.filter((k) => k !== type)].slice(0, 4));
    pick([key]);
    reset();
    if (["text", "note", "custom", "frame"].includes(type)) setEditing({ id: key, value: label });
  }
  function connect(from: string, to: string) {
    if (!nodes.has(from) || !nodes.has(to) || readOnly) return;
    const key = uid();
    if (update({ edges: [{ id: key, from, to }] })) {
      pick([key]);
      reset();
    }
  }
  function activate(key: string) {
    if (tool !== "connect") {
      pick([key]);
      return;
    }
    if (source) connect(source, key);
    else {
      setSource(key);
      pick([key]);
    }
  }
  function remove() {
    if (!selection.length) return;
    if (update({ removeIds: selection })) {
      pick([]);
      reset();
    }
  }
  function duplicate() {
    try {
      const next = duplicateParts(board, enclosed(board, selection));
      editBoard(next);
      pick([...next.nodes.slice(board.nodes.length), ...next.strokes.slice(board.strokes.length)].map((n) => n.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function align(axis: "x" | "y") {
    const at = Math.min(...selected.map((n) => n[axis]));
    update({ nodes: selected.map((n) => ({ id: n.id, [axis]: at })) });
  }
  function rename(key = primary) {
    const item = key && (nodes.get(key) ?? board.edges.find((e) => e.id === key));
    if (item && !readOnly) {
      pick([item.id]);
      setEditing({ id: item.id, value: item.label });
    }
  }
  function cancelLabel() {
    setEditing(undefined);
    requestAnimationFrame(surface);
  }
  function finish() {
    if (!editing) return;
    const label = editing.value.trim();
    const key = editing.id;
    const n = nodes.get(key);
    if (n && label && label !== n.label) {
      const width = Math.max(n.width, Math.min(360, Array.from(label).length * 8 + 60));
      const collision = board.nodes.some(
        (m) => m !== n && m.type !== "frame" && m.x >= n.x + n.width && m.x < n.x + width + 28 && m.y < n.y + n.height && m.y + m.height > n.y,
      );
      update({ nodes: [{ id: key, label, width: collision || n.type === "frame" || n.type === "note" ? n.width : width }] });
    } else if (!n && board.edges.some((e) => e.id === key && label !== e.label)) update({ edges: [{ id: key, label }] });
    setEditing(undefined);
    surface();
  }
  function centerOn(key: string, follow?: string) {
    const n = nodes.get(key);
    const r = routes.find((r) => r.id === key);
    const p = n ? { x: n.x + n.width / 2, y: n.y + n.height / 2 } : r ? routeMidpoint(r.points) : undefined;
    if (!p) return;
    const root = stage.current!;
    const k = Math.max(1, view.k);
    const x = p.x * view.k + view.x,
      y = p.y * view.k + view.y;
    const link = edges.get(follow ?? key);
    const route = routes.find((r) => r.id === link?.id);
    const ends = link ? [nodes.get(link.from)!, nodes.get(link.to)!] : [];
    // Prefer both endpoints. If a link spans the board, follow the requested end.
    const focus = route ? boardBounds({ nodes: ends, edges: [link!], strokes: [] }, [route]) : null;
    const scale = focus ? Math.min(1, (root.clientWidth - 12) / focus.width, (root.clientHeight - 260) / focus.height) : 0;
    const offscreen =
      focus &&
      (view.x + focus.x * view.k < 0 ||
        view.x + (focus.x + focus.width) * view.k > root.clientWidth ||
        view.y + focus.y * view.k < 92 ||
        view.y + (focus.y + focus.height) * view.k > root.clientHeight - 135);
    if (!follow || offscreen || x < 100 || y < 140 || x > root.clientWidth - 100 || y > root.clientHeight - 160 || view.k < 0.6) {
      if (focus && scale >= 0.62)
        setView({
          k: scale,
          x: root.clientWidth / 2 - (focus.x + focus.width / 2) * scale,
          y: root.clientHeight / 2 - (focus.y + focus.height / 2) * scale,
        });
      else setView({ k, x: root.clientWidth / 2 - p.x * k, y: root.clientHeight / 2 - p.y * k });
    }
    pick([follow ?? key]);
    if (follow) setTraceEnd(key);
    surface();
  }
  function reveal(target: SVGElement) {
    const root = stage.current;
    if (!root || target === canvas.current || !target.matches(":focus-visible")) return;
    const area = root.getBoundingClientRect(),
      item = target.getBoundingClientRect();
    if (item.right > area.left + 24 && item.left < area.right - 24 && item.bottom > area.top + 70 && item.top < area.bottom - 72) return;
    setView({
      ...view,
      x: view.x + area.left + area.width / 2 - item.left - item.width / 2,
      y: view.y + area.top + area.height / 2 - item.top - item.height / 2,
    });
  }
  function cancel() {
    drag.current = undefined;
    setGuide(undefined);
    setPreview(undefined);
  }
  function start(e: Pointer<SVGSVGElement>) {
    if (e.button !== 0 && e.button !== 1) return;
    const local = pointOf(e, e.currentTarget);
    touches.current.set(e.pointerId, local);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (touches.current.size > 1) {
      cancel();
      return;
    }
    surface();
    if (panel) {
      close();
      if (panel === "parts") return;
    }
    const target = e.target as Element;
    const attr = (name: string) => target.closest("[data-" + name + "]")?.getAttribute("data-" + name);
    const p = atWorld(view, local);
    const part = attr("part"),
      arrow = attr("edge"),
      line = attr("ink");
    const key = part ?? arrow ?? line;
    const begin = (mode: Drag["mode"], ids: string[] = []) => {
      drag.current = { mode, start: p, last: p, original: board, ids, pointer: e.pointerId, view, moved: false, points: [p] };
    };
    if (e.button === 1 || tool === "hand" || space.current || readOnly) {
      begin("pan");
      return;
    }
    if (tool === "pen") {
      begin("ink");
      pick([]);
      return;
    }
    if (tool === "frame") {
      begin("frame");
      return;
    }
    if (tool === "text") {
      begin("text");
      return;
    }
    if (attr("resize") && part) {
      begin("resize", [part]);
      return;
    }
    if (attr("bend") && arrow) {
      begin("bend", [arrow]);
      return;
    }
    if (part && (tool === "connect" || attr("port"))) {
      if (tool === "connect" && source) {
        connect(source, part);
        return;
      }
      pick([part]);
      begin("arrow", [part]);
      return;
    }
    if (key) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        pick(selection.includes(key) ? selection.filter((i) => i !== key) : [...selection, key]);
        return;
      }
      const moving = selection.includes(key) && !arrow ? selection : [key];
      pick(moving);
      if (!arrow) begin("move", enclosed(board, moving));
      return;
    }
    if (tool === "connect") {
      reset();
      return;
    }
    if (!e.shiftKey) pick([]);
    begin(e.shiftKey ? "box" : "pan");
  }
  function move(e: Pointer<SVGSVGElement>) {
    const local = pointOf(e, e.currentTarget);
    const pointers = touches.current;
    if (!pointers.has(e.pointerId)) return;
    const span = () => {
      const [a, b] = [...pointers.values()] as [Point, Point];
      return { length: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const prior = pointers.size === 2 ? span() : null;
    pointers.set(e.pointerId, local);
    if (prior) {
      const now = span();
      setView((v) => {
        const z = zoomAt(v, prior.center, (v.k * now.length) / prior.length);
        return { ...z, ...plus(z, difference(now.center, prior.center)) };
      });
      return;
    }
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = atWorld(d.view, local);
    const delta = difference(p, d.start);
    if (!d.moved && Math.hypot(delta.x, delta.y) * d.view.k < 3) return;
    d.moved = true;
    d.last = p;
    if (d.mode === "pan") {
      setView({ ...d.view, x: d.view.x + delta.x * d.view.k, y: d.view.y + delta.y * d.view.k });
      return;
    }
    if (d.mode === "move") {
      const snap = (v: number) => (e.altKey ? v : Math.round(v / 4) * 4);
      setPreview(translateBoard(d.original, d.ids, { x: snap(delta.x), y: snap(delta.y) }));
    } else if (d.mode === "resize") {
      setPreview({
        ...d.original,
        nodes: d.original.nodes.map((n) =>
          n.id === d.ids[0] ? { ...n, width: Math.max(100, n.width + delta.x), height: Math.max(48, n.height + delta.y) } : n,
        ),
      });
    } else if (d.mode === "bend") {
      setPreview({ ...d.original, edges: d.original.edges.map((edge) => (edge.id === d.ids[0] ? { ...edge, bend: p } : edge)) });
    } else {
      if (d.mode === "ink" && d.points.length < 3000) d.points.push(p);
      setGuide({ ...d });
    }
  }
  function end(e: Pointer<SVGSVGElement>) {
    touches.current.delete(e.pointerId);
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    cancel();
    if (session.board !== d.original) {
      setError("The drawing changed. Please repeat the move.");
      return;
    }
    const bounds = area(d.start, d.last);
    if (d.mode === "text") {
      add("text", { at: d.start });
      return;
    }
    if (d.mode === "arrow") {
      const hit = [...board.nodes].reverse().find((n) => n.type !== "frame" && within(n, d.last));
      if (hit && d.moved && (hit.id !== d.ids[0] || !within(nodes.get(d.ids[0]!)!, d.start))) connect(d.ids[0]!, hit.id);
      else {
        setSource(d.ids[0]);
        setTool("connect");
      }
    } else if (d.mode === "ink" && d.moved) update({ strokes: [{ id: uid(), points: d.points }] });
    else if (d.mode === "frame") add("frame", { at: bounds, size: bounds.width >= 100 && bounds.height >= 48 ? bounds : undefined });
    else if (d.mode === "box")
      pick([
        ...new Set([
          ...selection,
          ...board.nodes.filter((n) => within(bounds, { x: n.x + n.width / 2, y: n.y + n.height / 2 })).map((n) => n.id),
        ]),
      ]);
    else if (preview && d.moved) editBoard(preview);
  }
  function keys(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      if (e.key === "Escape" && !editing) close();
      return;
    }
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    const focused = (e.target as Element).closest("[data-part],[data-edge],[data-ink]") as SVGElement | null;
    const id = focused?.dataset.part ?? focused?.dataset.edge ?? focused?.dataset.ink;
    if (key === "escape") {
      cancel();
      if (panel) {
        close();
        return;
      }
      reset();
      select([]);
      return;
    }
    if (e.target instanceof HTMLButtonElement && (key === "enter" || key === " ")) return;
    if (mod && key === "f") {
      setPanel("find");
      setQuery("");
    } else if (key === "0") showAll();
    else if (key === "+" || key === "=") zoom(view.k * 1.25);
    else if (key === "-") zoom(view.k / 1.25);
    else if (readOnly) return;
    else if (key === " " && !id) space.current = true;
    else if (mod && key === "z") {
      if (e.shiftKey) session.redo();
      else session.undo();
      pick([]);
    } else if (mod && key === "y") {
      session.redo();
      pick([]);
    } else if (mod && key === "a") pick([...nodes.keys(), ...board.strokes.map((s) => s.id)]);
    else if (mod && key === "d" && !edge) duplicate();
    else if (key === "backspace" || key === "delete") remove();
    else if ((key === "enter" || key === " ") && id && (id !== primary || tool === "connect")) {
      if (nodes.has(id)) activate(id);
      else pick([id]);
    } else if (key === "enter" || key === "f2") rename();
    else if (key.startsWith("arrow") && selection.length && !edge) {
      const step = e.shiftKey ? 16 : 1;
      editBoard(
        translateBoard(board, enclosed(board, selection), {
          x: key === "arrowright" ? step : key === "arrowleft" ? -step : 0,
          y: key === "arrowdown" ? step : key === "arrowup" ? -step : 0,
        }),
      );
    } else if (!mod && key === "t" && related.length) setPanel(panel === "trace" ? null : "trace");
    else if (!mod && key === "c") useTool("connect");
    else if (!mod && key === "v") useTool("select");
    else if (!mod && key === "h") useTool("hand");
    else if (!mod && key === "a") setPanel("parts");
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  async function history() {
    if (panel === "history") {
      close();
      return;
    }
    try {
      setVersions(await call<Version[]>("GET", session.path + "/versions"));
      setPanel("history");
      setRestore(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download() {
    const link = document.createElement("a");
    const title = stage.current?.parentElement?.querySelector("h1")?.textContent || "Whiteboard";
    link.download = title.replace(/[/\\:*?"<>|]/g, "-") + ".svg";
    link.href = URL.createObjectURL(new Blob([whiteboardSvg(board)], { type: "image/svg+xml" }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  if (!session.board)
    return (
      <div className="m-auto text-sm text-ink-3">
        {session.error ? (
          <p role="alert">
            {session.error} <button onClick={() => void session.load(0, true)}>Retry</button>
          </p>
        ) : (
          "Opening whiteboard…"
        )}
      </div>
    );
  const arrowName = (e: Whiteboard["edges"][number]) => [names.get(e.from), e.label, names.get(e.to)].filter(Boolean).join(" → ");

  const pathFor = (key: string) => board.edges.filter((e) => e.from === key || e.to === key);
  const traceKey = edge ? (traceEnd === edge.from ? edge.from : edge.to) : node?.id;
  const related = traceKey ? pathFor(traceKey) : [];
  const traceControls = traceKey && related.length > 0 && (
    <Action
      name="Trace connections"
      icon={Route}
      title="Trace connections (T)"
      aria-keyshortcuts="T"
      active={panel === "trace"}
      onClick={() => setPanel(panel === "trace" ? null : "trace")}
    />
  );

  const wires = routes.map((r) => {
    const e = edges.get(r.id)!;
    const current = selection.includes(e.id);
    const active = current || e.from === node?.id || e.to === node?.id;
    return (
      <g
        key={r.id}
        data-edge={r.id}
        className={"wb-edge" + (current ? " is-selected" : active ? " is-lit" : "")}
        tabIndex={0}
        role="button"
        aria-label={arrowName(e)}
        aria-pressed={current}
      >
        <title>{arrowName(e)}</title>
        <path d={r.path} className="wb-clear" strokeWidth={7} />
        <path d={r.path + " " + r.tip} className="wb-wire" strokeWidth={current ? 3 : active ? 2.3 : 1.8} />
        <path d={r.path} stroke="transparent" strokeWidth={Math.min(16, 14 / view.k)} pointerEvents="stroke" />
      </g>
    );
  });
  const parts = board.nodes.map((n) => (
    <Part
      key={n.id}
      node={n}
      selected={selection.includes(n.id)}
      highlight={edge?.from === n.id || edge?.to === n.id || source === n.id}
      connect={tool !== "select"}
      zoom={view.k}
    />
  ));
  const editNode = editing && nodes.get(editing.id);
  const editPoint = editNode
    ? { x: editNode.x + editNode.width / 2, y: editNode.y + editNode.height / 2 }
    : routes.find((r) => r.id === editing?.id)?.label;
  const issue = error || session.error;
  return (
    <div
      ref={stage}
      className="wb"
      onKeyDown={keys}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-catervas-component")) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const type = e.dataTransfer.getData("application/x-catervas-component");
        if (!Object.hasOwn(whiteboardTypes, type)) return;
        const p = atWorld(view, pointOf(e, e.currentTarget)),
          s = boardSize(type);
        add(type, { at: { x: p.x - s.width / 2, y: p.y - s.height / 2 } });
      }}
    >
      <svg
        ref={canvas}
        className={"wb-canvas tool-" + tool}
        tabIndex={0}
        aria-label="Whiteboard canvas"
        style={{
          backgroundPosition: view.x + "px " + view.y + "px",
          backgroundSize: Math.max(10, 20 * view.k) + "px " + Math.max(10, 20 * view.k) + "px",
        }}
        onFocus={(e) => reveal(e.target as SVGElement)}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={(e) => {
          touches.current.delete(e.pointerId);
          cancel();
        }}
        onDoubleClick={(e) => {
          const target = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-part],[data-edge]") as SVGElement | null;
          if (target) rename(target.dataset.part ?? target.dataset.edge);
        }}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {parts.filter((_, i) => board.nodes[i]!.type === "frame")}
          {/* Wide targets sit below the lines. A tight group of arrows still accepts precise taps. */}
          {routes.map((r) => (
            <path
              key={r.id}
              data-edge={r.id}
              d={r.path}
              stroke="transparent"
              fill="none"
              strokeWidth={18 / view.k}
              pointerEvents="stroke"
              cursor="pointer"
            />
          ))}
          {wires}
          {routes
            .filter((r) => r.id === primary)
            .map((r) => (
              <g key={r.id} pointerEvents="none" className="wb-edge-highlight">
                <path d={r.path} className="wb-clear" strokeWidth={8} />
                <path d={r.path + " " + r.tip} stroke="var(--color-focus)" strokeWidth={3} />
              </g>
            ))}
          {parts.filter((_, i) => board.nodes[i]!.type !== "frame")}
          {routes.map((r) => {
            const e = edges.get(r.id)!;
            return (
              <g key={r.id} data-edge={e.id} className={"wb-label" + (primary === e.id ? " is-selected" : "")}>
                {e.label && (
                  <text x={r.label.x} y={r.label.y + 4} textAnchor="middle">
                    <title>{e.label}</title>
                    {r.caption}
                  </text>
                )}
                {primary === e.id && (
                  <circle
                    data-bend={e.id}
                    cx={(e.bend ?? routeMidpoint(r.points)).x}
                    cy={(e.bend ?? routeMidpoint(r.points)).y}
                    r={6 / view.k}
                    strokeWidth={1.6 / view.k}
                  >
                    <title>Drag to bend the arrow</title>
                  </circle>
                )}
              </g>
            );
          })}
          {board.strokes.map((s) => (
            <g key={s.id} data-ink={s.id} tabIndex={0} role="button" aria-label="Pen stroke">
              <polyline
                points={coords(s.points)}
                className="wb-stroke"
                stroke={selection.includes(s.id) ? "var(--color-focus)" : "var(--color-ink-2)"}
              />
              <polyline points={coords(s.points)} fill="none" stroke="transparent" strokeWidth={14 / view.k} />
            </g>
          ))}
          {guide?.mode === "ink" && <polyline points={coords(guide.points)} className="wb-stroke" stroke="var(--color-ink-2)" />}
          {guide?.mode === "arrow" && (
            <line
              x1={guide.start.x}
              y1={guide.start.y}
              x2={guide.last.x}
              y2={guide.last.y}
              stroke="var(--color-focus)"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          )}
          {guide && (guide.mode === "box" || guide.mode === "frame") && <rect {...area(guide.start, guide.last)} className="wb-outline" />}
        </g>
      </svg>
      {blank && tool === "select" && !panel && !readOnly && (
        <div className="wb-empty">
          <div className="wb-example" aria-hidden>
            <PanelIcon />
            <ArrowRight size={20} />
            <PartIcon />
            <ArrowRight size={20} />
            <DataIcon />
          </div>
          <h2>What connects to what?</h2>
          <p>Add a component or start from an example.</p>
          <div>
            {["Web app", "Image uploads"].map((label, i) => (
              <button
                key={label}
                onClick={() => {
                  const b = exampleBoard(i === 1);
                  editBoard(b);
                  showAll(b);
                  surface();
                }}
              >
                {label}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="wb-top">
        <div className="wb-panel wb-left">
          <Action
            icon={Plus}
            name="Add component"
            disabled={readOnly}
            active={panel === "parts"}
            onClick={() => setPanel(panel === "parts" ? null : "parts")}
          >
            <span>Component</span>
          </Action>
          <Action
            icon={Search}
            name="Find in whiteboard"
            active={panel === "find"}
            onClick={() => {
              setPanel(panel === "find" ? null : "find");
              setQuery("");
            }}
          />
        </div>
        <div className="wb-panel wb-tools" role="toolbar" aria-label="Drawing tools">
          {tools.map(([t, name, icon]) => (
            <Action key={t} name={name} icon={icon} active={t === tool} disabled={readOnly && t !== "hand"} onClick={() => useTool(t)} />
          ))}
        </div>
        <div className="wb-panel wb-right">
          <span className="wb-status" role="status" aria-live="polite">
            {session.error || session.conflict ? "Not saved" : busy ? "Saving…" : "Saved"}
          </span>
          <Action icon={History} name="Versions" disabled={busy} active={panel === "history"} onClick={() => void history()}>
            <span>Versions</span>
          </Action>
          <Action icon={Download} name="Export as SVG" onClick={download}>
            <span>Export</span>
          </Action>
        </div>
      </div>
      {panel === "parts" && <Library add={(type, name) => add(type, { name })} close={close} recent={recent} />}
      {panel === "find" && (
        <div className="wb-panel wb-find">
          <div className="wb-search">
            <Search size={16} />
            <input
              aria-label="Find a part or arrow"
              placeholder="Find a part or arrow"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Action icon={X} name="Close search" onClick={close} />
          </div>
          <div className="wb-catalog">
            {[
              ...board.nodes.map((n) => ({ id: n.id, name: names.get(n.id) + " · " + whiteboardTypes[n.type] })),
              ...board.edges.map((e) => ({ id: e.id, name: arrowName(e) })),
            ]
              .filter((e) => e.name.toLowerCase().includes(query.toLowerCase()))
              .map((e) => (
                <button key={e.id} onClick={() => centerOn(e.id)}>
                  {e.name}
                </button>
              ))}
          </div>
        </div>
      )}
      {panel === "history" && (
        <div className="wb-panel wb-history">
          <div className="wb-search">
            <strong>Versions</strong>
            <Action autoFocus icon={X} name="Close versions" onClick={close} />
          </div>
          <div className="wb-catalog">
            {versions.map((v) => (
              <div key={v.number}>
                <button disabled={v.number === session.revision} onClick={() => setRestore(v.number)}>
                  <strong>v{v.number}</strong>
                  <span>
                    {v.madeBy || "You"} · {new Date(v.madeAt).toLocaleString()}
                  </span>
                </button>
                {restore === v.number && (
                  <div className="wb-restore">
                    <p>The current version will stay in history.</p>
                    <button
                      onClick={() => {
                        void session.save(v.number).then(() => showAll(session.board));
                        pick([]);
                        close();
                      }}
                    >
                      Restore version {v.number}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {panel === "trace" && (
        <div className="wb-panel wb-trace">
          <div className="wb-search">
            <strong>{traceKey && names.get(traceKey)}</strong>
            <Action autoFocus name="Close connections" icon={X} onClick={close} />
          </div>
          {edge && edge.from !== edge.to && (
            <div className="wb-ends">
              {[edge.from, edge.to].map((id, i) => (
                <button key={id} aria-pressed={id === traceKey} onClick={() => setTraceEnd(id)}>
                  {i ? "To" : "From"} {names.get(id)}
                </button>
              ))}
            </div>
          )}
          <div className="wb-catalog">
            {["Outgoing", "Incoming"].map((text, i) => {
              const links = related.filter((e) => (i ? e.to : e.from) === traceKey);
              return (
                links.length > 0 && (
                  <section key={text}>
                    <h3>{text}</h3>
                    {links.map((e) => (
                      <button key={e.id} onClick={() => centerOn(i ? e.from : e.to, e.id)}>
                        {arrowName(e)}
                      </button>
                    ))}
                  </section>
                )
              );
            })}
          </div>
        </div>
      )}
      <div className="wb-bottom">
        <div className="wb-panel">
          <Action
            icon={Undo2}
            name="Undo"
            disabled={!session.canUndo || readOnly}
            onClick={() => {
              session.undo();
              pick([]);
            }}
          />
          <Action
            icon={Redo2}
            name="Redo"
            disabled={!session.canRedo || readOnly}
            onClick={() => {
              session.redo();
              pick([]);
            }}
          />
        </div>
        {tool !== "select" && (
          <div className="wb-panel wb-context">
            <span>
              {tool === "connect"
                ? source
                  ? "Choose the destination"
                  : "Choose the source"
                : tool === "pen"
                  ? "Draw on the canvas"
                  : tool === "frame"
                    ? "Drag around the parts"
                    : tool === "hand"
                      ? "Drag to pan"
                      : "Choose a spot for text"}
            </span>
            <Action name="Done" icon={Check} onClick={reset} />
          </div>
        )}
        {tool === "select" && selection.length > 0 && !editing && !readOnly && (
          <div className="wb-panel wb-context">
            {edge ? (
              <>
                <span className="wb-route" title={arrowName(edge)}>
                  {arrowName(edge)}
                </span>
                {traceControls}
                <Action
                  name="Reverse arrow"
                  icon={ArrowLeftRight}
                  onClick={() => update({ edges: [{ id: edge.id, from: edge.to, to: edge.from }] })}
                />
                {edge.bend && (
                  <Action name="Automatic path" icon={CornerDownRight} onClick={() => update({ edges: [{ id: edge.id, bend: null }] })} />
                )}
              </>
            ) : node ? (
              <>
                <span className="wb-route">{names.get(node.id)}</span>
                <Action name="Connect from here" icon={CornerDownRight} onClick={() => useTool("connect")} />
                {traceControls}
              </>
            ) : (
              <span>{selection.length} selected</span>
            )}
            {(node || edge) && <Action name={edge ? "Label arrow" : "Rename part"} icon={Pencil} onClick={() => rename()} />}
            {selected.length > 1 && (
              <>
                <Action name="Align left" icon={AlignStartVertical} onClick={() => align("x")} />
                <Action name="Align top" icon={AlignStartHorizontal} onClick={() => align("y")} />
              </>
            )}
            {!edge && <Action name="Duplicate" icon={Copy} onClick={duplicate} />}
            <Action name="Delete selection" icon={Trash2} onClick={remove} />
            <Action name="Clear selection" icon={X} onClick={() => pick([])} />
          </div>
        )}
        <div className="wb-panel wb-view">
          <Action name="Zoom out" icon={Minus} onClick={() => zoom(view.k / 1.25)} />
          <Action name="Actual size" onClick={() => zoom(1)}>
            {Math.round(view.k * 100)}%
          </Action>
          <Action name="Zoom in" icon={Plus} onClick={() => zoom(view.k * 1.25)} />
          <Action name="Fit drawing" icon={Maximize} onClick={() => showAll()}>
            <span>Fit</span>
          </Action>
        </div>
      </div>
      {editing && editPoint && (
        <form
          className="wb-panel wb-edit"
          key={editing.id}
          style={{
            left: "clamp(156px, " + (view.x + editPoint.x * view.k) + "px, 100% - 156px)",
            top: "clamp(30px, " + (view.y + editPoint.y * view.k) + "px, 100% - 30px)",
          }}
          onSubmit={(e) => {
            e.preventDefault();
            finish();
          }}
        >
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            aria-label={editNode ? "Part name" : "Arrow label"}
            maxLength={editNode ? 500 : 140}
            placeholder={editNode ? "Name" : "Action or protocol"}
            value={editing.value}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelLabel();
              }
            }}
            onBlur={(e) => {
              if (!e.currentTarget.parentElement?.contains(e.relatedTarget)) finish();
            }}
          />
          <Action name="Apply label" type="submit" icon={Check} />
          <Action name="Cancel label" icon={X} onClick={cancelLabel} />
        </form>
      )}
      {session.conflict ? (
        <div className="wb-alert" role="alert">
          <span>{compare ? "Saved drawing" : "Another edit reached this whiteboard first. Your draft stays in this tab."}</span>
          <button
            onClick={() => {
              setCompare(!compare);
              pick([]);
              showAll(compare ? session.board : session.conflict?.content);
            }}
          >
            {compare ? "Show my draft" : "Compare saved drawing"}
          </button>
          {!compare && <button onClick={download}>Download draft</button>}
          {!compare && (
            <button
              disabled={session.writing}
              onClick={async () => {
                try {
                  const saved = await session.copyDraft(groupId);
                  if (saved && stage.current) store.showItem(groupId, saved);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Save draft as copy
            </button>
          )}
          {error && <span>{error}</span>}
          {compare && (
            <button
              onClick={() => {
                session.useSaved();
                setCompare(false);
                pick([]);
              }}
            >
              Use saved drawing
            </button>
          )}
        </div>
      ) : (
        issue && (
          <div className="wb-alert" role="alert">
            {issue}
            {session.error ? (
              <button onClick={() => void session.retry()}>Retry</button>
            ) : (
              <Action name="Dismiss" icon={X} onClick={() => setError("")} />
            )}
          </div>
        )
      )}
    </div>
  );
}

function routeMidpoint(points: Point[]) {
  let longest = 0,
    mid = points[0]!;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      length = Math.hypot(a.x - b.x, a.y - b.y);
    if (length > longest) {
      longest = length;
      mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return mid;
}
