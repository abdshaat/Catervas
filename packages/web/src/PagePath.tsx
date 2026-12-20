import type { GroupView } from "@catervas/daemon";
import { useRef, useState } from "react";
import { anchorBelow, FloatingMenu, MenuItem } from "./Menu";
import { PageMark } from "./PageMark";
import { foldPath, pageTrail } from "./pageTree";
import { WorkspaceMark } from "./Rail";
import { store } from "./store";
import { artifactsOf, guidesOf, type WorkspaceItemSummary } from "./workspaceItems";

/** One part of the path: the workspace, or a page or design system the open one sits inside. */
type Part = { kind: "workspace" } | { kind: "context" } | { kind: "page"; page: WorkspaceItemSummary };

const SLASH = (
  <span aria-hidden className="shrink-0 text-ink-3">
    /
  </span>
);

/**
 * The path through an artifact's parents, above its title, where the workspace's name sits for other things:
 * "Catervas / Board". The page screen and the design system's screen both show it. Each part opens that page or
 * design system. A long path keeps its first and last parts and folds the middle into "…", which opens a short list
 * of them.
 */
export function PagePath({ group, page }: { group: GroupView; page: Pick<WorkspaceItemSummary, "id"> }) {
  // A guide sits among the guides of the Context center, so its path goes through "Context" (owner, 20 December 2026).
  const guides = guidesOf(group);
  const isGuide = guides.some((each) => each.id === page.id);
  const items = isGuide ? guides : artifactsOf(group);
  const parts: Part[] = [
    { kind: "workspace" },
    ...(isGuide ? [{ kind: "context" as const }] : []),
    ...pageTrail(items, page.id).map((each) => ({ kind: "page" as const, page: each })),
  ];
  const { shown, folded } = foldPath(parts);
  return (
    <nav aria-label="Where this is" className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
      {shown.map((part, index) => (
        // The workspace and the "…" keep their width; only page names shorten. Until 2026-11-19 the workspace's part
        // could shrink below its name on a phone, so the name ran under the slash and the next part.
        <span
          key={part === "…" ? "folded" : part.kind === "page" ? part.page.id : part.kind}
          className={`flex items-center gap-1.5 ${part === "…" || part.kind !== "page" ? "shrink-0" : "min-w-0"}`}
        >
          {index > 0 && SLASH}
          {part === "…" ? (
            <Folded parts={folded} groupId={group.id} />
          ) : part.kind === "context" ? (
            <button className="shrink-0 hover:text-ink hover:underline" onClick={() => store.showGroup(group.id, "context")}>
              Context
            </button>
          ) : part.kind === "workspace" ? (
            <button className="flex shrink-0 items-center gap-1.5 hover:text-ink hover:underline" onClick={() => store.showGroup(group.id)}>
              <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={14} />
              {/* On a phone the workspace's mark alone stands for it, to leave room for the pages. */}
              <span className="max-sm:sr-only">{group.name}</span>
            </button>
          ) : (
            <button
              className="flex min-w-0 items-center gap-1 hover:text-ink hover:underline"
              title={part.page.name}
              onClick={() => store.showItem(group.id, part.page.id)}
            >
              {(part.page.emoji || part.page.kind === "design_system") && <PageMark page={part.page} size={12} />}
              <span className="truncate">{part.page.name}</span>
            </button>
          )}
        </span>
      ))}
    </nav>
  );
}

function Folded({ parts, groupId }: { parts: Part[]; groupId: string }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pages = parts.flatMap((part) => (part.kind === "page" ? [part.page] : []));
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        aria-label={`${pages.length} more on the way here`}
        title={pages.map((each) => each.name).join(" / ")}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className="shrink-0 rounded-md px-0.5 hover:bg-hover hover:text-ink"
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 240)))}
      >
        …
      </button>
      {at && (
        <FloatingMenu at={at} width={240} label="On the way here" onClose={close} opener={opener}>
          {pages.map((each) => (
            <MenuItem
              key={each.id}
              icon={<PageMark page={each} size={14} />}
              onSelect={() => {
                close(false);
                store.showItem(groupId, each.id);
              }}
            >
              {each.name}
            </MenuItem>
          ))}
        </FloatingMenu>
      )}
    </>
  );
}
