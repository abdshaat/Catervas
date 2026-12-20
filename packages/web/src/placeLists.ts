import { useEffect, useState } from "react";

/**
 * The lists of the Pages column beside the rail (the owner's wish of 22 November): the column names a list, and the
 * dashboard beside it shows that list. The Sheets and Whiteboards columns had lists too, until spreadsheets and
 * whiteboards left Catervas in December 2026.
 */
export type PagesList = "all" | "mine" | "pinned" | "recent";

/** How recent a change must be for a page to be in the Recent list. */
export const RECENT_DAYS = 7;

let pagesList: PagesList = "all";
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

export function setPagesList(list: PagesList): void {
  pagesList = list;
  tell();
}

function useShared<T>(read: () => T): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const listener = () => setValue(read);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [read]);
  return value;
}

const readPages = () => pagesList;

/** The list the Pages column has chosen. */
export function usePagesList(): PagesList {
  return useShared(readPages);
}

/**
 * Which kind of artifact the chips of the Artifacts place show: every kind, the pages, the sheets or the design
 * systems. It is shared, so that an old address of the Design System's library can open the place on its chip.
 */
export type ArtifactKindChoice = "all" | "page" | "sheet" | "design_system";

let artifactKind: ArtifactKindChoice = "all";

export function setArtifactKind(kind: ArtifactKindChoice): void {
  if (artifactKind === kind) return;
  artifactKind = kind;
  tell();
}

const readArtifactKind = () => artifactKind;

/** The kind the chips of the Artifacts place have chosen. */
export function useArtifactKind(): ArtifactKindChoice {
  return useShared(readArtifactKind);
}

/**
 * The first lines of a page as plain words, for a card that lets them be read from outside: headings, list marks,
 * links, emphasis and formulas give way to their words, and pages inside it are left out.
 */
export function pageExcerpt(markdown: string, max = 220, name?: string): string {
  const all = markdown.split("\n");
  // A first heading that only repeats the page's name, which the card shows already, is left out.
  const first = all.findIndex((line) => line.trim() !== "");
  if (name !== undefined && first >= 0 && all[first]!.trim().replace(/^#{1,6}\s+/, "") === name.trim() && /^#{1,6}\s/.test(all[first]!.trim())) all.splice(first, 1);
  const lines = all
    .map((line) => line.trim())
    // A page inside this one, a rule, a table's border and a fenced block's fence carry no words worth showing.
    .filter((line) => line !== "" && !line.startsWith("↳") && !/^(-{3,}|\*{3,}|_{3,})$/.test(line) && !/^\|?[\s:|-]+\|?$/.test(line) && !line.startsWith("```"))
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, (_, name: string) => name.split("/").pop() ?? name)
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|\*|_|~~|`)(.+?)\1/g, "$2")
        .replace(/\$([^$]+)\$/g, "$1")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "");
  const text = lines.join(" ");
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
