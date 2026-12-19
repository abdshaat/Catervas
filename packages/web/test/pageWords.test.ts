import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Connected pages, stage 5: "the screens say page", and "a search of what people read finds 'document' only where
 * it means a file from outside Catervas". The dashboard's own words are checked here: every quoted string and every
 * piece of text between tags in its source.
 */

const SRC = path.join(import.meta.dirname, "..", "src");

/** The only places the dashboard may say "document", each for something that is not a Catervas page. */
const ALLOWED = [
  // The whiteboard symbol for a file or a printed report, as the whiteboard's toolbar names it.
  'document: "Document"',
  // The same symbol's id, in the whiteboard's symbol chooser and as the name of its picture; neither is shown.
  '"search", "document"',
  "\n  document:\n",
  // The library's own headings, used in the directory only to look up where each item goes, and never shown.
  '"Work and documents": "files"',
  '"Documents and writing": "files"',
  // The Artifacts place names the kind of a page "Document", as the approved mockup "Proposal: Artifacts place" does
  // (owner, 18 December 2026). Only these words in PagesDashboard.tsx; every other screen still says page.
  'const DOCUMENT_WORDS = { one: "Document", many: "Documents" };',
];

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** What a person can read: quoted strings, template text and text between tags, with comments left out. */
function words(code: string): string[] {
  const bare = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const found: string[] = [];
  for (const match of bare.matchAll(/"([^"\n]*)"|`([^`]*)`|>([^<>{}]*)</g)) found.push(match[1] ?? match[2] ?? match[3] ?? "");
  return found;
}

describe("the dashboard's words", () => {
  it("never say document for a page", () => {
    const said: string[] = [];
    for (const file of sources(SRC)) {
      let code = fs.readFileSync(file, "utf8");
      for (const allowed of ALLOWED) code = code.replace(allowed, "");
      for (const text of words(code)) {
        // The browser's own `document` object, as in document.querySelector, is code, not words.
        if (/\bdocuments?\b(?![.(),;\]])/i.test(text)) said.push(`${path.relative(SRC, file)}: ${text.trim().slice(0, 120)}`);
      }
    }
    expect(said).toEqual([]);
  });
});
