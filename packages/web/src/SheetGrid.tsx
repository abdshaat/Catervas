import { Chooser } from "./Chooser";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  Hash,
  ListFilter,
  ListFilterPlus,
  Plus,
  SquareCheck,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import { sheetGrid, columnLetter, type SheetChanges, type SheetColumn, type SheetData } from "@catervas/core";
import { Button, ConfirmButton, FIELD } from "./ui";
import {
  gridChanges,
  bounds,
  changeColumn,
  columnNameError,
  copyCells,
  pasteCells,
  valueFor,
  visibleRows,
  type Point,
  type Range,
  type Row,
  type Sort,
} from "./sheetCells";
import "./sheetGrid.css";

const types = {
  text: { label: "Text", icon: TextCursorInput },
  number: { label: "Number", icon: Hash },
  date: { label: "Date", icon: CalendarDays },
  checkbox: { label: "Checkbox", icon: SquareCheck },
  choice: { label: "Choice", icon: ListFilterPlus },
};
const height = 40,
  gutter = 58;
const defaultWidths = { text: 160, number: 134, date: 164, checkbox: 130, choice: 168 };
const colours = ["work", "run", "wait", "idle", "fail"];
const origin = { r: 0, c: 0 };
const single = (point: Point): Range => ({ start: point, end: point });

type Props = { data: SheetData; onChange: (changes: SheetChanges) => string | void; readOnly: boolean };
type Edit = { rowId: string; columnId: string; initial: string };

