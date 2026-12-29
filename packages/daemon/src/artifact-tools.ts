/**
 * The artifact tools of the workspace connection (plan "Artifacts", 19 December 2026): one set of nine tools for
 * documents, sheets, whiteboards and design systems. An artifact is named by its id, by a
 * name only one artifact has, or by its path through the artifacts it sits inside, and its kind is always read from
 * its row, never from its id. The older page tools and Design System tools keep working beside these, because many
 * texts and running agents name them; for a document these tools reach the same code as the page tools.
 */
import { whiteboardTypes } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { READS } from "./mcp-server.js";
import { DESIGN_SECTIONS, openAddress } from "./design-system.js";
import { PACKAGE_WORDS } from "./design-system-packages.js";
import { WHOLE_PAGE_LIMIT } from "./page-search.js";
import type { ItemRecord } from "./store.js";
import type { ItemKind, WhiteboardItem, SheetItem, WorkspaceItem, WorkspaceItems, WorkspaceItemSummary } from "./items.js";

/** What a design system's Overview and Voice keep, as an agent gives them. Shared with write_design_system. */
export const DESIGN_FIELDS_HELP =
  "For overview and voice only. overview: name (the design system's own name, as the library shows it; give it only to rename the design system), summary, audience, personality (a list of words), principles (a list), styles (the project's own style sheet, which goes into every preview before an item's css; when it has @import \"tailwindcss\", the Tailwind classes of each item work, and each colour, space, radius and shadow of the design system is a Tailwind name too, such as bg-NAME), or files {\"styles\": \"src/index.css\"} to read it from a file of the project. voice, how the product talks to its users: density (1 for few words and more symbols, up to 5 for explaining everything fully), tone, reading_level, symbols (when to use symbols or emoji), use (a list of words to use), avoid (a list), examples (a list of {poor, good, why}).";

/** The fields of the items of each section of a design system. Shared with write_design_system. */
export const DESIGN_ITEMS_HELP = [
  "For every other section: the items to add or change, each with name and the fields of its section.",
  'files comes first when the project has code: the code, picture or font of an item from files of your project folder, so that nobody types it two times. {"name": "Button", "files": {"react": "src/Button.tsx", "css": "src/button.css"}, "examples": […]}, or for an asset {"file": "fonts/Inter.woff2"}. Give the real component of the project and not a copy: the files that it imports inside the project come with it. Write a new component in the project first, then name its files here, and name them again after you change them.',
  "colours: light (a CSS colour such as #1F6FEB), dark (its value in the dark look), usage, on (the name of the colour it sits on, to check contrast), group (such as Brand, Neutral or State).",
  "typography: family (a CSS font list), size, weight, line_height, letter_spacing, transform, usage, sample (a line of example text).",
  "spacing and radius: value (such as 8px), usage. shadows: value (a CSS box-shadow), dark, usage. strokes: width, style (solid, dashed, dotted), colour, dark (its colour in the dark look), usage.",
  "components: description, usage, files or react, and examples (or html, css, js), css, width (the width it is seen at), height. animations: description, usage, react or html, css, js, and duration, easing, trigger; or kind speed with value (such as 120ms, used as var(--ds-motion-NAME)) or kind easing with value (such as cubic-bezier(0.2, 0, 0, 1), used as var(--ds-ease-NAME)), for hover, press and other small movements.",
  "mockups, a whole screen: description, files or react or html, css, js, width, height, state (proposal for an idea, built for a screen that the product has, old for one that no longer counts; only a person sets approved, and an approved screen is the one to build); or canvas {width, height, placed: [{component, x, y, w, h, example}]} to lay out components by name, each with the one example to show.",
  "assets: kind (logo, icon, picture, font, other), svg (the SVG text) or data_url (a base64 data address), family (for a font), usage, background.",
].join(" ");

/** How the code of components, animations and mockups is written. Shared with write_design_system. */
export const DESIGN_CODE_HELP =
  'Components, animations and mockups are code that runs in a closed frame. When the project is in React, or has no code yet, write them in React, so that the same code goes into the product: react is a TSX or JSX module with its imports and exports, as the project keeps it, and css holds its rules. Example: {"name": "Button", "react": "export function Button({ kind = \\"main\\", children }: { kind?: \\"main\\" | \\"plain\\"; children: React.ReactNode }) { return <button className={`btn ${kind}`}>{children}</button>; }", "css": ".btn { … }", "examples": [{"name": "Main", "code": "<Button>Save</Button>"}, {"name": "Plain", "code": "<Button kind=\\"plain\\">Cancel</Button>"}]}. Examples are the states and kinds people see, each with its name under it. Make each part once, then build mockups from them: import { Button } from "./Button" finds the component of this design system by its name or export, wherever the project keeps it. For a project with Tailwind or a style sheet of its own, first give styles in the fields of overview. These packages can be imported, and no other: ' + PACKAGE_WORDS + '. For a project that is not in React, write html, css and js. The frame loads nothing from the internet, so use no outside files, fonts or pictures. Use the design\'s values as CSS variables: var(--ds-color-NAME), var(--ds-space-NAME), var(--ds-radius-NAME), var(--ds-shadow-NAME), var(--ds-stroke-NAME), var(--ds-asset-NAME), var(--ds-motion-NAME) and var(--ds-ease-NAME) for the time and easing of every transition and animation, and the class ds-text-NAME, where NAME is the item\'s name in small letters with dashes. Show an asset as a picture with <img src="asset:NAME">. The frame\'s <html> has data-theme light or dark. In HTML too, give a component\'s states as examples, with code in HTML. An animation plays when the person presses Play, so start it when the frame loads, and loop it when that helps to see it.';

