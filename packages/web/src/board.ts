import type { Edge, Node } from "@xyflow/react";
import {
  canLink,
  facingSides,
  FRAME_PAD,
  linkSides,
  STEP_SIZE,
  exitsOf,
  EXIT_LABELS,
  type BoardArrow,
  type Box,
  type BoardDoc,
  type BoardItem,
  type BoardScope,
  type BoardShape,
  sideMiddle,
  type BoardSide,
  type LinkExit,
  type StepKind,
  type Workflow,
  type WorkflowLink,
  type WorkflowStep,
} from "@catervas/core";

/**
 * The parts of the whiteboard that are plain logic and need no screen: making
 * new things, choosing where an arrow joins, and undo. They are kept here so
 * they can be tested without a browser.
 */

export type ItemKind = BoardItem["kind"];

/** How big a new thing is when it is first put on the board. */
export const NEW_SIZE: Record<ItemKind, { width: number; height: number }> = {
  note: { width: 220, height: 140 },
  text: { width: 240, height: 44 },
  shape: { width: 160, height: 100 },
  group: { width: 360, height: 240 },
};

/** The words for each shape, as the toolbar and the selection bar show them. */
export const SHAPE_NAMES: Record<BoardShape, string> = {
  rectangle: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  database: "Database",
  bucket: "Storage bucket",
  queue: "Queue",
  cloud: "Cloud service",
  document: "Document",
  person: "Person",
  server: "Server",
  function: "Function",
  "durable-object": "Durable Object",
  cache: "Cache",
  "load-balancer": "Load balancer",
  gateway: "API gateway",
  browser: "Website or browser",
  phone: "Phone app",
  container: "Container",
  timer: "Timer or schedule",
  secrets: "Secret store",
  cdn: "Content delivery network",
  events: "Event stream",
  worker: "Background worker",
  vm: "Virtual machine",
  disk: "Disk",
  warehouse: "Data warehouse",
  search: "Search index",
  firewall: "Firewall",
  dns: "DNS",
  auth: "Sign-in service",
  email: "Email",
  ai: "AI model",
  monitoring: "Monitoring",
  logo: "Technology logo",
};

/** The key a board is kept under in the dashboard's store. */
export function boardKey(scope: BoardScope): string {
  return `${scope.kind}:${scope.id}`;
}