export function SheetGrid({ data, onChange, readOnly }: Props) {
  const id = useId();
  const grid = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ first: 0, last: 20 });
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<Sort>();
  const [range, setRange] = useState(single(origin));
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState("");
  const [column, setColumn] = useState<SheetColumn | "new">();
  const [resize, setResize] = useState<{ id: string; x: number; width: number; initial: number }>();
  const dragging = useRef(false);
  const reveal = useRef(false);
  const padded = useMemo(() => (readOnly ? data : sheetGrid(data, filter.trim() ? 0 : 25)), [data, readOnly, filter]);
  const { columns } = padded;
  const rows = useMemo(() => visibleRows(padded, filter, sort), [padded, filter, sort]);
  const valid = (p: Point) => rows[p.r] && columns[p.c];
  const selection = valid(range.start) && valid(range.end) ? range : single(origin);
  const { start, end } = selection;
  const { top, bottom, left, right } = bounds(selection);
  const widths = columns.map((col) => (resize?.id === col.id ? resize.width : (col.width ?? defaultWidths[col.type])));
  const total = widths.reduce((sum, w) => sum + w, gutter);
  const first = Math.min(rows.length, view.first);
  const last = Math.min(rows.length, view.last);
  const indices = Array.from({ length: last - first }, (_, i) => i + first);
  // Keep the input mounted even when the person scrolls it out of view.
  if (edit) {
    const index = rows.findIndex((row) => row.id === edit.rowId);
    if (index >= 0 && !indices.includes(index)) indices.push(index);
  }
  const cellId = (r: number, c: number) => `${id}-${r}-${c}`;

  function measure(node: HTMLDivElement) {
    const first = Math.max(0, Math.floor(node.scrollTop / height) - 5);
    const last = Math.ceil((node.scrollTop + node.clientHeight) / height) + 5;
    setView((old) => (old.first === first && old.last === last ? old : { first, last }));
  }

  useLayoutEffect(() => {
    const node = grid.current!;
    const observer = new ResizeObserver(() => measure(node));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    const node = grid.current!;
    const x = widths.slice(0, end.c).reduce((sum, w) => sum + w, gutter);
    const y = end.r * height;
    node.scrollTop = Math.min(y, Math.max(node.scrollTop, y + 2 * height - node.clientHeight));
    node.scrollLeft = Math.min(x - gutter, Math.max(node.scrollLeft, x + (widths[end.c] ?? 0) - node.clientWidth));
    measure(node);
  }, [range]);

  function select(point: Point, extend = false) {
    setError("");
    grid.current?.focus({ preventScroll: true });
    reveal.current = true;
    setRange(extend ? { start, end: point } : single(point));
  }

  function change(changes: SheetChanges) {
    if (readOnly) return;
    const problem = onChange(gridChanges(data, padded, changes));
    setError(problem && !column ? problem : "");
    return problem;
  }

  function resetView() {
    setError("");
    setRange(single(origin));
    if (grid.current) grid.current.scrollTop = 0;
  }

  function addRow() {
    setSort(undefined);
    setFilter("");
    select({ r: data.rows.length, c: 0 });
    change({ rows: [{ id: crypto.randomUUID(), cells: {} }] });
  }

  function begin(point: Point, typed?: string) {
    const col = columns[point.c],
      row = rows[point.r];
    if (readOnly || !col || !row) return;
    select(point);
    const current = row.cells[col.id];
    if (col.type === "checkbox") change({ rows: [{ id: row.id, cells: { [col.id]: !current } }] });
    else setEdit({ rowId: row.id, columnId: col.id, initial: typed ?? String(current ?? "") });
  }

  function move(point: Point, key: string, shift: boolean) {
    let { r, c } = point;
    if (key === "Tab") {
      c += shift ? -1 : 1;
      if (c < 0) {
        r--;
        c = columns.length - 1;
      }
      if (c >= columns.length) {
        r++;
        c = 0;
      }
      if (!valid({ r, c })) return false;
    } else if (key === "Enter") r += shift ? -1 : 1;
    else if (key === "ArrowLeft") c--;
    else if (key === "ArrowRight") c++;
    else if (key === "ArrowUp") r--;
    else if (key === "ArrowDown") r++;
    else return false;
    select(valid({ r, c }) ? { r, c } : point, shift && key.startsWith("Arrow"));
    return true;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || !valid(end) || event.nativeEvent.isComposing) return;
    const { key, shiftKey } = event;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === "Escape") select(end);
    else if (!readOnly && (key === "Enter" || key === "F2" || key === " ")) begin(end);
    else if (!readOnly && (key === "Delete" || key === "Backspace")) {
      const cells = Object.fromEntries(data.columns.slice(left, right + 1).map((col) => [col.id, null]));
      if (left < data.columns.length && top < data.rows.length)
        change({ rows: rows.slice(top, Math.min(data.rows.length, bottom + 1)).map((row) => ({ id: row.id, cells })) });
    } else if (!readOnly && key.length === 1 && ["text", "number"].includes(columns[end.c]!.type)) begin(end, key);
    else if (!move(end, key, shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function cell(row: Row, r: number, col: SheetColumn, c: number) {
    const point = { r, c };
    const active = end.r === r && end.c === c;
    const selected = r >= top && r <= bottom && c >= left && c <= right;
    const editing = !readOnly && edit?.rowId === row.id && edit.columnId === col.id;
    const value = row.cells[col.id];
    const text = String(value ?? "");
    const choice = colours[(col.options?.indexOf(text) ?? 0) % colours.length] ?? "idle";
    return (
      <div
        key={col.id}
        id={cellId(r, c)}
        role="gridcell"
        aria-selected={selected}
        aria-colindex={c + 2}
        aria-label={columnLetter(c) + (r + 1) + (text ? " " + text : "")}
        className={`sg-cell sg-${col.type}${active ? " sg-current" : ""}`}
        style={{ width: widths[c] }}
        title={text}
        onMouseDown={(event) => {
          if (editing || event.button !== 0) return;
          event.preventDefault();
          dragging.current = true;
          select(point, event.shiftKey);
        }}
        onMouseEnter={(event) => {
          if (event.buttons === 1 && dragging.current) select(point, true);
        }}
        onClick={(event) => {
          if (editing || event.shiftKey) return;
          const touch = "pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch";
          if (touch || col.type === "checkbox" || col.type === "choice" || event.detail === 2) begin(point);
        }}
      >
        {editing ? (
          <CellEditor
            column={col}
            initial={edit.initial}
            onFinish={(input, key, shift) => {
              if (input !== undefined && input !== text) {
                try {
                  const next = valueFor(col, input);
                  change({ rows: [{ id: row.id, cells: { [col.id]: next } }] });
                } catch (reason) {
                  setError((reason as Error).message);
                  if (key) return false;
                }
              }
              setEdit(undefined);
              if (key && !move(point, key, shift)) grid.current?.focus({ preventScroll: true });
              return true;
            }}
          />
        ) : col.type === "checkbox" ? (
          <input type="checkbox" tabIndex={-1} checked={value === true} readOnly aria-label={col.name} />
        ) : col.type === "choice" && text ? (
          <span className="sg-pill" style={{ background: `var(--color-${choice}-soft)`, color: `var(--color-${choice}-ink)` }}>
            {text}
          </span>
        ) : (
          <span>{text}</span>
        )}
      </div>
    );
  }

  const count = bottom - top + 1;
  return (
    <section className="sg" aria-label="Sheet">
      <p id={`${id}-help`} className="sr-only">
        Use the arrow keys to move. Hold Shift to select several cells.
        {!readOnly && " Press Enter to edit or Escape to cancel."}
      </p>
      <div className="sg-tools">
        <label className="sg-filter">
          <ListFilter size={15} />
          <input
            type="search"
            aria-label="Filter rows"
            placeholder="Filter rows"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              resetView();
            }}
          />
        </label>
        <span className="sg-count" aria-live="polite">
          {filter.trim() ? rows.length : data.rows.length}
          {filter.trim() && ` of ${data.rows.length}`} {data.rows.length === 1 ? "row" : "rows"}
        </span>
        {!readOnly && (
          <div className="sg-actions">
            {bottom < Math.min(rows.length, data.rows.length) && (
              <ConfirmButton
                key={`${top}-${bottom}-${rows[top]?.id}-${rows[bottom]?.id}`}
                dense
                aria-label="Remove selected rows"
                title="Remove selected rows"
                question={`Remove ${count === 1 ? `row ${top + 1}` : `rows ${top + 1}–${bottom + 1}`}?`}
                confirmLabel="Remove"
                onConfirm={() => {
                  change({ removeRows: rows.slice(top, bottom + 1).map((row) => row.id) });
                  setRange(single(origin));
                }}
              >
                <Trash2 size={14} />
              </ConfirmButton>
            )}
            <Button dense variant="quiet" icon={<Plus size={14} />} onClick={() => setColumn("new")}>
              Column
            </Button>
            <Button dense variant="plain" icon={<Plus size={14} />} disabled={!columns.length} onClick={addRow}>
              Row
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p className="sg-error" role="alert">
          {error}
        </p>
      )}
      <div
        className="sg-scroll"
        ref={grid}
        role="grid"
        aria-label="Cells"
        aria-describedby={`${id}-help`}
        tabIndex={0}
        aria-readonly={readOnly}
        aria-rowcount={rows.length + 1}
        aria-colcount={columns.length + 1}
        aria-multiselectable
        aria-activedescendant={valid(end) && indices.includes(end.r) ? cellId(end.r, end.c) : undefined}
        onScroll={(e) => measure(e.currentTarget)}
        onMouseUp={() => {
          dragging.current = false;
        }}
        onMouseLeave={() => {
          dragging.current = false;
        }}
        onKeyDown={keyDown}
        onCopy={(event) => {
          if (event.target !== event.currentTarget || !valid(end)) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", copyCells(rows, columns, selection));
        }}
        onPaste={(event) => {
          if (readOnly || event.target !== event.currentTarget) return;
          const text = event.clipboardData.getData("text/plain");
          if (!text) return;
          event.preventDefault();
          try {
            change(pasteCells(rows, columns, { r: top, c: left }, text, !!filter.trim()));
          } catch (reason) {
            setError((reason as Error).message);
          }
        }}
      >
        <div style={{ width: total, minWidth: "100%", height: (rows.length + 1) * height }} className="sg-table">
          <div className="sg-head" role="row" aria-rowindex={1}>
            <div className="sg-index" role="columnheader" style={{ width: gutter }}>
              #
            </div>
            {columns.map((col, c) => {
              const active = sort?.id === col.id;
              const Icon = types[col.type].icon;
              const Order = sort?.descending ? ArrowDown : ArrowUp;
              return (
                <div
                  className="sg-field"
                  role="columnheader"
                  key={col.id}
                  style={{ width: widths[c] }}
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    className="sg-order"
                    title={`Sort by ${col.name}`}
                    onClick={() => {
                      setSort(active && sort.descending ? undefined : { id: col.id, descending: !!active });
                      resetView();
                    }}
                  >
                    <Icon size={14} />
                    {col.name !== columnLetter(c) && <small className="text-ink-3">{columnLetter(c)}</small>}
                    <span>{col.name}</span>
                    {active && <Order size={14} />}
                  </button>
                  {!readOnly && (
                    <>
                      <button className="sg-options" aria-label={`Edit ${col.name}`} title="Edit column" onClick={() => setColumn(col)}>
                        <ChevronDown size={14} />
                      </button>
                      <div
                        className="sg-grip"
                        title="Drag to resize"
                        onPointerDown={(event) => {
                          event.currentTarget.setPointerCapture(event.pointerId);
                          setResize({ id: col.id, x: event.clientX, initial: widths[c]!, width: widths[c]! });
                        }}
                        onPointerMove={(event) => {
                          if (resize?.id === col.id)
                            setResize({ ...resize, width: Math.round(Math.min(800, Math.max(100, resize.initial + event.clientX - resize.x))) });
                        }}
                        onPointerCancel={() => setResize(undefined)}
                        onPointerUp={() => {
                          if (resize?.id === col.id && resize.width !== resize.initial) change({ columns: [{ ...col, width: resize.width }] });
                          setResize(undefined);
                        }}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {indices.map((r) => {
            const row = rows[r]!;
            return (
              <div className="sg-row" key={row.id} role="row" aria-rowindex={r + 2} style={{ top: (r + 1) * height }}>
                <div
                  role="rowheader"
                  className="sg-index"
                  style={{ width: gutter }}
                  onClick={(e) => {
                    if (!columns.length) return;
                    select({ r, c: 0 });
                    setRange({ start: { r: e.shiftKey ? start.r : r, c: columns.length - 1 }, end: { r, c: 0 } });
                  }}
                >
                  {r + 1}
                </div>
                {columns.map((col, c) => cell(row, r, col, c))}
              </div>
            );
          })}
        </div>
        {!rows.length && (
          <div className="sg-empty">
            {filter
              ? "No rows match this filter."
              : readOnly
                ? "No rows."
                : columns.length
                  ? "Add a row or paste cells here."
                  : "Add a column or paste cells here."}
          </div>
        )}
      </div>
      {column && !readOnly && (
        <ColumnDialog
          data={data}
          column={column === "new" ? undefined : column}
          onClose={() => setColumn(undefined)}
          onChange={change}
        />
      )}
    </section>
  );
}

export function CellEditor({
  column,
  initial,
  onFinish,
}: {
  column: SheetColumn;
  initial: string;
  onFinish: (input: string | undefined, key: string, shift: boolean) => boolean;
}) {
  // Moving focus after Enter or Escape also fires blur. Commit only once.
  const done = useRef(false);
  function finish(input?: string, key = "", shift = false) {
    if (done.current) return;
    done.current = true;
    // A textarea normalises CRLF to LF. Accepting the original text must not rewrite the cell.
    const unchanged = input === initial.replace(/\r\n?/g, "\n");
    if (!onFinish(unchanged ? initial : input, key, shift)) done.current = false;
  }
  const props = {
    autoFocus: true,
    defaultValue: initial,
    "aria-label": column.name,
    autoComplete: "off",
    onBlur: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => finish(event.currentTarget.value),
    onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || !["Enter", "Escape", "Tab"].includes(event.key)) return;
      event.preventDefault();
      finish(event.key === "Escape" ? undefined : event.currentTarget.value, event.key, event.shiftKey);
    },
  };
  if (column.type === "text" && /[\r\n]/.test(initial)) return <textarea {...props} rows={1} />;
  return column.type === "choice" ? (
    <Chooser
      look="field"
      label={column.name}
      value={initial}
      size={16}
      choices={[{ value: "", name: "None" }, ...(column.options ?? []).map((name) => ({ value: name, name }))]}
      onChange={(value) => finish(value, "choose")}
      cell={(key, shift) => finish(undefined, key, shift)}
    />
  ) : (
    <input {...props} type={column.type === "date" ? "date" : "text"} inputMode={column.type === "number" ? "decimal" : undefined} />
  );
}

function ColumnDialog({ data, column, onChange, onClose }: Omit<Props, "readOnly"> & { column?: SheetColumn; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(column?.name ?? "");
  const [type, setType] = useState<SheetColumn["type"]>(column?.type ?? "text");
  const [choices, setChoices] = useState(column?.options?.join("\n") ?? "");
  const [error, setError] = useState("");
  const title = column ? "Edit column" : "Add column";
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} className="sg-dialog" onCancel={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const options = [
            ...new Set(
              choices
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ];
          const nameError = columnNameError(name);
          if (nameError) return setError(nameError);
          if (type === "choice" && !options.length) return setError("Add at least one choice.");
          try {
            const problem = onChange(
              changeColumn(data, {
                id: column?.id ?? crypto.randomUUID(),
                name: name.trim(),
                type,
                ...(column?.width && { width: column.width }),
                ...(type === "choice" && { options }),
              }),
            );
            if (problem) setError(problem);
            else onClose();
          } catch (reason) {
            setError(`Check the existing cells. ${(reason as Error).message}`);
          }
        }}
      >
        <h3>{title}</h3>
        <label>
          Name
          <input className={FIELD} required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Type
          <Chooser
            look="field"
            label="Type"
            value={type}
            onChange={(next) => setType(next as SheetColumn["type"])}
            choices={Object.entries(types).map(([value, option]) => ({ value, name: option.label }))}
          />
        </label>
        {type === "choice" && (
          <label>
            Choices, one per line
            <textarea required rows={5} className={FIELD} value={choices} onChange={(event) => setChoices(event.target.value)} />
          </label>
        )}
        {error && (
          <p className="sg-error" role="alert">
            {error}
          </p>
        )}
        <div className="sg-buttons">
          {column && data.columns.some((c) => c.id === column.id) && (
            <ConfirmButton
              variant="danger"
              question="Remove this column and its cells?"
              confirmLabel="Remove"
              onConfirm={() => {
                const problem = onChange({ removeColumns: [column.id] });
                if (problem) setError(problem);
                else onClose();
              }}
            >
              Remove
            </ConfirmButton>
          )}
          <Button className="ml-auto" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            {column ? "Save" : title}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
