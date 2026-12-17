import { CardWindow, deleteWords, PriorityMark } from "./CardWindow";
import { MoveCards } from "./MoveCards";
import { KanbanList } from "./KanbanList";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  CalendarDays,
  FolderOutput,
  Hourglass,
  Mountain,
  ListChecks,
  Paperclip,
  ChevronsDown,
  ChevronsUp,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { PersonMark } from "./PersonMark";
import { boardPeople, heldBy, holderWords, type Whose } from "./people";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AgentView, GroupView, KanbanBoard, KanbanCardDetail, KanbanCardView, KanbanColumnView } from "@catervas/daemon";
import { cardMatches, cardsIn, dropIndex, dueWords, heldWords, epicStateWords, isWaiting, pageOf, today, type ShownPlace } from "./kanbanBoard";
import { KanbanPager } from "./KanbanPager";
import { FloatingMenu, MenuItem, MenuSeparator, anchorBelow, useDismiss } from "./Menu";
import { ownerOnly } from "./cloudWords";
import { cardWaitsOnYou, isFinishedColumn } from "./waitingCards";
import { store, useCatervas } from "./store";
import { Button, Cato, ConfirmButton, FIELD, Seal, StatusDot, StatusPill, statusOf, Switch } from "./ui";
import { cardTileMark } from "./cardWork";

/*
 * A workspace's board of cards, which people see as "Board". It follows
 * The board of cards: columns side by side, cards dragged between and within
 * them, a "+" on each column to add a card, and a card that opens beside the
 * board. It follows the Catervas brand kit where the two disagree: column
 * headings and labels stay neutral, and an agent's card shows the agent's Cato.
 * The research and the reasons are in the workspace's page "Board: design".
 *
 * Dragging needs a mouse or a pen. On a phone, and from the keyboard, a card is
 * moved from its "⋯" menu or from the opened card's column picker; on a
 * focused card, Alt and an arrow key moves it too.
 */