/** A short id that is unique enough for one board. */
export function newBoardId(prefix: "i" | "a" | "w" | "s" | "l"): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${random}`;
}

/** A new thing of the given kind, centred on a point. */
export function newItem(kind: ItemKind, centre: { x: number; y: number }, shape: BoardShape = "rounded"): BoardItem {
  const { width, height } = NEW_SIZE[kind];
  return {
    id: newBoardId("i"),
    kind,
    ...(kind === "shape" && { shape }),
    x: Math.round(centre.x - width / 2),
    y: Math.round(centre.y - height / 2),
    width,
    height,
    text: "",
    tone: "plain",
  };
}

export { facingSides, linkSides, type Box } from "@catervas/core";

/** A new arrow between two things on a board. */
export function newArrow(doc: BoardDoc, fromId: string, toId: string): BoardArrow | null {
  const from = doc.items.find((item) => item.id === fromId);
  const to = doc.items.find((item) => item.id === toId);
  if (!from || !to || from.id === to.id) return null;
  return { id: newBoardId("a"), from: from.id, to: to.id, ...facingSides(from, to), label: "" };
}

/**
 * Take things off the board, with every arrow that touched them. The ids can
 * be of notes, shapes, whole workflows or steps; a workflow goes with its steps.
 */
export function removeFromBoard(doc: BoardDoc, itemIds: string[], arrowIds: string[] = []): BoardDoc {
  const items = new Set(itemIds);
  const arrows = new Set(arrowIds);
  return {
    // A box whose group was deleted stays, outside any group.
    items: doc.items
      .filter((item) => !items.has(item.id))
      .map((item) => {
        if (item.group === undefined || !items.has(item.group)) return item;
        const { group: _gone, ...rest } = item;
        return rest;
      }),
    arrows: doc.arrows.filter((arrow) => !arrows.has(arrow.id) && !items.has(arrow.from) && !items.has(arrow.to)),
    workflows: doc.workflows
      .filter((workflow) => !items.has(workflow.id))
      .map((workflow) => ({
        ...workflow,
        steps: workflow.steps.filter((step) => !items.has(step.id)),
        links: workflow.links.filter((link) => !arrows.has(link.id) && !items.has(link.from) && !items.has(link.to)),
      })),
  };
}

/**
 * Whether two boards hold exactly the same things. The order of the fields
 * inside a box or an arrow does not matter: a board that went to the daemon
 * and came back has the same things with its fields in another order.
 */
export function sameBoard(a: BoardDoc, b: BoardDoc): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>)
            .filter(([, field]) => field !== undefined)
            .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
        )
      : inner,
  );
}

// ---- what React Flow draws, and back to a board ------------------------------

export type ItemData = { item: BoardItem };
export type FrameData = { workflow: Workflow };
export type StepData = { step: WorkflowStep; workflowId: string };
export type ItemNode = Node<ItemData, "note" | "text" | "shape" | "area">;
export type FrameNode = Node<FrameData, "workflow">;
export type StepNode = Node<StepData, "step">;
export type BoardNode = ItemNode | FrameNode | StepNode;
export type ArrowData = { label: string; drawing?: string; by?: string; route?: BoardArrow["route"] };
export type LinkData = { exit: LinkExit; repeat: boolean; workflowId: string };
export type ArrowEdge = Edge<ArrowData, "arrow">;
export type LinkEdge = Edge<LinkData, "link">;
export type BoardEdge = ArrowEdge | LinkEdge;

/** React Flow's name for a closed arrowhead. */
const ARROWHEAD = "arrowclosed" as const;

/**
 * Everything on the board as React Flow draws it. A workflow is a frame and
 * its steps sit inside it, placed from the frame's corner; React Flow needs a
 * frame to come before its steps in the list.
 */
export function toNodes(doc: BoardDoc, selected: Set<string> = new Set()): BoardNode[] {
  const nodes: BoardNode[] = [];
  for (const workflow of doc.workflows) {
    nodes.push({
      id: workflow.id,
      type: "workflow",
      position: { x: workflow.x, y: workflow.y },
      width: workflow.width,
      height: workflow.height,
      data: { workflow },
      selected: selected.has(workflow.id),
      zIndex: -1,
    });
    for (const step of workflow.steps) {
      nodes.push({
        id: step.id,
        type: "step",
        parentId: workflow.id,
        extent: "parent",
        position: { x: step.x, y: step.y },
        width: step.width,
        height: step.height,
        data: { step, workflowId: workflow.id },
        selected: selected.has(step.id),
      });
    }
  }
  // A group is drawn behind the boxes in it, and its boxes move with it, so
  // React Flow needs it first and its boxes placed from its corner.
  const groups = new Map(doc.items.filter((item) => item.kind === "group").map((item) => [item.id, item]));
  for (const item of groups.values()) {
    nodes.push({
      id: item.id,
      type: "area",
      position: { x: item.x, y: item.y },
      width: item.width,
      height: item.height,
      data: { item },
      selected: selected.has(item.id),
      zIndex: -1,
    });
  }
  for (const item of doc.items) {
    if (item.kind === "group") continue;
    const group = item.group === undefined ? undefined : groups.get(item.group);
    nodes.push({
      id: item.id,
      type: item.kind,
      ...(group && { parentId: group.id }),
      position: group ? { x: item.x - group.x, y: item.y - group.y } : { x: item.x, y: item.y },
      width: item.width,
      height: item.height,
      data: { item },
      selected: selected.has(item.id),
    });
  }
  return nodes;
}

/**
 * The sides an arrow joins. An arrow saved without them, such as one made by
 * an older version, joins the sides of its two boxes that face each other;
 * otherwise React Flow would join both at their top.
 */
function sidesOf(
  line: { fromSide?: BoardSide; toSide?: BoardSide },
  from: Box | undefined,
  to: Box | undefined,
): { sourceHandle: string | null; targetHandle: string | null } {
  const facing = from && to ? facingSides(from, to) : null;
  return { sourceHandle: line.fromSide ?? facing?.fromSide ?? null, targetHandle: line.toSide ?? facing?.toSide ?? null };
}

function linkSidesOf(
  line: { fromSide?: BoardSide; toSide?: BoardSide },
  from: Box | undefined,
  to: Box | undefined,
): { sourceHandle: string | null; targetHandle: string | null } {
  const sides = from && to ? linkSides(from, to) : null;
  return { sourceHandle: line.fromSide ?? sides?.fromSide ?? null, targetHandle: line.toSide ?? sides?.toSide ?? null };
}

export function toEdges(doc: BoardDoc, selected: Set<string> = new Set()): BoardEdge[] {
  const marker = { type: ARROWHEAD as never, width: 18, height: 18 };
  const items = new Map(doc.items.map((item) => [item.id, item]));
  const edges: BoardEdge[] = doc.arrows.map((arrow) => ({
    id: arrow.id,
    type: "arrow" as const,
    source: arrow.from,
    target: arrow.to,
    ...sidesOf(arrow, items.get(arrow.from), items.get(arrow.to)),
    markerEnd: marker,
    data: {
      label: arrow.label,
      ...(arrow.drawing && { drawing: arrow.drawing }),
      ...(arrow.by && { by: arrow.by }),
      ...(arrow.route && { route: arrow.route }),
    },
    selected: selected.has(arrow.id),
  }));
  for (const workflow of doc.workflows) {
    const steps = new Map(workflow.steps.map((step) => [step.id, step]));
    for (const link of workflow.links) {
      edges.push({
        id: link.id,
        type: "link" as const,
        source: link.from,
        target: link.to,
        ...linkSidesOf(link, steps.get(link.from), steps.get(link.to)),
        markerEnd: marker,
        data: { exit: link.exit, repeat: link.repeat, workflowId: workflow.id },
        selected: selected.has(link.id),
      });
    }
  }
  return edges;
}

const size = (node: BoardNode, fallback: { width: number; height: number }) => ({
  width: Math.round(node.width ?? node.measured?.width ?? fallback.width),
  height: Math.round(node.height ?? node.measured?.height ?? fallback.height),
});

/** The board as it now stands on the canvas. */
export function toDoc(nodes: BoardNode[], edges: BoardEdge[]): BoardDoc {
  const items: BoardItem[] = [];
  const workflows: Workflow[] = [];
  const steps = new Map<string, WorkflowStep[]>();
  for (const node of nodes) {
    const position = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
    if (node.type === "workflow") {
      const { workflow } = node.data as FrameData;
      workflows.push({ ...workflow, ...position, ...size(node, workflow), steps: [], links: [] });
    } else if (node.type === "step") {
      const { step, workflowId } = node.data as StepData;
      const list = steps.get(workflowId) ?? [];
      list.push({ ...step, ...position, ...size(node, step) });
      steps.set(workflowId, list);
    } else {
      const { item } = node.data as ItemData;
      items.push({ ...item, ...position, ...size(node, item) });
    }
  }
  // A box in a group is placed from the group's corner on the canvas; the board keeps it from the board's.
  const placedGroups = new Map(items.filter((item) => item.kind === "group").map((item) => [item.id, item]));
  for (const [at, item] of items.entries()) {
    const node = nodes.find((each) => each.id === item.id);
    const group = node?.parentId ? placedGroups.get(node.parentId) : undefined;
    if (!group) continue;
    const placed = { ...item, x: item.x + group.x, y: item.y + group.y };
    // A box dragged out of its group leaves it.
    const middle = { x: placed.x + placed.width / 2, y: placed.y + placed.height / 2 };
    const outside = middle.x < group.x || middle.x > group.x + group.width || middle.y < group.y || middle.y > group.y + group.height;
    if (outside) {
      const { group: _left, ...rest } = placed;
      items[at] = rest;
    } else {
      items[at] = placed;
    }
  }
  const arrows: BoardArrow[] = [];
  const links = new Map<string, WorkflowLink[]>();
  for (const edge of edges) {
    const sides: Partial<Pick<BoardArrow, "fromSide" | "toSide">> = {};
    if (edge.sourceHandle) sides.fromSide = edge.sourceHandle as BoardSide;
    if (edge.targetHandle) sides.toSide = edge.targetHandle as BoardSide;
    if (edge.type === "link") {
      const data = edge.data as LinkData;
      const list = links.get(data.workflowId) ?? [];
      list.push({ id: edge.id, from: edge.source, to: edge.target, exit: data.exit, repeat: data.repeat, ...sides });
      links.set(data.workflowId, list);
    } else {
      const data = edge.data as ArrowData | undefined;
      // An arrow an agent drew keeps the drawing it belongs to and who drew it.
      const drawn: Partial<Pick<BoardArrow, "drawing" | "by">> = {};
      if (data?.drawing) drawn.drawing = data.drawing;
      if (data?.by) drawn.by = data.by;
      arrows.push({ id: edge.id, from: edge.source, to: edge.target, label: data?.label ?? "", ...sides, ...drawn, ...(data?.route && { route: data.route }) });
    }
  }
  for (const workflow of workflows) {
    workflow.steps = steps.get(workflow.id) ?? [];
    const ids = new Set(workflow.steps.map((step) => step.id));
    workflow.links = (links.get(workflow.id) ?? []).filter((link) => ids.has(link.from) && ids.has(link.to));
  }
  return { items, arrows: arrows.map((arrow) => fitRoute(arrow, items)), workflows };
}

/**
 * Keep an arrow's worked-out path only while it still fits its boxes. When
 * both of its boxes moved by the same amount, such as when their group was
 * moved, the path moves with them. When only one moved, the path no longer
 * fits, and the arrow goes back to a plain curve between its boxes.
 */
export function fitRoute(arrow: BoardArrow, items: BoardItem[]): BoardArrow {
  if (!arrow.route || !arrow.fromSide || !arrow.toSide) return arrow;
  const from = items.find((item) => item.id === arrow.from);
  const to = items.find((item) => item.id === arrow.to);
  const { points, label } = arrow.route;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (from && to) {
    const start = sideMiddle(from, arrow.fromSide);
    const end = sideMiddle(to, arrow.toSide);
    const dx = start.x - first.x;
    const dy = start.y - first.y;
    if (Math.abs(end.x - last.x - dx) < 1 && Math.abs(end.y - last.y - dy) < 1) {
      if (dx === 0 && dy === 0) return arrow;
      const move = (point: { x: number; y: number }) => ({ x: point.x + dx, y: point.y + dy });
      return { ...arrow, route: { points: points.map(move), ...(label && { label: move(label) }) } };
    }
  }
  const { route: _stale, ...rest } = arrow;
  return rest;
}

// ---- workflows ---------------------------------------------------------------

export { STEP_SIZE } from "@catervas/core";

function newStep(kind: StepKind, x: number, y: number): WorkflowStep {
  return {
    id: newBoardId("s"),
    kind,
    x: Math.round(x),
    y: Math.round(y),
    ...STEP_SIZE[kind],
    title: "",
    instructions: "",
    allowChanges: false,
    agentId: null,
    ...(kind === "wake" && { schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" } }),
  };
}

/** A new workflow centred on a point: a frame holding Wake up joined to End. */
export function newWorkflow(centre: { x: number; y: number }): Workflow {
  const width = 520;
  const height = 380;
  const wake = newStep("wake", (width - STEP_SIZE.wake.width) / 2, FRAME_PAD.top);
  const end = newStep("end", (width - STEP_SIZE.end.width) / 2, height - FRAME_PAD.bottom - STEP_SIZE.end.height);
  return {
    id: newBoardId("w"),
    name: "New workflow",
    x: Math.round(centre.x - width / 2),
    y: Math.round(centre.y - height / 2),
    width,
    height,
    runnerId: null,
    needs: [],
    steps: [wake, end],
    links: [{ id: newBoardId("l"), from: wake.id, to: end.id, exit: "next", repeat: false, fromSide: "bottom", toSide: "top" }],
  };
}

/**
 * Add a step to a workflow. After a chosen step, the new one is joined to it.
 * If the chosen step already led somewhere through its only way out, the new
 * step goes in between, below it, and the steps below move down to make room.
 * A step that takes a Check's or an Ask a person's second or third way out
 * goes to the right, so the two paths stand side by side. With nothing
 * chosen, the step goes below the lowest one. The frame grows to hold it.
 */
export function addStep(workflow: Workflow, kind: StepKind, afterId: string | null): { workflow: Workflow; stepId: string } {
  const after = workflow.steps.find((step) => step.id === afterId) ?? null;
  const size = STEP_SIZE[kind];
  const gap = 40;
  let links = [...workflow.links];
  let steps = [...workflow.steps];
  let step: WorkflowStep;
  if (!after || kind === "note" || after.kind === "end" || after.kind === "note") {
    const lowest = workflow.steps.reduce((bottom, each) => Math.max(bottom, each.y + each.height), FRAME_PAD.top - gap);
    const x = after ? after.x + (after.width - size.width) / 2 : (workflow.width - size.width) / 2;
    step = newStep(kind, Math.max(FRAME_PAD.side / 2, x), after && kind === "note" ? after.y : lowest + gap);
    if (after && kind === "note") step.x = after.x + after.width + gap;
  } else {
    const exits = exitsOf(after);
    const taken = exits.length === 1 ? links.find((link) => link.from === after.id && link.exit === exits[0] && !link.repeat) : undefined;
    const placeholder = newStep(kind, 0, 0);
    const allowed = taken ? null : canLink({ ...workflow, steps: [...steps, placeholder] }, after.id, placeholder.id);
    const beside = allowed?.ok === true && exits.indexOf(allowed.exit) > 0;
    if (beside) {
      // A second or third way out: to the right of the step, at the same height as the path below it.
      const index = exits.indexOf((allowed as { exit: LinkExit }).exit);
      step = newStep(kind, after.x + (after.width + gap) * index + (after.width - size.width) / 2, after.y + after.height + gap);
    } else {
      // Below the step, moving everything under it down.
      const top = after.y + after.height + gap;
      step = newStep(kind, after.x + (after.width - size.width) / 2, top);
      steps = steps.map((other) => (other.y >= top ? { ...other, y: other.y + size.height + gap } : other));
    }
    steps.push(step);
    if (taken && exitsOf(step).length > 0) {
      // In between: the chosen step now leads to the new one, and the new one to where it led before.
      links = links.map((link) => (link === taken ? { ...link, to: step.id, fromSide: undefined, toSide: undefined } : link));
      links.push({ id: newBoardId("l"), from: step.id, to: taken.to, exit: exitsOf(step)[0]!, repeat: false });
    } else if (taken) {
      // An End after a step that already led somewhere: it cannot go in between, so it stands on its own.
    } else if (allowed?.ok) {
      links.push({ id: newBoardId("l"), from: after.id, to: step.id, exit: allowed.exit, repeat: false });
    }
    steps.pop();
  }
  const all = [...steps, step];
  // Arrows touching a step that moved, and arrows that are new or now point
  // elsewhere, are drawn between the sides that now face each other. Other
  // arrows keep the sides they were given, such as one routed by hand.
  const before = new Map(workflow.steps.map((each) => [each.id, each]));
  const moved = new Set(all.filter((each) => before.get(each.id)?.y !== each.y || !before.has(each.id)).map((each) => each.id));
  const oldLinks = new Map(workflow.links.map((link) => [link.id, link]));
  const byId = new Map(all.map((each) => [each.id, each]));
  links = links.map((link) => {
    const old = oldLinks.get(link.id);
    const touched = !old || old.to !== link.to || moved.has(link.from) || moved.has(link.to);
    return touched ? { ...link, ...linkSides(byId.get(link.from)!, byId.get(link.to)!) } : link;
  });
  const right = all.reduce((most, each) => Math.max(most, each.x + each.width), 0) + FRAME_PAD.side;
  const bottom = all.reduce((most, each) => Math.max(most, each.y + each.height), 0) + FRAME_PAD.bottom;
  return {
    workflow: { ...workflow, steps: all, links, width: Math.max(workflow.width, right), height: Math.max(workflow.height, bottom) },
    stepId: step.id,
  };
}

/** The words an arrow of a workflow carries. */
export function linkLabel(data: Pick<LinkData, "exit" | "repeat">): string {
  const words = EXIT_LABELS[data.exit];
  if (!data.repeat) return words;
  return words ? `${words} · repeat` : "repeat";
}

/** How a job that wakes for pull request comments reads: "When someone comments on a pull request in acme/website". */
export function pullRequestCommentWords(wake: { repository?: string | null }): string {
  return `When someone comments on a pull request${wake.repository ? ` in ${wake.repository}` : ""}`;
}

/** The mailbox a job that wakes for each email watches: an address of the workspace's own domains, or a folder of its Outlook mailbox. */
export interface EmailWakeWords {
  address?: string | null;
  folder?: string;
  from?: string[];
  subject?: string[];
}

/** How a job that wakes for each email reads: "When an email arrives at support@acme.com from acme.com". */
export function emailWakeWords(wake: EmailWakeWords): string {
  const folder = wake.folder && wake.folder.toLowerCase() !== "inbox" ? wake.folder : "Inbox";
  const where = wake.address ? `at ${wake.address}` : `in ${folder} of the Outlook mailbox`;
  const from = wake.from && wake.from.length > 0 ? ` from ${wake.from.join(", ")}` : "";
  const words = wake.subject && wake.subject.length > 0 ? ` with ${wake.subject.map((word) => `"${word}"`).join(" or ")} in the subject` : "";
  return `When an email arrives ${where}${from}${words}`;
}

/** How a workflow's schedule reads, such as "Weekdays at 07:00". */
export function scheduleWords(
  schedule: { days: number[]; time: string; everyMinutes?: number | undefined } | undefined,
  card?: { column: string },
  pullRequestComment?: { repository?: string | null },
  email?: EmailWakeWords,
): string {
  // A job that wakes each time a card lands in a column, or each time someone comments on a pull request (card kcard_716c18fa97).
  if (card) return `When a card lands in ${card.column}`;
  if (pullRequestComment) return pullRequestCommentWords(pullRequestComment);
  if (email) return emailWakeWords(email);
  if (!schedule) return "No schedule";
  const days = [...new Set(schedule.days)].sort();
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const which =
    days.length === 7
      ? "Every day"
      : days.length === 0
        ? "No days chosen"
        : days.join() === "1,2,3,4,5"
          ? "Weekdays"
          : days.join() === "0,6"
            ? "Weekends"
            : days.map((day) => names[day]).join(", ");
  if (days.length > 0 && schedule.everyMinutes) {
    const every = schedule.everyMinutes === 1 ? "Every minute" : `Every ${schedule.everyMinutes} minutes`;
    return days.length === 7 ? every : `${every}, ${which.toLowerCase()}`;
  }
  return days.length === 0 ? which : `${which} at ${schedule.time}`;
}

/**
 * Undo and redo, as in a document. Each finished change is recorded once: a
 * drag is one change when the box is let go, not one per pixel it moved.
 */
export class BoardHistory {
  private past: BoardDoc[] = [];
  private future: BoardDoc[] = [];

  constructor(private readonly limit = 200) {}

  /** Record the board as it was before a change. A new change ends what could be redone. */
  record(before: BoardDoc): void {
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** The board as it was before the last change, or null when there is nothing to undo. */
  undo(current: BoardDoc): BoardDoc | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(current);
    return previous;
  }

  redo(current: BoardDoc): BoardDoc | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }

  /** Forget everything, for when the board is replaced by a change made elsewhere. */
  clear(): void {
    this.past = [];
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}

// ---- arrows that follow a worked-out path ---------------------------------------

type Point = { x: number; y: number };

/**
 * A smooth curve through a list of points, the kind drawing programs call a
 * B-spline: it starts at the first point, ends at the last, and bends gently
 * toward the points between, so a path with corners reads as one flowing line.
 * The steps follow the well-known "basis" curve of the d3 drawing library.
 */
export function smoothPath(points: Point[]): string {
  let path = "";
  let x0 = NaN;
  let y0 = NaN;
  let x1 = NaN;
  let y1 = NaN;
  let seen = 0;
  const curve = (x: number, y: number) => {
    path += ` C${(2 * x0 + x1) / 3},${(2 * y0 + y1) / 3} ${(x0 + 2 * x1) / 3},${(y0 + 2 * y1) / 3} ${(x0 + 4 * x1 + x) / 6},${(y0 + 4 * y1 + y) / 6}`;
  };
  for (const { x, y } of points) {
    if (seen === 0) {
      path = `M${x},${y}`;
      seen = 1;
    } else if (seen === 1) {
      seen = 2;
    } else {
      if (seen === 2) {
        path += ` L${(5 * x0 + x1) / 6},${(5 * y0 + y1) / 6}`;
        seen = 3;
      }
      curve(x, y);
    }
    x0 = x1;
    y0 = y1;
    x1 = x;
    y1 = y;
  }
  if (seen === 3) curve(x1, y1);
  if (seen >= 2) path += ` L${x1},${y1}`;
  return path;
}

/**
 * How to draw an arrow that has a worked-out path, given where its two ends
 * are on the canvas right now. While both ends are where the path expects
 * them, or have moved together, the arrow follows the path, starting and
 * ending exactly at its ends. When only one end moved, such as while one box
 * is being dragged, the path no longer fits and the answer is null, so the
 * arrow is drawn as a plain curve.
 */
export function followRoute(
  route: NonNullable<BoardArrow["route"]>,
  source: Point,
  target: Point,
): { path: string; label: Point } | null {
  const first = route.points[0]!;
  const last = route.points[route.points.length - 1]!;
  const start = { x: source.x - first.x, y: source.y - first.y };
  const end = { x: target.x - last.x, y: target.y - last.y };
  // The canvas puts an arrow's end at the outer edge of the dot on a box's side, about 4.5 pixels out, so a path from
  // a right side to a left side differs from its ends by about 9 pixels in all. Up to 12 is allowed: with the old
  // limit of 8, every such arrow was drawn as a plain curve instead of its path.
  if (Math.abs(start.x - end.x) > 12 || Math.abs(start.y - end.y) > 12) return null;
  const shift = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const middle = route.points.slice(1, -1).map((point) => ({ x: point.x + shift.x, y: point.y + shift.y }));
  const points = [source, ...middle, target];
  const label = route.label
    ? { x: route.label.x + shift.x, y: route.label.y + shift.y }
    : (points[Math.floor(points.length / 2)] ?? source);
  return { path: smoothPath(points), label };
}
