import type { GroupBoard, GroupView } from "@catervas/daemon";
import { Pin as PinIcon, PinOff, Plus, Presentation, Search } from "lucide-react";
import { useState } from "react";
import { WHITEBOARD_TONE } from "./itemIcon";
import { ListSwitch } from "./PagesDashboard";
import { ago } from "./overview";
import { isPinned, pinItem, unpin, usePins } from "./pins";
import { boardPreview, setBoardsList, useBoardsList, type BoardsList } from "./placeLists";
import { BoardMenu } from "./Rail";
import { store, useCatervas } from "./store";
import { Button, FIELD } from "./ui";

/** The heading of each list the Whiteboards column can choose. */
export const BOARDS_LIST_TITLES: Record<BoardsList, string> = {
  all: "All whiteboards",
  pinned: "Pinned",
};

/** The whiteboards of a workspace that a list and a search choose, pinned ones first in the order they were pinned. */
export function boardsShown(boards: GroupBoard[], options: { list: BoardsList; pinnedIds: string[]; query: string }): GroupBoard[] {
  const words = options.query.trim().toLowerCase();
  const matching = boards.filter((board) => words === "" || board.name.toLowerCase().includes(words));
  if (options.list === "pinned") {
    return options.pinnedIds.flatMap((id) => matching.filter((board) => board.id === id));
  }
  return [...matching].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The Whiteboards place (the owner's wish of 22 November): every whiteboard of the
 * workspace as a see-through card with a small picture of what is drawn on it, and a card to start a new one.
 */
export function WhiteboardsDashboard({ group }: { group: GroupView }) {
  const { boards: loaded } = useCatervas();
  const pins = usePins(group.id);
  const list = useBoardsList();
  const [query, setQuery] = useState("");
  const pinnedIds = group.boards.filter((board) => isPinned(pins, board.id)).map((board) => board.id);
  const ordered = pins.flatMap((pin) => (pin.kind === "item" && pinnedIds.includes(pin.id) ? [pin.id] : []));
  const shown = boardsShown(group.boards, { list, pinnedIds: ordered, query });
  const now = Date.now();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <ListSwitch
          lists={[
            { id: "all" as const, label: "All" },
            { id: "pinned" as const, label: "Pinned" },
          ]}
          chosen={list}
          onChoose={setBoardsList}
          label="Which whiteboards"
        />
        <label className="relative flex min-w-[14rem] flex-1 items-center">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 text-ink-3" />
          <span className="sr-only">Search the whiteboards of {group.name}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${group.boards.length} ${group.boards.length === 1 ? "whiteboard" : "whiteboards"}`}
            className={`${FIELD} w-full pl-8`}
          />
        </label>
        <Button variant="primary" icon={<Plus size={14} aria-hidden />} onClick={() => void store.createBoard(group.id)}>
          New whiteboard
        </Button>
      </div>

      <section aria-labelledby="boards-list" className="space-y-2">
        <h2 id="boards-list" className="flex items-center gap-2 text-[13px] font-semibold">
          <Presentation size={14} aria-hidden className={WHITEBOARD_TONE} />
          {BOARDS_LIST_TITLES[list]}
          <span className="tabular font-normal text-ink-3">{shown.length}</span>
          {list !== "all" && (
            <button onClick={() => setBoardsList("all")} className="ml-auto text-[12px] font-normal text-ink-2 underline-offset-2 hover:text-ink hover:underline">
              Show all whiteboards
            </button>
          )}
        </h2>
        {group.boards.length === 0 && (
          <p className="max-w-prose text-[13px] text-pretty text-ink-2">
            {group.name} has no whiteboards yet. A whiteboard is a canvas for notes, boxes and arrows, such as a plan the
            agents draw for you to correct before they build it.
          </p>
        )}
        {group.boards.length > 0 && shown.length === 0 && (
          <p className="panel px-4 py-4 text-[13px] text-ink-2">
            {list === "pinned" && query.trim() === "" ? "Nothing is pinned yet. Choose the pin on a whiteboard's card to keep it here." : "No whiteboard matches that."}
          </p>
        )}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
          {shown.map((board) => (
            <BoardCard
              key={board.id}
              groupId={group.id}
              board={board}
              view={loaded[`board:${board.id}`]}
              pinned={isPinned(pins, board.id)}
              now={now}
            />
          ))}
          {list === "all" && query.trim() === "" && (
            <li>
              <button
                onClick={() => void store.createBoard(group.id)}
                className="flex h-full min-h-[13rem] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-mid text-[13px] text-ink-2 transition-colors hover:border-line-strong hover:bg-hover hover:text-ink"
              >
                <span className="flex size-10 items-center justify-center rounded-full border border-line bg-panel">
                  <Plus size={18} aria-hidden />
                </span>
                Start a new whiteboard
              </button>
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}

/** A whiteboard as a card: a picture of what is drawn on it, its name, how many jobs are drawn, and when it changed. */
function BoardCard({
  groupId,
  board,
  view,
  pinned,
  now,
}: {
  groupId: string;
  board: GroupBoard;
  view: ReturnType<typeof useCatervas>["boards"][string] | undefined;
  pinned: boolean;
  now: number;
}) {
  const preview = boardPreview(view?.doc);
  const facts = [
    board.workflows > 0 ? `${board.workflows} ${board.workflows === 1 ? "job" : "jobs"} drawn` : null,
    view?.updatedAt ? ago(view.updatedAt, now) : view && view.version === 0 ? "nothing drawn yet" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="group/card relative flex min-h-[13rem] flex-col overflow-hidden rounded-xl border border-line bg-panel/60 backdrop-blur-sm transition-colors hover:border-line-mid hover:bg-panel">
      <button onClick={() => store.showBoard(board.id)} className="flex flex-1 flex-col text-left">
        <span aria-hidden className="flex h-32 w-full items-center justify-center border-b border-line bg-canvas/50">
          {preview ? (
            <svg viewBox={preview.viewBox} preserveAspectRatio="xMidYMid meet" className="h-full w-full p-3">
              {preview.lines.map((line, index) => (
                <line key={`line-${index}`} {...line} className="stroke-ink-3" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
              ))}
              {preview.shapes.map((shape, index) => (
                <rect
                  key={index}
                  x={shape.x}
                  y={shape.y}
                  width={shape.width}
                  height={shape.height}
                  rx={Math.min(shape.width, shape.height) * 0.12}
                  className={
                    shape.tone === "note"
                      ? "fill-kind-whiteboard/25 stroke-kind-whiteboard/50"
                      : shape.tone === "frame"
                        ? "fill-none stroke-line-strong"
                        : "fill-panel stroke-ink-3"
                  }
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          ) : (
            <Presentation size={28} aria-hidden className={WHITEBOARD_TONE} />
          )}
        </span>
        <span className="flex flex-1 flex-col gap-1 p-3">
          <span className="line-clamp-2 pr-14 text-[14px] font-medium text-ink">{board.name}</span>
          {facts !== "" && <span className="text-[12px] text-ink-3">{facts}</span>}
        </span>
      </button>
      <span
        className={`absolute right-2 bottom-2 flex items-center gap-0.5 ${pinned ? "" : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100"}`}
      >
        <Button
          variant="quiet"
          iconOnly
          dense
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${board.name}` : `Pin ${board.name}`}
          title={pinned ? "Unpin" : "Pin to the top of the Whiteboards column"}
          onClick={() => (pinned ? unpin(groupId, { kind: "item", id: board.id }) : pinItem(groupId, board.id))}
        >
          {pinned ? <PinOff size={14} aria-hidden /> : <PinIcon size={14} aria-hidden />}
        </Button>
        <BoardMenu board={board} />
      </span>
    </li>
  );
}
