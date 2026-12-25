import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { GripVertical, Play, Plus, RotateCcw, TriangleAlert, X } from "lucide-react";
import { shownAddress } from "./pageKey";
import { Button } from "./ui";
import { Chooser } from "./Chooser";
import { examplesOf, groundOf, previewScale, type DesignEntry, type DesignSystemView } from "./designSystemApi";

/*
 * The Design System's previews (design-system.ts). Each component, animation or mockup runs inside a closed frame that
 * Catervas serves with a sandbox and a policy of its own, so its code reaches nothing outside the frame. The frame
 * tells this page how tall its content is; nothing else crosses. Comment pins and drop targets sit in a layer of this
 * page above a frame, because a frame keeps the pointer for itself.
 */

export type PreviewTheme = "light" | "dark";

export interface Canvas {
  width: number;
  height: number;
  placed: { entry: string; x: number; y: number; w: number; h: number; example?: string }[];
}

export const canvasOf = (entry: DesignEntry): Canvas | null => (entry.data.canvas && typeof entry.data.canvas === "object" ? (entry.data.canvas as Canvas) : null);

/**
 * Where the frame of an entry is served, under the address of its own design system (`base`), so that it shows that
 * design system's values. The entry's last change is in the address, so a change shows at once. `still` holds an
 * animation at one picture.
 */
export function frameAddress(base: string, entry: DesignEntry, theme: PreviewTheme, run = 0, { still = false, example, bare = false, version = null }: { still?: boolean; example?: string | null; bare?: boolean; version?: number | null } = {}): string {
  return shownAddress(`${base}/frame/${encodeURIComponent(entry.id)}?theme=${theme}&v=${entry.shownAt ?? entry.changedAt}${run > 0 ? `&run=${run}` : ""}${still ? "&still=1" : ""}${example ? `&example=${encodeURIComponent(example)}` : ""}${bare ? "&bare=1" : ""}${version ? `&version=${version}` : ""}`);
}

/** The look of the stage behind a preview, so a component is seen on the page colour it is made for. */
export const stageClass = (theme: PreviewTheme) => (theme === "dark" ? "bg-[#14161a]" : "bg-white");

/** The widest a frame grows to show all of its content. */
const GROW_MAX = 2400;

/**
 * One closed frame. With `height` "content" it takes the height its content reports; otherwise the height given. With
 * `width`, the frame is that wide, and scaled down to fit the space it has when `fit` is set. With `grow` as well, a
 * frame whose content is wider than it takes that width, so that a component is never cut at its sides.
 */
