import { DEFAULT_OWNER } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { WorkspaceFiles } from "./files.js";
import { KANBAN_LIMITS, personAssignee, type Kanban, type KanbanMember, type KanbanPerson } from "./kanban.js";
import { newId } from "./names.js";
import type { KanbanPackRows, Store } from "./store.js";

/*
 * Moving board cards to another workspace, and the packing of cards that the scheduled export uses too.
 *
 * A card moves with everything kept about it: its sub-cards, comments, labels, history, question, files and who
 * made it. A sub-card moved without its card becomes an ordinary card. Columns are matched by name, and a column
 * the other workspace lacks is added at the end of its board. A card given to an agent, or to a person who is not
 * in the other workspace, is given to nobody there, with a comment that says who had it. Card ids stay the same.
 *
 * A move copies first, then checks the copy, then removes the originals. Receiving skips a card that is already
 * there, so a move run again after it stopped halfway never makes a second copy. On one computer every workspace
 * is in the same database, so the three steps happen as one; in the cloud each workspace has storage of its own,
 * and the three are run one after another (cloud worker.ts).
 *
 * Only a person moves cards: the organisation's admin, or someone who is an Owner of both workspaces. Agents have
 * no tool for it. Organisations are not built yet, so for now it is an Owner of both. Each of the two workspaces
 * keeps a record of the move.
 */

/** Some cards and everything kept about them, packed in one workspace to be received in another. */
export interface CardPack {
  version: 1;
  fromGroupId: string;
  fromName: string;
  /** The names of the columns to have in the other workspace, in order: every column for a whole board. */
  columns: string[];
  /** The column each card is in, by name. */
  cardColumns: Record<string, string>;
  /** The cards that are cards of the board in the other workspace, in the order they go into their columns. */
  topLevel: string[];
  /** Every card in the pack, sub-cards included. */
  cardIds: string[];
  /** The names of the agents and people the cards are given to, for the comment where one cannot come along. */
  holderNames: Record<string, string>;
  rows: KanbanPackRows;
}

/** What a receiving workspace says it holds of a pack, so that the moving workspace can check before it removes. */
export interface CardsReceived {
  /** The cards written now. */
  written: string[];
  /** Every card of the pack that the workspace now holds, written now or before. */
  present: string[];
}

/** Who moved the cards, for the comments, the history and the records. */
export interface Mover {
  personId: string | null;
  name: string | null;
}

export class CardMoves {
  constructor(
    private readonly store: Store,
    private readonly kanban: Kanban,
    private readonly files: WorkspaceFiles,
    /** The agents and the people of a workspace, which a moved card can stay given to. */
    private readonly members: (groupId: string) => KanbanMember[],
    private readonly people: (groupId: string) => KanbanPerson[],
  ) {}

