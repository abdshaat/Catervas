/**
 * The part of Markdown that agents write in a chat, as blocks that the thread screen draws: headings, paragraphs,
 * lists, code and tables, with bold, code and links inside a line. Anything else stays as it was written, so that no
 * word is ever lost.
 */
export type Inline = { kind: "text" | "bold" | "code"; text: string } | { kind: "link"; text: string; url: string };
export type Block =
  | { kind: "heading" | "paragraph" | "quote"; inline: Inline[] }
  | { kind: "item"; depth: number; mark: string; inline: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "rule" };

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function readInline(text: string): Inline[] {
  const parts: Inline[] = [];
  let at = 0;
  for (const found of text.matchAll(INLINE)) {
    if (found.index > at) parts.push({ kind: "text", text: text.slice(at, found.index) });
    if (found[1] !== undefined) parts.push({ kind: "code", text: found[1] });
    else if (found[2] !== undefined) parts.push({ kind: "bold", text: found[2] });
    else parts.push({ kind: "link", text: found[3]!, url: found[4]! });
    at = found.index + found[0].length;
  }
  if (at < text.length) parts.push({ kind: "text", text: text.slice(at) });
  return parts;
}

export function readMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let code: { fence: string; lines: string[] } | null = null;
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", inline: readInline(paragraph.join("\n")) });
    paragraph = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (code) {
      if (line.trim().startsWith(code.fence)) {
        blocks.push({ kind: "code", text: code.lines.join("\n") });
        code = null;
      } else code.lines.push(line);
      continue;
    }
    const fence = /^\s*(```+|~~~+)/.exec(line);
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    const item = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (fence) {
      flush();
      code = { fence: fence[1]!, lines: [] };
    } else if (line.trim() === "") flush();
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ kind: "rule" });
    } else if (heading) {
      flush();
      blocks.push({ kind: "heading", inline: readInline(heading[1]!) });
    } else if (item) {
      flush();
      blocks.push({ kind: "item", depth: Math.min(3, Math.floor(item[1]!.length / 2)), mark: /\d/.test(item[2]!) ? item[2]! : "•", inline: readInline(item[3]!) });
    } else if (/^\s*>/.test(line)) {
      flush();
      blocks.push({ kind: "quote", inline: readInline(line.replace(/^\s*>\s?/, "")) });
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      // A table is wider than a phone, so its rows keep their form, in letters of one width.
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.kind === "code" && last.text.startsWith("|")) last.text += `\n${line.trim()}`;
      else blocks.push({ kind: "code", text: line.trim() });
    } else paragraph.push(line.trimEnd());
  }
  // A reply that is still written can end inside a block of code.
  if (code) blocks.push({ kind: "code", text: code.lines.join("\n") });
  flush();
  return blocks;
}
