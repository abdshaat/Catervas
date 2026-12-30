import type { PhoneArtifact } from "@catervas/remote";
import type { SymbolName } from "./phoneSymbols";
import { ago } from "./phoneWords";

/** The pure choices of the artifacts on a phone, for the phone app and for the dashboard in a phone's browser. */

/**
 * What the Artifacts place calls a page, on the computer and on the phone, as the approved mockup "Proposal: Artifacts
 * place" names the kind (owner, 18 December 2026). Everywhere else, such as in a thread, Catervas says "page"
 * (connected pages, stage 5); test/pageWords.test.ts allows these words only here.
 */
export const DOCUMENT_WORDS = { one: "Document", many: "Documents" };

const KINDS: { kind: string; word: string; many: string; symbol: SymbolName }[] = [
  { kind: "page", word: DOCUMENT_WORDS.one, many: DOCUMENT_WORDS.many, symbol: "file" },
  { kind: "sheet", word: "Sheet", many: "Sheets", symbol: "grid" },
  { kind: "whiteboard", word: "Whiteboard", many: "Whiteboards", symbol: "whiteboard" },
  { kind: "design_system", word: "Design system", many: "Design systems", symbol: "palette" },
];
/** Words for a kind that this page does not know, such as one of a newer Catervas or one that left. */
const OTHER = { word: "Artifact", many: "Artifacts", symbol: "file" } as const;
const kindOf = (kind: string) => KINDS.find((each) => each.kind === kind) ?? OTHER;
export const kindWord = (kind: string): string => kindOf(kind).word;
export const kindSymbol = (kind: string): SymbolName => kindOf(kind).symbol;

/** What the small paper of each kind shows under its sign: lines, cells, connected parts or colours. */
const DRAWN: Record<string, string> = {
  page: "M2 4h48M2 14h48M2 24h28M2 34h40",
  sheet: "M1 3h50v36H1zM1 15h50M1 27h50M18 3v36M35 3v36",
  whiteboard: "M1 3h18v12H1zM33 3h18v12H33zM33 27h18v12H33zM19 9h14M26 9v24h7",
  design_system: "M2 9a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 9a7 7 0 1 0 14 0a7 7 0 1 0-14 0M38 9a7 7 0 1 0 14 0a7 7 0 1 0-14 0M2 26h48M2 36h30",
};

export const coverOf = (kind: string): string => DRAWN[kind] ?? DRAWN.page!;

/** When an artifact changed, as the end of a sentence. */
export function changedWords(at: number, now = Date.now()): string {
  const words = ago(at, now);
  return words === "now" ? "just now" : / (min|h)$/.test(words) ? `${words} ago` : words;
}

/** The kinds that a list can be cut down to. With only one kind there is nothing to choose. */
export function kindsIn(artifacts: readonly PhoneArtifact[]): { kind: string; words: string }[] {
  const there = KINDS.filter(({ kind }) => artifacts.some((each) => each.kind === kind));
  return there.length > 1 ? there.map(({ kind, many }) => ({ kind, words: many })) : [];
}

/** What the card of a thread says about an artifact: its kind, and what the agent did with it. */
export function madeWords(item: { itemKind: string; made: boolean; shown?: boolean }): string {
  const word = item.itemKind === "page" ? "Page" : kindWord(item.itemKind);
  return item.shown ? word : item.made ? `New ${word.toLowerCase()}` : `${word} changed`;
}

export interface ArtifactRow {
  artifact: PhoneArtifact;
  /** How deep it sits in the ones above it. */
  depth: number;
  /** How many sit directly inside it. */
  inside: number;
  /** The one that it sits in, where the list does not show that by its order. */
  within: string | null;
}

/** From this many artifacts on, a list has a search and its newest ones on top. */
export const MANY_ARTIFACTS = 9;

const newestFirst = (a: PhoneArtifact, b: PhoneArtifact) => b.updatedAt - a.updatedAt;

/** The ones that changed last, for a list that is too long to find them in. */
export const recentArtifacts = (artifacts: readonly PhoneArtifact[]): PhoneArtifact[] => (artifacts.length < MANY_ARTIFACTS ? [] : [...artifacts].sort(newestFirst).slice(0, 4));

/** The artifacts under the one they sit in. One whose place is gone stands at the top, so that nothing is ever left out. */
function byPlace(artifacts: readonly PhoneArtifact[]): Map<string | null, PhoneArtifact[]> {
  const known = new Set(artifacts.map((each) => each.id));
  const under = new Map<string | null, PhoneArtifact[]>();
  for (const each of artifacts) {
    const place = each.parentId !== null && each.parentId !== each.id && known.has(each.parentId) ? each.parentId : null;
    under.set(place, [...(under.get(place) ?? []), each]);
  }
  return under;
}

/**
 * The list of a workspace: the artifacts at the top, and what sits in each one that the person opened. With words or a
 * kind it is one flat list of what fits, newest first, where each row names the one it sits in.
 */
export function artifactRows(artifacts: readonly PhoneArtifact[], { words = "", kind = null, opened }: { words?: string; kind?: string | null; opened: ReadonlySet<string> }): ArtifactRow[] {
  const under = byPlace(artifacts);
  const inside = (artifact: PhoneArtifact) => under.get(artifact.id)?.length ?? 0;
  const wanted = words.trim().toLowerCase();
  if (wanted !== "" || kind !== null) {
    const names = new Map(artifacts.map((each) => [each.id, each.name]));
    return artifacts
      .filter((each) => (kind === null || each.kind === kind) && each.name.toLowerCase().includes(wanted))
      .sort(newestFirst)
      .map((artifact) => ({ artifact, depth: 0, inside: inside(artifact), within: (artifact.parentId !== null && names.get(artifact.parentId)) || null }));
  }
  const rows: ArtifactRow[] = [];
  const seen = new Set<string>();
  const add = (place: string | null, depth: number) => {
    for (const artifact of under.get(place) ?? []) {
      if (seen.has(artifact.id)) continue;
      seen.add(artifact.id);
      rows.push({ artifact, depth, inside: inside(artifact), within: null });
      if (opened.has(artifact.id)) add(artifact.id, depth + 1);
    }
  };
  add(null, 0);
  return rows;
}

/** What stands around one artifact: the one it sits in, and those inside it. */
export function aroundArtifact(artifacts: readonly PhoneArtifact[], id: string): { parent: PhoneArtifact | null; inside: PhoneArtifact[] } {
  const at = artifacts.find((each) => each.id === id);
  return { parent: artifacts.find((each) => each.id === at?.parentId && each.id !== id) ?? null, inside: artifacts.filter((each) => each.parentId === id && each.id !== id) };
}
