import { pageMarkdown } from "../../packages/web/src/markdownLogic";

/** A page's text for the reader. Its pictures stay on the computer, so their captions stand in their place. */
export const pageText = (markdown: string): string => pageMarkdown(markdown.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, caption: string) => `*Picture${caption.trim() ? `: ${caption.trim()}` : ""}*`));
