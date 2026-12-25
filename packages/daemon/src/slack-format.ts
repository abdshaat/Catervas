import { markdownHeading } from "@catervas/core";
import { splitMessage } from "./discord-format.js";
import type { RelayStyle } from "./relay.js";

/**
 * Slack refuses to update a message longer than 4,000 characters, so a piece
 * of a reply stays under that, with room to close a code block that is cut.
 */
export const SLACK_LIMIT = 3800;

/** Slack treats these three characters as the start of its own markup, so they are written as entities. */
function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Markdown outside code, written the way Slack writes it. */
function prose(text: string): string {
  return escape(text)
    .replace(/^#{1,6}[ \t].*$/gm, (line) => {
      const heading = markdownHeading(line);
      return heading ? `*${heading.text}*` : line;
    })
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/~~(.+?)~~/g, "~$1~")
    .replace(/\[([^[\]\n]+)\]\((https?:\/\/(?:(?!\]\()[^)\s])+)\)/g, (_all, label: string, url: string) => `<${url}|${label}>`);
}

/**
 * The agent writes Markdown; Slack has its own way ("mrkdwn"). Headings and
 * **bold** become Slack's *bold*, ~~struck~~ becomes ~struck~, and links take
 * Slack's form. Code, in blocks or `inline`, is left exactly as it is, apart
 * from the three characters Slack needs written as entities.
 */
export function toSlack(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part, index) =>
      index % 2 === 1
        ? escape(part)
        : part
            .split(/(`[^`\n]+`)/)
            .map((piece, at) => (at % 2 === 1 ? escape(piece) : prose(piece)))
            .join(""),
    )
    .join("");
}

export const slackStyle: RelayStyle = {
  service: "Slack",
  limit: SLACK_LIMIT,
  split: (text, limit) => splitMessage(text, limit),
  note: (text) => `_${text.replace(/_/g, " ")}_`,
  strong: (text) => `*${text.replace(/\*/g, "")}*`,
  // What `note` and `strong` wrote uses single _ and *, which toSlack leaves alone.
  render: toSlack,
};
