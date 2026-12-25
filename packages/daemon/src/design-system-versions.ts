import { CatervasError } from "./errors.js";
import type { Store } from "./store.js";

/*
 * The earlier versions of a design system's items and sections (25 December 2026). Before a change or a deletion, what
 * was there is kept, so that a wrong call of an agent loses nothing. A version belongs to a target: an item's id, or
 * "section:<name>" for a section's notes and fields, as for a comment. The item as it is now is the newest version. It
 * is not kept twice, so its number is one more than the last one kept.
 */

/** The most earlier versions of one item, and their most characters together. The last one stays whatever its size. */
const VERSIONS_MAX = 30;
const VERSIONS_SIZE = 6_000_000;
/** The most deleted items of one design system that can come back. */
const DELETED_MAX = 200;

/** A row as the store keeps it. */
export interface DesignVersionRow {
  target: string;
  number: number;
  section: string;
  name: string;
  position: number;
  data: string;
  made_at: number;
  made_by: string | null;
  ended_at: number;
  ended_by: string | null;
  deleted: number;
}

/** What a target holds or held at one time: its name, its data, and who made it so. */
export interface DesignContent {
  section: string;
  name: string;
  position: number;
  data: Record<string, unknown>;
  changedAt: number;
  changedBy: string | null;
}

export interface DesignVersion {
  number: number;
  /** Whether it is the item as it is now. */
  current: boolean;
  name: string;
  /** When this version was made, and by whom. */
  changedAt: number;
  changedBy: string | null;
  /** What it changed in the version before it, by the names of the fields. Empty for the first one kept. */
  changed: string[];
  /** What it held, for a value such as a colour, and the size and layout of code. Code and files are long, so the list leaves them out. */
  data?: Record<string, unknown>;
}

export interface DesignDeleted {
  id: string;
  section: string;
  name: string;
  /** The version that brings it back. */
  version: number;
  deletedAt: number;
  deletedBy: string | null;
}

/** The names of the fields that differ. What Catervas reads from the code by itself is not a field of its own. */
export function changedFields(was: { name: string; data: Record<string, unknown> }, now: { name: string; data: Record<string, unknown> }): string[] {
  const keys = [...new Set([...Object.keys(was.data), ...Object.keys(now.data)])].filter((key) => key !== "parts" && JSON.stringify(was.data[key]) !== JSON.stringify(now.data[key]));
  return [...(was.name === now.name ? [] : ["name"]), ...keys];
}

export class DesignVersions {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
  ) {}

  /** Keep what a target held, just before it changes or goes. */
  keep(groupId: string, systemId: string, target: string, was: DesignContent, by: string | null, deleted = false): void {
    const sizes = this.store.designVersionSizes(groupId, systemId, target);
    const data = JSON.stringify(was.data);
    this.store.putDesignVersion(groupId, systemId, {
      target,
      number: (sizes[0]?.number ?? 0) + 1,
      section: was.section,
      name: was.name,
      position: was.position,
      data,
      made_at: was.changedAt,
      made_by: was.changedBy,
      ended_at: this.now(),
      ended_by: by,
      deleted: deleted ? 1 : 0,
    });
    let size = data.length;
    const first = sizes.findIndex((each, index) => index + 1 >= VERSIONS_MAX || (size += each.size) > VERSIONS_SIZE);
    if (first >= 0) this.store.dropDesignVersions(groupId, systemId, target, sizes[first]!.number);
    if (deleted) for (const old of this.store.deletedDesignEntries(groupId, systemId).slice(DELETED_MAX)) this.store.dropDesignVersions(groupId, systemId, old.target, old.number);
  }

  /**
   * Every version of a target, newest first, with what each one changed. `now` is what it holds, or null when it is
   * deleted. `short` gives what of it goes with the list.
   */
  list(groupId: string, systemId: string, target: string, now: DesignContent | null, short: (each: DesignContent) => Record<string, unknown> | undefined): DesignVersion[] {
    const kept = this.store.designVersions(groupId, systemId, target).map(contentOf);
    const all = [...(now ? [{ ...now, number: (kept[0]?.number ?? 0) + 1, current: true }] : []), ...kept.map((each) => ({ ...each, current: false }))];
    return all.map((each, index) => {
      const before = all[index + 1];
      return {
        number: each.number,
        current: each.current,
        name: each.name,
        changedAt: each.changedAt,
        changedBy: each.changedBy,
        changed: before ? changedFields(before, each) : [],
        ...(short(each) && { data: short(each) }),
      };
    });
  }

  at(groupId: string, systemId: string, target: string, number: number): DesignContent {
    const row = Number.isSafeInteger(number) ? this.store.designVersion(groupId, systemId, target, number) : undefined;
    if (!row) throw new CatervasError(404, `There is no version ${number} to look at or to bring back. Only the newest ${VERSIONS_MAX} stay.`);
    return contentOf(row);
  }

  deleted(groupId: string, systemId: string): DesignDeleted[] {
    return this.store
      .deletedDesignEntries(groupId, systemId)
      .map((row) => ({ id: row.target, section: row.section, name: row.name, version: row.number, deletedAt: row.ended_at, deletedBy: row.ended_by }));
  }
}

function contentOf(row: DesignVersionRow): DesignContent & { number: number } {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(row.data) as Record<string, unknown>;
  } catch {
    // A broken row shows as empty rather than hiding the rest.
  }
  return { number: row.number, section: row.section, name: row.name, position: row.position, data, changedAt: row.made_at, changedBy: row.made_by };
}
