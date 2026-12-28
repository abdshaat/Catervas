import { whiteboardLibrary, whiteboardTypes, type BoardNode, type Whiteboard } from "./whiteboard.js";
import { boardBounds, boardLabel, whiteboardRoutes } from "./whiteboard-routes.js";

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

// The service has no browser fonts. Use the same conservative line widths in both renderers.
function lineEnd(text: string, room: number) {
  let end = 0;
  for (const char of text) {
    if (char === "\n") break;
    const width = /[MW@%]/.test(char) || char.codePointAt(0)! > 0x2ff ? 15 : /[ .,'ilI]/.test(char) ? 5 : /[A-Z]/.test(char) ? 10 : 8.4;
    if (width > room) break;
    room -= width;
    end += char.length;
  }
  return end;
}
function category(type: string) {
  return Object.entries(whiteboardLibrary).find(([, parts]) => Object.hasOwn(parts, type))?.[0] ?? "Component";
}

/** Leave room for the sloping sides of a decision and for the secondary line on a component. */
export function boardLines(node: BoardNode) {
  const { width, height, type } = node;
  const shape = ["rectangle", "ellipse", "decision", "text", "note", "frame"].includes(type);
  const inset = type === "decision" ? 0.55 : type === "ellipse" ? 0.8 : 1;
  const room = Math.max(26, (width - (shape ? 26 : 56)) * inset);
  const count = type === "frame" ? 1 : Math.max(1, Math.floor(((height - (shape ? 12 : 24)) * inset) / 18));
  const lines: string[] = [];
  let left = node.label;
  while (left.length && lines.length < count) {
    const last = lines.length === count - 1;
    if (last) left = left.replaceAll("\n", " ");
    let end = lineEnd(left, room);
    if (last && end < left.length) {
      lines.push(left.slice(0, lineEnd(left, room - 14)).trimEnd() + "…");
      break;
    }
    const space = left.lastIndexOf(" ", end);
    if (end < left.length && left[end] !== "\n" && space > end / 2) end = space;
    lines.push(left.slice(0, end));
    left = left.slice(end).trimStart();
  }
  const group = category(type);
  const subtitle = shape ? "" : boardLabel(node.label === whiteboardTypes[type] ? group : whiteboardTypes[type]!, Math.floor(room / 6.2));
  return { lines, shape, subtitle, group };
}

// Simple vector marks keep a downloaded drawing legible without site fonts or an icon package.
const glyphs: Record<string, string> = {
  Clients: "M2 3h16v14H2z M2 7h16 M5 5h.2",
  Network: "M10 2v6M3 14v-4h14v4M10 10v4M1 14h4v4H1zM8 14h4v4H8zM15 14h4v4h-4zM8 2h4v5H8z",
  Compute: "M2 2h16v6H2zM2 12h16v6H2zM5 5h1M5 15h1",
  Data: "M2.5 5a7.5 3 0 1 0 15 0a7.5 3 0 1 0-15 0 M2.5 5v10a7.5 3 0 0 0 15 0V5M2.5 10a7.5 3 0 0 0 15 0",
  Messages: "M2 4h2m4 0h10M2 10h2m4 0h10M2 16h2m4 0h10",
  Operations: "M1 10h4l3-7 4 14 3-7h4",
  AI: "M4 4h12v12H4zM8 8h4v4H8zM7 1v3m6-3v3M7 16v3m6-3v3M1 7h3m-3 6h3m12-6h3m-3 6h3",
  Drawing: "M2 2h16v16H2z",
  storage: "M2 4h6l2 2h8v11H2z",
  worker: "M2 6l8-4 8 4v9l-8 4-8-4zM2 6l8 4 8-4M10 10v9",
  user: "M6 6a4 4 0 1 0 8 0a4 4 0 1 0-8 0M3 18v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2",
};

function nodeSvg(n: BoardNode) {
  const { lines, shape, subtitle, group } = boardLines(n);
  const { width: w, height: h, type: t } = n;
  const frame = t === "frame";
  const centered = ["rectangle", "ellipse", "decision"].includes(t);
  const box =
    t === "text"
      ? ""
      : t === "decision"
        ? `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}"/>`
        : t === "ellipse"
          ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}"/>`
          : `<rect width="${w}" height="${h}" rx="10" ${frame ? 'stroke-dasharray="6 5"' : ""}/>`;
  const y = frame || t === "note" ? 23 : h / 2 + 5 - (lines.length - 1) * 9 - (shape ? 0 : 10);
  const x = centered ? w / 2 : shape ? 14 : 44;
  return `<g transform="translate(${n.x} ${n.y})"><title>${escapeXml(n.label)}</title><g fill="${frame ? "#f7f7f5" : t === "note" ? "#fff8df" : "white"}" stroke="#adb0b6">${box}</g>
    ${shape ? "" : `<path transform="translate(13 ${h / 2 - 10})" fill="none" stroke="#505661" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="${glyphs[t] ?? glyphs[group]}"/>`}
    ${lines.map((line, i) => `<text x="${x}" y="${y + 18 * i}" text-anchor="${centered ? "middle" : "start"}" font-weight="600">${escapeXml(line)}</text>`).join("")}
    ${shape ? "" : `<text x="${x}" y="${y + lines.length * 18}" font-size="12" fill="#61656d">${escapeXml(subtitle)}</text>`}</g>`;
}

/** Only numeric geometry and escaped text enter the download. No scripts, external images or fonts. */
export function whiteboardSvg(board: Whiteboard): string {
  const routes = whiteboardRoutes(board);
  const { x, y, width, height } = boardBounds(board, routes);
  const arrows = routes.map((r, i) => {
    const label = escapeXml(board.edges[i]!.label);
    return `<g><title>${label}</title><g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${r.path}" stroke="white" stroke-width="7"/><path d="${r.path} ${r.tip}" stroke="#505661" stroke-width="2"/></g></g>`;
  });
  const labels = routes.map(
    (r) =>
      `<text x="${r.label.x}" y="${r.label.y + 4}" text-anchor="middle" font-size="12" font-family="monospace" paint-order="stroke" stroke="white" stroke-width="6" stroke-linejoin="round">${escapeXml(r.caption)}</text>`,
  );
  const strokes = board.strokes.map(
    (s) =>
      `<polyline points="${s.points.map((p) => p.x + "," + p.y).join(" ")}" fill="none" stroke="#3a3e45" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}" font-family="system-ui,sans-serif" font-size="14" fill="#14161a">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="white"/>
    ${board.nodes
      .filter((n) => n.type === "frame")
      .map(nodeSvg)
      .join("")}
    ${arrows.join("")}${board.nodes
      .filter((n) => n.type !== "frame")
      .map(nodeSvg)
      .join("")}
    ${labels.join("")}${strokes.join("")}</svg>`;
}
