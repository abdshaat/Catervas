/**
 * A page's saved blocks as the editor accepts them. The editor allows no other style on code, so it refuses a whole
 * page that holds a run of code that is also bold, italic, struck through or coloured, or that sits inside a link
 * ("Invalid collection of marks"). Such a run keeps only being code, and code inside a link becomes plain link text.
 * The daemon applies the same rule to what it stores (`editorSafe` in packages/daemon/src/page-markdown.ts); this
 * copy covers a page saved before that, or by a Catervas that does not have it yet.
 *
 * Every page also stands alone (owner, 18 December 2026), and the editor no longer knows links between pages or the
 * lines of the pages inside. A link to a page kept from before, such as in a draft kept in this browser, becomes its
 * page's name in plain text, and a line of a page inside is left out, as the daemon does (`standAlone`), so that such
 * content never stops the editor.
 */

type Styles = Record<string, unknown>;
type Run = { type: string; styles?: Styles; content?: unknown; props?: { name?: unknown; ref?: unknown } };
type Block = { type?: unknown; content?: unknown; children?: unknown };

const isCode = (styles: Styles | undefined) => styles?.code === true;

function codeOnly(run: Run): Run {
  if (!isCode(run.styles) || !Object.entries(run.styles!).some(([key, value]) => key !== "code" && value !== false && value != null)) return run;
  return { ...run, styles: { code: true } };
}

function withoutCode(run: Run): Run {
  if (!isCode(run.styles)) return run;
  const { code: _code, ...styles } = run.styles!;
  return { ...run, styles };
}

/** A link to a page kept from before links between pages left Catervas, as its name in plain text. */
function linkAsName(run: Run): Run[] {
  const name = typeof run.props?.name === "string" && run.props.name !== "" ? run.props.name : typeof run.props?.ref === "string" ? run.props.ref : "";
  return name === "" ? [] : [{ type: "text", text: name, styles: {} } as Run];
}

function safeRuns(runs: unknown): unknown {
  if (!Array.isArray(runs)) return runs;
  return (runs as Run[]).flatMap((run) => {
    if (run?.type === "text") return [codeOnly(run)];
    if (run?.type === "link" && Array.isArray(run.content)) return [{ ...run, content: (run.content as Run[]).map(withoutCode) }];
    if (run?.type === "pageLink") return linkAsName(run);
    return [run];
  });
}

function safeContent(content: unknown): unknown {
  if (Array.isArray(content)) return safeRuns(content);
  const table = content as { type?: string; rows?: { cells?: unknown[] }[] } | null | undefined;
  if (table?.type !== "tableContent" || !Array.isArray(table.rows)) return content;
  return {
    ...table,
    rows: table.rows.map((row) => ({
      ...row,
      cells: Array.isArray(row.cells)
        ? row.cells.map((cell) => (Array.isArray(cell) ? safeRuns(cell) : cell && typeof cell === "object" ? { ...cell, content: safeRuns((cell as Run).content) } : cell))
        : row.cells,
    })),
  };
}

export function editorSafe<T>(blocks: T[]): T[] {
  return blocks.filter((given) => (given as Block)?.type !== "page").map((given) => {
    const block = given as Block;
    if (!block || typeof block !== "object") return given;
    return {
      ...block,
      ...(block.content !== undefined && { content: safeContent(block.content) }),
      ...(Array.isArray(block.children) && { children: editorSafe(block.children) }),
    } as T;
  });
}