export function PreviewFrame({
  base,
  entry,
  theme,
  run = 0,
  width = null,
  height = "content",
  minHeight = 80,
  fit = false,
  grow = false,
  still = false,
  example,
  bare = false,
  version = null,
  maxHeight,
  leastScale = 0,
  onScale,
  interactive = true,
  onProblem,
  onHeight,
  className = "",
}: {
  base: string;
  entry: DesignEntry;
  theme: PreviewTheme;
  /** Changes to load the frame again, as Replay does. */
  run?: number;
  width?: number | null;
  height?: "content" | number;
  minHeight?: number;
  fit?: boolean;
  /** With fit, take the width the content asks for when it is wider than `width`, or than the room it has. */
  grow?: boolean;
  /** Draw an animation once and hold it, so that its card shows what moves without moving. */
  still?: boolean;
  /** The one example of a component to draw. Left out, all of them, each with its name. */
  example?: string | null;
  /** No room around it, as on a canvas. */
  bare?: boolean;
  /** An earlier version of the item to show. Left out, the item as it is now. */
  version?: number | null;
  /** With fit, the most height the frame may take; it is scaled down further to stay within it. */
  maxHeight?: number;
  /** The least it is scaled down for `maxHeight`. What is taller than that is cut at its foot, not made too small to read. */
  leastScale?: number;
  /** Told how much the frame is scaled, from 0 to 1. */
  onScale?: (scale: number) => void;
  interactive?: boolean;
  /** Told why the preview's script failed. `empty` says that nothing of the item shows. */
  onProblem?: (words: string | null, empty: boolean) => void;
  /** Told the height the content reports, each time it changes. */
  onHeight?: (height: number) => void;
  className?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [reported, setReported] = useState<number | null>(null);
  const [asked, setAsked] = useState(0);
  const [room, setRoom] = useState<number | null>(null);
  const [ground, setGround] = useState<string | null>(null);

  // In another room the content is measured again, as what filled a wide frame says that it is that wide.
  useEffect(() => setAsked(0), [entry.id, entry.changedAt, width, example, version, room]);

  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { dsFrame?: unknown; value?: unknown; empty?: unknown } | null;
      if (data?.dsFrame === "height" && typeof data.value === "number" && Number.isFinite(data.value)) {
        const height = Math.min(4000, Math.max(0, data.value));
        setReported(height);
        onHeight?.(height);
      }
      if (data?.dsFrame === "width" && typeof data.value === "number" && Number.isFinite(data.value)) {
        const wide = Math.min(GROW_MAX, Math.max(0, data.value));
        // Only wider: the content of a frame that grew fills it, and says so.
        setAsked((was) => Math.max(was, wide));
      }
      if (data?.dsFrame === "ground") setGround(groundOf(data.value));
      if (data?.dsFrame === "error" && typeof data.value === "string") onProblem?.(data.value.slice(0, 300), data.empty === true);
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [onProblem, onHeight]);

  useEffect(() => onProblem?.(null, false), [entry.changedAt, run, version, onProblem]);

  useLayoutEffect(() => {
    if (!fit || !holder.current) return;
    const box = holder.current;
    const measure = () => setRoom(box.getBoundingClientRect().width);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [fit]);

  const frameHeight = height === "content" ? Math.max(minHeight, reported ?? minHeight) : height;
  const start = width ?? (fit ? room : null);
  const frameWidth = start !== null && grow ? Math.max(start, asked) : start;
  const least = frameWidth && room ? Math.min(leastScale, room / frameWidth) : 0;
  const scale = fit && frameWidth ? Math.max(least, previewScale({ width: frameWidth, height: frameHeight, room, maxHeight })) : 1;
  const told = useRef(onScale);
  told.current = onScale;
  useEffect(() => told.current?.(scale), [scale]);
  return (
    <div
      ref={holder}
      className={`relative w-full overflow-hidden ${className}`}
      style={{
        height: fit && frameWidth ? frameHeight * scale : undefined,
        // The colour that the item gives its page goes on around the frame, to the edge of the card that cuts it off.
        ...(fit && ground && { background: ground, boxShadow: `0 0 0 100vmax ${ground}` }),
      }}
    >
      {/* A scaled frame keeps its full size in the layout, so it is centred by moving it, not by the layout. */}
      <iframe
        ref={frame}
        key={`${entry.id}-${theme}-${run}-${still}-${example ?? ""}-${version ?? ""}`}
        title={`Preview of ${entry.name}`}
        src={frameAddress(base, entry, theme, run, { still, example, bare, version })}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        tabIndex={interactive ? 0 : -1}
        className={`block border-0 ${interactive ? "" : "pointer-events-none"}`}
        style={{
          width: frameWidth ?? "100%",
          height: frameHeight,
          transform: scale < 1 || (room && frameWidth && frameWidth < room) ? `translateX(${room && frameWidth ? Math.max(0, (room - frameWidth * scale) / 2) : 0}px) scale(${scale})` : undefined,
          transformOrigin: "top left",
          colorScheme: theme,
        }}
      />
    </div>
  );
}

/** On the card of a screen that did not run. The frame says it too, but a screen on a card is too small to read. */
export function DidNotRun({ words }: { words: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-panel px-6 text-center">
      <TriangleAlert size={18} className="mb-1 text-fail-ink" aria-hidden />
      <p className="font-medium">This screen did not run</p>
      <p className="line-clamp-3 max-w-full break-words text-[12px] text-ink-2" title={words}>
        {words}
      </p>
    </div>
  );
}

/** A mockup laid out from components on a canvas: each component in its own frame, at its place, scaled to fit. */
export function CanvasView({ base, view, canvas, theme, interactive = false, full = false, onScale }: { base: string; view: DesignSystemView; canvas: Canvas; theme: PreviewTheme; interactive?: boolean; full?: boolean; onScale?: (scale: number) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number>(canvas.width);
  useLayoutEffect(() => {
    if (!holder.current) return;
    const box = holder.current;
    const measure = () => setRoom(box.getBoundingClientRect().width);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  const scale = full ? 1 : Math.min(1, room / canvas.width);
  const told = useRef(onScale);
  told.current = onScale;
  useEffect(() => told.current?.(scale), [scale]);
  return (
    <div ref={holder} className="w-full overflow-hidden" style={{ height: canvas.height * scale }}>
      <div className={`relative ${stageClass(theme)}`} style={{ width: canvas.width, height: canvas.height, transform: `scale(${scale})`, transformOrigin: "top left" }}>
        {canvas.placed.map((placed, index) => {
          const entry = view.entries.find((each) => each.id === placed.entry);
          if (!entry) return null;
          return (
            <div key={`${placed.entry}-${index}`} className="absolute" style={{ left: placed.x, top: placed.y, width: placed.w, height: placed.h }}>
              <PreviewFrame base={base} entry={entry} theme={theme} example={placed.example} bare={placed.example !== undefined} height={placed.h} interactive={interactive} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** An animation shows its picture, held still, until the person presses Play, so that nothing moves by itself. */
export function AnimationPoster({ base, entry, theme, onPlay, children }: { base: string; entry: DesignEntry; theme: PreviewTheme; onPlay: () => void; children?: ReactNode }) {
  return (
    <div className="relative flex h-full w-full [align-items:safe_center]">
      {children ?? <PreviewFrame base={base} entry={entry} theme={theme} still fit grow width={480} maxHeight={200} minHeight={60} interactive={false} />}
      <button type="button" className="group/play absolute inset-0 flex items-center justify-center" onClick={onPlay} aria-label={`Play ${entry.name}`} title="Play">
        <span className="flex size-10 items-center justify-center rounded-full border border-line bg-raised text-ink shadow-[var(--shadow-pop)] transition-transform group-hover/play:scale-110 motion-reduce:transition-none">
          <Play size={16} aria-hidden className="translate-x-px" />
        </span>
      </button>
    </div>
  );
}

/** Play and Replay for an animation, with the frame loaded again on each press so it starts from the beginning. */
export function PlayControl({ playing, onPlay, label }: { playing: boolean; onPlay: () => void; label: string }) {
  return (
    <Button dense variant="plain" icon={playing ? <RotateCcw size={14} aria-hidden /> : <Play size={14} aria-hidden />} onClick={onPlay} aria-label={`${playing ? "Replay" : "Play"} ${label}`}>
      {playing ? "Replay" : "Play"}
    </Button>
  );
}

/** What a dragged component carries, so that only components land on a canvas. */
export const COMPONENT_DRAG = "application/x-catervas-design-component";

/**
 * Lay components out on a canvas by dragging them from the list on the left, then move and resize them. Arrow keys
 * move the chosen one, with Shift for bigger steps, and Delete takes it off. Add places a component without dragging.
 */
export function CanvasEditor({
  base,
  view,
  start,
  theme,
  saving,
  onSave,
  onCancel,
  title,
}: {
  base: string;
  view: DesignSystemView;
  start: Canvas;
  theme: PreviewTheme;
  saving: boolean;
  onSave: (canvas: Canvas) => void;
  onCancel: () => void;
  title: ReactNode;
}) {
  const [canvas, setCanvas] = useState<Canvas>(start);
  const [chosen, setChosen] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  /** Components just placed, which take the height their content reports once, until the person resizes them. */
  const fresh = useRef(new Set<number>());
  const board = useRef<HTMLDivElement>(null);
  const components = view.entries.filter((entry) => entry.section === "components");

  /** The examples of the chosen component, one of which stands on the canvas. */
  const held = chosen === null ? undefined : view.entries.find((each) => each.id === canvas.placed[chosen]?.entry);
  const picks = held ? examplesOf(held) : [];

  const place = (entryId: string, x: number, y: number) => {
    const entry = components.find((each) => each.id === entryId);
    if (!entry) return;
    const h = typeof entry.data.height === "number" ? Math.min(600, Math.max(60, entry.data.height)) : 160;
    // The height that its content takes comes from the frame, as the one an item names is often of another width.
    fresh.current.add(canvas.placed.length);
    const w = Math.min(420, canvas.width);
    // One example stands on a canvas as it stands on a screen. All of them side by side do not.
    const example = examplesOf(entry)[0]?.name;
    const next = { ...(example !== undefined && { example }), entry: entryId, x: Math.round(Math.max(0, Math.min(canvas.width - w, x - w / 2))), y: Math.round(Math.max(0, Math.min(canvas.height - h, y - h / 2))), w, h };
    setCanvas((was) => ({ ...was, placed: [...was.placed, next] }));
    setChosen(canvas.placed.length);
  };

  /** The next free spot under what is placed, for Add without dragging. */
  const addBelow = (entryId: string) => {
    const bottom = canvas.placed.reduce((most, each) => Math.max(most, each.y + each.h), 0);
    place(entryId, 24 + Math.min(420, canvas.width) / 2, Math.min(canvas.height - 70, bottom + 24 + 70));
  };

  const change = (index: number, patch: Partial<Canvas["placed"][number]>) =>
    setCanvas((was) => ({ ...was, placed: was.placed.map((each, at) => (at === index ? { ...each, ...patch } : each)) }));

  /** Move or resize by dragging, with the pointer held by the handle until it is let go. */
  const drag = (index: number, mode: "move" | "size") => (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setChosen(index);
    if (mode === "size") fresh.current.delete(index);
    const from = { x: event.clientX, y: event.clientY };
    const was = canvas.placed[index]!;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const moved = (move: PointerEvent) => {
      const dx = Math.round(move.clientX - from.x);
      const dy = Math.round(move.clientY - from.y);
      if (mode === "move") change(index, { x: Math.max(0, Math.min(canvas.width - was.w, was.x + dx)), y: Math.max(0, Math.min(canvas.height - was.h, was.y + dy)) });
      else change(index, { w: Math.max(40, Math.min(canvas.width - was.x, was.w + dx)), h: Math.max(30, Math.min(canvas.height - was.y, was.h + dy)) });
    };
    const done = () => {
      target.removeEventListener("pointermove", moved);
      target.removeEventListener("pointerup", done);
      target.removeEventListener("pointercancel", done);
    };
    target.addEventListener("pointermove", moved);
    target.addEventListener("pointerup", done);
    target.addEventListener("pointercancel", done);
  };

  const keys = (event: ReactKeyboardEvent) => {
    if (chosen === null) return;
    const each = canvas.placed[chosen];
    if (!each) return;
    const step = event.shiftKey ? 24 : 4;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      event.preventDefault();
      const [dx, dy] = moves[event.key]!;
      change(chosen, { x: Math.max(0, Math.min(canvas.width - each.w, each.x + dx)), y: Math.max(0, Math.min(canvas.height - each.h, each.y + dy)) });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      setCanvas((was) => ({ ...was, placed: was.placed.filter((_, at) => at !== chosen) }));
      fresh.current.clear();
      setChosen(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <div className="mr-auto min-w-0">{title}</div>
        <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
          Width
          <input
            type="number"
            min={240}
            max={4000}
            step={10}
            className="field h-7 w-20"
            value={canvas.width}
            onChange={(event) => setCanvas((was) => ({ ...was, width: Math.max(240, Math.min(4000, Number(event.target.value) || was.width)) }))}
          />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
          Height
          <input
            type="number"
            min={200}
            max={6000}
            step={10}
            className="field h-7 w-20"
            value={canvas.height}
            onChange={(event) => setCanvas((was) => ({ ...was, height: Math.max(200, Math.min(6000, Number(event.target.value) || was.height)) }))}
          />
        </label>
        {picks.length > 1 && (
          <Chooser look="quiet" label="Example" value={canvas.placed[chosen!]!.example ?? picks[0]!.name} onChange={(example) => (fresh.current.add(chosen!), change(chosen!, { example }))} choices={picks.map((each) => ({ value: each.name, name: each.name }))} />
        )}
        <Button dense variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button dense variant="primary" disabled={saving} aria-busy={saving} onClick={() => onSave(canvas)}>
          {saving ? "Saving…" : "Save mockup"}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="w-60 shrink-0 overflow-y-auto border-r border-line p-3" aria-label="Components to place">
          <p className="mb-2 text-[12px] text-ink-3">Drag a component onto the canvas, or press Add.</p>
          {components.length === 0 && <p className="text-[12px] text-ink-2">There are no components yet. Add some under Components first.</p>}
          <ul className="space-y-1.5">
            {components.map((entry) => (
              <li
                key={entry.id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(COMPONENT_DRAG, entry.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                className="group flex cursor-grab items-center gap-1.5 rounded-md border border-line bg-surface py-1 pr-1 pl-1.5 text-[13px] active:cursor-grabbing"
              >
                <GripVertical size={14} aria-hidden className="shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                <Button dense variant="quiet" icon={<Plus size={13} aria-hidden />} aria-label={`Add ${entry.name} to the canvas`} onClick={() => addBelow(entry.id)}>
                  Add
                </Button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="min-w-0 flex-1 overflow-auto bg-sunken p-6">
          <div
            ref={board}
            role="application"
            aria-label="Canvas. Arrow keys move the chosen component, Shift for bigger steps, Delete takes it off."
            tabIndex={0}
            onKeyDown={keys}
            onPointerDown={(event) => event.target === event.currentTarget && setChosen(null)}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(COMPONENT_DRAG)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              setOver(false);
              const id = event.dataTransfer.getData(COMPONENT_DRAG);
              if (!id || !board.current) return;
              event.preventDefault();
              const box = board.current.getBoundingClientRect();
              place(id, event.clientX - box.left, event.clientY - box.top);
            }}
            className={`relative mx-auto shadow-[var(--shadow-pop)] outline-offset-4 ${stageClass(theme)} ${over ? "outline-2 outline-dashed outline-focus" : ""}`}
            style={{ width: canvas.width, height: canvas.height }}
          >
            {canvas.placed.length === 0 && (
              <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-ink-3">Drop components here</p>
            )}
            {canvas.placed.map((placed, index) => {
              const entry = view.entries.find((each) => each.id === placed.entry);
              if (!entry) return null;
              const active = chosen === index;
              return (
                <div
                  key={`${placed.entry}-${index}`}
                  className={`absolute ${active ? "outline-2 outline-focus" : "outline-1 outline-dashed outline-line-strong/60"}`}
                  style={{ left: placed.x, top: placed.y, width: placed.w, height: placed.h }}
                >
                  <PreviewFrame
                    base={base}
                    entry={entry}
                    theme={theme}
                    example={placed.example}
                    bare={placed.example !== undefined}
                    height={placed.h}
                    interactive={false}
                    onHeight={(height) => {
                      if (!fresh.current.has(index) || height < 30) return;
                      fresh.current.delete(index);
                      change(index, { h: Math.min(canvas.height - placed.y, Math.max(30, height)) });
                    }}
                  />
                  {/* The layer above the frame takes the pointer, so the component can be moved. */}
                  <div className="absolute inset-0 cursor-move" onPointerDown={drag(index, "move")} aria-hidden />
                  <span className="pointer-events-none absolute -top-5 left-0 rounded-sm bg-focus px-1 text-[10px] leading-4 text-white">{entry.name}</span>
                  {active && (
                    <>
                      <button
                        type="button"
                        aria-label={`Take ${entry.name} off the canvas`}
                        className="absolute -top-3 -right-3 flex size-6 items-center justify-center rounded-full border border-line bg-raised text-ink-2 shadow-[var(--shadow-pop)] hover:text-fail-ink"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => {
                          setCanvas((was) => ({ ...was, placed: was.placed.filter((_, at) => at !== index) }));
                          fresh.current.clear();
                          setChosen(null);
                        }}
                      >
                        <X size={12} aria-hidden />
                      </button>
                      <span aria-hidden className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border border-white bg-focus" onPointerDown={drag(index, "size")} />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
