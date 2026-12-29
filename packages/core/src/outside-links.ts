/**
 * Links to pages in other services that an agent made or changed with a connector, read from what the service
 * answered. Only Notion for now (owner, 26 November 2026): when a Notion tool that writes succeeds, the chat shows
 * a card that opens the Notion page.
 */
export interface OutsideLink {
  service: "notion";
  url: string;
  title: string;
}

/**
 * Words in a tool's name that say it writes, as Notion names its tools: "notion-create-pages" on Notion's own
 * connector, "API-post-page" and "API-patch-page" on the one people run themselves.
 */
const WRITES = /create|update|edit|append|move|duplicate|insert|replace|add|post|patch/i;
/** Words that say a tool only reads, even where it is sent as a "post", such as "API-post-search". */
const READS = /search|query|retrieve|fetch|get|list|read/i;
/** Words that say a tool changes a page that is already there, whose number it was given. */
const CHANGES = /update|edit|append|insert|replace|patch/i;

/** The connector and tool of a tool's name as a harness gives it, such as "mcp__notion__notion-create-pages". */
export function connectorTool(name: string): { connector: string; tool: string } | null {
  // Looked for by hand and not with a pattern, because a long command can be the name of a step and a pattern reads a
  // long row of "_" again from each sign. A name of more than one line is not a connector's tool.
  if (name.startsWith("mcp__") && name[5] !== "_" && !/[\n\r\u2028\u2029]/.test(name.slice(6))) {
    const mark = name.indexOf("__", 6);
    if (mark > 0 && mark + 2 < name.length) return { connector: name.slice(5, mark), tool: name.slice(mark + 2) };
  }
  // Other harnesses write "connector.tool" or "connector/tool", and Codex "mcp.connector.tool". Claude Code shows a
  // person "connector: tool", and a skill in the same form.
  const shown = /^(?:mcp\.(?=[\w-]+\.))?([\w-]+)(?:[./]|: (?=[a-z]))([\w-]+)$/i.exec(name.trim());
  return shown && !/^skill: /i.test(name.trim()) ? { connector: shown[1]!, tool: shown[2]! } : null;
}

/** Whether a call, by its name, is a Notion connector's tool that writes, whose answer can name the page it wrote. */
export function writesNotion(toolName: string): boolean {
  const named = connectorTool(toolName);
  return named !== null && /notion/i.test(named.connector) && WRITES.test(named.tool) && !READS.test(named.tool);
}

/** Whether a web address is a Notion page's own: https, on notion.so or one of its parts, or on notion.site. */
export function isNotionAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  const onNotion = host === "notion.so" || host.endsWith(".notion.so") || host.endsWith(".notion.site");
  // The address of a whole workspace, or of Notion's own pages, is not a page.
  return onNotion && /[0-9a-f]{32}/i.test(url.pathname.replace(/-/g, ""));
}

/** All the text in a tool's answer, however the harness wrapped it. */
function textsIn(value: unknown, into: string[] = [], depth = 0): string[] {
  if (depth > 8) return into;
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const each of value) textsIn(each, into, depth + 1);
  else if (value && typeof value === "object") for (const each of Object.values(value)) textsIn(each, into, depth + 1);
  return into;
}

/** A page's title as its address spells it: "https://www.notion.so/Team-plan-1a2b…" is "Team plan". */
function titleFromAddress(address: string): string {
  const last = new URL(address).pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // A broken "%" in the address: its words are used as they are.
  }
  const words = decoded.replace(/-?[0-9a-f]{32}$/i, "").replace(/-/g, " ").trim();
  return words === "" ? "Notion page" : words;
}

/**
 * The Notion pages a successful tool call made or changed, from the addresses in its answer. A title the answer
 * gives beside an address is used, else the one the address spells. No address is ever made from a page's number:
 * an answer without one shows no card.
 */
export function notionLinks(toolName: string, output: unknown, input?: unknown): OutsideLink[] {
  if (!writesNotion(toolName)) return [];
  const found = new Map<string, OutsideLink>();
  for (const text of textsIn(output)) {
    // A title given in JSON just before an address, as Notion answers: {"title": "…", "url": "…"}.
    const titled = new Map<string, string>();
    for (const match of text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.){1,200})"[^{}]{0,400}?"url"\s*:\s*"(https:[^"\s]+)"/g)) {
      try {
        titled.set(match[2]!, JSON.parse(`"${match[1]}"`) as string);
      } catch {
        // Not a title after all.
      }
    }
    for (const match of text.matchAll(/https:\/\/[^\s"'<>)\]]+/g)) {
      const address = match[0].replace(/(?<![.,;])[.,;]+$/, "");
      if (!isNotionAddress(address) || found.has(address)) continue;
      found.set(address, { service: "notion", url: address, title: titled.get(address) ?? titleFromAddress(address) });
    }
  }
  // A tool that changes a page, such as "notion-update-page", answers without its address but was given the page's
  // number. Notion opens a page at notion.so followed by that number, without its dashes.
  // Only for a tool that changes a page already there: the page number given to one that makes, moves or copies a
  // page is the parent's, the destination's or the original's, and would open the wrong page.
  if (found.size === 0 && CHANGES.test(connectorTool(toolName)!.tool)) {
    for (const id of pageIdsIn(input)) {
      const address = `https://www.notion.so/${id}`;
      found.set(address, { service: "notion", url: address, title: "Notion page" });
    }
  }
  return [...found.values()].slice(0, 5);
}

/** What `notionLinks` uses of a tool's input, which can be as long as the text of a whole page, in the form of an input. */
export function pagesGiven(input: unknown): { page_id: string }[] {
  return [...pageIdsIn(input)].map((id) => ({ page_id: id }));
}

/** The page numbers a tool was given, under a name such as "page_id" or "pageId", without their dashes. */
function pageIdsIn(value: unknown, into = new Set<string>(), depth = 0): Set<string> {
  if (depth > 6 || !value || typeof value !== "object") return into;
  for (const [key, each] of Object.entries(value)) {
    // A page named as the parent or the new place is not the page changed.
    if (/parent/i.test(key)) continue;
    if (typeof each === "string" && /^page_?id$/i.test(key)) {
      const id = each.replace(/-/g, "");
      if (/^[0-9a-f]{32}$/i.test(id)) into.add(id.toLowerCase());
    } else pageIdsIn(each, into, depth + 1);
  }
  return into;
}
