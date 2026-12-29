import { DESIGN_SECTIONS, designCss, SECTION_TITLES, type DesignEntry, type DesignSection, type DesignSystem } from "./design-system.js";
import { modulesIn } from "./design-system-react.js";

/*
 * A design system in a workspace's export (workspace-export.ts), as files that people open without Catervas:
 *   README.md             its words: each section's notes and fields, and each item with its values
 *   styles.css            its colours, text styles, spaces and the rest as CSS variables
 *   project-styles.css    the project's own style sheet, when it has one
 *   components/, animations/, mockups/    the code of each item, and under modules/ the project files that it uses
 *   assets/               logos, pictures and fonts, as they are
 */

/** A design system as an export holds it, without its comments: they are talk between the people and their agents. */
export interface ExportDesign {
  id: string;
  name: string;
  sections: Partial<Record<DesignSection, { notes: string; data: Record<string, unknown> }>>;
  entries: Pick<DesignEntry, "id" | "section" | "name" | "slug" | "position" | "data">[];
}

export function exportDesign(designs: DesignSystem, groupId: string, systemId: string): ExportDesign {
  const { system, sections } = designs.view(groupId, systemId);
  return {
    ...system,
    sections: Object.fromEntries(Object.entries(sections).filter(([, { notes, data }]) => notes !== "" || Object.keys(data).length > 0).map(([section, { notes, data }]) => [section, { notes, data }])),
    // Read apart from the view, which gives only the places of the project files that came with an item.
    entries: designs.entries(groupId, systemId).map(({ id, section, name, slug, position, data }) => ({ id, section, name, slug, position, data })),
  };
}

const CODE: Record<string, string> = { react: ".tsx", html: ".html", css: ".css", js: ".js" };
/** What the words of README.md leave out: code and files have files of their own, and `parts` is Catervas's own reading of the code. */
const NOT_WORDS = new Set([...Object.keys(CODE), "svg", "dataUrl", "modules", "files", "parts", "canvas", "styles"]);
const ENDINGS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "font/woff": ".woff",
  "font/woff2": ".woff2",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
  "application/font-woff": ".woff",
  "application/font-woff2": ".woff2",
  "application/x-font-ttf": ".ttf",
};

const words = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(words).filter(Boolean).join("; ");
  if (value !== null && typeof value === "object") return Object.values(value).map(words).filter(Boolean).join(", ");
  return value === null || value === undefined ? "" : String(value).trim();
};
const fields = (data: Record<string, unknown>): [string, string][] =>
  Object.entries(data).flatMap(([field, value]) => (NOT_WORDS.has(field) || words(value) === "" ? [] : [[field, words(value)] as [string, string]]));

function readme(design: ExportDesign): string {
  const lines = [`# ${design.name}`, ""];
  for (const section of DESIGN_SECTIONS) {
    const kept = design.sections[section];
    const entries = design.entries.filter((entry) => entry.section === section);
    const said = fields(kept?.data ?? {}).filter(([field]) => field !== "name");
    if (!kept?.notes && said.length === 0 && entries.length === 0) continue;
    lines.push(`## ${SECTION_TITLES[section]}`, "");
    if (kept?.notes) lines.push(kept.notes, "");
    for (const [field, value] of said) lines.push(`- ${field}: ${value}`);
    for (const entry of entries) {
      lines.push(`- **${entry.name}**`);
      for (const [field, value] of fields(entry.data)) lines.push(`  - ${field}: ${value.replace(/\s*\n\s*/g, " ")}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** The bytes and the ending of a file kept as a data address in base64, or null for another text. */
function fileOf(address: string): { bytes: Uint8Array; ending: string } | null {
  const found = /^data:([^;,]+);base64,/.exec(address);
  return found ? { bytes: Buffer.from(address.slice(found[0].length), "base64"), ending: ENDINGS[found[1]!] ?? ".bin" } : null;
}

/** The files of a design system by their paths inside its folder. `safe` makes a name fit for a file. */
export function designFiles(design: ExportDesign, safe: (name: string, fallback: string) => string): [path: string, bytes: Uint8Array][] {
  const out = new Map<string, Uint8Array>();
  const taken = new Set<string>();
  const put = (path: string, bytes: Uint8Array | string) => out.set(path, typeof bytes === "string" ? Buffer.from(bytes) : bytes);
  put("README.md", readme(design));
  // Pictures and fonts are files in assets/. Inside the style sheet they are only a long line that nobody can read.
  put("styles.css", `${designCss(design.entries.filter((entry) => entry.section !== "assets") as DesignEntry[]).trim()}\n`);
  const styles = design.sections.overview?.data.styles;
  if (typeof styles === "string" && styles.trim() !== "") put("project-styles.css", styles);
  for (const entry of design.entries) {
    // Two names can become the same file name, such as "A/B" and "A:B".
    const first = `${entry.section}/${safe(entry.name, entry.id)}`;
    let name = first;
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${first} (${number})`;
    taken.add(name.toLowerCase());
    for (const [field, ending] of Object.entries(CODE)) {
      const code = entry.data[field];
      if (typeof code === "string" && code.trim() !== "") put(name + ending, code);
    }
    for (const file of modulesIn(entry.data)?.files ?? []) {
      const path = file.path.split("/").map((part) => safe(part, "file")).join("/");
      put(`modules/${path}`, fileOf(file.code)?.bytes ?? file.code);
    }
    if (typeof entry.data.svg === "string" && entry.data.svg.trim() !== "") put(`${name}.svg`, entry.data.svg);
    const asset = typeof entry.data.dataUrl === "string" ? fileOf(entry.data.dataUrl) : null;
    if (asset) put(name + asset.ending, asset.bytes);
  }
  return [...out];
}
