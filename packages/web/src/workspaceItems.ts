import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";

/** A page or spreadsheet kept in a workspace, as the daemon lists it. */
export type { WorkspaceItemSummary };

export type WorkspaceItemKind = WorkspaceItemSummary["kind"];

/** A workspace's pages and spreadsheets, or null when this Catervas does not keep any yet. */
export function itemsOf(group: GroupView): WorkspaceItemSummary[] | null {
  const items = (group as GroupView & { items?: unknown }).items;
  return Array.isArray(items) ? (items as WorkspaceItemSummary[]) : null;
}

/**
 * What can be made in a workspace. Slides and creatives left Catervas on 13 December 2026.
 */
export type Makeable = "page" | "spreadsheet";

/** What an item is, in the owner's words. */
export function itemWord(item: Pick<WorkspaceItemSummary, "kind">): Makeable {
  return item.kind;
}

const LABEL: Record<Makeable, string> = { page: "Page", spreadsheet: "Spreadsheet" };

/** The same, as a label that begins with a capital. */
export function itemLabel(item: Pick<WorkspaceItemSummary, "kind">): string {
  return LABEL[itemWord(item)];
}

/** The words the forms that make an item use. */
export const MAKE_PLACEHOLDER: Record<Makeable | "folder", string> = {
  page: "Release notes, Plan…",
  spreadsheet: "Invoices, Budget…",
  folder: "Research, Invoices…",
};

/** The pages and files made most recently, newest first, at most `limit` of them. */
export function recentItems(items: WorkspaceItemSummary[], limit: number): WorkspaceItemSummary[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

/** A folder for sorting a workspace's spreadsheets, as the daemon lists it. */
export type FolderSummary = GroupView["folders"][number];

/** A workspace's folders, sorted by path; none when this Catervas keeps no folders yet. */
export function foldersOf(group: GroupView): FolderSummary[] {
  const folders = (group as GroupView & { folders?: unknown }).folders;
  return Array.isArray(folders) ? (folders as FolderSummary[]) : [];
}

/** The folders directly inside a folder, or at the top of the workspace with null, by name. */
export function foldersIn(folders: FolderSummary[], parentId: string | null): FolderSummary[] {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The spreadsheets directly inside a folder, or at the top with null. */
export function itemsIn(items: WorkspaceItemSummary[], folderId: string | null): WorkspaceItemSummary[] {
  return items.filter((item) => (item.folderId ?? null) === folderId);
}

/**
 * A folder and the folders it sits in, from the top down, so a page can show
 * the way to it. An unknown folder gives an empty list.
 */
export function trailTo(folders: FolderSummary[], folderId: string | null): FolderSummary[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: FolderSummary[] = [];
  let at = folderId === null ? undefined : byId.get(folderId);
  // The limit stops a damaged chain from going round for ever.
  while (at && trail.length < 32) {
    trail.unshift(at);
    at = at.parentId === null ? undefined : byId.get(at.parentId);
  }
  return trail;
}

/** True when `folderId` is `ancestorId` or sits somewhere inside it. */
export function isInside(folders: FolderSummary[], folderId: string, ancestorId: string): boolean {
  return trailTo(folders, folderId).some((folder) => folder.id === ancestorId);
}

/**
 * The places a spreadsheet or folder can be moved to: the top of the workspace
 * first, then every folder by path. When a folder is moving, it and the
 * folders inside it are left out, since it cannot go inside itself.
 */
export function moveTargets(folders: FolderSummary[], moving?: { folderId: string }): { id: string | null; label: string }[] {
  const allowed = moving ? folders.filter((folder) => !isInside(folders, folder.id, moving.folderId)) : folders;
  return [
    { id: null, label: "Top of the workspace" },
    ...[...allowed]
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }))
      .map((folder) => ({ id: folder.id, label: folder.path })),
  ];
}
