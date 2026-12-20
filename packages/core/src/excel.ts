import { displayValue, visibleRecords, type CellValue, type Field, type Table, type TableBook } from "./table.js";

/**
 * Turning a spreadsheet into an Excel file (.xlsx), in the browser and in the workspace export. An Excel
 * file is a zip of a few XML files: one worksheet for each table, a list of the
 * worksheets, and the cell styles. Every table goes in whole, with every field
 * and every record, because a filter or a hidden field left out of the file
 * would lose data without anyone noticing. Records keep the view's sort order,
 * which leaves nothing out.
 *
 * Text is written into each cell (inline strings), so a cell that starts with
 * "=" stays text in Excel and is never run as a formula.
 */

export const EXCEL_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The most characters Excel keeps in one cell; a spreadsheet cell here can hold more. */
export const EXCEL_CELL_LIMIT = 32_767;

// Cell styles, by their place in styles.xml's list.
const STYLE_HEADER = 1;
const STYLE_DATE = 2;
const STYLE_WRAP = 3;
/** A number with `p` places after the decimal point uses style STYLE_NUMBER + p. */
const STYLE_NUMBER = 4;
const MOST_PLACES = 8;

/** Text fit for XML: the five marks escaped and the characters XML forbids taken out. */
function xmlText(text: string): string {
  return (
    text
      // Control characters other than tab and line breaks, the two non-characters, and halves of a pair that lost the other half.
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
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

/**
 * The worksheets' names. Excel refuses a name longer than 31 characters, one with any of : \ / ? * [ ],
 * one that starts or ends with an apostrophe, the name "History", and two names that differ only in capitals.
 */
export function sheetNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((raw, index) => {
    let base = raw.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "").trim();
    if (base === "" || base.toLowerCase() === "history") base = base === "" ? `Table ${index + 1}` : `${base} table`;
    base = base.slice(0, 31).trim();
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const end = ` (${n})`;
      name = base.slice(0, 31 - end.length).trimEnd() + end;
    }
    taken.add(name.toLowerCase());
    return name;
  });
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

function cell(ref: string, field: Field, value: CellValue | undefined): string {
  if (value === undefined) return "";
  switch (field.type) {
    case "checkbox":
      return `<c r="${ref}" t="b"><v>${value === true ? 1 : 0}</v></c>`;
    case "number":
      if (typeof value === "number") {
        const places = field.precision === undefined ? "" : ` s="${STYLE_NUMBER + Math.min(field.precision, MOST_PLACES)}"`;
        return `<c r="${ref}"${places}><v>${value}</v></c>`;
      }
      break;
    case "date":
      if (typeof value === "string") {
        const days = excelDate(value);
        if (days !== null) return `<c r="${ref}" s="${STYLE_DATE}"><v>${days}</v></c>`;
      }
      break;
    case "longText":
      if (value === undefined || value === "") return "";
      return textCell(ref, displayValue(field, value), STYLE_WRAP);
  }
  const text = displayValue(field, value);
  return text === "" ? "" : textCell(ref, text);
}

/** Excel measures a column in widths of a digit; a digit is about seven pixels wide on the screen. */
function columnWidth(table: Table, field: Field, primary: boolean): number {
  const pixels = table.view.widths[field.id] ?? (primary ? 220 : field.type === "checkbox" ? 110 : field.type === "number" ? 130 : 180);
  return Math.max(8, Math.min(100, Math.round(pixels / 7)));
}

function worksheet(table: Table, selected: boolean): string {
  const fields = table.fields;
  // Every record, in the order the view sorts them: the filters only decide what is shown on the screen.
  const records = visibleRecords({ ...table, view: { ...table.view, filters: [] } });
  const rows: string[] = [];
  rows.push(`<row r="1">${fields.map((field, col) => textCell(`${columnName(col)}1`, field.name, STYLE_HEADER)).join("")}</row>`);
  for (const [index, record] of records.entries()) {
    const r = index + 2;
    rows.push(`<row r="${r}">${fields.map((field, col) => cell(`${columnName(col)}${r}`, field, record.cells[field.id])).join("")}</row>`);
  }
  const cols = fields
    .map((field, col) => `<col min="${col + 1}" max="${col + 1}" width="${columnWidth(table, field, col === 0)}" customWidth="1"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    // The names of the fields stay in sight while the records scroll, as they do in Catervas.
    `<sheetViews><sheetView workbookViewId="0"${selected ? ` tabSelected="1"` : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${cols}</cols>` +
    `<sheetData>${rows.join("")}</sheetData>` +
    `</worksheet>`
  );
}

function styles(): string {
  const formats = [`<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>`];
  for (let places = 0; places <= MOST_PLACES; places++) {
    formats.push(`<numFmt numFmtId="${165 + places}" formatCode="${places === 0 ? "0" : `0.${"0".repeat(places)}`}"/>`);
  }
  const xfs = [
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`,
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`,
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>`,
  ];
  for (let places = 0; places <= MOST_PLACES; places++) {
    xfs.push(`<xf numFmtId="${165 + places}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`);
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="${formats.length}">${formats.join("")}</numFmts>` +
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

/**
 * The files inside the .xlsx file of a spreadsheet, by their paths, for whoever zips them: the dashboard with its zip
 * library, the workspace export with `zipFiles`. The table with id `openOn` is the one Excel shows first.
 */
export function excelParts(book: TableBook, openOn?: string): Record<string, Uint8Array> {
  const encoder = new TextEncoder();
  const names = sheetNames(book.tables.map((table) => table.name));
  const active = Math.max(0, book.tables.findIndex((table) => table.id === openOn));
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
      book.tables
        .map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("") +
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
      `<bookViews><workbookView activeTab="${active}"/></bookViews>` +
      `<sheets>${names.map((name, index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets>` +
      `</workbook>`,
  );
  put(
    "xl/_rels/workbook.xml.rels",
    head +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      book.tables
        .map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
        .join("") +
      `<Relationship Id="rId${book.tables.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  );
  put("xl/styles.xml", styles());
  for (const [index, table] of book.tables.entries()) put(`xl/worksheets/sheet${index + 1}.xml`, worksheet(table, index === active));
  return files;
}

/** A name fit for a file: no marks a computer refuses in file names. */
export function excelFileName(name: string): string {
  return `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Spreadsheet"}.xlsx`;
}
