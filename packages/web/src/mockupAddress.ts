/*
 * A mockup of the Design System, alone in a browser tab of its own (owner, 7 December 2026).
 *
 * The tab is a page of the dashboard, so it keeps the dashboard's protective policy, and the mockup still runs inside
 * the same closed frame as in the app. That policy lets a frame load only Catervas's own addresses, so a mockup's
 * script cannot take the tab to the internet. Served on its own as the whole tab, the frame's code could do that.
 */

export type MockupTheme = "light" | "dark";

export interface MockupPlace {
  groupId: string;
  systemId: string;
  entryId: string;
  theme: MockupTheme;
}

const part = (value: string) => encodeURIComponent(value);

/** The address of a mockup's own tab: under its design system, with the look it opens in. */
export function mockupPageAddress(place: MockupPlace): string {
  return `/workspaces/${part(place.groupId)}/design-system/${part(place.systemId)}/mockup/${part(place.entryId)}${place.theme === "dark" ? "?theme=dark" : ""}`;
}

/** The mockup an address names, or null for every other address of the dashboard. */
export function mockupPageAt(pathname: string, search = ""): MockupPlace | null {
  let parts: string[];
  try {
    parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [first, groupId, third, systemId, fifth, entryId] = parts;
  if (parts.length !== 6 || first !== "workspaces" || third !== "design-system" || fifth !== "mockup") return null;
  const theme = new URLSearchParams(search).get("theme") === "dark" ? "dark" : "light";
  return { groupId: groupId!, systemId: systemId!, entryId: entryId!, theme };
}
