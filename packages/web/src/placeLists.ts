import { useEffect, useState } from "react";
import type { BoardDoc } from "@catervas/core";

/**
 * The lists of the Pages and Whiteboards columns beside the rail (the owner's wish of 22 November): the column names a list, and the dashboard beside it shows that list.
 */
export type PagesList = "all" | "mine" | "pinned" | "recent";
export type BoardsList = "all" | "pinned";

/** How recent a change must be for a page to be in the Recent list. */
export const RECENT_DAYS = 7;

let pagesList: PagesList = "all";
let filesList: PagesList = "all";
let boardsList: BoardsList = "all";
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

export function setPagesList(list: PagesList): void {
  pagesList = list;
  tell();
}

/** The Sheets column has the same lists as the Pages column. */
export function setFilesList(list: PagesList): void {
  filesList = list;
  tell();
}

export function setBoardsList(list: BoardsList): void {
  boardsList = list;
  tell();
}

function useShared<T>(read: () => T): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const listener = () => setValue(read);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [read]);
  return value;
}

const readPages = () => pagesList;
const readBoards = () => boardsList;
const readFiles = () => filesList;

/** The list the Pages column has chosen. */
export function usePagesList(): PagesList {
  return useShared(readPages);
}

/** The list the Sheets column has chosen. */
export function useFilesList(): PagesList {
  return useShared(readFiles);
}

/** The list the Whiteboards column has chosen. */
export function useBoardsList(): BoardsList {
  return useShared(readBoards);
}

/**
 * The first lines of a page as plain words, for a card that lets them be read from outside: headings, list marks,
 * links, emphasis and formulas give way to their words, and pages inside it are left out.
 */
export function pageExcerpt(markdown: string, max = 220, name?: string): string {
  const all = markdown.split("\n");
  // A first heading that only repeats the page's name, which the card shows already, is left out.
  const first = all.findIndex((line) => line.trim() !== "");
  if (name !== undefined && first >= 0 && all[first]!.trim().replace(/^#{1,6}\s+/, "") === name.trim() && /^#{1,6}\s/.test(all[first]!.trim())) all.splice(first, 1);
  const lines = all
    .map((line) => line.trim())
    // A page inside this one, a rule, a table's border and a fenced block's fence carry no words worth showing.
    .filter((line) => line !== "" && !line.startsWith("↳") && !/^(-{3,}|\*{3,}|_{3,})$/.test(line) && !/^\|?[\s:|-]+\|?$/.test(line) && !line.startsWith("```"))
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, (_, name: string) => name.split("/").pop() ?? name)
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|\*|_|~~|`)(.+?)\1/g, "$2")
        .replace(/\$([^$]+)\$/g, "$1")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "");
  const text = lines.join(" ");
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** A shape of a whiteboard's preview, in the board's own units. */
export interface PreviewShape {
  x: number;
  y: number;
  width: number;
  height: number;
  /** A note is filled, a frame (a workflow or a group) is only outlined, anything else is a plain box. */
  tone: "note" | "frame" | "box";
}

/** An arrow of a whiteboard's preview, from the middle of one box to the middle of the other. */
export interface PreviewLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** How many shapes a preview draws at most, so a large board stays quick to show. */
const PREVIEW_SHAPES = 400;

/**
 * A small picture of what is drawn on a whiteboard: each note, box and workflow as a rectangle where it stands,
 * and the box around all of them as the picture's frame, with a margin. An empty board gives nothing.
 */
export function boardPreview(doc: BoardDoc | undefined): { viewBox: string; shapes: PreviewShape[]; lines: PreviewLine[] } | null {
  if (!doc) return null;
  const shapes: PreviewShape[] = [
    ...doc.workflows.map((workflow) => ({ x: workflow.x, y: workflow.y, width: workflow.width, height: workflow.height, tone: "frame" as const })),
    ...doc.items.map((item) => ({
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      tone: item.kind === "note" ? ("note" as const) : item.kind === "group" ? ("frame" as const) : ("box" as const),
    })),
  ].slice(0, PREVIEW_SHAPES);
  if (shapes.length === 0) return null;
  const left = Math.min(...shapes.map((shape) => shape.x));
  const top = Math.min(...shapes.map((shape) => shape.y));
  const right = Math.max(...shapes.map((shape) => shape.x + shape.width));
  const bottom = Math.max(...shapes.map((shape) => shape.y + shape.height));
  const margin = Math.max(right - left, bottom - top) * 0.06 + 8;
  // Each arrow as a straight line between the middles of the two boxes it joins.
  const middles = new Map(doc.items.map((item) => [item.id, { x: item.x + item.width / 2, y: item.y + item.height / 2 }]));
  const lines = doc.arrows.slice(0, PREVIEW_SHAPES).flatMap((arrow) => {
    const from = middles.get(arrow.from);
    const to = middles.get(arrow.to);
    return from && to ? [{ x1: from.x, y1: from.y, x2: to.x, y2: to.y }] : [];
  });
  return {
    viewBox: `${left - margin} ${top - margin} ${right - left + margin * 2} ${bottom - top + margin * 2}`,
    shapes,
    lines,
  };
}
