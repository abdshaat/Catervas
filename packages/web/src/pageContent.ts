import type { PageContent } from "@catervas/daemon";

/** What of the page editor is needed to read what it holds. */
interface Written<Held> {
  document: Held;
  blocksToMarkdownLossy: (blocks: Held) => string;
}

/**
 * What the editor holds: its blocks, and the page as Markdown. `forSaving` leaves the Markdown empty, because Catervas
 * keeps the blocks and never looks at the Markdown beside them, and writing it for a long page holds up the person who
 * is still typing. Everyone else needs it, such as "Your text" when someone saved a newer version.
 */
export function pageContent<Held extends unknown[]>(editor: Written<Held>, forSaving = false): PageContent {
  const blocks = editor.document;
  const markdown = forSaving && blocks.length > 0 ? "" : editor.blocksToMarkdownLossy(blocks);
  return { markdown, blocks: blocks as unknown as PageContent["blocks"] };
}
