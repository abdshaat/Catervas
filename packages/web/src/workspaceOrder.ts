/**
 * The order of the workspaces in the sidebar, which the owner changes by
 * dragging one workspace onto another, or with Move up and Move down in a
 * workspace's menu.
 */

/** Where a dragged workspace lands: just above the one it is dropped on, or just below it. */
export type DropPlace = "before" | "after";

/**
 * The new order after moving one workspace to just before or after another.
 * Dropping a workspace on itself, or naming one that is not in the list,
 * leaves the order as it was.
 */
export function moveWorkspace(ids: string[], moved: string, target: string, place: DropPlace): string[] {
  if (moved === target || !ids.includes(moved) || !ids.includes(target)) return ids;
  const rest = ids.filter((id) => id !== moved);
  const at = rest.indexOf(target) + (place === "after" ? 1 : 0);
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

/** The new order after moving one workspace a step up or down. At either end nothing changes. */
export function stepWorkspace(ids: string[], moved: string, step: -1 | 1): string[] {
  const from = ids.indexOf(moved);
  const to = from + step;
  if (from === -1 || to < 0 || to >= ids.length) return ids;
  return moveWorkspace(ids, moved, ids[to]!, step === 1 ? "after" : "before");
}