export function KanbanView({ group, agents, layout = "board" }: { group: GroupView; agents: AgentView[]; layout?: "board" | "list" }) {
  const { kanban, people, cardToOpen } = useCatervas();
  const board = kanban[group.id];
  // In a workspace of several people a card can be given to any of them, and the board can show one person's cards.
  const you = people[group.id]?.you ?? null;
  const [whose, setWhose] = useState<Whose>("everyone");
  const members = agents.filter((agent) => group.members.includes(agent.id));
  const [search, setSearch] = useState("");
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  // The command bar offers "Give this card to …" for the card open here (card kcard_39c9d2e84a).
  useEffect(() => {
    store.noteOpenCard(openCardId === null ? null : { groupId: group.id, cardId: openCardId });
    return () => store.noteOpenCard(null);
  }, [openCardId, group.id]);
  // A card opened that is on no page the board shows, such as an older one asked for from Waiting on you, read on its own.
  const [apart, setApart] = useState<KanbanCardView | null>(null);
  const [addingIn, setAddingIn] = useState<{ columnId: string; top: boolean } | null>(null);
  const [addingColumn, setAddingColumn] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ columnId: string; index: number } | null>(null);
  const [said, setSaid] = useState("");
  const [movingBoard, setMovingBoard] = useState(false);

  useEffect(() => {
    if (!board) void store.loadKanban(group.id);
  }, [board, group.id]);

  // What each card's agent does with it, for the marks on the tiles (card kcard_669f08a4a7), read again when the board
  // changes and when an agent's own state changes, such as a program that stops with a problem in the middle of a reply.
  const agentStates = members.map((agent) => `${agent.id}:${agent.state}:${agent.activity}:${agent.waitingForResult ? 1 : 0}`).join(",");
  useEffect(() => {
    if (board) void store.loadCardWorkMarks(group.id);
  }, [board, group.id, agentStates]);

  // The search and the "whose cards" choice are answered by Catervas, which reads only the matching cards from the
  // disk, a moment after the person stops typing.
  const boardsPeople = boardPeople(board, people[group.id]);
  const shared = boardsPeople.length > 1;
  const held = shared ? heldWords(whose, you) : null;
  useEffect(() => {
    const timer = setTimeout(() => void store.filterKanban(group.id, search, held), 250);
    return () => clearTimeout(timer);
  }, [group.id, search, held]);

  // The open card, as the board last held it, so that the window stays open while a card that has left the pages
  // shown, such as one just moved to Done, is read on its own.
  const lastOpen = useRef<KanbanCardView | null>(null);
  const openOnBoard = board && openCardId !== null ? (board.cards.find((card) => card.id === openCardId) ?? board.waiting?.find((card) => card.id === openCardId)) : undefined;
  if (openOnBoard) lastOpen.current = openOnBoard;
  // A card the board does not hold is read on its own, again whenever the board changes, so that it shows what
  // changed; the window closes only when Catervas no longer has the card.
  useEffect(() => {
    if (!board || openCardId === null || openOnBoard) return;
    let current = true;
    void store.findKanbanCard(group.id, openCardId).then((card) => {
      if (!current) return;
      if (card) setApart(card);
      else setOpenCardId((open) => (open === openCardId ? null : open));
    });
    return () => {
      current = false;
    };
  }, [board, openCardId, openOnBoard, group.id]);
  const openById = (cardId: string | null) => setOpenCardId(cardId);

  // A card asked for from outside the board, such as from Waiting on you, opens once the board has been read.
  useEffect(() => {
    if (!board || cardToOpen?.groupId !== group.id) return;
    setOpenCardId(cardToOpen.cardId);
    store.cardOpened();
  }, [board, cardToOpen, group.id]);

  if (!board) {
    return <p className="px-1 py-6 text-[13px] text-ink-3">Loading the board…</p>;
  }

  // Sub-cards sit inside their card, so the board's columns and its count show only the cards of the board. The
  // board holds one page of each column, already narrowed by Catervas; it is narrowed here too while typing.
  const shown = board.cards.filter((card) => !card.parentId && cardMatches(card, search) && (!shared || heldBy(card.assignee, whose, you)));
  const total = board.columns.reduce((sum, column) => sum + column.count, 0);
  const matching = board.columns.reduce((sum, column) => sum + pageOf(board, column.id).matching, 0);
  const openCard = openOnBoard ?? (apart?.id === openCardId ? apart : lastOpen.current?.id === openCardId ? lastOpen.current : null);

  /** Move a card, and say where it went for people using a screen reader. */
  const move = (card: KanbanCardView, columnId: string, place: ShownPlace) => {
    const column = board.columns.find((each) => each.id === columnId);
    void store.moveKanbanCard(group.id, card.id, columnId, place);
    if (column) setSaid(`${card.title} moved to ${column.name}${place === "top" ? ", at the top" : place === "bottom" ? ", at the bottom" : `, place ${place + 1} of the cards shown`}.`);
  };

  return (
    <section aria-label={`Board of ${group.name}`} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[12rem] flex-1 items-center sm:max-w-xs">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 text-ink-3" />
          <span className="sr-only">Find a card</span>
          <input
            className={`${FIELD} w-full pl-8`}
            placeholder="Find a card"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <p className="text-[12px] text-ink-3 tabular">
          {search.trim() === "" && whose === "everyone" ? `${total} ${total === 1 ? "card" : "cards"}` : `${matching} of ${total} cards`}
        </p>
        <span className="ml-auto" />
        {ownerOnly("board", you?.role) ? (
          // A Member sees the board's rules at work; only an Owner changes them, and is the only one offered the button.
          <span className="text-[12px] text-ink-3">{ownerOnly("board", you?.role)}</span>
        ) : (
          <>
            <BoardSettings group={group} board={board} />
            {total > 0 && (
              <Button icon={<FolderOutput size={14} aria-hidden />} onClick={() => setMovingBoard(true)}>
                Move board
              </Button>
            )}
          </>
        )}
        <Button icon={<Plus size={14} aria-hidden />} onClick={() => setAddingColumn(true)}>
          Add column
        </Button>
      </div>

      {shared && (
        <div role="group" aria-label="Whose cards" className="scroll-hint -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
          {(
            [
              { key: "everyone", label: "Everyone's cards", value: "everyone" as Whose },
              { key: "me", label: "Given to me", value: "me" as Whose },
              ...boardsPeople
                .filter((person) => person.id !== you?.personId)
                .map((person) => ({ key: person.id, label: `Given to ${person.name.split(" ")[0]}`, value: { personId: person.id } as Whose, person })),
              { key: "agents", label: "Given to agents", value: "agents" as Whose },
            ] as { key: string; label: string; value: Whose; person?: { id: string; name: string } }[]
          ).map((chip) => {
            const on = typeof whose === "string" ? whose === chip.value : typeof chip.value === "object" && chip.value.personId === whose.personId;
            return (
              <button
                key={chip.key}
                aria-pressed={on}
                onClick={() => setWhose(chip.value)}
                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors pointer-coarse:h-9 ${
                  on ? "border-ink bg-ink text-canvas" : "border-line-mid bg-surface text-ink-2 hover:bg-hover hover:text-ink"
                }`}
              >
                {chip.person && <PersonMark personId={chip.person.id} name={chip.person.name} size={16} />}
                {chip.label}
              </button>
            );
          })}
        </div>
      )}

      {total === 0 && (
        <EmptyBoard onAdd={() => setAddingIn({ columnId: board.columns[0]!.id, top: false })} />
      )}

      {layout === "list" && total > 0 && (
        <KanbanList board={board} cards={shown} members={members} onOpen={openById} onPage={(columnId, offset) => void store.showKanbanPage(group.id, columnId, offset)} />
      )}

      {layout === "board" && <div className="kanban-lanes -mx-4 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-4 md:-mx-6 md:snap-none md:px-6">
        {board.columns.map((column, columnIndex) => (
          <Column
            key={column.id}
            group={group}
            board={board}
            column={column}
            columnIndex={columnIndex}
            cards={cardsIn(board, column.id).filter((card) => shown.includes(card))}
            searching={search.trim() !== ""}
            members={members}
            adding={addingIn?.columnId === column.id ? addingIn : null}
            onAdding={setAddingIn}
            dragging={dragging}
            over={over?.columnId === column.id ? over.index : null}
            onDragging={setDragging}
            onOver={setOver}
            onOpen={openById}
            onMove={move}
          />
        ))}
        {addingColumn ? (
          <NewColumn
            onDone={async (name) => {
              if (name !== null && (await store.addKanbanColumn(group.id, name))) setSaid(`Column ${name} added.`);
              setAddingColumn(false);
            }}
          />
        ) : (
          <button
            onClick={() => setAddingColumn(true)}
            className="flex h-10 pointer-coarse:h-11 w-[272px] shrink-0 snap-start items-center gap-2 rounded-lg border border-dashed border-line-mid px-3 text-[13px] text-ink-2 transition-colors hover:bg-hover hover:text-ink max-md:w-[min(82vw,300px)]"
          >
            <Plus size={14} aria-hidden />
            Add column
          </button>
        )}
      </div>}

      <div aria-live="polite" className="sr-only">
        {said}
      </div>
      <KanbanHelp />

      {movingBoard && (
        <MoveCards
          group={group}
          what={{ wholeBoard: true, count: total }}
          onClose={() => setMovingBoard(false)}
          onDone={() => {
            setMovingBoard(false);
            setSaid("The board was moved.");
          }}
        />
      )}

      {openCard && (
        <CardWindow
          key={openCard.id}
          group={group}
          board={board}
          card={openCard}
          members={members}
          onMove={move}
          onOpen={openById}
          onClose={() => openById(null)}
        />
      )}
    </section>
  );
}

/**
 * How this workspace's board tells an agent about its work, which the person chooses. Only the person gives
 * cards to agents; an agent can take a card for itself.
 */
function BoardSettings({ group, board }: { group: GroupView; board: KanbanBoard }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  useDismiss(open, (refocus) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, [panel, button]);
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);
  const { rules } = board;
  const set = (change: Partial<KanbanBoard["rules"]>) => void store.setKanbanRules(group.id, change);
  return (
    <>
      <Button
        ref={button}
        icon={<Settings2 size={14} aria-hidden />}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setAt(anchorBelow(button.current, 340));
          setOpen(!open);
        }}
      >
        Board settings
      </Button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Board settings" className="pop fixed z-50 w-[340px] max-w-[calc(100vw-2rem)] space-y-4 p-4" style={at}>
          <div className="flex items-start gap-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px]">Tell an agent when it is given a card</span>
                          </span>
            <Switch label="Tell an agent when it is given a card" on={rules.tellAssignee} onChange={(on) => set({ tellAssignee: on })} />
          </div>
          <p className="text-[12px] text-ink-3">Only you give cards to agents. An agent can take a card for itself.</p>
        </div>
      )}
    </>
  );
}

/** What an empty board says, with Catervas's own Cato, as the brand kit places it. */
function EmptyBoard({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="panel flex flex-wrap items-center gap-4 px-5 py-4">
      <Cato program="brand" size={56} alive />
      <div className="min-w-[14rem] flex-1">
        <h2 className="text-[15px] font-semibold">This board has no cards yet</h2>
        <p className="mt-0.5 max-w-xl text-[13px] text-ink-2">
          A card is a piece of work. Give one to an agent, and it moves the card as it works.
        </p>
      </div>
      <Button variant="primary" icon={<Plus size={14} aria-hidden />} onClick={onAdd}>
        Add a card
      </Button>
    </div>
  );
}

function Column({
  group,
  board,
  column,
  columnIndex,
  cards,
  searching,
  members,
  adding,
  onAdding,
  dragging,
  over,
  onDragging,
  onOver,
  onOpen,
  onMove,
}: {
  group: GroupView;
  board: KanbanBoard;
  column: KanbanColumnView;
  columnIndex: number;
  cards: KanbanCardView[];
  searching: boolean;
  members: AgentView[];
  adding: { columnId: string; top: boolean } | null;
  onAdding: (adding: { columnId: string; top: boolean } | null) => void;
  dragging: string | null;
  over: number | null;
  onDragging: (cardId: string | null) => void;
  onOver: (over: { columnId: string; index: number } | null) => void;
  onOpen: (cardId: string) => void;
  onMove: (card: KanbanCardView, columnId: string, place: ShownPlace) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const page = pageOf(board, column.id);
  const [renaming, setRenaming] = useState(false);
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const others = cards.filter((card) => card.id !== dragging);

  /** Where the dragged card would land, from the middles of the other cards. */
  const placeOf = (event: DragEvent) => {
    const middles = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])]
      .filter((element) => element.dataset.card !== dragging)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return box.top + box.height / 2;
      });
    return dropIndex(middles, event.clientY);
  };

  const add = async (title: string) => {
    await store.addKanbanCard(group.id, { title, columnId: column.id, ...(adding?.top && { index: 0 }) });
  };

  return (
    <div
      role="group"
      aria-label={`${column.name}, ${column.count} ${column.count === 1 ? "card" : "cards"}`}
      className="kanban-column flex max-h-[calc(100dvh-15rem)] w-[272px] shrink-0 snap-start flex-col rounded-xl p-2 max-md:w-[min(82vw,300px)] max-md:max-h-none"
      onDragOver={(event) => {
        // The page notes which card is dragged a frame after the drag starts, so a quick
        // drag is also recognised by what it carries.
        if (dragging === null && !event.dataTransfer.types.includes("text/plain")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const index = placeOf(event);
        if (over !== index) onOver({ columnId: column.id, index });
      }}
      onDragEnter={(event) => {
        // A drop is accepted only where the browser was told so on entering or moving over; a
        // quick drag may enter and drop without moving over in between.
        if (dragging !== null || event.dataTransfer.types.includes("text/plain")) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onOver(null);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id = event.dataTransfer.getData("text/plain");
        const card = board.cards.find((each) => each.id === id);
        if (card) onMove(card, column.id, placeOf(event));
        onOver(null);
        onDragging(null);
      }}
    >
      <div className="flex h-8 items-center gap-1 px-1">
        {renaming ? (
          <InlineText
            label="Column name"
            initial={column.name}
            onDone={async (name) => {
              if (name !== null && name !== column.name) await store.renameKanbanColumn(group.id, column.id, name);
              setRenaming(false);
            }}
          />
        ) : (
          <>
            {/* A coloured dot per column, as the design system draws the board (16 December 2026): grey for the first
                column, green for a finished one, blue for the columns where work goes on. Its name always sits beside it. */}
            <span
              aria-hidden
              className={`mr-1 size-2 shrink-0 rounded-full ${isFinishedColumn(column.name) ? "bg-run" : columnIndex === 0 ? "bg-line-strong" : "bg-work"}`}
            />
            <h2 className="min-w-0 truncate text-[13px] font-semibold">{column.name}</h2>
            <span className="text-[12px] text-ink-3 tabular">{column.count}</span>
            <span className="ml-auto" />
            <Button
              variant="quiet"
              iconOnly
              dense
              aria-label={`Add a card at the top of ${column.name}`}
              title="Add a card"
              onClick={() => onAdding({ columnId: column.id, top: true })}
            >
              <Plus size={15} aria-hidden />
            </Button>
            <Button
              ref={menuButton}
              variant="quiet"
              iconOnly
              dense
              aria-label={`More for ${column.name}`}
              aria-haspopup="menu"
              onClick={() => setMenuAt(anchorBelow(menuButton.current, 220))}
            >
              <MoreHorizontal size={15} aria-hidden />
            </Button>
          </>
        )}
        {menuAt && (
          <FloatingMenu at={menuAt} label={`More for ${column.name}`} width={220} opener={menuButton} onClose={() => setMenuAt(null)}>
            <MenuItem icon={<Pencil size={14} />} onSelect={() => (setMenuAt(null), setRenaming(true))}>
              Rename
            </MenuItem>
            <MenuItem
              icon={<ArrowLeft size={14} />}
              disabled={columnIndex === 0}
              onSelect={() => (setMenuAt(null), void store.moveKanbanColumn(group.id, column.id, columnIndex - 1))}
            >
              Move left
            </MenuItem>
            <MenuItem
              icon={<ArrowRight size={14} />}
              disabled={columnIndex === board.columns.length - 1}
              onSelect={() => (setMenuAt(null), void store.moveKanbanColumn(group.id, column.id, columnIndex + 1))}
            >
              Move right
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Trash2 size={14} />}
              danger
              disabled={board.columns.length === 1}
              onSelect={() => {
                setMenuAt(null);
                const where = board.columns[columnIndex > 0 ? columnIndex - 1 : 1]?.name;
                const sure =
                  column.count === 0 ||
                  window.confirm(`Delete the column "${column.name}"? Its ${column.count} ${column.count === 1 ? "card moves" : "cards move"} to "${where}".`);
                if (sure) void store.deleteKanbanColumn(group.id, column.id);
              }}
            >
              Delete column
            </MenuItem>
          </FloatingMenu>
        )}
      </div>

      {adding?.top && <NewCard onAdd={add} onClose={() => onAdding(null)} />}

      <ul ref={list} aria-label={`Cards in ${column.name}`} className="min-h-2 flex-1 space-y-2 overflow-y-auto px-0.5 py-1">
        {(() => {
          // The card being dragged stays where it is, faded, and the line shows where it would land.
          // Places count the other cards only, as Catervas counts them for a move.
          let place = 0;
          return cards.map((card) => {
            const isDragged = card.id === dragging;
            const before = !isDragged && over === place;
            if (!isDragged) place += 1;
            return (
              <CardRow
                key={card.id}
                board={board}
                group={group}
                card={card}
                members={members}
                dropBefore={before}
                dragging={isDragged}
                onDragging={onDragging}
                onOpen={onOpen}
                onMove={onMove}
              />
            );
          });
        })()}
        {over === others.length && <li aria-hidden className="kanban-drop" />}
        {cards.length === 0 && !adding && over === null && (
          <li className="px-2 py-3 text-center text-[12px] text-ink-3">{searching ? "No card here matches." : "No cards"}</li>
        )}
      </ul>

      <KanbanPager
        columnName={column.name}
        offset={page.offset}
        matching={page.matching}
        size={page.size}
        onPage={(offset) => void store.showKanbanPage(group.id, column.id, offset)}
      />

      {adding && !adding.top ? (
        <NewCard onAdd={add} onClose={() => onAdding(null)} />
      ) : (
        <button
          onClick={() => onAdding({ columnId: column.id, top: false })}
          className="mt-1 flex h-8 items-center gap-1.5 rounded-md px-2 text-left text-[13px] text-ink-2 transition-colors hover:bg-hover hover:text-ink pointer-coarse:h-11"
        >
          <Plus size={14} aria-hidden />
          Add card
        </button>
      )}
    </div>
  );
}

/** One card on the board. The whole card opens it; its "⋯" moves or deletes it. */
function CardRow({
  board,
  group,
  card,
  members,
  dropBefore,
  dragging,
  onDragging,
  onOpen,
  onMove,
}: {
  board: KanbanBoard;
  group: GroupView;
  card: KanbanCardView;
  members: AgentView[];
  dropBefore: boolean;
  dragging: boolean;
  onDragging: (cardId: string | null) => void;
  onOpen: (cardId: string) => void;
  onMove: (card: KanbanCardView, columnId: string, place: ShownPlace) => void;
}) {
  const { people, cardWorkMarks } = useCatervas();
  const groupPeople = people[group.id];
  const shared = boardPeople(board, groupPeople).length > 1;
  const youId = groupPeople?.you.personId ?? null;
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const columnIndex = board.columns.findIndex((column) => column.id === card.columnId);
  const inColumn = cardsIn(board, card.columnId);
  const place = inColumn.findIndex((each) => each.id === card.id);
  // Whether the column shows all its cards, so that this card's place among them is its place in the column.
  const whole = inColumn.length === (board.columns[columnIndex]?.count ?? inColumn.length);
  const assignee = card.assignee;
  const agent = assignee?.kind === "agent" ? members.find((member) => member.id === assignee.id) : undefined;
  const due = card.dueDate ? dueWords(card.dueDate, today()) : null;
  const mark = assignee?.kind === "agent" ? cardTileMark(cardWorkMarks[group.id]?.[card.id]) : null;
  // A card that waits on the person reading has a pink edge on its left, as on Waiting on you.
  const waitsOnYou = cardWaitsOnYou(board, card, groupPeople?.you ?? null);

  /** Alt and an arrow key moves a focused card, as dragging would. */
  const keys = (event: KeyboardEvent) => {
    if (!event.altKey) return;
    const next = { ArrowLeft: columnIndex - 1, ArrowRight: columnIndex + 1 }[event.key as "ArrowLeft" | "ArrowRight"];
    if (next !== undefined) {
      const target = board.columns[next];
      if (target) onMove(card, target.id, "bottom");
      event.preventDefault();
    } else if (event.key === "ArrowUp" && place > 0) {
      onMove(card, card.columnId, place - 1);
      event.preventDefault();
    } else if (event.key === "ArrowDown" && place < inColumn.length - 1) {
      onMove(card, card.columnId, place + 1);
      event.preventDefault();
    }
  };

  const who = shared
    ? `given to ${holderWords(card.assignee, youId).replace(/^You$/, "you").replace(/^The Owners$/, "the Owners").replace(/^Nobody$/, "nobody")}`
    : card.assignee === null
      ? "given to nobody"
      : card.assignee.kind === "owner"
        ? "given to you"
        : `given to ${card.assignee.name}`;
  const label = [
    card.title,
    who,
    waitsOnYou ? "waiting on you" : null,
    mark ? mark.label.toLowerCase() : null,
    due ? `due ${due.words}${due.overdue ? ", overdue" : ""}` : null,
    card.labels.length > 0 ? `labels ${card.labels.join(", ")}` : null,
    card.priority ? `${card.priority} priority` : null,
    card.subCards ? `${card.subCards.done} of ${card.subCards.total} sub-cards done` : null,
    isWaiting(card) ? "waiting for other cards" : null,
    card.epic ? `epic, ${epicStateWords(card.epic.state).toLowerCase()}` : null,
    card.commentCount > 0 ? `${card.commentCount} ${card.commentCount === 1 ? "comment" : "comments"}` : null,
    card.fileCount > 0 ? `${card.fileCount} ${card.fileCount === 1 ? "file" : "files"}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      {dropBefore && <li aria-hidden className="kanban-drop" />}
      <li
        data-card={card.id}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", card.id);
          event.dataTransfer.effectAllowed = "move";
          // Wait a frame, so the browser takes its picture of the card before it fades.
          requestAnimationFrame(() => onDragging(card.id));
        }}
        onDragEnd={() => onDragging(null)}
        className={`kanban-card group/card relative min-h-11 rounded-[10px] border border-line bg-panel shadow-[0_1px_2px_rgb(20_22_26/0.04)] transition-[opacity,border-color] hover:border-line-mid ${
          dragging ? "opacity-40" : ""
        } ${waitsOnYou ? "kanban-card-wait" : ""}`}
      >
        <button
          className="absolute inset-0 rounded-[10px] focus-visible:outline-2 focus-visible:outline-focus"
          aria-label={label}
          aria-describedby="kanban-card-help"
          onClick={() => onOpen(card.id)}
          onKeyDown={keys}
        />
        <div className="pointer-events-none relative space-y-2 p-3 pr-9">
          {card.labels.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {card.labels.map((each) => (
                <span key={each} className="kanban-label">
                  {each}
                </span>
              ))}
            </div>
          )}
          <p className="text-[13px] leading-snug font-medium break-words">{card.title}</p>
          {(card.assignee || due || card.commentCount > 0 || card.priority || card.subCards || card.fileCount > 0 || isWaiting(card) || card.epic) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-2">
              {card.assignee?.kind === "agent" && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <Seal agent={{ id: card.assignee.id, name: card.assignee.name }} size={20} />
                  <span className="truncate">{card.assignee.name}</span>
                  {mark ? <StatusPill status={mark} /> : agent && <StatusDot status={statusOf(agent)} />}
                </span>
              )}
              {card.assignee?.kind === "owner" && (
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="kanban-you">
                    {shared ? "Owners" : "You"}
                  </span>
                </span>
              )}
              {card.assignee?.kind === "person" && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <PersonMark personId={card.assignee.id} name={card.assignee.name} size={20} />
                  <span className="truncate">{holderWords(card.assignee, youId)}</span>
                </span>
              )}
              {due && (
                <span className={`flex items-center gap-1 ${due.overdue ? "font-medium text-fail-ink" : ""}`}>
                  <CalendarDays size={13} aria-hidden />
                  {due.words}
                </span>
              )}
              <PriorityMark priority={card.priority} words={false} />
              {card.subCards && (
                <span className="flex items-center gap-1 tabular" title="Sub-cards done">
                  <ListChecks size={13} aria-hidden />
                  {card.subCards.done}/{card.subCards.total}
                </span>
              )}
              {card.epic && (
                <span className="flex items-center gap-1 font-medium" title="An epic: a whole project with its parts and tasks">
                  <Mountain size={13} aria-hidden />
                  Epic · {epicStateWords(card.epic.state)}
                </span>
              )}
              {isWaiting(card) && (
                <span className="flex items-center gap-1" title="Waits for cards that are not done yet">
                  <Hourglass size={13} aria-hidden />
                  Waiting
                </span>
              )}
              {card.commentCount > 0 && (
                <span className="flex items-center gap-1">
                  <MessageSquare size={13} aria-hidden />
                  {card.commentCount}
                </span>
              )}
              {card.fileCount > 0 && (
                <span className="flex items-center gap-1">
                  <Paperclip size={13} aria-hidden />
                  {card.fileCount}
                </span>
              )}
            </div>
          )}
        </div>
        <Button
          ref={menuButton}
          variant="quiet"
          iconOnly
          dense
          aria-label={`More for ${card.title}`}
          aria-haspopup="menu"
          className="absolute top-1.5 right-1.5 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 [@media(hover:none)]:opacity-100"
          onClick={() => setMenuAt(anchorBelow(menuButton.current, 240))}
        >
          <MoreHorizontal size={15} aria-hidden />
        </Button>
        {menuAt && (
          <FloatingMenu at={menuAt} label={`More for ${card.title}`} width={240} opener={menuButton} onClose={() => setMenuAt(null)}>
            {board.columns
              .filter((column) => column.id !== card.columnId)
              .map((column) => (
                <MenuItem
                  key={column.id}
                  icon={<ArrowRightLeft size={14} />}
                  onSelect={() => (setMenuAt(null), onMove(card, column.id, "bottom"))}
                >
                  Move to {column.name}
                </MenuItem>
              ))}
            <MenuItem icon={<ChevronsUp size={14} />} disabled={whole && place <= 0} onSelect={() => (setMenuAt(null), onMove(card, card.columnId, "top"))}>
              Move to the top
            </MenuItem>
            <MenuItem
              icon={<ChevronsDown size={14} />}
              disabled={whole && place === inColumn.length - 1}
              onSelect={() => (setMenuAt(null), onMove(card, card.columnId, "bottom"))}
            >
              Move to the bottom
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Trash2 size={14} />}
              danger
              onSelect={() => {
                setMenuAt(null);
                if (window.confirm(`Delete the card "${card.title}"? ${deleteWords(card, board)}`)) void store.deleteKanbanCard(group.id, card.id);
              }}
            >
              Delete card
            </MenuItem>
          </FloatingMenu>
        )}
      </li>
    </>
  );
}

