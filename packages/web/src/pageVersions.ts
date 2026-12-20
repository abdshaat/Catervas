import type { DeletedPage, PageChange } from "@catervas/daemon";
import { pagesOf, type PageSummary } from "./pageTree";
import type { WorkspaceItemSummary } from "./workspaceItems";

/*
 * The words of versions, of the Deleted list and of the mark on a page someone else changed (connected pages,
 * stage 4). Kept apart from the screens so that they can be tested alone.
 */

/** Names joined the way a sentence lists them: "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Who made a version or a change, as the owner reads it: the owner's own say "You". */
export function who(by: string | null, capital = true): string {
  return by === null ? (capital ? "You" : "you") : by;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** When something was done, such as "just now", "today at 09:05", "yesterday at 18:20" or "12 Nov at 18:20". */
export function when(time: number, now = Date.now()): string {
  if (now - time < 45_000 && now >= time) return "just now";
  const date = new Date(time);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const day = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(date)) / 86_400_000);
  if (days === 0) return `today at ${clock}`;
  if (days === 1) return `yesterday at ${clock}`;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const dayName = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
  return `${dayName} at ${clock}`;
}

/** The band over an earlier version: "Version 11, made by you yesterday at 18:20. This is an earlier version, so it can't be changed here." */
export function earlierBand(version: { number: number; madeBy: string | null; madeAt: number }, now = Date.now()): string {
  return `Version ${version.number}, made by ${who(version.madeBy, false)} ${when(version.madeAt, now)}. This is an earlier version, so it can't be changed here.`;
}

/** The notice after restoring: "Version 11 was restored as version 15. Versions 12 to 14 are kept." */
export function restoredWords(restored: number, as: number): string {
  const first = restored + 1;
  const last = as - 1;
  const kept =
    first > last ? "" : first === last ? ` Version ${first} is kept.` : ` Versions ${first} ${last === first + 1 ? "and" : "to"} ${last} are kept.`;
  return `Version ${restored} was restored as version ${as}.${kept}`;
}

/** "versions 12 to 14", or "version 12" for one. */
function versionRange(range: { from: number; to: number }): string {
  return range.from >= range.to ? `version ${range.to}` : `versions ${range.from} to ${range.to}`;
}

/**
 * The line at the top of a page someone else changed since the owner last looked, such as "Changed since you last
 * looked, by Ada and Cy (versions 12 to 14)". A page that only had pages filed inside or taken
 * out says so in words, such as "Cy put 2 pages inside this one", and offers no version.
 */
export function changedLine(change: PageChange): string {
  const parts: string[] = [];
  if (change.versions) {
    const names = joinNames(change.by.map((each) => who(each)));
    parts.push(`Changed since you last looked, by ${names} (${versionRange(change.versions)})`);
  }
  for (const filed of change.filed) {
    const name = who(filed.by);
    const said: string[] = [];
    if (filed.added > 0) said.push(`put ${filed.added === 1 ? "a page" : `${filed.added} pages`} inside this one`);
    if (filed.removed > 0) said.push(`took ${filed.removed === 1 ? "a page" : `${filed.removed} pages`} out of it`);
    if (said.length > 0) parts.push(`${name} ${joinNames(said)}`);
  }
  return parts.join(". ");
}

/** Whether the line offers the version the owner saw last: only when there is a newer version to compare it with. */
export function offersSeenVersion(change: PageChange): boolean {
  return change.versions !== null && change.seenVersion > 0;
}

/** The pages someone else changed since the owner last looked, for the heading "Pages", which says "3 changed". */
export function changedPages(items: WorkspaceItemSummary[]): PageSummary[] {
  return pagesOf(items).filter((page) => page.changed !== undefined);
}

/** Whether a page has a changed page anywhere inside it, which a folded parent shows with a ring. */
export function changedInside(items: WorkspaceItemSummary[], pageId: string): boolean {
  const pages = pagesOf(items);
  const children = new Map<string, PageSummary[]>();
  for (const page of pages) if (page.parentId) children.set(page.parentId, [...(children.get(page.parentId) ?? []), page]);
  const seen = new Set<string>([pageId]);
  const waiting = [...(children.get(pageId) ?? [])];
  while (waiting.length > 0) {
    const next = waiting.shift()!;
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    if (next.changed) return true;
    waiting.push(...(children.get(next.id) ?? []));
  }
  return false;
}

/** What a screen reader hears for a row of the tree: "Columns, changed since you last looked", "Cloud plan, something inside changed". */
export function rowLabel(name: string, changed: boolean, insideChanged: boolean): string {
  if (changed) return `${name}, changed since you last looked`;
  if (insideChanged) return `${name}, something inside changed`;
  return name;
}

/** The notice after deleting: "'Cloud plan' and the 2 pages inside it were deleted." It always gives the count. */
export function deletedWords(names: string[], inside: number, kind: "page" | "artifact" = "page"): string {
  const quoted = names.length === 1 ? `‘${names[0]}’` : `${names.length} ${kind}s`;
  if (inside === 0) return `${quoted} ${names.length === 1 ? "was" : "were"} deleted.`;
  return `${quoted} and the ${inside === 1 ? kind : `${inside} ${kind}s`} inside ${names.length === 1 ? "it" : "them"} were deleted.`;
}

/** A row of the Deleted list: where the page was and how many were inside it, such as "Was inside Board · 2 pages inside". */
export function deletedWhere(page: Pick<DeletedPage, "wasInside" | "pagesInside">, workspace: string, kind: "page" | "artifact" = "page"): string {
  const where = page.wasInside ? `Was inside ${page.wasInside.name}` : `Was at the top level of ${workspace}`;
  const inside = page.pagesInside === 0 ? "" : ` · ${page.pagesInside === 1 ? `1 ${kind}` : `${page.pagesInside} ${kind}s`} inside`;
  return `${where}${inside}`;
}

/** Who deleted a page and when, such as "Deleted by Cy yesterday at 18:20" or "Deleted by you just now". */
export function deletedByWords(page: Pick<DeletedPage, "deletedBy" | "deletedAt">, now = Date.now()): string {
  return `Deleted by ${who(page.deletedBy, false)} ${when(page.deletedAt, now)}`;
}

/** The pages deleted (not those that went with them), newest first, and whether any is new since the owner last looked. */
export function deletedRoots(deleted: DeletedPage[]): { rows: DeletedPage[]; anyNew: boolean } {
  const rows = deleted.filter((page) => page.rootId === page.id).sort((a, b) => b.deletedAt - a.deletedAt);
  return { rows, anyNew: rows.some((page) => page.isNew) };
}

/** Above this many deleted pages the list gets a search box, as Notion's Trash has. */
export const SEARCH_DELETED_FROM = 10;

/** The deleted pages whose name, or the name of the page they were inside, holds every word searched for. */
export function matchDeleted(rows: DeletedPage[], query: string): DeletedPage[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((page) => {
    const text = `${page.name} ${page.wasInside?.name ?? ""}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}