const artifact = {
  type: "string",
  description: 'The artifact: its id, its exact name when only one artifact has it, or its path through the artifacts it sits inside, such as "Plan/Brand".',
};
const kindArg = { type: "string", enum: ["document", "sheet", "whiteboard", "design system"] };
const sheetId = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const numberField = { type: "number" };
const boardPoint = { type: "object", properties: { x: numberField, y: numberField }, required: ["x", "y"] };
const boardData = {
  nodes: {
    type: "array",
    description:
      "Whiteboard parts by stable ID. Provide type and label for new parts. Omit x and y for automatic placement. Frames group the parts within their bounds.",
    items: {
      type: "object",
      required: ["id"],
      properties: {
        id: sheetId,
        type: { type: "string", enum: Object.keys(whiteboardTypes) },
        label: { type: "string" },
        x: numberField,
        y: numberField,
        width: numberField,
        height: numberField,
      },
    },
  },
  edges: {
    type: "array",
    description: "Whiteboard arrows by ID. Give from and to node IDs and a short action label. Omit bend for automatic routing.",
    items: {
      type: "object",
      required: ["id"],
      properties: { id: sheetId, from: sheetId, to: sheetId, label: { type: "string" }, bend: { ...boardPoint, type: ["object", "null"] } },
    },
  },
  strokes: {
    type: "array",
    description: "Freehand lines.",
    items: { type: "object", properties: { id: sheetId, points: { type: "array", items: boardPoint } }, required: ["id", "points"] },
  },
};
const boardChanges = {
  ...boardData,
  removeIds: { type: "array", items: sheetId, description: "Delete these whiteboard parts and their attached arrows." },
};
const sheetData = {
  columns: {
    type: "array",
    description: "Sheet columns to add or change. Choose stable ids of 1 to 64 letters, digits, underscores or dashes. Give options for choice columns.",
    items: {
      type: "object",
      properties: {
        id: sheetId,
        name: { type: "string" },
        type: { type: "string", enum: ["text", "number", "date", "checkbox", "choice"] },
        options: { type: "array", items: { type: "string" } },
        width: { type: "integer" },
      },
      required: ["id", "name", "type"],
    },
  },
  rows: {
    type: "array",
    description: 'Sheet rows to add or change by stable id. Key cells by column id. Use YYYY-MM-DD for dates, true or false for checkboxes and null to clear. Example: [{"id":"r1","cells":{"cost":5}}]. Omitted cells stay unchanged.',
    items: {
      type: "object",
      properties: { id: sheetId, cells: { type: "object", additionalProperties: { type: ["string", "number", "boolean", "null"] } } },
      required: ["id", "cells"],
    },
  },
};
const sheetChanges = {
  ...sheetData,
  range: { type: "string", description: "A cell or rectangle in saved order, such as A1 or B2:D8. Use only with values or clear. New columns use text." },
  values: { type: "array", items: { type: "array", items: { type: ["string","number","boolean","null"] } }, description: "One array per row, exactly the size of the range. Use null for a blank cell." },
  clear: { type: "boolean", description: "Use true to clear the range without removing rows or columns." },
  rowOrder: { type: "array", items: sheetId, description: "All final row IDs in order, including any new rows. Read every page first." },
  columnOrder: { type: "array", items: sheetId, description: "All final column IDs in order, including any new columns." },
  removeRows: { type: "array", items: sheetId, description: "Sheet row ids to delete." },
  removeColumns: { type: "array", items: sheetId, description: "Sheet column ids to delete, including all their cells." },
};
const sheetRevision = { type: "integer", minimum: 1, description: "Required to edit or restore a whiteboard or sheet version. Use the current revision from read_artifact." };
const sheetRange = {
  offset: { type: "integer", minimum: 0, description: "Sheet rows to skip. Default: 0. Use nextOffset to continue." },
  limit: { type: "integer", minimum: 1, maximum: 500, description: "Sheet rows to read, from 1 to 500. Default: 100." },
};

const pinnedArg = (description: string) => ({ type: "boolean", description });

