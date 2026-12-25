import { z } from "zod";
import { Workflow, WORKFLOW_LIMITS } from "./workflow.js";

/**
 * A whiteboard: notes, text, shapes and the arrows between them, saved as one
 * document. A workspace has one, and so does each agent that is in no
 * workspace.
 */

/** How many things one board may hold, so that a mistake cannot fill the database. */
export const BOARD_LIMITS = { items: 2000, arrows: 4000, text: 10_000, label: 200, size: 4000 } as const;

const Id = z.string().min(1).max(64);
/** A position on the board. Boards have no edge, but a number past this is a mistake. */
const Coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const Size = z.number().finite().min(8).max(BOARD_LIMITS.size);
const Point = z.object({ x: Coordinate, y: Coordinate });

/**
 * The shapes a box can have: four plain ones, and symbols for drawing how a
 * system is put together, such as a database, a storage bucket, a queue, a
 * server, a function, a Durable Object, a cache or a load balancer.
 */
export const BoardShape = z.enum([
  "rectangle",
  "rounded",
  "ellipse",
  "diamond",
  "database",
  "bucket",
  "queue",
  "cloud",
  "document",
  "person",
  // Added on 2026-11-19 at the owner's request, for drawing systems in more detail.
  "server",
  "function",
  "durable-object",
  "cache",
  "load-balancer",
  "gateway",
  "browser",
  "phone",
  "container",
  "timer",
  "secrets",
  "cdn",
  "events",
  // Added on 2026-11-29 at the owner's request, with pictures for every symbol and technology logos.
  "worker",
  "vm",
  "disk",
  "warehouse",
  "search",
  "firewall",
  "dns",
  "auth",
  "email",
  "ai",
  "monitoring",
  /** A technology's logo on its own, such as Kubernetes, with the words under it. The logo is the box's `logo`. */
  "logo",
]);
export type BoardShape = z.infer<typeof BoardShape>;

/** The id of a technology's logo, such as "nodejs"; `logos.ts` lists those Catervas has. */
const LogoId = z.string().regex(/^[a-z0-9-]{1,40}$/, "A logo's id holds only small letters, digits and -, such as \"nodejs\".");

/**
 * How dark a thing is drawn. The brand kit keeps colour for state alone, so a
 * note can only be a lighter or darker grey.
 */
export const BoardTone = z.enum(["plain", "light", "dark"]);
export type BoardTone = z.infer<typeof BoardTone>;

export const BoardItem = z.object({
  id: Id,
  /**
   * A group is a labelled area that holds other boxes, such as "Where data is
   * kept"; its words are its title. Boxes in it name it in `group`.
   */
  kind: z.enum(["note", "text", "shape", "group"]),
  /** Only for shapes. */
  shape: BoardShape.optional(),
  /**
   * For shapes and groups: a technology's logo, by its id in `logos.ts`, such
   * as "kubernetes". A picture symbol carries it in the corner of its picture, a
   * plain shape above its words, the "logo" shape is the logo itself, and a
   * group shows it before its title, as a Kubernetes cluster or an AWS account
   * holding the boxes inside it. An
   * id Catervas does not know, such as one from a later version, is kept and
   * drawn as an empty logo.
   */
  logo: LogoId.optional(),
  x: Coordinate,
  y: Coordinate,
  width: Size,
  height: Size,
  text: z.string().max(BOARD_LIMITS.text).default(""),
  tone: BoardTone.default("plain"),
  /**
   * The drawing an agent made this part of, by the drawing's id. A drawing's
   * id is the id of its title, so the title carries its own id here. The
   * owner's own things have none.
   */
  drawing: Id.optional(),
  /** The group this box sits in, by the group's id. It moves with the group. */
  group: Id.optional(),
  /** The name of the agent that drew it. The owner's own things have none. */
  by: z.string().max(BOARD_LIMITS.label).optional(),
});
export type BoardItem = z.infer<typeof BoardItem>;

export const BoardSide = z.enum(["top", "right", "bottom", "left"]);
export type BoardSide = z.infer<typeof BoardSide>;

