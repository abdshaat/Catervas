import { designCss, fontFamilyName, type DesignEntry } from "./design-system.js";

/*
 * Which pictures and fonts a preview needs (26 December 2026). Each preview is a closed page that can load nothing, so
 * they go inside it, and a design system can hold up to 60 MB of them. A section shows many previews, and with every
 * file in each of them, a hundred small buttons came to hundreds of megabytes. So a preview holds only those that its
 * code can reach. With any doubt a file goes in: one too many only takes time, and one too few shows a wrong picture.
 */

/** Code that reads the rules or the fonts of its page, so that no name of a file has to be in it. */
const READS_PAGE = /styleSheets|cssRules|computedStyleMap|document\.(?:fonts|head)|documentElement\.(?:inner|outer)HTML|["'`][^"'`\n]{0,80}\bstyle\\?["'`]|\bstyle\s*\[/;
/**
 * The start of a name that other code goes on with, or a sign in a name that CSS writes as a number. The last part
 * finds the sign first and then looks back, so that a long text full of names is read once and not once for each name.
 */
const HIDDEN_NAME = /--ds(?!-)|\\?["'`]ds\\?["'`]|--\\?["'`$]|(?=\\)(?<=\bds-[a-z0-9-]*)\\{1,2}[0-9a-f]/i;
/** A letter written as a number, in a script or in HTML. */
const HIDDEN_LETTER = /\\(?:u00|u\{|x)[4-7]|&#(?:x[4-7]|[6-9]\d|1[0-2]\d)/i;
/** The name of a font that code can write in one way only. An apostrophe, an accent or a sign has several. */
const PLAIN_FAMILY = /^[a-z0-9 _-]+$/;
/** Fonts that a browser uses by itself, as Chrome does Arial for a button, so that the code does not name them. */
const BROWSER_FAMILY = /^(?:arial|helvetica|times|times new roman|courier|courier new|segoe ui|roboto|menlo|consolas|georgia|verdana|tahoma|(?:dejavu|liberation|noto) .*)$/;

/** A sign that CSS writes as a number, after the word font and before the rule ends. Each rule is read once. */
function hidesFont(code: string): boolean {
  return code.split(/[;}]/).some((rule) => {
    const font = rule.search(/\bfont\b/i);
    return font >= 0 && /\\[0-9a-f]/i.test(rule.slice(font));
  });
}

/** The entries without the files that `code`, all that goes into the preview besides the design's values, does not use. */
export function withoutUnusedFiles(entries: DesignEntry[], code: string): DesignEntry[] {
  const others = entries.filter((entry) => entry.section !== "assets");
  if (others.length === entries.length || [READS_PAGE, HIDDEN_NAME, HIDDEN_LETTER].some((doubt) => doubt.test(code)) || hidesFont(code)) return entries;
  const types = others.filter((entry) => entry.section === "typography");
  // The fonts of the type styles are left out here, because every preview has the rules of all of them.
  const values = designCss(others.filter((entry) => entry.section !== "typography"));
  const names = [...new Set([...`${code}\n${values}`.matchAll(/\bds-([a-z0-9-]*)/gi)].map((match) => match[1]!.toLowerCase()))];
  // A name in the code can be only the start of one: `"--ds-asset-" + name`.
  const named = (whole: string) => names.some((name) => whole.startsWith(name));

  const typesUsed = types.filter((type) => named(`text-${type.slug}`) || named(`font-${type.slug}-family`) || names.some((name) => name.startsWith(`font-${type.slug}-family`)));
  const text = [code, values, ...typesUsed.map((type) => String(type.data.family))].join(";\n").toLowerCase();
  // A type style can take its font from another value, such as var(--font), whose name is not looked for.
  const fontsHidden = types.some((type) => String(type.data.family).includes("("));
  const familyOf = (entry: DesignEntry) => fontFamilyName(entry.data.family)?.toLowerCase().replace(/\s+/g, " ") ?? "";
  const families = entries.filter((entry) => entry.section === "assets" && entry.data.kind === "font").map(familyOf).filter((family) => PLAIN_FAMILY.test(family)).sort((a, b) => b.length - a.length);
  // Code can put the name of a font together: `"Space " + kind`. So its first word counts too, except in a whole name that plainly ends there.
  const rest = families.reduce((left, family) => left.replace(new RegExp(`${family}(?=["'\`\\\\]*\\s*(?:[,;})<]|$))`, "g"), " "), text);
  const usesFont = (entry: DesignEntry) => {
    const family = familyOf(entry);
    if (fontsHidden || !PLAIN_FAMILY.test(family) || BROWSER_FAMILY.test(family)) return true;
    const words = family.split(" ");
    return rest.includes(words[0]!) || words.every((word) => text.includes(word));
  };
  return entries.filter((entry) => entry.section !== "assets" || (entry.data.kind === "font" ? usesFont(entry) : named(`asset-${entry.slug}`)));
}