/** The nine tools, in the order they are listed: before the older page tools. */
export const ARTIFACT_TOOLS = [
  {
    name: "list_artifacts",
    annotations: READS,
    description:
      'List the workspace\'s artifacts: its documents, sheets, whiteboards and design systems, in the order the sidebar shows them. Each comes with its id, its kind ("document", "sheet", "whiteboard" or "design system"), its name, its emoji (documents only), its path through the artifacts it sits inside, and in "inside" the id of the one it sits inside (null at the top level). A document someone else changed since you last read it says "changedSinceYouRead". Give "kind" to list one kind only, and "words" to list only those whose name or path holds every word; to find what documents, sheets, whiteboards and design systems say, use search_pages. With "deleted", it also lists the Deleted list, from which delete_artifact with "restore" brings one back. A pinned one says "pinned": true. Example: {"kind": "design system"}.',
    inputSchema: {
      type: "object",
      properties: {
        kind: { ...kindArg, description: '"document", "sheet", "whiteboard" or "design system", to list one kind only. Left out, all kinds.' },
        words: { type: "string", description: 'Words that the name or path of each artifact listed holds, such as "brand". Left out, every artifact.' },
        deleted: { type: "boolean", description: "Also list the artifacts in the Deleted list. Left out, they are not listed." },
      },
    },
  },
  {
    name: "create_artifact",
    description:
      'Only when the person\'s own words ask for a new artifact, or a step of a job names one: make a new artifact. A request to analyze, audit, test, research, plan or build is not one: answer in your reply, or change the document that covers the subject. The one exception is a first design system, before you design a screen in a workspace that has none. The kinds: a document, a whiteboard for system diagrams (give "nodes" and "edges"), a sheet for rows of data (give "columns" and "rows"), or a design system, the look and voice of a project. Use it rather than a file in your project folder or another service. Never use it to change a document that exists: use edit_artifact or rewrite_artifact, which keep its earlier versions. Put it inside any other artifact with "inside", by its id, name or path; left out, it goes at the top level. A document takes an emoji, so that the person finds it at a glance, and its first text in Markdown. In the Markdown, name another document in plain words, as each stands alone and exports on its own; write a formula as LaTeX between single dollar signs, such as $E = mc^2$ (\\$ for a dollar sign that must never start a formula), and a checklist the person ticks off as lines such as "- [ ] Send the invoice". A design system is made empty: fill it with edit_artifact, one section for each call, and read_artifact shows the sections still empty. Do not put open questions or decisions for the person in a document: ask each one with ask_the_person. When the person asks you to pin it, give "pinned": true. Example: {"kind": "document", "name": "Launch plan", "inside": "Plan", "emoji": "🚀", "markdown": "We launch in May.\\n\\n## Steps\\n\\n…"}.',
    inputSchema: {
      type: "object",
      properties: {
        kind: { ...kindArg, description: '"document", "sheet", "whiteboard" or "design system".' },
        name: { type: "string", description: "Its name. A design system's name is one no other design system of the workspace has." },
        inside: { ...artifact, description: 'The artifact to make it inside, a document, sheet, whiteboard or design system, named as for any artifact, such as "Plan". Left out, the top level.' },
        ...sheetChanges,
        ...boardData,
        emoji: { type: "string", description: "For a document: one emoji, such as 📘. It may be left out." },
        markdown: { type: "string", description: "For a document: its first text, in Markdown, without its name as a heading, as the name already stands above the text. It may be left out." },
        pinned: pinnedArg("True to pin it to the top of Artifacts and to the workspace's Home. Default: false. Pin only when the person asks for it."),
      },
      required: ["kind", "name"],
    },
  },
  {
    name: "read_artifact",
    annotations: READS,
    description: `Read an artifact. The answer starts with its kind. A whiteboard gives its revision, nodes, edges and strokes. A sheet gives columns, revision and up to 100 rows by default. Use "offset" and "limit" for more. A document comes as Markdown, with its emoji, its path, its version (the number artifact_versions uses) and its revision (the number rewrite_artifact takes); the documents inside it are listed under its text on lines such as "↳ Design", which are not part of the text. With "section" it reads one part of a document, under one heading, and a document longer than ${WHOLE_PAGE_LIMIT.toLocaleString("en-US")} characters answers with its outline unless "whole" is true. A design system comes with its twelve sections in short (${DESIGN_SECTIONS.join(", ")}), every value as a CSS variable in "css", the sections still empty and the open comments of people; with "section", one section in full, the code of components, animations and mockups included, and with "item", one item. Read the design system before you design or build a website, an app, a screen or anything else people see, and follow it. Give the person the Markdown link in "open" when you talk about a design system. Example: {"artifact": "Plan/Brand", "section": "colours"}.`,
    inputSchema: {
      type: "object",
      properties: {
        artifact,
        section: {
          type: "string",
          description: `One part to read. A document: a heading, such as "Costs", or its number in the document's outline; the part runs to the next heading of the same or a higher level. A design system: one of its sections (${DESIGN_SECTIONS.join(", ")}).`,
        },
        item: { type: "string", description: "A design system only: one item to read in full, by its name or id." },
        ...sheetRange,
        whole: { type: "boolean", description: `A document only: true to read one longer than ${WHOLE_PAGE_LIMIT.toLocaleString("en-US")} characters whole. Left out, such a document answers with its outline.` },
      },
      required: ["artifact"],
    },
  },
  {
    name: "edit_artifact",
    description:
      'For a whiteboard, give the current revision and only the nodes, edges or strokes to add or change by ID, or removeIds. Change part of an artifact, with the steps of its kind. For a sheet, give "revision" and a range with values or clear, or changes by ID (columns, rows, removeRows, removeColumns, rowOrder, columnOrder). Example: {"artifact":"Costs","revision":2,"range":"B2:B3","values":[[10],[15]]}. A document, which makes a new version of it: "find" an exact passage that appears once (include enough of the text around it) and "replace" it, empty to remove it, or "append" Markdown at its end. To tick a checklist item, replace "- [ ] Send the invoice" with "- [x] Send the invoice". A design system, which people see change at once in the Design System: one "section" for each call, with "items" to add or change by name (give only the fields that change), "fields" for overview and voice, "notes" for the section\'s notes, and "remove" for the names of items to delete. When the project has code, never type that code again: name its files, first the style sheet with "fields" {"files": {"styles": "src/index.css"}}, then each component with "items" [{"name": "Button", "files": {"react": "src/Button.tsx"}, "examples": […]}]. When the person asks you to create the design system, fill all twelve sections: components with their states, at least one animation, speeds and easings for small movements, a mockup of a main screen, and the logo as an SVG asset. Steps of the other kind are refused. To pin an artifact of any kind when the person asks, give "pinned": true. To replace a whole document, use rewrite_artifact. Examples: {"artifact": "Launch plan", "find": "in May", "replace": "in June"}; {"artifact": "Brand", "section": "colours", "items": [{"name": "Primary", "light": "#1F6FEB", "dark": "#58A6FF"}]}.',
    inputSchema: {
      type: "object",
      properties: {
        artifact,
        ...sheetChanges,
        ...boardChanges,
        revision: sheetRevision,
        find: { type: "string", description: "A document only: the exact Markdown to replace." },
        replace: { type: "string", description: 'A document only: what to put in place of "find". Empty to remove it.' },
        append: { type: "string", description: "A document only: Markdown to add at its end." },
        section: { type: "string", enum: [...DESIGN_SECTIONS], description: "A design system only: the section to change." },
        items: {
          type: "array",
          description: `A design system only. ${DESIGN_ITEMS_HELP} ${DESIGN_CODE_HELP}`,
          items: { type: "object", properties: { name: { type: "string" }, rename: { type: "string", description: "A new name for an item that has one already." } }, required: ["name"] },
        },
        fields: { type: "object", description: `A design system only. ${DESIGN_FIELDS_HELP}` },
        notes: { type: "string", description: "A design system only: the section's notes in Markdown, such as rules to follow and mistakes to avoid. Replaces its notes." },
        remove: { type: "array", items: { type: "string" }, description: "A design system only: names of items of the section to delete. artifact_versions brings one back." },
        pinned: pinnedArg('Any kind: true to pin it to the top of Artifacts and to the workspace\'s Home, alone or beside another change. To take the pin away, give false with "artifact" and nothing else. Only when the person asks for it. A sheet needs no "revision" for this.'),
      },
      required: ["artifact"],
    },
  },
  {
    name: "rewrite_artifact",
    description:
      'Replace the whole text of a document with new Markdown, which makes a new version of it. Pass the revision that read_artifact gave, to be refused if someone changed the document since. The "↳" lines for the documents inside are left out, and those documents stay where they are; to put one inside, use move_artifact. Name another document in plain words: each stands alone. For a small change use edit_artifact instead, so that you do not undo what someone else changed meanwhile. A design system has no whole text to replace: change it one section at a time with edit_artifact. Example: {"artifact": "Launch plan", "markdown": "We launch in June.\\n\\n## Steps\\n\\n…", "revision": 4}.',
    inputSchema: {
      type: "object",
      properties: {
        artifact,
        markdown: { type: "string", description: "The document's whole new text, in Markdown, without its name as a heading, as the name already stands above the text." },
        revision: { type: "integer", description: "The revision read_artifact gave. Optional." },
      },
      required: ["artifact", "markdown"],
    },
  },
  {
    name: "rename_artifact",
    description:
      'Give an artifact a new name. A document\'s new name makes a new version of it. A design system\'s new name is its name everywhere, in the Design System and in the sidebar, and no two design systems of a workspace share one. Example: {"artifact": "Plan/Brand", "name": "Bakery brand"}.',
    inputSchema: { type: "object", properties: { artifact, name: { type: "string", description: "The new name." } }, required: ["artifact", "name"] },
  },
  {
    name: "move_artifact",
    description:
      'Put an artifact inside another artifact, or at the top level of the workspace. Documents, sheets and design systems can sit inside each other. It moves with everything inside it, and goes at the end of the one it is put inside, or just before the artifact named in "before" there. An artifact cannot go inside itself or inside one that is inside it. Examples: {"artifact": "Brand", "inside": "Plan"}; {"artifact": "Brand"} puts it at the top level.',
    inputSchema: {
      type: "object",
      properties: {
        artifact,
        inside: { ...artifact, description: "The artifact to put it inside, a document, sheet, whiteboard or design system. Empty or left out for the top level." },
        before: { ...artifact, description: "An artifact in the place it moves to, to put it just before. Left out, it goes at the end." },
      },
      required: ["artifact"],
    },
  },
  {
    name: "delete_artifact",
    description:
      'Put an artifact in the Deleted list, a document, sheet, whiteboard or design system, with everything inside it. It asks nobody, because all kinds can be brought back with all they hold; the answer says how many went with it. With "restore": true it brings one back from the Deleted list instead, with those that went with it, to where it was, or to the top level when that one is gone; a design system whose name was taken meanwhile comes back with a free name, such as "Brand 2". list_artifacts with "deleted" shows the Deleted list. Example: {"artifact": "Old plan"}, then {"artifact": "Old plan", "restore": true}.',
    inputSchema: {
      type: "object",
      properties: {
        artifact: { ...artifact, description: `${artifact.description} With "restore", the id or exact name of one in the Deleted list.` },
        restore: { type: "boolean", description: "True to bring the artifact back from the Deleted list instead of deleting it." },
      },
      required: ["artifact"],
    },
  },
  {
    name: "artifact_versions",
    description:
      'The versions of a document, a sheet, a whiteboard or an item of a design system. For a whiteboard, restore with the current revision. For a sheet, read rows with "offset" and "limit". To restore a sheet, include its current "revision". Without more, it lists them, newest first, each with its number, when it was made and who made it (an agent\'s name, or the owner). With "version", it reads that version: its name and content as they were then. With "restore", it brings that version back as a new version; the versions after it are kept, and the documents inside stay where they are, so nothing is lost and nobody is asked. In a design system each item has versions of its own: give "item", or "section" for the notes and fields of a section. Without either, it lists the deleted items that can come back with "item" and "restore". Examples: {"artifact": "Launch plan", "restore": 3}; {"artifact": "Brand", "item": "Button"}.',
    inputSchema: {
      type: "object",
      properties: {
        artifact,
        ...sheetRange,
        revision: sheetRevision,
        item: { type: "string", description: "A design system only: the item, by its name or id. A deleted one too." },
        section: { type: "string", enum: [...DESIGN_SECTIONS], description: "A design system only: the section whose notes and fields to look at, or the section of the item when two items have one name." },
        version: { type: "integer", description: "The number of a version to read." },
        restore: { type: "integer", description: "The number of a version to bring back." },
      },
      required: ["artifact"],
    },
  },
] as const;

