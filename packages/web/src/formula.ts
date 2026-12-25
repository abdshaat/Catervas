/**
 * Inline formulas in pages (22 November 2026): LaTeX between single dollar signs, typeset with KaTeX. KaTeX is
 * loaded only when a page shows a formula, so that a page without one downloads nothing more.
 */

/**
 * When dollar signs make a formula: the same rule as the daemon's `FORMULA` in `page-markdown.ts`, which reads an
 * agent's Markdown (a test keeps the two the same). The opening `$` is not written `\$` and is followed by something
 * other than a space; the closing `$` follows something other than a space and is not followed by a digit; a `$`
 * inside is written `\$`. So "it costs $5 and $10" stays text.
 */
export const FORMULA_SOURCE = String.raw`(?<![\\$])\$(?=[^\s$])((?:\\[^\n]|[^$\n\\])*?(?:\\[^\n]|[^\s$\\]))\$(?![\d$])`;

/** A formula typed just now, ending at the cursor, followed by a space: "… $x^2$ ". */
const TYPED = new RegExp(`${FORMULA_SOURCE} $`);

/**
 * The formula the person has just finished typing, from the text before the cursor in its block: the LaTeX, and how
 * many characters, its dollar signs and the space after it included, it takes the place of. Null when there is none.
 */
export function typedFormula(before: string): { latex: string; length: number } | null {
  const found = TYPED.exec(before);
  if (!found) return null;
  return { latex: found[1]!, length: found[0].length };
}

/** A formula's LaTeX as it is kept: on one line, without spaces at its ends, with a dollar sign inside as `\$`. */
export function cleanLatex(latex: string): string {
  return latex.replace(/\s+/g, (space) => (space.includes("\n") ? " " : space)).trim().replace(/(?<!\\)\$/g, "\\$");
}

type Katex = typeof import("katex").default;

let loading: Promise<Katex> | null = null;

/** KaTeX and its look, fetched the first time a formula is shown. */
export function loadKatex(): Promise<Katex> {
  loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([module]) => module.default);
  return loading;
}

/** What a formula shows as: its typeset HTML, or why it cannot be read. */
export type Typeset = { html: string } | { problem: string };

/**
 * Typeset a formula. KaTeX is told to trust nothing in it, so a formula cannot make a link, load anything or run
 * anything in the browser, and it is kept small, so that a formula written to be huge cannot slow the page.
 */
export function typeset(katex: Pick<Katex, "renderToString">, latex: string): Typeset {
  if (latex.trim() === "") return { problem: "This formula is empty." };
  try {
    return {
      html: katex.renderToString(latex, { throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 200, output: "htmlAndMathml" }),
    };
  } catch (error) {
    const said = error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, "") : String(error);
    return { problem: `This formula could not be read: ${said}` };
  }
}
