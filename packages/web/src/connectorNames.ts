import type { CatalogEntry } from "@catervas/daemon";

/** A connector's name as people know it, such as "Notion" for "notion", from the list of well-known connectors. */
export function connectorTitle(name: string, catalog: Pick<CatalogEntry, "name" | "title">[]): string {
  return catalog.find((entry) => entry.name === name)?.title ?? name;
}