/** The names of the nine artifact tools. */
export const ARTIFACT_TOOL_NAMES: ReadonlySet<string> = new Set(ARTIFACT_TOOLS.map((tool) => tool.name));

/** What the artifact tools need of the Design System (design-system.ts). */
export interface ArtifactDesignSystem {
  forAgent(groupId: string, args: { system?: unknown; section?: unknown; item?: unknown }): unknown;
  writeForAgent(groupId: string, agentName: string, args: Record<string, unknown>): unknown;
  createSystem(groupId: string, input: { name?: unknown }, by: { name: string; agent: boolean }): { id: string; name: string };
  renameSystem(groupId: string, systemId: string, name: unknown): { id: string; name: string };
  versionsForAgent(groupId: string, agentName: string, args: { system: string; item?: unknown; section?: unknown; version?: number; restore?: number }): Record<string, unknown>;
}

/** What a call of an artifact tool works with. */
export interface ArtifactHost {
  items: WorkspaceItems;
  /** The workspace's design systems. */
  designSystem: ArtifactDesignSystem;
  groupId: string;
  agentName: string;
  /** Call one of the older page tools for a document, so that both give the same answer. */
  pageTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

type Args = Record<string, unknown>;

/** A kind as an agent gives it: "document", "sheet", "whiteboard" or "design system", and the words close to them. */
export function artifactKindOf(value: unknown): ItemKind {
  const word = typeof value === "string" ? value.trim().toLowerCase().replace(/[\s_-]+/g, " ") : "";
  if (word === "document" || word === "doc" || word === "page") return "page";
  if (word === "whiteboard") return "whiteboard";
  if (word === "sheet") return "sheet";
  if (word === "design system" || word === "designsystem") return "design_system";
  throw new CatervasError(400, '"kind" is "document" or "design system" or "sheet" or "whiteboard".');
}

/** What a kind is called to an agent. */
export function artifactKindWord(kind: string): "document" | "sheet" | "whiteboard" | "design system" {
  if (kind === "sheet" || kind === "whiteboard") return kind;
  return kind === "design_system" ? "design system" : "document";
}

/** True when an argument holds something: not left out, not null, not empty text and not an empty list. */
function given(args: Args, key: string): boolean {
  const value = args[key];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/** Whether to pin an artifact, or undefined when the call does not say. */
function pinnedOf(args: Args): boolean | undefined {
  const value = args.pinned;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new CatervasError(400, '"pinned" is true or false.');
  return value;
}

function text(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new CatervasError(400, `"${key}" must be text.`);
  return value;
}

/** A whole number an agent gave, or undefined when it gave none; 0 is none too, as some agents fill every field. */
function wholeNumber(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === 0) return undefined;
  if (typeof value !== "number") throw new CatervasError(400, `"${key}" must be a number.`);
  return value;
}

function currentRevision(args: Args): number {
  const revision = args.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
    throw new CatervasError(400, 'Give the current artifact "revision" from read_artifact.');
  }
  return revision;
}