  /**
   * Pack cards of a workspace: the cards named and every sub-card of theirs, or the whole board. A card with an
   * email waiting for the person's yes is not moved: that email belongs to the agent that asked for it, in this
   * workspace.
   */
  pack(groupId: string, fromName: string, cardIds: string[], wholeBoard = false, forExport = false): CardPack {
    const all = this.store.kanbanCardIds(groupId);
    const known = new Map(all.map((card) => [card.id, card]));
    const chosen = wholeBoard ? all.map((card) => card.id) : [...new Set(cardIds)];
    if (chosen.length === 0) throw new CatervasError(400, wholeBoard ? "This board has no cards to move." : "Choose the cards to move.");
    for (const id of chosen) if (!known.has(id)) throw new CatervasError(404, `There is no card with the id "${id}" on this board.`);
    const ids = new Set(chosen);
    // A card goes with its sub-cards, at every level: each pass adds the sub-cards of the cards found so far.
    for (let grew = true; grew; ) {
      grew = false;
      for (const card of all) {
        if (card.parentId && ids.has(card.parentId) && !ids.has(card.id)) {
          ids.add(card.id);
          grew = true;
        }
      }
    }
    const list = [...ids];
    // An export only copies the cards, so a waiting change does not hold it back.
    const waiting = forExport ? [] : list.filter((id) => this.store.kanbanCardWaitsToAct(id));
    if (waiting.length > 0) {
      const titles = waiting.map((id) => `"${this.store.getKanbanCard(id)?.title ?? id}"`).join(", ");
      throw new CatervasError(
        409,
        `${titles} ${waiting.length === 1 ? "has" : "have"} an email waiting for your yes, which belongs to the agent of this workspace. Answer it first, then move the card.`,
      );
    }
    const columns = this.store.listKanbanColumns(groupId);
    const columnName = new Map(columns.map((column) => [column.id, column.name]));
    const records = list.map((id) => this.store.getKanbanCard(id)!);
    const place = new Map(columns.map((column) => [column.id, column.position]));
    // The cards that will be cards of the board over there, in board order: those with no parent in the pack.
    const topLevel = records
      .filter((card) => !card.parentId || !ids.has(card.parentId))
      .sort((a, b) => (place.get(a.columnId) ?? 0) - (place.get(b.columnId) ?? 0) || (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0) || a.position - b.position)
      .map((card) => card.id);
    const rows = this.store.packKanbanRows(list);
    // A sub-card moved without its card becomes an ordinary card, so its row naming the card is left out.
    rows.kanban_sub_cards = (rows.kanban_sub_cards ?? []).filter((row) => ids.has(row.parent_id as string));
    // A wait for a card that stays behind is left out too, so a moved card waits only for cards that move with it.
    rows.kanban_card_waits = (rows.kanban_card_waits ?? []).filter((row) => ids.has(row.waits_for as string));
    const used = new Set(records.map((card) => columnName.get(card.columnId)!));
    return {
      version: 1,
      fromGroupId: groupId,
      fromName,
      columns: columns.filter((column) => wholeBoard || used.has(column.name)).map((column) => column.name),
      cardColumns: Object.fromEntries(records.map((card) => [card.id, columnName.get(card.columnId)!])),
      topLevel,
      cardIds: list,
      holderNames: Object.fromEntries([
        ...this.members(groupId).map((member) => [member.id, member.name] as const),
        ...this.people(groupId).map((person) => [personAssignee(person.id), person.name] as const),
      ]),
      rows,
    };
  }

  /**
   * Receive a pack in a workspace: its columns matched by name and added when missing, its files copied, and each
   * card written with its new column, place and person. A card already here is skipped. The limits of the board are
   * checked before anything is written.
   */
  async receive(toGroupId: string, toName: string, pack: CardPack, mover: Mover): Promise<CardsReceived> {
    const fresh = this.check(toGroupId, toName, pack, false);
    if (fresh.length === 0) return { written: [], present: this.present(toGroupId, pack) };
    const fileIds = await this.copyFiles(toGroupId, pack, fresh);
    try {
      this.write(toGroupId, pack, fresh, fileIds, mover);
    } catch (error) {
      for (const copy of fileIds.values()) await this.files.forget(toGroupId, copy);
      throw error;
    }
    this.kanban.refresh(toGroupId);
    return { written: fresh, present: this.present(toGroupId, pack) };
  }

  /** The cards of a pack that a workspace holds. */
  private present(groupId: string, pack: CardPack): string[] {
    const now = new Set(this.store.kanbanCardIds(groupId).map((card) => card.id));
    return pack.cardIds.filter((id) => now.has(id));
  }

  /**
   * Check that a pack fits a workspace's board, and answer the cards of it still to write: those the database does
   * not hold yet, or, on one computer, where the originals are still in it, every card.
   */
  private check(toGroupId: string, toName: string, pack: CardPack, local: boolean): string[] {
    const there = new Set(this.store.kanbanCardIds(toGroupId).map((card) => card.id));
    const fresh = local ? pack.cardIds : pack.cardIds.filter((id) => !there.has(id) && !this.store.getKanbanCard(id));
    const board = this.kanban.board(toGroupId);
    const lower = (name: string) => name.trim().toLowerCase();
    const missing = pack.columns.filter((name) => !board.columns.some((column) => lower(column.name) === lower(name)));
    if (board.columns.length + missing.length > KANBAN_LIMITS.columns) {
      throw new CatervasError(400, `${toName}'s board would have more than ${KANBAN_LIMITS.columns} columns. Delete or rename a column there first, so that the columns of these cards fit.`);
    }
    if (there.size + fresh.length > KANBAN_LIMITS.cards) {
      throw new CatervasError(400, `${toName}'s board can hold at most ${KANBAN_LIMITS.cards.toLocaleString("en-US")} cards, and these would not fit. Delete finished cards there first.`);
    }
    return fresh;
  }