export const BoardArrow = z.object({
  id: Id,
  from: Id,
  to: Id,
  /** Which side of each thing the arrow leaves from and arrives at. */
  fromSide: BoardSide.optional(),
  toSide: BoardSide.optional(),
  label: z.string().max(BOARD_LIMITS.label).default(""),
  /**
   * The path Catervas worked out for an arrow of a drawing, so that it runs
   * through the gaps between boxes. The first and last points are where it
   * leaves and arrives. When one of its boxes is moved on its own, the path no
   * longer fits and the arrow is drawn as a plain curve; when both move
   * together, the path moves with them. `label` is where its words go.
   */
  route: z
    .object({
      points: z.array(Point).min(2).max(64),
      label: Point.optional(),
    })
    .optional(),
  /** As for a box: the drawing it is part of, and the agent that drew it. */
  drawing: Id.optional(),
  by: z.string().max(BOARD_LIMITS.label).optional(),
});
export type BoardArrow = z.infer<typeof BoardArrow>;

export const BoardDoc = z
  .object({
    items: z.array(BoardItem).max(BOARD_LIMITS.items).default([]),
    arrows: z.array(BoardArrow).max(BOARD_LIMITS.arrows).default([]),
    /** Workflows drawn on the board, each in its own frame. */
    workflows: z.array(Workflow).max(WORKFLOW_LIMITS.workflows).default([]),
  })
  .superRefine((doc, context) => {
    const issue = (message: string) => context.addIssue({ code: "custom", message });
    // Boxes, frames and steps share one set of ids on the canvas, and so do arrows and workflow arrows.
    const boxes = new Set<string>();
    const lines = new Set<string>();
    const add = (seen: Set<string>, id: string) => {
      if (seen.has(id)) issue(`Two things on the board have the id "${id}".`);
      seen.add(id);
    };
    for (const item of doc.items) add(boxes, item.id);
    for (const workflow of doc.workflows) {
      add(boxes, workflow.id);
      for (const step of workflow.steps) add(boxes, step.id);
    }
    const items = new Set(doc.items.map((item) => item.id));
    for (const arrow of doc.arrows) {
      add(lines, arrow.id);
      if (!items.has(arrow.from) || !items.has(arrow.to)) {
        issue("An arrow points at something that is not on the board, or joins a note to a workflow.");
      }
    }
    for (const workflow of doc.workflows) {
      const steps = new Set(workflow.steps.map((step) => step.id));
      for (const link of workflow.links) {
        add(lines, link.id);
        if (!steps.has(link.from) || !steps.has(link.to)) {
          issue(`An arrow in the workflow "${workflow.name}" points outside it.`);
        }
      }
    }
  });
export type BoardDoc = z.infer<typeof BoardDoc>;

/**
 * Which board it is. A workspace (a group, in the code) can have any number of
 * whiteboards, each named by its own id ("board"). An agent in no workspace
 * has exactly one, named by the agent's id ("agent").
 */
export const BoardScope = z.object({
  kind: z.enum(["board", "agent"]),
  id: z.string().min(1).max(200),
});
export type BoardScope = z.infer<typeof BoardScope>;

/** A whiteboard's name, such as "Whiteboard" or "Release plan". */
export const BoardName = z.string().trim().min(1, "A whiteboard needs a name.").max(BOARD_LIMITS.label);

/** Make a new whiteboard in a workspace. Without a name it is called "Whiteboard". */
export const CreateBoardInput = z.object({ name: BoardName.optional() });
export type CreateBoardInput = z.infer<typeof CreateBoardInput>;

export const RenameBoardInput = z.object({ name: BoardName });
export type RenameBoardInput = z.infer<typeof RenameBoardInput>;

export const SaveBoardInput = z.object({
  doc: BoardDoc,
  /**
   * The version the change was made on. A save made on an older version than
   * the one Catervas holds is refused, so that a tab that had not yet seen another
   * tab's change cannot quietly undo it.
   */
  version: z.number().int().min(0),
});
export type SaveBoardInput = z.infer<typeof SaveBoardInput>;