function sheetSteps(args: Args): Args {
  return Object.fromEntries(Object.keys(sheetChanges).filter((key) => args[key] != null).map((key) => [key, args[key]]));
}

/** An answer of a page or Design System tool, told in the words of the artifact tools, so that it names them. */
function inArtifactWords(answer: unknown): unknown {
  if (typeof answer === "string") {
    return answer
      .replace(/\bread_page\b/g, "read_artifact")
      .replace(/\bedit_page with a passage from it\b/g, 'edit_artifact with a passage from it as "find"')
      .replace(/\bedit_page\b/g, "edit_artifact")
      .replace(/\bwrite_page\b/g, "rewrite_artifact")
      .replace(/\brestore_page_version\b/g, 'artifact_versions with "restore"')
      .replace(/the whole page/g, "the whole document")
      .replace(/\bwrite_design_system\b/g, "edit_artifact")
      .replace(/\bread_design_system\b/g, "read_artifact")
      .replace(/call again with system, its id or its name/g, 'call read_artifact again with "artifact", its id or its name')
      .replace(/Give each call system "([^"]+)"/g, 'Give each call "artifact": "$1"');
  }
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return answer;
  return Object.fromEntries(Object.entries(answer).map(([key, value]) => [key, typeof value === "string" ? inArtifactWords(value) : value]));
}

/** The order the sidebar shows the artifacts in: each one, then those inside it, by their places. */
function inTreeOrder(all: WorkspaceItemSummary[]): WorkspaceItemSummary[] {
  const ids = new Set(all.map((each) => each.id));
  const byParent = new Map<string | null, WorkspaceItemSummary[]>();
  for (const each of all) {
    const key = each.parentId && ids.has(each.parentId) ? each.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), each]);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const out: WorkspaceItemSummary[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => {
    for (const each of byParent.get(parent) ?? []) {
      if (seen.has(each.id)) continue;
      seen.add(each.id);
      out.push(each);
      walk(each.id);
    }
  };
  walk(null);
  // One on a chain that goes round is never reached from the top; it is still listed.
  for (const each of all) if (!seen.has(each.id)) out.push(each);
  return out;
}

/**
 * Whether a call of an artifact tool is about a design system, read from its input before it runs, for the answer
 * Catervas gives a harness that asks (manager.ts): a design system's tools ask nobody, and a page's tools ask as before.
 * Only the tools that stand for a Design System tool count: make, read, change, rename, and versions, which only
 * answer. Moving and deleting a design system had no agent tool before, so they ask. False when it cannot tell.
 */
export function artifactCallIsForDesignSystem(items: WorkspaceItems, groupId: string, tool: string, input: unknown): boolean {
  if (input === null || typeof input !== "object") return false;
  const args = input as Args;
  try {
    if (tool === "create_artifact") return artifactKindOf(args.kind) === "design_system";
    if (!["read_artifact", "edit_artifact", "rename_artifact", "artifact_versions"].includes(tool)) return false;
    if (typeof args.artifact !== "string") return false;
    return items.resolveArtifact(groupId, args.artifact).kind === "design_system";
  } catch {
    return false;
  }
}

