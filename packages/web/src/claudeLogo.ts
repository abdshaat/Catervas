import { findLogo } from "@catervas/core";
import { COLOURED_LOGOS } from "./logos";

/*
 * The logo of a connector of a person's Claude account, by the name that the account gives it. Claude names a
 * connector as its maker does ("monday.com", "Zoom for Claude", "Atlassian Rovo"), and tells no picture. A connector
 * without a logo here shows its first letter.
 */

/** Logos that only this tab shows. */
const OWN: Record<string, string> = Object.fromEntries(
  ["gmail", "google-drive", "google-calendar", "microsoft", "figma", "asana", "zoom", "adobe", "lovable", "hubspot", "spotify", "xero", "n8n", "picsart", "heygen", "mobbin", "higgsfield", "wavycloud"].map((name) => [name, `/logos/${name}.svg`]),
);
// Marks that would fade on one of the two themes sit on a small tile.
for (const name of ["booking", "expedia", "indeed", "box", "pubmed", "sketchup", "datadog"]) OWN[name] = `/logos/${name}-tile.svg`;

/** Names that differ from the logo's own in more than their ending. */
const SAME: Record<string, string> = {
  "microsoft-365": "microsoft",
  "microsoft-learn": "microsoft",
  outlook: "microsoft",
  "outlook-email": "microsoft",
  "outlook-calendar": "microsoft",
  teams: "microsoft",
  sharepoint: "microsoft",
  "google-cloud-bigquery": "bigquery",
  hyperframes: "heygen",
  "trimble-sketchup": "sketchup",
  "claude-docs": "claude-docs",
  jira: "atlassian",
  confluence: "atlassian",
};

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** What makers add to the name of a service when they list it: "Zoom for Claude", "Hostinger Connector", "monday.com". */
const ENDING = /-(?:for-[a-z0-9-]+|by-[a-z0-9-]+|connector|mcp|mcp-server|rovo|official|beta|media-studio|com|io|ai|app)$/;

function known(key: string): string | null {
  const name = SAME[key] ?? key;
  const file = OWN[name] ?? COLOURED_LOGOS[name] ?? COLOURED_LOGOS[name.replaceAll("-", "")];
  if (file) return file;
  // The technology logos hold more services, such as Salesforce, Datadog and Snowflake.
  const logo = findLogo(name);
  return logo ? `/logos/${logo.id}.svg` : null;
}

/** The one name that several spellings of a connector share, to tell whether an account has it already. */
export function connectorId(name: string): string {
  let key = slug(name);
  while (SAME[key] === undefined && ENDING.test(key)) key = key.replace(ENDING, "");
  return key;
}

/** The address of a connector's logo, or null when Catervas has none. */
export function claudeLogo(name: string): string | null {
  // The whole name first: "cal.com" and "fly.io" are names of their own.
  return known(slug(name)) ?? known(connectorId(name));
}
