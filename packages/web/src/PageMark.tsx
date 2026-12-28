import { FileText } from "lucide-react";
import { MAKE_ICON } from "./itemIcon";
import { DesignSystemSymbol } from "./placeSymbols";
import type { WorkspaceItemSummary } from "./workspaceItems";

/*
 * Until 20 December 2026 this mark lived beside the tree of artifacts in the sidebar (PageTree.tsx). The owner took
 * that tree away: every page and design system now opens from the Artifacts place.
 */

/** A page's emoji, or the blue page symbol when it has none; a design system's coloured symbol. */
export function PageMark({ page, size = 15 }: { page: Pick<WorkspaceItemSummary, "emoji"> & Partial<Pick<WorkspaceItemSummary, "kind">>; size?: number }) {
  if (page.kind === "design_system") return <DesignSystemSymbol size={size} />;
  if (page.kind === "whiteboard") return <MAKE_ICON.whiteboard size={size} aria-hidden />;
  if (page.kind === "sheet") return <MAKE_ICON.sheet size={size} aria-hidden />;
  if (page.emoji) {
    return (
      <span aria-hidden className="leading-none" style={{ fontSize: size, lineHeight: 1 }}>
        {page.emoji}
      </span>
    );
  }
  return <FileText size={size} aria-hidden />;
}