/** Do what one of the nine artifact tools asks. */
export async function callArtifactTool(host: ArtifactHost, name: string, args: Args): Promise<unknown> {
  const { items, groupId, agentName } = host;
  const named = (key = "artifact"): ItemRecord => items.resolveArtifact(groupId, text(args, key));
  const openLink = (id: string, systemName: string) => `[Open ${systemName.replace(/[[\]]/g, "")} in the Design System](${openAddress(groupId, id)})`;
  /** A document as an agent is told of it after a change. */
  const documentAnswer = (item: WorkspaceItem) => ({
    kind: "document" as const,
    id: item.id,
    name: item.name,
    emoji: item.emoji ?? null,
    inside: item.parentId ?? null,
    path: item.path ?? item.name,
    version: item.version ?? 1,
    revision: item.revision,
    ...(item.pinned !== undefined && { pinned: true }),
    // A page that starts with "Use when:", or sits inside a guide, is a guide of the Context center, not an artifact.
    ...(item.guide === true && {
      guide: true,
      note: `"${item.name}" is a guide of the Context center, a page for agents${item.parentId ? "" : ", at its top level"}. list_guides lists it; list_artifacts does not.`,
    }),
  });
  /** A design system's place among the artifacts, with its link in the Design System. */
  const systemAnswer = (id: string) => {
    const entry = items.artifactSummary(id);
    if (!entry) throw new CatervasError(404, "That design system is no longer in this workspace.");
    return { kind: "design system" as const, id, name: entry.name, inside: entry.parentId ?? null, path: entry.path ?? entry.name, ...(entry.pinned !== undefined && { pinned: true }), open: openLink(id, entry.name) };
  };
  const drawing = Object.fromEntries(
    Object.keys(boardChanges)
      .filter((key) => args[key] != null)
      .map((key) => [key, args[key]]),
  );
  const draws = Object.keys(drawing).some((key) => given(args, key));
  const boardAnswer = ({ id, name, revision, version, content }: WhiteboardItem, read = false) => {
    const entry = items.summaryOne(id);
    return {
      kind: "whiteboard",
      id,
      name,
      revision,
      version,
      inside: entry?.parentId ?? null,
      path: entry?.path ?? name,
      ...(entry?.pinned !== undefined && { pinned: true }),
      ...(read ? content : { parts: content.nodes.length, arrows: content.edges.length }),
    };
  };
  const sheetAnswer = ({ id, name, revision, version, content }: SheetItem) => {
    const entry = items.artifactSummary(id);
    return { kind: "sheet" as const, id, name, revision, version, inside: entry?.parentId ?? null, path: entry?.path ?? name, ...(entry?.pinned !== undefined && { pinned: true }), totalRows: content.rows.length };
  };
  const readSheet = (id: string, version?: number) => {
    const { offset = 0, limit = 100 } = args;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new CatervasError(400, 'Give a whole number of rows to skip in "offset", at least 0.');
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new CatervasError(400, 'Give a whole number from 1 to 500 in "limit".');
    const sheet = items.readSheet(id, groupId, version);
    const { columns, rows } = sheet.content;
    const end = offset + limit;
    return { ...sheetAnswer(sheet), columns, rows: rows.slice(offset, end), offset, nextOffset: end < rows.length ? end : null };
  };
  const answerFor = (record: { id: string; kind: string }) => {
    if (record.kind === "whiteboard") return boardAnswer(items.readWhiteboard(record.id, groupId));
    if (record.kind === "sheet") return sheetAnswer(items.readSheet(record.id, groupId));
    return record.kind === "design_system" ? systemAnswer(record.id) : documentAnswer(items.get(record.id, groupId));
  };
  const placeWords = (inside: string | null) => (inside === null ? "at the top level" : `inside "${items.artifactSummary(inside)?.name ?? inside}"`);

  switch (name) {
    case "list_artifacts": {
      const kind = given(args, "kind") ? artifactKindOf(args.kind) : null;
      const words = typeof args.words === "string" ? args.words.toLowerCase().split(/\s+/).filter((word) => word !== "") : [];
      const holds = (each: { name: string; path?: string }) => words.every((word) => `${each.name} ${each.path ?? ""}`.toLowerCase().includes(word));
      const listed = inTreeOrder(items.artifacts(groupId, agentName))
        .filter((each) => (kind === null || each.kind === kind) && holds(each))
        .map((each) => ({
          id: each.id,
          kind: artifactKindWord(each.kind),
          name: each.name,
          ...(each.kind === "page" && { emoji: each.emoji ?? null }),
          path: each.path ?? each.name,
          inside: each.parentId ?? null,
          ...(each.pinned !== undefined && { pinned: true }),
          // Only a document this agent has read can be changed since it read it.
          ...(each.changed && each.changed.seenVersion > 0 && { changedSinceYouRead: true }),
        }));
      const deleted =
        args.deleted === true
          ? items
              .deletedPages(groupId)
              .filter((each) => (kind === null || each.kind === kind) && holds(each))
              .map((each) => ({
                id: each.id,
                kind: artifactKindWord(each.kind),
                name: each.name,
                ...(each.kind === "page" && { emoji: each.emoji }),
                deletedBy: each.deletedBy ?? "the owner",
                deletedAt: new Date(each.deletedAt).toISOString(),
                ...(each.rootId === each.id ? { wasInside: each.wasInside?.id ?? null, artifactsInside: each.pagesInside } : { wentWith: each.rootId }),
              }))
          : null;
      return {
        artifacts: listed,
        ...(deleted && { deleted }),
        ...(listed.length === 0 && { message: kind !== null || words.length > 0 ? "No artifact fits. Leave out \"kind\" or \"words\" to list them all, or find what they say with search_pages." : "This workspace has no artifacts yet. Make one with create_artifact." }),
      };
    }
    case "create_artifact": {
      const kind = artifactKindOf(args.kind);
      const label = text(args, "name");
      const inside = given(args, "inside") ? named("inside").id : null;
      const pinned = pinnedOf(args) === true;
      if (kind === "whiteboard") {
        if (["markdown", "emoji", "removeIds", ...Object.keys(sheetChanges)].some((key) => given(args, key)))
          throw new CatervasError(400, "Give only parts, arrows and strokes for a new whiteboard.");
        const made = items.createWhiteboard(groupId, label, drawing, agentName, inside);
        if (pinned) items.setPinned(made.id, true, groupId);
        return boardAnswer(made);
      }
      if (draws) throw new CatervasError(400, "Only a whiteboard takes drawing data.");
      if (kind === "sheet") {
        if (given(args, "markdown") || given(args, "emoji")) throw new CatervasError(400, 'Give "columns" and "rows" for a sheet, not "markdown" or "emoji".');
        const made = items.createSheet(groupId, label, sheetSteps(args), agentName, inside);
        if (pinned) items.setPinned(made.id, true, groupId);
        return sheetAnswer(made);
      }
      if (Object.keys(sheetChanges).some((key) => given(args, key))) throw new CatervasError(400, 'Only a sheet takes rows or columns.');
      if (kind === "page") {
        const made = items.createPage(groupId, label, agentName, typeof args.markdown === "string" ? args.markdown : "", inside, args.emoji ?? null);
        if (!pinned) return documentAnswer(made);
        items.setPinned(made.id, true, groupId);
        return documentAnswer(items.get(made.id, groupId));
      }
      if (given(args, "markdown")) throw new CatervasError(400, 'A design system has no text, so it takes no "markdown". Make it without, then fill its sections with edit_artifact.');
      if (given(args, "emoji")) throw new CatervasError(400, 'A design system has no emoji; the sidebar draws its own symbol. Leave out "emoji".');
      const made = host.designSystem.createSystem(groupId, { name: label }, { name: agentName, agent: true });
      if (inside !== null) items.move(made.id, inside, groupId, undefined, agentName);
      if (pinned) items.setPinned(made.id, true, groupId);
      return {
        ...systemAnswer(made.id),
        message: `The design system "${made.name}" was made ${placeWords(inside)}. It is empty: fill it with edit_artifact, one section for each call, and give the person the link in "open". When the project has code, Catervas reads it from its files: give overview the fields {"files": {"styles": "src/index.css"}}, and each component {"name": "Button", "files": {"react": "src/Button.tsx"}, "examples": […]}. Do not type that code again.`,
      };
    }
    case "read_artifact": {
      const record = named();
      if (record.kind === "whiteboard") return boardAnswer(items.readWhiteboard(record.id, groupId), true);
      if (record.kind === "sheet") {
        if (given(args, "section") || given(args, "item") || args.whole === true) throw new CatervasError(400, 'Read a sheet with "offset" and "limit".');
        return readSheet(record.id);
      }
      if (record.kind === "page") {
        if (given(args, "item")) throw new CatervasError(400, `"item" is for a design system, and "${record.name}" is a document. Read one part of it with "section", a heading.`);
        const read = await host.pageTool("read_page", { page: record.id, ...(args.section !== undefined && { section: args.section }), ...(args.whole !== undefined && { whole: args.whole }) });
        return { kind: "document", ...(inArtifactWords(read) as object) };
      }
      if (args.whole === true) throw new CatervasError(400, `"whole" is for a long document, and "${record.name}" is a design system. Read one section in full with "section".`);
      const read = host.designSystem.forAgent(groupId, { system: record.id, section: args.section, item: args.item });
      return { kind: "design system", ...(inArtifactWords(read) as object) };
    }
    case "edit_artifact": {
      const record = named();
      const pinned = pinnedOf(args);
      if (pinned !== undefined) {
        const { pinned: _, ...rest } = args;
        const changes = Object.keys(rest).some((key) => key !== "artifact" && key !== "revision" && rest[key] !== false && given(rest, key));
        if (!changes) {
          items.setPinned(record.id, pinned, groupId);
          return { ...answerFor(record), message: `The ${artifactKindWord(record.kind)} "${record.name}" is ${pinned ? "now pinned" : "no longer pinned"}.` };
        }
        // The change first, so that one that is refused pins nothing. False beside a change comes from an agent that
        // fills in every field, so it takes no pin away.
        const answer = (await callArtifactTool(host, name, rest)) as object;
        if (!pinned) return answer;
        items.setPinned(record.id, true, groupId);
        return { ...answer, pinned: true };
      }
      if (draws && record.kind !== "whiteboard") throw new CatervasError(400, "Only a whiteboard takes drawing data.");
      const documentSteps = ["find", "replace", "append"].filter((key) => given(args, key));
      const systemSteps = ["section", "items", "fields", "notes", "remove"].filter((key) => given(args, key));
      if (record.kind === "whiteboard") {
        if (!draws || documentSteps.length || systemSteps.length || Object.keys(sheetChanges).some((key) => given(args, key)))
          throw new CatervasError(400, "Give a revision and changes to parts, arrows or strokes.");
        return boardAnswer(items.editWhiteboard(record.id, currentRevision(args), drawing, agentName, groupId));
      }
      if (record.kind === "sheet") {
        const changes = sheetSteps(args);
        if (systemSteps.length || documentSteps.length || !Object.keys(changes).some((key) => given(changes, key))) {
          throw new CatervasError(400, 'Change a sheet with "revision" and a range or edits by ID.');
        }
        return sheetAnswer(items.editSheet(record.id, currentRevision(args), changes, agentName, groupId));
      }
      if (Object.keys(sheetChanges).some((key) => given(args, key))) throw new CatervasError(400, 'Only a sheet takes rows or columns.');
      if (record.kind === "page") {
        if (systemSteps.length > 0) {
          throw new CatervasError(
            400,
            `"${record.name}" is a document, and ${systemSteps.map((key) => `"${key}"`).join(", ")} ${systemSteps.length === 1 ? "is a step" : "are steps"} for a design system. Change a document with "find" and "replace", or add to its end with "append".`,
          );
        }
        const finding = given(args, "find");
        const appending = given(args, "append");
        if (finding && appending) throw new CatervasError(400, 'Give "find" and "replace", or "append", not both in one call.');
        if (finding) {
          if (typeof args.replace !== "string") throw new CatervasError(400, 'Give "replace": what to put in place of "find", empty to remove it.');
          return documentAnswer(items.editPage(groupId, record.id, text(args, "find"), args.replace, agentName));
        }
        if (appending) return documentAnswer(items.appendToPage(groupId, record.id, text(args, "append"), agentName));
        throw new CatervasError(400, `Say what to change in "${record.name}": "find" an exact passage and "replace" it, or "append" Markdown at its end.`);
      }
      if (documentSteps.length > 0) {
        throw new CatervasError(
          400,
          `"${record.name}" is a design system, and ${documentSteps.map((key) => `"${key}"`).join(", ")} ${documentSteps.length === 1 ? "is a step" : "are steps"} for a document. Change a design system one section at a time: "section", with "items", "fields", "notes" or "remove".`,
        );
      }
      if (!given(args, "section")) throw new CatervasError(400, `Say which section of "${record.name}" to change with "section", one of: ${DESIGN_SECTIONS.join(", ")}.`);
      const step: Args = { system: record.id };
      for (const key of ["section", "items", "fields", "notes", "remove"]) if (args[key] !== undefined && args[key] !== null) step[key] = args[key];
      const written = host.designSystem.writeForAgent(groupId, agentName, step);
      return { kind: "design system", id: record.id, ...(inArtifactWords(written) as object) };
    }
    case "rewrite_artifact": {
      const record = named();
      if (record.kind === "whiteboard") throw new CatervasError(400,"Use edit_artifact and the whiteboard revision.");
      if (record.kind === "sheet") throw new CatervasError(400, 'Change a sheet with edit_artifact and its current "revision".');
      if (record.kind !== "page") {
        throw new CatervasError(400, `"${record.name}" is a design system, which has no whole text to replace. Change it one section at a time with edit_artifact.`);
      }
      const revision = args.revision;
      if (revision !== undefined && revision !== null && typeof revision !== "number") throw new CatervasError(400, '"revision" must be a number.');
      return documentAnswer(items.writePage(groupId, record.id, text(args, "markdown"), agentName, typeof revision === "number" ? revision : undefined));
    }
    case "rename_artifact": {
      const record = named();
      const label = text(args, "name");
      if (record.kind === "whiteboard") return boardAnswer(items.renameWhiteboard(record.id, label, groupId, agentName));
      if (record.kind === "sheet") return sheetAnswer(items.renameSheet(record.id, label, groupId, agentName));
      if (record.kind === "page") return documentAnswer(items.rename(record.id, label, groupId, agentName));
      host.designSystem.renameSystem(groupId, record.id, label);
      return systemAnswer(record.id);
    }
    case "move_artifact": {
      const record = named();
      const inside = given(args, "inside") ? named("inside").id : null;
      const before = given(args, "before") ? named("before").id : undefined;
      items.move(record.id, inside, groupId, before, agentName);
      return { ...answerFor(record), message: `The ${artifactKindWord(record.kind)} "${record.name}" is now ${placeWords(inside)}, with everything inside it.` };
    }
    case "delete_artifact": {
      if (args.restore === true) {
        const id = items.findDeletedArtifact(groupId, text(args, "artifact"));
        const back = items.bringBack(id, groupId, agentName);
        const answer = answerFor(back);
        const withIt = back.inside === 0 ? "" : `, with the ${back.inside === 1 ? "artifact" : `${back.inside} artifacts`} that went with it`;
        return { ...answer, broughtBack: back.inside + 1, message: `The ${artifactKindWord(back.kind)} "${answer.name}" was brought back ${placeWords(answer.inside)}${withIt}.` };
      }
      const record = named();
      const { inside } = items.remove(record.id, agentName);
      const withIt = inside === 0 ? "" : `, with the ${inside === 1 ? "artifact" : `${inside} artifacts`} inside it`;
      return {
        kind: artifactKindWord(record.kind),
        id: record.id,
        deleted: true,
        inside,
        message: `The ${artifactKindWord(record.kind)} "${record.name}" was put in the Deleted list${withIt}. delete_artifact with "restore": true brings it back.`,
      };
    }
    case "artifact_versions": {
      const record = named();
      if (record.kind !== "design_system" && (given(args, "item") || given(args, "section"))) throw new CatervasError(400, `"item" and "section" are for a design system, and "${record.name}" is a ${artifactKindWord(record.kind)}.`);
      const version = wholeNumber(args, "version");
      const restore = wholeNumber(args, "restore");
      if (version !== undefined && restore !== undefined) throw new CatervasError(400, 'Give "version" to read one, or "restore" to bring one back, not both.');
      if (record.kind === "whiteboard") {
        if (restore !== undefined) return boardAnswer(items.restoreWhiteboard(record.id, restore, currentRevision(args), agentName, groupId));
        if (version !== undefined) return boardAnswer(items.readWhiteboard(record.id, groupId, version), true);
        return { kind: "whiteboard", id: record.id, name: record.name, versions: items.whiteboardVersions(record.id, groupId) };
      }
      if (record.kind === "sheet") {
        if (restore !== undefined) return sheetAnswer(items.restoreSheet(record.id, restore, currentRevision(args), agentName, groupId));
        if (version !== undefined) return readSheet(record.id, version);
        return { kind: "sheet", id: record.id, name: record.name, versions: items.sheetVersions(record.id, groupId) };
      }
      if (record.kind !== "page") {
        const answer = host.designSystem.versionsForAgent(groupId, agentName, { system: record.id, item: args.item, section: args.section, version, restore });
        return { kind: "design system", id: record.id, name: record.name, ...answer };
      }
      if (restore !== undefined) return { kind: "document", ...(inArtifactWords(await host.pageTool("restore_page_version", { page: record.id, version: restore })) as object) };
      if (version !== undefined) return { kind: "document", ...(inArtifactWords(await host.pageTool("read_page", { page: record.id, version })) as object) };
      const versions = await host.pageTool("list_page_versions", { page: record.id });
      return { kind: "document", id: record.id, name: record.name, versions };
    }
    default:
      throw new CatervasError(404, `There is no tool named "${name}".`);
  }
}
