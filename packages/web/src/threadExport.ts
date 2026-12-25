import type { ChatItem } from "./chatLogic";

/** A thread's words as Markdown, for /export: what each side said, and the name of each step between. */
export function threadMarkdown(title: string, agentName: string, items: readonly ChatItem[]): string {
  const parts = [`# ${title}`];
  for (const item of items) {
    if (item.kind === "user" && item.automatic === undefined && item.text.trim() !== "") {
      const files = (item.files ?? []).map((file) => `- ${file.name}`).join("\n");
      parts.push(`## ${item.fromCatervas ? "Catervas" : (item.author?.name ?? "You")}`, item.fromCatervas ? item.fromCatervas.body : item.text.trim());
      if (files !== "") parts.push(files);
    } else if (item.kind === "assistant" && item.text.trim() !== "") parts.push(`## ${agentName}`, item.text.trim());
    else if (item.kind === "tool") parts.push(`- ${item.name}`);
    else if (item.kind === "error") parts.push(`> ${item.message}`);
  }
  return `${parts.join("\n\n")}\n`;
}

/** The name of the file, with only signs that every computer takes. */
export function exportName(title: string): string {
  const name = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${name === "" ? "thread" : name}.md`;
}

/** The reply that /copy takes: the last one, or with a number the one so many back. null when there is none. */
export function replyToCopy(items: readonly ChatItem[], words: string): string | null {
  const back = words.trim() === "" ? 1 : /^\d+$/.test(words.trim()) ? Number(words.trim()) : 0;
  if (back < 1) return null;
  const replies = items.flatMap((item) => (item.kind === "assistant" && item.text.trim() !== "" ? [item.text.trim()] : []));
  return replies[replies.length - back] ?? null;
}