  /** Copy the files of the cards still to write into the workspace, first, so that a card is never written without them. */
  private async copyFiles(toGroupId: string, pack: CardPack, fresh: string[]): Promise<Map<string, string>> {
    const freshSet = new Set(fresh);
    const fileIds = new Map<string, string>();
    const needed = new Set(pack.rows.files.filter((row) => freshSet.has(row.card_id as string)).map((row) => row.file_id as string));
    try {
      for (const info of pack.rows.fileInfo) {
        const id = info.id as string;
        if (!needed.has(id)) continue;
        const copy = await this.files.copyFrom(
          pack.fromGroupId,
          { id, name: info.name as string, type: info.type as string, width: (info.width as number | null) ?? null, height: (info.height as number | null) ?? null, addedBy: (info.added_by as string | null) ?? null },
          toGroupId,
        );
        fileIds.set(id, copy.id);
      }
    } catch (error) {
      for (const copy of fileIds.values()) await this.files.forget(toGroupId, copy);
      throw error;
    }
    return fileIds;
  }

  /**
   * Write the cards still to write into the workspace, in one step of the database: the missing columns, each card
   * with its column, place and person, a line in its history, a comment where its holder could not come along, and
   * the workspace's record of the move.
   */
  private write(toGroupId: string, pack: CardPack, fresh: string[], fileIds: Map<string, string>, mover: Mover): void {
    const freshSet = new Set(fresh);
    const lower = (name: string) => name.trim().toLowerCase();
    this.store.inTransaction(() => {
      const existing = this.store.listKanbanColumns(toGroupId);
      const missing = pack.columns.filter((name) => !existing.some((column) => lower(column.name) === lower(name)));
      if (existing.length === 0) this.kanban.board(toGroupId);
      if (missing.length > 0) this.store.insertKanbanColumns(toGroupId, missing.map((name) => ({ id: newId("kcol"), name })), mover.name, DEFAULT_OWNER);
      const columns = this.store.listKanbanColumns(toGroupId);
      const columnFor = (name: string) => columns.find((column) => lower(column.name) === lower(name))!.id;
      // Each card of the board goes to the bottom of its column, in the order it had; sub-cards keep their places.
      const next = new Map<string, number>();
      const placeOf = new Map<string, number>();
      const cards = this.store.kanbanCardIds(toGroupId);
      for (const id of pack.topLevel) {
        if (!freshSet.has(id)) continue;
        const column = columnFor(pack.cardColumns[id]!);
        if (!next.has(column)) {
          next.set(column, cards.filter((card) => !card.parentId && this.store.getKanbanCard(card.id)?.columnId === column).length);
        }
        placeOf.set(id, next.get(column)!);
        next.set(column, next.get(column)! + 1);
      }
      const agents = new Set(this.members(toGroupId).map((member) => member.id));
      const people = new Set(this.people(toGroupId).map((person) => personAssignee(person.id)));
      const names = new Map(Object.entries(pack.holderNames ?? {}));
      const lostHolder = new Map<string, string>();
      const rows = { ...pack.rows, cards: pack.rows.cards.filter((card) => freshSet.has(card.id as string)) };
      const written = this.store.unpackKanbanRows(
        rows,
        (card) => {
          const id = card.id as string;
          let assignee = (card.assignee as string | null) ?? null;
          if (assignee !== null && assignee !== "owner" && !agents.has(assignee) && !people.has(assignee)) {
            lostHolder.set(id, names.get(assignee) ?? (assignee.startsWith("person:") ? "A person" : "An agent"));
            assignee = null;
          }
          return {
            ...card,
            group_id: toGroupId,
            column_id: columnFor(pack.cardColumns[id]!),
            position: placeOf.get(id) ?? card.position,
            assignee,
            revision: ((card.revision as number) ?? 1) + 1,
            updated_at: Date.now(),
          };
        },
        fileIds,
      );
      for (const id of written) {
        this.store.addKanbanHistory(id, `moved it here from the workspace ${pack.fromName}`, null, mover.personId);
        const holder = lostHolder.get(id);
        if (!holder) continue;
        this.store.insertKanbanComment(
          {
            id: newId("kcmt"),
            cardId: id,
            author: null,
            authorName: mover.name ?? "Owner",
            body: `${holder} had this card in ${pack.fromName}, and is not in this workspace, so it is now given to nobody.`,
            authorPerson: mover.personId,
          },
          null,
        );
      }
      if (written.length > 0) {
        this.store.noteKanbanMove({ groupId: toGroupId, direction: "in", otherGroupId: pack.fromGroupId, otherName: pack.fromName, cardIds: written, byPerson: mover.personId, createdAt: Date.now() });
      }
    });
  }

