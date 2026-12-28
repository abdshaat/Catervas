import type { SheetColumn, SheetData } from "./sheet.js";

/**
 * Turning a sheet into an Excel file (.xlsx). An Excel file is a zip of a few XML files: one worksheet, a list of the
 * worksheets, and the cell styles. The sheet goes in whole, with every column and every row in its saved order.
 *
 * Text is written into each cell (inline strings), so a cell that starts with
 * "=" stays text in Excel and is never run as a formula.
 */

/** The most characters Excel keeps in one cell. */
export const EXCEL_CELL_LIMIT = 32_767;

// Cell styles, by their place in styles.xml's list.
const STYLE_HEADER = 1;
const STYLE_DATE = 2;

/** Drop characters that cannot survive in a workbook. */
function xmlCharacters(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
}

function xmlText(text: string): string {
  return (
    xmlCharacters(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

/** A column's letters: 0 is A, 25 is Z, 26 is AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Days since 30 December 1899, the way Excel counts dates, or null when the text is not a date Excel can hold. */
export function excelDate(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  // Excel counts a 29 February 1900 that never was, so its count is right only from March 1900; and 2026-02-31 is not a day.
  if (year < 1900 || (year === 1900 && month < 3) || year > 9999 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return time / 86_400_000 + 25_569;
}

function textCell(ref: string, text: string, style = 0): string {
  const kept = text.length > EXCEL_CELL_LIMIT ? text.slice(0, EXCEL_CELL_LIMIT) : text;
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlText(kept)}</t></is></c>`;
}

function cell(ref: string, type: SheetColumn["type"], value: string | number | boolean | null | undefined): string {
  if (value === undefined || value === null || value === "") return "";
  if (type === "checkbox") return `<c r="${ref}" t="b"><v>${value === true ? 1 : 0}</v></c>`;
  if (type === "number" && typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
  if (type === "date" && typeof value === "string") {
    const days = excelDate(value);
    if (days !== null) return `<c r="${ref}" s="${STYLE_DATE}"><v>${days}</v></c>`;
  }
  return textCell(ref, String(value));
}

/** Excel measures a column in widths of a digit; a digit is about seven pixels wide on the screen. */
function columnWidth(pixels = 180): number {
  return Math.max(8, Math.min(100, Math.round(pixels / 7)));
}

function worksheet({ columns, rows: records }: SheetData): string {
  const rows: string[] = [];
  rows.push(`<row r="1">${columns.map((column, col) => textCell(`${columnName(col)}1`, column.name, STYLE_HEADER)).join("")}</row>`);
  for (const [index, record] of records.entries()) {
    const r = index + 2;
    rows.push(`<row r="${r}">${columns.map((column, col) => cell(`${columnName(col)}${r}`, column.type, record.cells[column.id])).join("")}</row>`);
  }
  const cols = columns.map((column, col) => `<col min="${col + 1}" max="${col + 1}" width="${columnWidth(column.width)}" customWidth="1"/>`).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    // The names of the columns stay in sight while the rows scroll, as they do in Catervas.
    `<sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${cols}</cols>` +
    `<sheetData>${rows.join("")}</sheetData>` +
    `</worksheet>`
  );
}

function styles(): string {
  const xfs = [
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`,
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`,
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
  ];
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>` +
    // Excel expects these two fills first.
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

/** The files inside the .xlsx file of a sheet, by their paths, for whoever zips them. */
export function excelParts(sheet: SheetData): Record<string, Uint8Array> {
  const encoder = new TextEncoder();
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, text: string) => (files[path] = encoder.encode(text));
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

  put(
    "[Content_Types].xml",
    head +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `</Types>`,
  );
  put(
    "_rels/.rels",
    head +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );
  put(
    "xl/workbook.xml",
    head +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<bookViews><workbookView activeTab="0"/></bookViews>` +
      `<sheets><sheet name="Sheet" sheetId="1" r:id="rId1"/></sheets>` +
      `</workbook>`,
  );
  put(
    "xl/_rels/workbook.xml.rels",
    head +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  );
  put("xl/styles.xml", styles());
  put("xl/worksheets/sheet1.xml", worksheet(sheet));
  return files;
}
