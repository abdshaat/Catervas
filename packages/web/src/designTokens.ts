import { easingCurve, motionKindOf, rgbaOf, type DesignEntry, type DesignSystemView } from "./designSystemApi";

/*
 * A design system's values as one file of design tokens (25 December 2026), in the Design Tokens format of October 2025
 * (designtokens.org), which design programs and build tools read. The format has one value for each token, so the dark
 * look sits beside it under `$extensions`. A value that the format cannot hold, such as clamp(1rem, 4vw, 3rem), is left
 * out of the file and named in `left`, so that the screen can say so. The CSS file holds every value.
 */

const DARK = "com.catervas.dark";
const round = (value: number) => Math.round(value * 1000) / 1000;
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function colour(value: string): Record<string, unknown> | null {
  const read = rgbaOf(value);
  if (!read) return null;
  const [r, g, b, a] = read;
  return { colorSpace: "srgb", components: [r, g, b].map((each) => round(each / 255)), alpha: round(a), hex: `#${[r, g, b].map((each) => Math.round(each).toString(16).padStart(2, "0")).join("")}` };
}

function dimension(value: string): { value: number; unit: string } | null {
  if (/^0+(\.0+)?$/.test(value)) return { value: 0, unit: "px" };
  const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem)$/i.exec(value);
  return match ? { value: Number(match[1]), unit: match[2]!.toLowerCase() } : null;
}

/** Cut a list at its commas, but not at those inside brackets. */
function listOf(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < value.length; at += 1) {
    if (value[at] === "(") depth += 1;
    else if (value[at] === ")") depth -= 1;
    else if (value[at] === "," && depth === 0) {
      parts.push(value.slice(from, at).trim());
      from = at + 1;
    }
  }
  return [...parts, value.slice(from).trim()].filter(Boolean);
}

function shadow(value: string): Record<string, unknown>[] | null {
  const layers = listOf(value).map((layer) => {
    const parts: string[] = layer.match(/[\w-]+\([^)]*\)|\S+/g) ?? [];
    const inset = parts.includes("inset");
    const sizes = parts.map(dimension).filter((each) => each !== null);
    const paint = parts.filter((part) => part !== "inset" && dimension(part) === null).map(colour);
    if (sizes.length < 2 || paint.length !== 1 || !paint[0]) return null;
    const none = { value: 0, unit: "px" };
    return { color: paint[0], offsetX: sizes[0], offsetY: sizes[1], blur: sizes[2] ?? none, spread: sizes[3] ?? none, ...(inset && { inset: true }) };
  });
  return layers.length > 0 && layers.every((layer) => layer !== null) ? (layers as Record<string, unknown>[]) : null;
}

function typography(data: Record<string, unknown>): Record<string, unknown> | null {
  const size = dimension(str(data.size));
  if (!size) return null;
  const weight = str(data.weight);
  const height = str(data.lineHeight);
  const px = dimension(height);
  // The format takes the line height as a number of times the size.
  const lineHeight = height === "" ? 1.2 : /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(height) ? Number(height) : /%$/.test(height) ? Number.parseFloat(height) / 100 : px && px.unit === size.unit ? round(px.value / size.value) : null;
  const spacing = str(data.letterSpacing);
  const em = /^(-?(?:\d+(?:\.\d+)?|\.\d+))em$/.exec(spacing);
  const letterSpacing = spacing === "" || spacing === "normal" ? { value: 0, unit: "px" } : em ? { value: round(Number(em[1]) * size.value), unit: size.unit } : dimension(spacing);
  if (lineHeight === null || !letterSpacing) return null;
  return { fontFamily: listOf(str(data.family)).map((each) => each.replace(/^["']|["']$/g, "")), fontSize: size, fontWeight: weight === "" ? 400 : /^\d+$/.test(weight) ? Number(weight) : weight, letterSpacing, lineHeight };
}

function tokenOf(entry: DesignEntry): { group: string; type: string; value: unknown; dark?: unknown } | null | undefined {
  const d = entry.data;
  switch (entry.section) {
    case "colours":
      return { group: "color", type: "color", value: colour(str(d.light)), ...(str(d.dark) !== "" && { dark: colour(str(d.dark)) }) };
    case "spacing":
      return { group: "space", type: "dimension", value: dimension(str(d.value)) };
    case "radius":
      return { group: "radius", type: "dimension", value: dimension(str(d.value)) };
    case "shadows":
      return { group: "shadow", type: "shadow", value: shadow(str(d.value)), ...(str(d.dark) !== "" && { dark: shadow(str(d.dark)) }) };
    case "strokes": {
      const width = dimension(str(d.width));
      const border = (paint: string) => (width && colour(paint) ? { color: colour(paint), width, style: str(d.style) || "solid" } : null);
      return { group: "stroke", type: "border", value: border(str(d.colour)), ...(str(d.dark) !== "" && { dark: border(str(d.dark)) }) };
    }
    case "typography":
      return { group: "text", type: "typography", value: typography(d) };
    case "animations": {
      const kind = motionKindOf(entry);
      if (kind === "speed") {
        const time = /^((?:\d+(?:\.\d+)?|\.\d+))(ms|s)$/.exec(str(d.value));
        return { group: "motion", type: "duration", value: time ? { value: Number(time[1]), unit: time[2] } : null };
      }
      return kind === "easing" ? { group: "ease", type: "cubicBezier", value: easingCurve(str(d.value)) } : undefined;
    }
    default:
      return undefined;
  }
}

/** The file, and the names of the values that the format cannot hold. */
export function designTokens(view: DesignSystemView): { file: Record<string, unknown>; left: string[] } {
  const groups: Record<string, Record<string, unknown>> = {};
  const left: string[] = [];
  for (const entry of view.entries) {
    const token = tokenOf(entry);
    if (token === undefined) continue;
    if (!token || token.value === null) {
      left.push(entry.name);
      continue;
    }
    (groups[token.group] ??= {})[entry.slug] = {
      $type: token.type,
      $value: token.value,
      ...(str(entry.data.usage) !== "" && { $description: str(entry.data.usage) }),
      ...(token.dark !== undefined && token.dark !== null && { $extensions: { [DARK]: token.dark } }),
    };
  }
  return { file: { $description: `The design tokens of ${view.system.name}, from Catervas.`, ...groups }, left };
}