  /**
   * Remove the originals once the other workspace holds every card of the pack. Refused when it does not, so that a
   * card is never lost. A card that is no longer here was removed by an earlier run of the move.
   */
  remove(groupId: string, pack: CardPack, received: CardsReceived, toGroupId: string, toName: string, mover: Mover): void {
    const missing = pack.cardIds.filter((id) => !received.present.includes(id));
    if (missing.length > 0) {
      throw new CatervasError(500, `The other workspace did not receive ${missing.length === 1 ? "one card" : `${missing.length} cards`}, so nothing was removed here. Try the move again.`);
    }
    const inPack = new Set(pack.cardIds);
    const removed: string[] = [];
    for (const id of pack.cardIds) {
      const card = this.store.getKanbanCard(id);
      if (!card || card.groupId !== groupId) continue;
      // A sub-card goes with its card; one moved alone is removed by itself.
      if (card.parentId && inPack.has(card.parentId)) continue;
      this.store.deleteKanbanCard(id);
      if (card.parentId) this.store.addKanbanHistory(card.parentId, `moved the sub-card "${card.title}" to the workspace ${toName}`, null, mover.personId);
      removed.push(id);
    }
    if (removed.length > 0) {
      this.store.noteKanbanMove({ groupId, direction: "out", otherGroupId: toGroupId, otherName: toName, cardIds: pack.cardIds, byPerson: mover.personId, createdAt: Date.now() });
    }
    this.kanban.refresh(groupId);
  }

  /**
   * Move cards between two workspaces of this computer. The files are copied first; then the originals are taken
   * out and the cards written into the other workspace in one step of the database, which either completes or
   * leaves everything as it was.
   */
  async moveHere(fromGroupId: string, fromName: string, toGroupId: string, toName: string, cardIds: string[], wholeBoard: boolean, mover: Mover): Promise<CardsReceived> {
    if (fromGroupId === toGroupId) throw new CatervasError(400, "The cards are already in this workspace.");
    const pack = this.pack(fromGroupId, fromName, cardIds, wholeBoard);
    const fresh = this.check(toGroupId, toName, pack, true);
    const fileIds = await this.copyFiles(toGroupId, pack, fresh);
    const inPack = new Set(pack.cardIds);
    try {
      this.store.inTransaction(() => {
        for (const id of pack.cardIds) {
          const card = this.store.getKanbanCard(id);
          if (!card || (card.parentId && inPack.has(card.parentId))) continue;
          this.store.deleteKanbanCard(id);
          if (card.parentId) this.store.addKanbanHistory(card.parentId, `moved the sub-card "${card.title}" to the workspace ${toName}`, null, mover.personId);
        }
        this.write(toGroupId, pack, fresh, fileIds, mover);
        this.store.noteKanbanMove({ groupId: fromGroupId, direction: "out", otherGroupId: toGroupId, otherName: toName, cardIds: pack.cardIds, byPerson: mover.personId, createdAt: Date.now() });
      });
    } catch (error) {
      for (const copy of fileIds.values()) await this.files.forget(toGroupId, copy);
      throw error;
    }
    this.kanban.refresh(fromGroupId);
    this.kanban.refresh(toGroupId);
    return { written: pack.cardIds, present: this.present(toGroupId, pack) };
  }
}