function NewCard({ onAdd, onClose }: { onAdd: (title: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  return (
    <div className="my-1 space-y-1.5 rounded-lg border border-line bg-panel p-2">
      <textarea
        autoFocus
        rows={2}
        aria-label="New card's title"
        placeholder="What needs doing?"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={async (event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (text.trim() === "") return;
            await onAdd(text.trim());
            setText("");
          }
        }}
        className="w-full resize-none bg-transparent px-1 text-[13px] focus:outline-none"
      />
      <div className="flex justify-end gap-1">
        <Button variant="quiet" dense onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          dense
          disabled={text.trim() === ""}
          onClick={async () => {
            await onAdd(text.trim());
            setText("");
          }}
        >
          Add card
        </Button>
      </div>
    </div>
  );
}

/** Naming a new column. */
function NewColumn({ onDone }: { onDone: (name: string | null) => void }) {
  return (
    <div className="kanban-column w-[272px] shrink-0 snap-start rounded-xl p-2 max-md:w-[min(82vw,300px)]">
      <InlineText label="New column's name" initial="" placeholder="Column name" onDone={onDone} />
    </div>
  );
}

/** A one-line box that keeps its words on Enter or on leaving it, and gives them up on Escape. */
function InlineText({
  label,
  initial,
  placeholder,
  onDone,
}: {
  label: string;
  initial: string;
  placeholder?: string;
  onDone: (text: string | null) => void;
}): ReactNode {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(keep && text.trim() !== "" ? text.trim() : null);
  };
  return (
    <input
      autoFocus
      aria-label={label}
      placeholder={placeholder}
      className={`${FIELD} h-8 w-full`}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** Said once per page, for screen readers: how a card moves without dragging. */
export function KanbanHelp() {
  return (
    <p id="kanban-card-help" className="sr-only">
      Press Enter to open the card. Hold Alt and press the left or right arrow to move it to the next column, or the up or
      down arrow to move it within its column.
    </p>
  );
}
