import { EventEmitter } from "node:events";
import { checkPlanCoverage } from "./factory/plan.js";
import type { CardWork } from "@catervas/core";
import { DEFAULT_KANBAN_RULES, DEFAULT_OWNER, cardBranch, type KanbanRules, type Role } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import { CardProgress } from "./context/card-progress.js";
import type {
  KanbanAskKind,
  KanbanAskRecord,
  KanbanCardFileRecord,
  KanbanCardRecord,
  KanbanColumnRecord,
  KanbanCommentRecord,
  KanbanHistoryRecord,
  KanbanPriority,
  Store,
} from "./store.js";
import { NO_KANBAN_MATCH, type KanbanEpicRecord, type KanbanEpicState, type KanbanMatch } from "./store-workspace.js";

export type { KanbanPriority } from "./store.js";

/** The priorities a card can have, from the most urgent. */
export const KANBAN_PRIORITIES: readonly KanbanPriority[] = ["urgent", "high", "normal", "low"];

/*
 * A workspace's board of cards. People see it as "Board"; the code calls it the
 * kanban board, because "board" already means the whiteboard.
 *
 * A board is a row of columns, such as "To do", "Doing" and "Done", each
 * holding cards in an order. A card is a piece of work with a title, a
 * description, labels, a start day and a due day, a priority, comments, files,
 * and someone it is given to: the owner, one agent of the workspace, or nobody.
 *
 * A card may hold sub-cards, and a sub-card may hold sub-cards of its own:
 * three levels at most (KANBAN_LIMITS.levels), for epics. A sub-card is a card
 * like any other, with its own column, person and comments, but it sits inside
 * its parent rather than in a column of the board. Each card stores only its
 * parent. The database itself guards the
 * rules of sub-cards (store.ts); this module checks them first, so that the
 * words of a refusal are plain.
 *
 * This module is the only way in. The dashboard, the agents' tools and, later,
 * a link to an outside board service all go through it, and it is the only
 * caller of the board's methods in store.ts. Every change emits "changed" with
 * the workspace's id, which the dashboard's live updates and an outside link
 * both listen to. Whoever makes a change is named by `by`: an agent's name, the
 * name of an outside service, or null for the owner.
 */

/**
 * Who a card is given to, as the dashboard and the agents see it: "the person", which means the workspace's
 * Owners; one agent; or one named person of the workspace. A named person is kept as "person:<their id>".
 */
export type KanbanAssignee = { kind: "owner" } | { kind: "agent"; id: string; name: string } | { kind: "person"; id: string; name: string };

/** A person of a workspace, whom a card can be given to. */
export interface KanbanPerson {
  id: string;
  name: string;
  role: Role;
}

/** How a card given to a named person is kept. */
export const personAssignee = (personId: string) => `person:${personId}`;

export interface KanbanColumnView {
  id: string;
  name: string;
  /** Its place from the left, starting at 0. */
  position: number;
  /** How many cards it holds. */
  count: number;
  updatedAt: number;
  updatedBy: string | null;
}

export interface KanbanCardView {
  id: string;
  columnId: string;
  title: string;
  description: string;
  assignee: KanbanAssignee | null;
  /** The day it is due, as "YYYY-MM-DD", or null. */
  dueDate: string | null;
  labels: string[];
  /** Its place in its column from the top, starting at 0. */
  position: number;
  revision: number;
  commentCount: number;
  createdAt: number;
  createdBy: string | null;
  updatedAt: number;
  updatedBy: string | null;
  /** The person who made it, and who changed it last, when a person did and Catervas knew who. */
  createdByPerson: { id: string; name: string } | null;
  updatedByPerson: { id: string; name: string } | null;
  /** The card it sits inside, for a sub-card; null for a card of the board. */
  parentId: string | null;
  /** The day work on it starts, as "YYYY-MM-DD", or null. */
  startDate: string | null;
  /** How urgent it is, or null for none chosen. */
  priority: KanbanPriority | null;
  /** For a card that holds sub-cards, how many it holds and how many of them are in the board's finished column; else null. */
  subCards: { total: number; done: number } | null;
  /** How many files are attached to it. */
  fileCount: number;
  /**
   * The cards it waits for, each with whether it is in the board's finished column (owner, 9 December 2026, for
   * epics). The card is ready when every one is done. Empty when it waits for none.
   */
  waitsFor: { id: string; title: string; done: boolean }[];
  /** For an epic: its state and the page of its spec. Null for any other card. */
  epic: KanbanEpicView | null;
  /**
   * The question on the card for the person, when an agent asked one with ask_the_person, or the record that the
   * person marked an ordinary card done on Waiting on you (kind "none"); null for neither.
   */
  ask: KanbanAskView | null;
  /**
   * For a card given to a person that an agent asked or made: the agent told about the person's answer, reply or
   * "done". It is that agent while it is in the workspace ("asked" or "made"). When it has left, it is the
   * workspace's agent ("agent"). Null when no agent made the card, or the workspace has no agent left.
   */
  answerGoesTo: { id: string; name: string; because: "asked" | "made" | "agent" } | null;
}

/** An epic as a card shows it (owner, 9 December 2026). */
export interface KanbanEpicView {
  state: KanbanEpicState;
  /** The page of its spec: its id, and its name as it was when the epic was made. Null for none. */
  specPage: { id: string; name: string } | null;
  /** The one agent that does its work, once the person chose it. */
  agentId: string | null;
}

/** One card of a new epic, as an agent gives it to create_epic. */
export interface NewEpicCard {
  /** A short name of the agent's own, unique in the epic, that other cards use for "parent" and "waitsFor". */
  key: string;
  title: string;
  /** The key of its part; left out for a part. */
  parent?: string;
  description?: string;
  /** One to three checks anyone can test, needed on every card that holds no cards. */
  doneWhen?: string[];
  /** The keys of the cards it waits for. */
  waitsFor?: string[];
  /** The folders, files or named pieces of the product it changes. */
  areas?: string[];
  /** For an epic of the software factory: the ids of the spec's requirements this task covers. */
  covers?: string[];
  /** For an epic of the software factory: the cases this task must refuse, its negative checks. */
  failsWhen?: string[];
}

/** A new epic: its title, the page of its spec, what it is, and its parts and tasks. */
export interface NewEpic {
  title: string;
  description?: string;
  specPage?: { id: string; name: string } | null;
  cards: NewEpicCard[];
  /**
   * For an epic of the software factory (card kcard_42d4c62df9): the spec's requirements. Every one must be covered
   * by a task with a negative check, and Catervas keeps which task covers which, for the run's steps.
   */
  requirements?: { id: string; text: string }[];
}

/** An epic as read_epic gives it: its tree, how far it has come, and the tasks that can start now. */
export interface KanbanEpicTree {
  card: KanbanCardView;
  tasks: { total: number; done: number };
  tree: KanbanEpicNode[];
  readyNow: KanbanCardView[];
}

/**
 * What the software factory says about an epic's run (factory/execute.ts): whether the epic may start or give out a
 * task, and what happens to the run when the epic changes. Without it, every epic runs as an ordinary one.
 */
export interface EpicRunHooks {
  /** Why the epic may not start now, or null. */
  mayStart(groupId: string, epicId: string): string | null;
  /** Why the epic may not give out a task now, or null. */
  mayDispatch(groupId: string, epicId: string): string | null;
  /** Bring the epic's run in line with its board. Safe to call any number of times. */
  reconcile(groupId: string, epicId: string): void;
  started(groupId: string, epicId: string): void;
  paused(groupId: string, epicId: string): void;
  /** Why a task of the epic may not finish yet, such as missing proof, or null. */
  mayFinish(groupId: string, epicId: string, cardId: string): string | null;
}

/** One card in an epic's tree, with the cards inside it. */
export interface KanbanEpicNode {
  card: KanbanCardView;
  done: boolean;
  /** Whether every card it waits for, and every card its part waits for, is done. */
  ready: boolean;
  children: KanbanEpicNode[];
}

/** A question on a card for the person, and its answer once given. */
export interface KanbanAskView {
  /** What kind of answer it wants: the person's own words, one or more choices, yes or no, or a task they report done. */
  kind: KanbanAskKind;
  /** The choices offered, for "choice"; "Yes" and "No" for "yes-no". */
  choices: string[];
  /** Whether several choices may be picked. */
  multiple: boolean;
  /** The words on the button for "action". */
  button: string | null;
  /** The agent that asked, when an agent did. */
  askedBy: { id: string; name: string } | null;
  answer: { text: string; choices: string[]; at: number; person: { id: string; name: string } | null } | null;
}

/** What an agent asks the person on a card. */
export interface NewKanbanAsk {
  /** The question itself, which is the card's title. */
  question: string;
  /** What the person needs to know to answer, in Markdown. */
  details?: string;
  kind: Exclude<KanbanAskKind, "none">;
  choices?: string[];
  multiple?: boolean;
  button?: string | null;
  /** "owner" for the workspace's Owners, or "person:<id>" for one person. */
  assignee?: string;
  columnId?: string;
  dueDate?: string | null;
  labels?: string[];
}

/** The person's answer to a card's question; for an ordinary card, a note as it is marked done. */
export interface KanbanAnswer {
  choices?: string[];
  text?: string;
}

export interface KanbanComment {
  id: string;
  /** The agent that wrote it, by id and name; null when a person wrote it. */
  author: { id: string; name: string } | null;
  /** The person who wrote it, when a person did and Catervas knew who. */
  person: { id: string; name: string } | null;
  body: string;
  createdAt: number;
}

/** A line of a card's history, such as "moved it from To do to Doing". */
export interface KanbanHistoryLine {
  id: number;
  /** What happened, said of the card: "moved it from To do to Doing". */
  what: string;
  /** Who did it: an agent or outside service by name, a person, or null for the person when Catervas did not know who. */
  by: { kind: "agent"; name: string } | { kind: "person"; id: string; name: string } | null;
  at: number;
}

/** A file attached to a card. */
export interface KanbanCardFile {
  id: string;
  name: string;
  type: string;
  bytes: number;
  addedBy: string | null;
  addedAt: number;
}

export interface KanbanCardDetail extends KanbanCardView {
  /**
   * What the agent the card is given to does with it now, its steps and the pull request it led to, where the host
   * can tell (the installed Catervas; card kcard_4c5aa5ade1). Left out for a card given to a person or to nobody,
   * and for a person who may not read that agent's conversations. The cloud answers it too (card kcard_0ca36d0a96).
   */
  work?: CardWork;
  comments: KanbanComment[];
  /** The card it sits inside, for a sub-card. */
  parent: { id: string; title: string } | null;
  /** Its level: 1 for a card of the board, 2 for its sub-card, 3 for a sub-card of that (KANBAN_LIMITS.levels at most). */
  level: number;
  /** Its sub-cards, in order. */
  subCardList: KanbanCardView[];
  /** The areas it changes, such as folders, for a task of an epic: two tasks that share one never run at the same time. */
  areas: string[];
  /** What the agent that finished it wrote for the tasks after it; null until then. */
  handover: { note: string; by: string | null; at: number } | null;
  /** What changed on it, oldest first. */
  history: KanbanHistoryLine[];
  files: KanbanCardFile[];
}

export interface KanbanBoard {
  groupId: string;
  /** How this workspace's board hands out work, as the person chose. */
  rules: KanbanRules;
  columns: KanbanColumnView[];
  /**
   * Every card, in column order and then from the top of each column. On a board read a page at a time
   * (Kanban.boardPage), only the cards of each column's page, with their sub-cards.
   */
  cards: KanbanCardView[];
  /**
   * The people of the workspace, whom a card can be given to. Left out of a board read a page at a time
   * (Kanban.boardPage): the dashboard has the workspace's list of members, and at 1,000 people the list made every
   * read of the board, and every change sent to open dashboards, long (scaling study, step 2).
   */
  people?: KanbanPerson[];
  /**
   * On a board read a page at a time: how many cards a page holds, and for each column by its id, where its page
   * starts from the newest card and how many of its cards match the search and the "whose cards" choice.
   */
  pages?: { size: number; columns: Record<string, { offset: number; matching: number }> };
  /**
   * On a board read a page at a time: every card given to the Owners or a person that is not finished or answered,
   * newest first, whichever page it is on, so that Waiting on you finds them all.
   */
  waiting?: KanbanCardView[];
}

/** How many cards of a column the dashboard shows at a time, from the newest. */
export const KANBAN_PAGE_SIZE = 20;

/** Which page of each column to read, and how the board's search and its "whose cards" choice narrow the cards. */
export interface KanbanPageQuery {
  /** Where each column's page starts, counted from its newest card, by the column's id; 0 when left out. */
  offsets?: Record<string, number>;
  /** The words of the board's search. */
  search?: string;
  /**
   * Whose cards to show: how cards keep the holders wanted ("owner", "person:<id>", an agent's id), or "agents"
   * for the cards given to any agent. Left out, everyone's.
   */
  heldBy?: string[] | "agents";
}

/**
 * The page query of the dashboard's address for a board, as the routes of the installed product and the cloud
 * both read it: `offsets` as "column:offset" pairs joined by commas, `search` as words, and `held` as "agents" or
 * the holders wanted joined by commas. Anything else is left out.
 */
export function kanbanPageQuery(query: unknown): KanbanPageQuery {
  const raw = (query ?? {}) as Record<string, unknown>;
  const words = (value: unknown) => (typeof value === "string" ? value.slice(0, 2_000) : "");
  const offsets: Record<string, number> = {};
  for (const pair of words(raw.offsets).split(",").slice(0, 40)) {
    const at = pair.lastIndexOf(":");
    const offset = Number(pair.slice(at + 1));
    if (at > 0 && Number.isInteger(offset) && offset >= 0) offsets[pair.slice(0, at)] = offset;
  }
  const held = words(raw.held).trim();
  return {
    offsets,
    search: words(raw.search).slice(0, 200),
    ...(held !== "" && { heldBy: held === "agents" ? ("agents" as const) : held.split(",").filter(Boolean).slice(0, 20) }),
  };
}

/** Where a moved card goes in its column: a place from the top, or just before or after another card of the column. */
export type KanbanPlace = number | { before: string } | { after: string };

/** What a new card may say. Only the title is needed. */
export interface NewKanbanCard {
  title: string;
  /** The column it goes in; the first column when left out. */
  columnId?: string;
  description?: string;
  /** "owner", an agent's id, or null for nobody. */
  assignee?: string | null;
  dueDate?: string | null;
  labels?: string[];
  /** Its place from the top of the column, or among its parent's sub-cards; the bottom when left out. */
  index?: number;
  /** The card it sits inside, which makes it a sub-card; left out, a card of the board. */
  parentId?: string | null;
  startDate?: string | null;
  priority?: KanbanPriority | null;
  /** The cards it waits for, by id. */
  waitsFor?: string[];
}

/** A change to a card's own fields. Fields left out stay as they are. */
export interface KanbanCardChange {
  title?: string;
  description?: string;
  assignee?: string | null;
  dueDate?: string | null;
  labels?: string[];
  startDate?: string | null;
  priority?: KanbanPriority | null;
  /** The card to put it inside, or null to make a sub-card a card of the board. */
  parentId?: string | null;
  /** The cards it waits for, by id; the list replaces the old one, and an empty list waits for none. */
  waitsFor?: string[];
}

/** The limits of one board, so that a runaway agent cannot fill the database. */
export const KANBAN_LIMITS = {
  columns: 20,
  /** Every card of the board, sub-cards included. */
  cards: 10_000,
  /** How deep cards go: a card of the board, its sub-cards and their sub-cards (owner, 9 December 2026, for epics). */
  levels: 3,
  /** How many cards one card can wait for. */
  waits: 50,
  /** How many cards one epic can be made with, its parts and tasks included. */
  epicCards: 100,
  /** How many tasks of an epic its agent works on at the same time (owner, 9 December 2026). */
  epicAtOnce: 2,
  /** A hand-over note, in characters. */
  handover: 4000,
  columnName: 60,
  title: 200,
  description: 20_000,
  labels: 10,
  label: 32,
  /** A comment the person writes on a card. */
  comment: 10_000,
  /** The choices of a question, and each choice. */
  choices: 10,
  choice: 120,
  button: 60,
  /** The person's written answer to a question. */
  answer: 10_000,
  /**
   * A comment an agent writes: the result or the question, in a few lines.
   * A longer account goes into a page or a pull request it names.
   */
  agentComment: 600,
  /** The files attached to one card. */
  files: 50,
} as const;

/** The columns a new board starts with. */
export const KANBAN_FIRST_COLUMNS = ["To do", "Doing", "Done"] as const;

/** One member of a workspace, which a card can be given to. */
export interface KanbanMember {
  id: string;
  name: string;
  /** True for an agent that only runs jobs, which has no chat of its own and so never hears about a card in place of another. */
  jobsOnly?: boolean;
}

/**
 * The workspace as the board needs it: the rules the person chose for telling
 * its agent about cards, and a way to tell the agent about a card, through
 * Catervas's notices (notices.ts).
 */
export interface KanbanNotices {
  /** How the workspace's board tells its agent about work. */
  rulesIn(groupId: string): KanbanRules;
  /**
   * Hand an agent a notice about a card; `shown` is the short line kept with the notice. It goes to the
   * card's own conversation in that agent, or, with `continues`, to the conversation of that earlier card.
   * `by` is the agent that gave the card or wrote about it, if an agent did.
   */
  tellAboutCard(groupId: string, agentId: string, words: string, shown: string, about: { cardId: string; continues?: string | null; by?: string | null }): void;
  /**
   * An agent asked the person something on a card, or gave the person a card: what is said about it later goes to
   * the conversation it did so from, `conversation` when the call named one.
   */
  followCard?(agentId: string, cardId: string, conversation: string | null): void;
}

/**
 * Something Catervas itself does when the person answers a card's question, such as adding the decision to the
 * workspace's Decisions page. It returns true when it takes the answer over: then it tells
 * the agent the outcome itself, and the board does not tell it that the question was answered.
 */
export interface KanbanAnswerAction {
  answered(groupId: string, card: KanbanCardDetail, answer: { choices: string[]; text: string; person: string | null; writer: string | null }): boolean;
}

/** A card that landed in a column: made there or moved there, and who did it (an agent's id, or null for a person). */
export interface CardLanding {
  groupId: string;
  cardId: string;
  title: string;
  columnId: string;
  columnName: string;
  /** For a sub-card, the card it sits inside. Sub-cards land in no column of the board, so they start no job. */
  parentId: string | null;
  by: string | null;
}

export class Kanban extends EventEmitter<{ changed: [groupId: string]; landed: [landing: CardLanding] }> {
  /** What runs on an answer, such as the Decisions page's record, each asked in turn. */
  private readonly actions: KanbanAnswerAction[] = [];

  constructor(
    private readonly store: Store,
    /** The agents of a workspace, which its cards can be given to. */
    private readonly members: (groupId: string) => KanbanMember[],
    /** What tells the workspace's agent about cards. Without it, nobody is told. */
    private readonly notices?: KanbanNotices,
    /** The people of a workspace, whom its cards can be given to too. Without it, none. */
    private readonly people: (groupId: string) => KanbanPerson[] = () => [],
  ) {
    super();
  }

  /** Have something act on the person's answers to cards' questions. */
  onAnswer(action: KanbanAnswerAction): void {
    this.actions.push(action);
  }

  /**
   * Write a note on a card in Catervas's own name, such as how a change the person allowed went. Nobody is told
   * about it: it is there for whoever reads the card.
   */
  note(groupId: string, cardId: string, text: string): void {
    const record = this.cardRecord(groupId, cardId);
    this.store.insertKanbanComment({ id: newId("kcmt"), cardId: record.id, author: null, authorName: "Catervas", body: text.slice(0, KANBAN_LIMITS.comment), authorPerson: null }, null);
    this.changed(groupId);
  }

  /** The whole board of a workspace. A board that was never opened gets its first columns now. */
  board(groupId: string): KanbanBoard {
    const columns = this.columns(groupId);
    const records = this.store.listKanbanCards(groupId);
    const comments = this.store.countKanbanComments(groupId);
    const files = this.store.countKanbanFiles(groupId);
    const names = this.memberNames(groupId);
    const asks = this.store.listKanbanAsks(groupId);
    const counts = subCardCounts(records, columns);
    const cards = this.withWaits(
      columns,
      inBoardOrder(records, columns).map((record) => this.withHearer(groupId, view(record, comments.get(record.id) ?? 0, names, asks.get(record.id), counts.get(record.id), files.get(record.id) ?? 0))),
    );
    return {
      groupId,
      rules: this.rules(groupId),
      columns: columns.map((column) => ({
        id: column.id,
        name: column.name,
        position: column.position,
        count: records.filter((card) => card.columnId === column.id && !card.parentId).length,
        updatedAt: column.updatedAt,
        updatedBy: column.updatedBy,
      })),
      cards,
      people: this.people(groupId),
    };
  }

  /**
   * The board as the dashboard shows it: for each column, one page of its cards of the board, newest first, with
   * their sub-cards, read from the database so that the rest are never loaded. Each column counts all its cards,
   * and `pages` says where each page starts and how many cards match. `waiting` holds the cards Waiting on you
   * shows, from every page.
   */
  boardPage(groupId: string, query: KanbanPageQuery = {}): KanbanBoard {
    const columns = this.columns(groupId);
    const names = this.memberNames(groupId);
    const match = matchOf(query, names);
    const all = this.store.countKanbanTopCards(groupId);
    const matching = match === NO_KANBAN_MATCH ? all : this.store.countKanbanTopCards(groupId, match);
    const finished = finishedColumn(columns)?.id ?? null;
    const pages: Record<string, { offset: number; matching: number }> = {};
    const top: KanbanCardRecord[] = [];
    for (const column of columns) {
      const count = matching.get(column.id) ?? 0;
      const wanted = Math.max(0, Math.floor(query.offsets?.[column.id] ?? 0));
      // A page starts at a multiple of the page's size, and a page past the end shows the last one.
      const last = count === 0 ? 0 : Math.floor((count - 1) / KANBAN_PAGE_SIZE) * KANBAN_PAGE_SIZE;
      const offset = Math.min(Math.floor(wanted / KANBAN_PAGE_SIZE) * KANBAN_PAGE_SIZE, last);
      pages[column.id] = { offset, matching: count };
      if (count > 0) top.push(...this.store.listKanbanColumnPage(column.id, offset, KANBAN_PAGE_SIZE, match));
    }
    // Each card of a page comes with the cards under it, at every level.
    const subs: KanbanCardRecord[] = [];
    for (let level = top.filter((card) => !card.parentId).map((card) => card.id); level.length > 0 && subs.length < KANBAN_LIMITS.cards; ) {
      const found = this.store.listKanbanSubCardsOf(level);
      subs.push(...found);
      level = found.map((card) => card.id);
    }
    const waiting = this.store.listKanbanCardsForPeople(groupId, finished);
    const ids = [...new Set([...top, ...subs, ...waiting].map((card) => card.id))];
    const facts = this.store.kanbanCardFacts(ids, finished);
    const toView = (record: KanbanCardRecord) =>
      this.withHearer(groupId, view(record, facts.comments.get(record.id) ?? 0, names, facts.asks.get(record.id), facts.subCards.get(record.id), facts.files.get(record.id) ?? 0));
    return {
      groupId,
      rules: this.rules(groupId),
      columns: columns.map((column) => ({
        id: column.id,
        name: column.name,
        position: column.position,
        count: all.get(column.id) ?? 0,
        updatedAt: column.updatedAt,
        updatedBy: column.updatedBy,
      })),
      cards: this.withWaits(columns, inBoardOrder([...top, ...subs], columns).map(toView)),
      pages: { size: KANBAN_PAGE_SIZE, columns: pages },
      waiting: this.withWaits(columns, waiting.map(toView)),
    };
  }

  /** One card with its comments, oldest first, its sub-cards, its history and its files. */
  card(groupId: string, cardId: string): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const names = this.memberNames(groupId);
    const comments = this.store.listKanbanComments(record.id);
    const columns = this.store.listKanbanColumns(groupId);
    const files = this.store.listKanbanFiles(record.id);
    // Only this card, its parent and its sub-cards are read, never the rest of the board.
    const parent = record.parentId ? this.store.getKanbanCard(record.parentId) : undefined;
    const subs = this.store.listKanbanSubCardsOf([record.id]);
    const facts = this.store.kanbanCardFacts([record.id, ...subs.map((sub) => sub.id)], finishedColumn(columns)?.id ?? null);
    const [own, ...subViews] = this.withWaits(columns, [
      this.withHearer(groupId, view(record, comments.length, names, facts.asks.get(record.id), facts.subCards.get(record.id), files.length)),
      ...subs.map((sub) => this.withHearer(groupId, view(sub, facts.comments.get(sub.id) ?? 0, names, facts.asks.get(sub.id), facts.subCards.get(sub.id), facts.files.get(sub.id) ?? 0))),
    ]);
    return {
      ...own!,
      comments: comments.map(commentView),
      parent: parent ? { id: parent.id, title: parent.title } : null,
      level: this.store.kanbanCardLevel(record.id),
      areas: this.store.listKanbanAreas([record.id]).get(record.id) ?? [],
      handover: this.store.listKanbanHandovers([record.id]).get(record.id) ?? null,
      subCardList: subViews,
      history: this.store.listKanbanHistory(record.id).map((line) => historyView(line, names)),
      files: files.map(fileView),
    };
  }

  /* ---------- Epics ---------- */

  /** The epic a card belongs to: the card itself or the card of the board above it, when that is an epic. */
  epicOf(groupId: string, cardId: string): KanbanEpicRecord | null {
    let at = this.cardRecord(groupId, cardId);
    for (let steps = 0; at.parentId && steps < 8; steps++) at = this.store.getKanbanCard(at.parentId) ?? at;
    return this.store.listKanbanEpics([at.id]).get(at.id) ?? null;
  }

  /**
   * Inside an epic, a card that holds cards is done when all of them are: when a sub-card lands in the finished
   * column and every card beside it is there too, its card follows, and so on up to the epic, which is then done.
   */
  private finishPartsOf(groupId: string, parentId: string, columnId: string): void {
    const finished = finishedColumn(this.columns(groupId));
    if (!finished || columnId !== finished.id) return;
    const parent = this.store.getKanbanCard(parentId);
    if (!parent || parent.columnId === finished.id || !this.epicOf(groupId, parent.id)) return;
    const subs = this.store.listKanbanSubCardsOf([parent.id]);
    if (subs.length === 0 || subs.some((sub) => sub.columnId !== finished.id)) return;
    this.moveCard(groupId, parent.id, finished.id, null, "Catervas");
    if (!parent.parentId) {
      const epic = this.store.listKanbanEpics([parent.id]).get(parent.id);
      if (epic && epic.state !== "done") {
        this.store.setKanbanEpicState(parent.id, "done");
        this.store.addKanbanHistory(parent.id, "finished the epic: every card inside it is done", "Catervas", null);
        this.changed(groupId);
      }
    }
  }

  /**
   * Make an epic in one go: the epic, its parts and their tasks, the cards each waits for, and a last part "Check the
   * whole product" that waits for every other part. Every rule is checked first, and nothing is saved when one fails.
   * The epic starts as a draft: no card is given to anyone until the person starts it.
   */
  createEpic(groupId: string, input: NewEpic, by: string | null, person: string | null = null): { epic: KanbanCardDetail; keys: Record<string, string> } {
    const cards = input.cards.map((card) => ({ ...card, key: (card.key ?? "").trim(), parent: card.parent?.trim() || undefined }));
    const plan = checkEpicPlan(cards);
    const requirements = input.requirements && input.requirements.length > 0 ? input.requirements : null;
    const holders = new Set(plan.filter((card) => card.parent).map((card) => card.parent!));
    const clean = (list: string[] | undefined) => (list ?? []).map((each) => each.trim()).filter(Boolean);
    if (requirements) {
      checkPlanCoverage(
        requirements,
        plan.map((card) => ({ key: card.key, task: !holders.has(card.key), final: !card.parent && card.title === EPIC_FINAL_CHECK, covers: clean(card.covers), refusals: clean(card.failsWhen) })),
      );
    } else if (plan.some((card) => clean(card.covers).length > 0)) {
      throw new CatervasError(400, 'A card names "covers", but the epic lists no "requirements". List the spec\'s requirements, or leave "covers" out.');
    }
    if (this.store.countKanbanCards(groupId) + plan.length + 1 > KANBAN_LIMITS.cards) {
      throw new CatervasError(400, `This board has no room for ${plan.length + 1} more cards: a board holds at most ${KANBAN_LIMITS.cards.toLocaleString("en-US")}.`);
    }
    const ids: Record<string, string> = {};
    const epic = this.store.inTransaction(() => {
      const made = this.addCard(
        groupId,
        { title: input.title, description: input.description?.trim() ?? "" },
        by,
        null,
        person,
      );
      this.store.insertKanbanEpic(made.id, input.specPage?.id ?? null, input.specPage?.name ?? null);
      for (const card of plan) {
        // What a task must refuse shows among its checks too, so that whoever reads the card tests it.
        const checks = [...clean(card.doneWhen), ...clean(card.failsWhen).map((each) => `Refuses: ${each}`)];
        const text = [card.description?.trim() ?? "", checks.length > 0 ? `## Done when\n\n${checks.map((check) => `- [ ] ${check}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
        ids[card.key] = this.addCard(groupId, { title: card.title, description: text, parentId: card.parent ? ids[card.parent]! : made.id }, by, null, person).id;
      }
      for (const card of plan) {
        if (card.waitsFor && card.waitsFor.length > 0) guarded(() => this.store.setKanbanWaits(ids[card.key]!, card.waitsFor!.map((key) => ids[key]!)));
        const areas = (card.areas ?? []).map(cleanArea).filter(Boolean).slice(0, 20);
        if (areas.length > 0) this.store.setKanbanAreas(ids[card.key]!, areas);
      }
      if (requirements) {
        this.store.saveFactoryPlan(groupId, made.id, {
          version: 1,
          requirements: requirements.map((each) => ({ id: each.id.trim(), text: each.text.trim() })),
          covers: Object.fromEntries(plan.filter((card) => clean(card.covers).length > 0).map((card) => [ids[card.key]!, clean(card.covers)])),
          refusals: Object.fromEntries(plan.filter((card) => clean(card.failsWhen).length > 0).map((card) => [ids[card.key]!, clean(card.failsWhen)])),
        });
      }
      this.store.addKanbanHistory(made.id, `made it an epic of ${plan.length} cards`, by, by === null ? person : null);
      return made;
    });
    this.changed(groupId);
    return { epic: this.card(groupId, epic.id), keys: ids };
  }

  /**
   * Start an epic, or start it again after a pause: the person chose the one agent that does all its work. Each
   * ready task is then given to that agent in the person's name, which opens a conversation for it, at most
   * KANBAN_LIMITS.epicAtOnce at the same time. Only a person starts an epic.
   */
  startEpic(groupId: string, cardId: string, agentId: string, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const epic = this.store.listKanbanEpics([record.id]).get(record.id);
    if (!epic) throw new CatervasError(400, `"${record.title}" is not an epic.`);
    if (epic.state === "done") throw new CatervasError(400, `"${record.title}" is finished, so there is nothing to start.`);
    if (epic.state === "running") throw new CatervasError(400, `"${record.title}" is running already.`);
    const agent = this.members(groupId).find((member) => member.id === agentId);
    if (!agent) throw new CatervasError(404, "There is no such agent in this workspace.");
    if (agent.jobsOnly) throw new CatervasError(400, `${agent.name} only runs jobs, so it cannot work on an epic. Choose an agent you talk to.`);
    const refused = this.runHooks?.mayStart(groupId, record.id);
    if (refused) throw new CatervasError(409, refused);
    this.store.setKanbanEpicState(record.id, "running", agent.id);
    this.store.addKanbanHistory(record.id, `started the epic, with ${agent.name} doing its work`, null, person);
    this.runHooks?.started(groupId, record.id);
    this.changed(groupId);
    this.fillEpic(groupId, record.id, person);
    return this.card(groupId, record.id);
  }

  /** Pause an epic: the tasks that run finish, and no new task starts until the person starts it again. */
  pauseEpic(groupId: string, cardId: string, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const epic = this.store.listKanbanEpics([record.id]).get(record.id);
    if (!epic || epic.state !== "running") throw new CatervasError(400, `"${record.title}" is not running, so it cannot be paused.`);
    this.store.setKanbanEpicState(record.id, "paused");
    this.store.addKanbanHistory(record.id, "paused the epic", null, person);
    this.runHooks?.paused(groupId, record.id);
    this.changed(groupId);
    return this.card(groupId, record.id);
  }

  /** Write a task's hand-over note and move it to the finished column, in one step. */
  finishTask(groupId: string, cardId: string, note: string, by: string | null, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const clean = note.trim();
    if (clean.length === 0) throw new CatervasError(400, "Write the hand-over note: what you built, where it is, how to use it, and the small choices you made.");
    if (clean.length > KANBAN_LIMITS.handover) throw new CatervasError(400, `A hand-over note can be at most ${KANBAN_LIMITS.handover} characters. Put longer detail in a page or a pull request, and name it.`);
    // A task of a software factory run finishes only with its proof (card kcard_12eec4c01d).
    let top = this.store.getKanbanCard(record.id);
    for (let steps = 0; top?.parentId && steps < 8; steps++) top = this.store.getKanbanCard(top.parentId);
    const unproven = top && top.id !== record.id ? this.runHooks?.mayFinish(groupId, top.id, record.id) : null;
    if (unproven) throw new CatervasError(409, unproven);
    const finished = finishedColumn(this.columns(groupId));
    if (!finished) throw new CatervasError(400, "This board has no finished column, such as Done.");
    this.guardFinish(groupId, record.id, finished.id, by);
    this.store.setKanbanHandover(record.id, clean, by);
    this.store.addKanbanHistory(record.id, "wrote the hand-over note", by, by === null ? person : null);
    return this.moveCard(groupId, record.id, finished.id, null, by, person);
  }

  /** The epic a card belongs to, by the id of its card of the board, when that epic runs. */
  private fillEpicOf(groupId: string, cardId: string): void {
    let at = this.store.getKanbanCard(cardId);
    for (let steps = 0; at?.parentId && steps < 8; steps++) at = this.store.getKanbanCard(at.parentId);
    const epic = at ? this.store.listKanbanEpics([at.id]).get(at.id) : undefined;
    if (!at || !epic) return;
    // The run follows the board also when the epic is paused or done, such as for its last task.
    this.runHooks?.reconcile(groupId, at.id);
    if (epic.state === "running") this.fillEpic(groupId, at.id, null);
  }

  /** Set while an epic hands out tasks, so that giving a task does not start another round inside it. */
  private filling = new Set<string>();

  private runHooks: EpicRunHooks | null = null;

  /** Let the software factory keep each epic's run in line with its board. */
  setRunHooks(hooks: EpicRunHooks): void {
    this.runHooks = hooks;
  }

  /**
   * Have something refuse an agent's move of a card to the finished column, such as the fixed steps around Cato's work
   * (context/fixed-steps.ts), which refuse while an acceptance check is open or failed. The guard gets the agent's
   * name and gives the refusal, or null. Moves by a person and by Catervas itself are never asked about.
   */
  setFinishGuard(guard: (groupId: string, cardId: string, by: string) => string | null): void {
    this.finishGuard = guard;
  }

  private finishGuard: ((groupId: string, cardId: string, by: string) => string | null) | null = null;

  /** Throw the finish guard's refusal for an agent's move of a card to the finished column. */
  private guardFinish(groupId: string, cardId: string, columnId: string, by: string | null): void {
    if (by === null || by === "Catervas" || !this.finishGuard) return;
    const record = this.cardRecord(groupId, cardId);
    if (record.columnId === columnId || finishedColumn(this.columns(groupId))?.id !== columnId) return;
    const refusal = this.finishGuard(groupId, record.id, by);
    if (refusal) throw new CatervasError(409, refusal);
  }

  /**
   * Take up every running epic of a workspace again, such as after Catervas restarted: each epic's run is brought in
   * line with its board, and its ready tasks are given out. A task already given out is not given again.
   */
  resumeEpics(groupId: string): void {
    for (const card of this.board(groupId).cards) {
      if (card.parentId) continue;
      const epic = this.store.listKanbanEpics([card.id]).get(card.id);
      if (!epic) continue;
      this.runHooks?.reconcile(groupId, card.id);
      if (epic.state === "running") this.fillEpic(groupId, card.id, null);
    }
  }

  /**
   * Give the ready tasks of a running epic to its agent, up to KANBAN_LIMITS.epicAtOnce running at the same time. A
   * task runs while it is given to the agent and not done. A ready task waits while a running task shares an area
   * with it.
   */
  private fillEpic(groupId: string, epicId: string, person: string | null): void {
    if (this.filling.has(epicId)) return;
    const epic = this.store.listKanbanEpics([epicId]).get(epicId);
    if (!epic || epic.state !== "running" || !epic.agentId) return;
    // A factory epic gives out a task only while its approved run executes and its budget lasts.
    if (this.runHooks?.mayDispatch(groupId, epicId)) return;
    this.filling.add(epicId);
    try {
      const read = this.readEpic(groupId, epicId);
      const leaves: KanbanEpicNode[] = [];
      const walk = (each: KanbanEpicNode) => (each.children.length === 0 ? leaves.push(each) : each.children.forEach(walk));
      read.tree.forEach(walk);
      const running = leaves.filter((leaf) => !leaf.done && leaf.card.assignee?.kind === "agent" && leaf.card.assignee.id === epic.agentId).map((leaf) => leaf.card.id);
      let room = KANBAN_LIMITS.epicAtOnce - running.length;
      if (room <= 0) return;
      const areas = this.store.listKanbanAreas([...running, ...read.readyNow.map((card) => card.id)]);
      const held = running.flatMap((id) => areas.get(id) ?? []);
      for (const task of read.readyNow) {
        if (room <= 0) break;
        const mine = areas.get(task.id) ?? [];
        if (mine.some((area) => held.some((other) => areasOverlap(area, other)))) continue;
        this.changeCard(groupId, task.id, { assignee: epic.agentId }, null, undefined, null, person);
        held.push(...mine);
        room--;
      }
    } finally {
      this.filling.delete(epicId);
    }
  }

  /**
   * What the agent reads first when it is given a task of an epic: the spec page, the epic's branch, the areas it may
   * change, the hand-over notes of the cards it waited for, and how to finish. Empty for a card outside an epic.
   */
  /** The branch of the epic a card is a task of (epicBranch), or null for a card outside an epic. */
  epicBranchOf(groupId: string, cardId: string): string | null {
    let top = this.store.getKanbanCard(cardId);
    if (!top || top.groupId !== groupId || !top.parentId) return null;
    for (let steps = 0; top?.parentId && steps < 8; steps++) top = this.store.getKanbanCard(top.parentId);
    return top && this.store.listKanbanEpics([top.id]).has(top.id) ? epicBranch(top.title, top.id) : null;
  }

  epicTaskWords(groupId: string, card: KanbanCardDetail): string[] {
    if (!card.parentId) return [];
    let top = this.store.getKanbanCard(card.id);
    for (let steps = 0; top?.parentId && steps < 8; steps++) top = this.store.getKanbanCard(top.parentId);
    const epic = top ? this.store.listKanbanEpics([top.id]).get(top.id) : undefined;
    if (!top || !epic) return [];
    // The cards it waited for: its own waits and its part's, each part counted as its tasks.
    const waited = new Set<string>();
    const chain: string[] = [card.id];
    for (let at = this.store.getKanbanCard(card.id); at?.parentId && at.parentId !== top.id; at = this.store.getKanbanCard(at.parentId)) chain.push(at.parentId);
    for (const [, list] of this.store.listKanbanWaits(chain)) {
      for (const wait of list) {
        const under = this.store.kanbanCardsUnder(wait.id);
        const tasks = under.filter((id) => this.store.listKanbanSubCardsOf([id]).length === 0);
        for (const id of tasks.length > 0 ? tasks : [wait.id]) waited.add(id);
      }
    }
    const notes = this.store.listKanbanHandovers([...waited]);
    const noteLines = [...waited].flatMap((id) => {
      const note = notes.get(id);
      const title = this.store.getKanbanCard(id)?.title ?? id;
      return note ? ["", `Hand-over note of "${title}" (card ${id}):`, note.note] : [];
    });
    // A task of a software factory run (card kcard_4f38e34dcf): the run's tools, its evidence and its retry rule.
    const run = this.store.factoryPlan(groupId, top.id) ? this.store.factoryRuns(groupId, top.id).find((each) => !["delivered", "failed", "cancelled"].includes(each.state)) : undefined;
    const runLines = run
      ? [
          "",
          `This task is step ${card.id} of the software factory run ${run.id}, from the approved spec. First call get_run_context with run "${run.id}": it gives the approved scope, the tests and what you may do. Work only inside that scope.`,
          `Record each check you ran with record_evidence (run "${run.id}", step "${card.id}"), for each requirement this task covers, and for each case it must refuse. Record a failed result only when this attempt cannot pass after your repairs: Catervas then starts a fresh attempt in a new conversation, up to the approval's limit. Then end this conversation.`,
          "Never give this card to the person and never ask for routine help, a review or a go-ahead. Only what a person alone can give, such as a missing key or permission, goes to report_blocker.",
        ]
      : [];
    return [
      "",
      `This card is a task of the epic "${top.title}" (card ${top.id}). You do the epic's work, and other tasks of it may run at the same time in other conversations.`,
      epic.specName ? `Read its spec first, the page "${epic.specName}", with read_page. Ask the person only about choices the spec's Decisions leave open; make small choices yourself and write them in your hand-over note.` : "",
      `If the work is code, it goes on the epic's branch, ${epicBranch(top.title, top.id)}. Make that branch from the repository's main branch if it does not exist yet. Work in a git worktree of your own, never in a folder another task may use at the same time: make it from the epic's branch with the branch ${cardBranch(card.id)}, open a pull request into the epic's branch with open_pull_request, which runs the verify command first, and merge it when its checks pass, before you finish the task.`,
      card.areas.length > 0 ? `Change only these areas, so that you do not get in the way of the other tasks: ${card.areas.join(", ")}.` : "",
      ...noteLines,
      ...runLines,
      "",
      "When the task is done and its \"Done when\" checks pass, call finish_task with a hand-over note for the tasks after it: what you built, where it is, how to use it, what they must call and must not change, and the small choices you made.",
      run
        ? ""
        : "If you cannot finish it, for example because a check needs the work of a task that is not done yet, do not leave the card in Doing, where it keeps a place the epic needs: write why with comment_on_board_card, then give the card to the person with change_board_card.",
    ].filter((line, index, all) => line !== "" || all[index - 1] !== "");
  }

  /** An epic's tree of cards, how many of its tasks are done, and the tasks that can start now. */
  readEpic(groupId: string, cardId: string): KanbanEpicTree {
    const top = this.cardRecord(groupId, cardId);
    const epic = this.store.listKanbanEpics([top.id]).get(top.id);
    if (!epic) throw new CatervasError(400, `"${top.title}" is not an epic. Make one with create_epic.`);
    const board = this.board(groupId);
    const byId = new Map(board.cards.map((card) => [card.id, card]));
    const finished = finishedColumn(this.columns(groupId))?.id ?? null;
    const done = (card: KanbanCardView) => card.columnId === finished;
    const childrenOf = (id: string) => board.cards.filter((card) => card.parentId === id);
    const waitsDone = (card: KanbanCardView) => card.waitsFor.every((wait) => wait.done);
    const node = (card: KanbanCardView, aboveReady: boolean): KanbanEpicNode => {
      const ready = aboveReady && waitsDone(card);
      return { card, done: done(card), ready, children: childrenOf(card.id).map((child) => node(child, ready)) };
    };
    const tree = childrenOf(top.id).map((card) => node(card, true));
    const leaves: KanbanEpicNode[] = [];
    const walk = (each: KanbanEpicNode) => (each.children.length === 0 ? leaves.push(each) : each.children.forEach(walk));
    tree.forEach(walk);
    return {
      card: byId.get(top.id)!,
      tasks: { total: leaves.length, done: leaves.filter((leaf) => leaf.done).length },
      tree,
      readyNow: leaves.filter((leaf) => !leaf.done && leaf.ready && leaf.card.assignee === null).map((leaf) => leaf.card),
    };
  }

  /* ---------- Columns ---------- */

  /**
   * Give a board that was never opened these columns in place of the first ones, as a ready-made space does
   * (ready-made-spaces.ts). A board that already has columns keeps them.
   */
  startColumns(groupId: string, names: readonly string[]): void {
    if (this.store.listKanbanColumns(groupId).length > 0) return;
    this.store.insertKanbanColumns(
      groupId,
      names.map((name) => ({ id: newId("kcol"), name: columnName(name) })),
      null,
      DEFAULT_OWNER,
    );
    this.changed(groupId);
  }

  addColumn(groupId: string, name: string, by: string | null): KanbanBoard {
    const columns = this.columns(groupId);
    if (columns.length >= KANBAN_LIMITS.columns) {
      throw new CatervasError(400, `A board can have at most ${KANBAN_LIMITS.columns} columns.`);
    }
    const clean = columnName(name);
    if (columns.some((column) => column.name.toLowerCase() === clean.toLowerCase())) {
      throw new CatervasError(409, `This board already has a column called "${clean}".`);
    }
    this.store.insertKanbanColumns(groupId, [{ id: newId("kcol"), name: clean }], by, DEFAULT_OWNER);
    this.changed(groupId);
    return this.boardPage(groupId);
  }

  renameColumn(groupId: string, columnId: string, name: string, by: string | null): KanbanBoard {
    const column = this.column(groupId, columnId);
    const clean = columnName(name);
    if (this.columns(groupId).some((other) => other.id !== column.id && other.name.toLowerCase() === clean.toLowerCase())) {
      throw new CatervasError(409, `This board already has a column called "${clean}".`);
    }
    this.store.renameKanbanColumn(column.id, clean, by);
    this.changed(groupId);
    return this.boardPage(groupId);
  }

  /** Move a column to a place from the left. */
  moveColumn(groupId: string, columnId: string, index: number, by: string | null): KanbanBoard {
    const column = this.column(groupId, columnId);
    const order = this.columns(groupId).map((each) => each.id).filter((id) => id !== column.id);
    order.splice(clampIndex(index, order.length), 0, column.id);
    this.store.orderKanbanColumns(groupId, order, by);
    this.changed(groupId);
    return this.boardPage(groupId);
  }

  /**
   * Delete a column. Its cards move to the bottom of the column on its left,
   * or of the next one when it was the first, so that no card is lost. The
   * last column cannot be deleted.
   */
  removeColumn(groupId: string, columnId: string, by: string | null): KanbanBoard {
    const column = this.column(groupId, columnId);
    const columns = this.columns(groupId);
    if (columns.length === 1) throw new CatervasError(400, "A board needs at least one column, so its last column cannot be deleted.");
    const index = columns.findIndex((each) => each.id === column.id);
    const moveTo = columns[index > 0 ? index - 1 : 1]!;
    this.store.deleteKanbanColumn(column.id, moveTo.id, by);
    this.changed(groupId);
    return this.boardPage(groupId);
  }

  /* ---------- Cards ---------- */

  /** Make a card. `person` is the person who made it, when a person did and `by` is null. */
  addCard(groupId: string, input: NewKanbanCard, by: string | null, continues: string | null = null, person: string | null = null): KanbanCardDetail {
    const columns = this.columns(groupId);
    if (this.store.countKanbanCards(groupId) >= KANBAN_LIMITS.cards) {
      throw new CatervasError(400, `A board can hold at most ${KANBAN_LIMITS.cards.toLocaleString("en-US")} cards, sub-cards included. Delete finished ones to make room.`);
    }
    const parent = input.parentId ? this.parentFor(groupId, input.parentId, null) : null;
    const waits = input.waitsFor && input.waitsFor.length > 0 ? this.waitsFor(groupId, input.waitsFor, null) : [];
    // A new card can wait for neither its parent nor a card above it.
    for (let at = parent; at; at = at.parentId ? (this.store.getKanbanCard(at.parentId) ?? null) : null) {
      if (waits.some((wait) => wait.id === at!.id)) throw new CatervasError(400, `A card cannot wait for "${at.title}", the card it sits inside: "${at.title}" is done only when the cards inside it are.`);
    }
    const columnId = input.columnId === undefined ? columns[0]!.id : this.column(groupId, input.columnId).id;
    const given = this.assignee(groupId, input.assignee ?? null);
    this.mayHandOut(groupId, given, by);
    if (continues !== null) this.cardRecord(groupId, continues);
    const id = newId("kcard");
    this.store.insertKanbanCard(
      {
        id,
        groupId,
        columnId,
        title: title(input.title),
        description: description(input.description ?? ""),
        assignee: given,
        dueDate: dueDate(input.dueDate ?? null),
        labels: labels(input.labels ?? []),
        createdBy: by,
        parentId: parent?.id ?? null,
        startDate: dueDate(input.startDate ?? null, "start"),
        priority: priority(input.priority ?? null),
      },
      input.index === undefined ? null : Math.max(0, Math.floor(input.index)),
      DEFAULT_OWNER,
    );
    this.store.noteKanbanPerson(id, by === null ? person : null, true);
    if (parent) this.store.addKanbanHistory(parent.id, `added the sub-card "${title(input.title)}"`, by, by === null ? person : null);
    if (waits.length > 0) {
      guarded(() => this.store.setKanbanWaits(id, waits.map((wait) => wait.id)));
      this.store.addKanbanHistory(id, `made it wait for ${waits.map((wait) => `"${wait.title}"`).join(", ")}`, by, by === null ? person : null);
    }
    this.changed(groupId);
    const made = this.card(groupId, id);
    this.tellAboutGiving(groupId, made, null, by, true, continues, person);
    // Jobs that wake each time a card lands in a column hear of it (card kcard_716c18fa97).
    if (!made.parentId) this.emit("landed", { groupId, cardId: id, title: made.title, columnId, columnName: this.store.getKanbanColumn(columnId)?.name ?? "", parentId: null, by });
    return made;
  }

  /**
   * Change a card's own fields. With `baseRevision`, the change is refused
   * when someone else changed the card since that revision was read.
   */
  changeCard(
    groupId: string,
    cardId: string,
    change: KanbanCardChange,
    by: string | null,
    baseRevision?: number,
    continues: string | null = null,
    person: string | null = null,
  ): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    if (baseRevision !== undefined && baseRevision !== record.revision) {
      throw new CatervasError(409, "Someone else changed this card a moment ago. Its latest version is shown; make your change again.");
    }
    const given = change.assignee === undefined ? record.assignee : this.assignee(groupId, change.assignee);
    if (given !== record.assignee) this.mayHandOut(groupId, given, by);
    if (continues !== null) this.cardRecord(groupId, continues);
    const parentBefore = record.parentId ?? null;
    const parent = change.parentId === undefined ? undefined : change.parentId === null || change.parentId === "" ? null : this.parentFor(groupId, change.parentId, record);
    const waitsBefore = this.store.listKanbanWaits([record.id]).get(record.id) ?? [];
    const waits = change.waitsFor === undefined ? undefined : this.waitsFor(groupId, change.waitsFor, record);
    const next = {
      title: change.title === undefined ? record.title : title(change.title),
      description: change.description === undefined ? record.description : description(change.description),
      assignee: given,
      dueDate: change.dueDate === undefined ? record.dueDate : dueDate(change.dueDate),
      labels: change.labels === undefined ? record.labels : labels(change.labels),
      startDate: change.startDate === undefined ? (record.startDate ?? null) : dueDate(change.startDate, "start"),
      priority: change.priority === undefined ? (record.priority ?? null) : priority(change.priority),
    };
    const who = by === null ? person : null;
    guarded(() => {
      this.store.updateKanbanCard(record.id, next, by);
      if (parent !== undefined && (parent?.id ?? null) !== parentBefore) this.store.setKanbanParent(record.id, parent?.id ?? null, by);
      if (waits !== undefined) this.store.setKanbanWaits(record.id, waits.map((wait) => wait.id));
    });
    this.store.noteKanbanPerson(record.id, who);
    const names = this.memberNames(groupId);
    for (const line of changeLines(record, next, names)) this.store.addKanbanHistory(record.id, line, by, who);
    if (waits !== undefined) {
      const added = waits.filter((wait) => !waitsBefore.some((before) => before.id === wait.id));
      const dropped = waitsBefore.filter((before) => !waits.some((wait) => wait.id === before.id));
      if (added.length > 0) this.store.addKanbanHistory(record.id, `made it wait for ${added.map((wait) => `"${wait.title}"`).join(", ")}`, by, who);
      if (dropped.length > 0) this.store.addKanbanHistory(record.id, `made it no longer wait for ${dropped.map((wait) => `"${wait.title}"`).join(", ")}`, by, who);
    }
    if (parent !== undefined && (parent?.id ?? null) !== parentBefore) {
      const before = parentBefore ? this.store.getKanbanCard(parentBefore) : undefined;
      if (parent) {
        this.store.addKanbanHistory(record.id, `put it inside "${parent.title}"`, by, who);
        this.store.addKanbanHistory(parent.id, `added the sub-card "${next.title}"`, by, who);
      } else {
        this.store.addKanbanHistory(record.id, `took it out of "${before?.title ?? "its card"}", making it a card of the board`, by, who);
      }
      if (before) this.store.addKanbanHistory(before.id, `took out the sub-card "${next.title}"`, by, who);
    }
    this.changed(groupId);
    const changed = this.card(groupId, record.id);
    if (given !== record.assignee) this.tellAboutGiving(groupId, changed, record.assignee, by, false, continues, person);
    // A task of a running epic given back frees its place for the next one.
    if (given !== record.assignee && record.parentId) this.fillEpicOf(groupId, record.id);
    return changed;
  }

  /**
   * Move a card to a place in a column, which may be its own: a place from the top, or just before or after
   * another card of that column, as the dashboard says when it shows only a page of the column. Without a place it
   * goes to the bottom.
   */
  moveCard(groupId: string, cardId: string, columnId: string, place: KanbanPlace | null, by: string | null, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const column = this.column(groupId, columnId);
    this.guardFinish(groupId, record.id, column.id, by);
    // An agent finishes a task of an epic with a hand-over note, so that the tasks after it know what it built.
    if (by !== null && by !== "Catervas" && record.parentId && column.id !== record.columnId && column.id === finishedColumn(this.columns(groupId))?.id) {
      if (this.store.listKanbanSubCardsOf([record.id]).length === 0 && this.epicOf(groupId, record.id) && !this.store.listKanbanHandovers([record.id]).has(record.id)) {
        throw new CatervasError(400, `"${record.title}" is a task of an epic. Finish it with finish_task and a hand-over note: what you built, where it is, how to use it, and the small choices you made.`);
      }
    }
    const size = (this.store.countKanbanTopCards(groupId).get(column.id) ?? 0) - (record.columnId === column.id && !record.parentId ? 1 : 0);
    let index: number;
    if (place === null) index = size;
    else if (typeof place === "number") index = clampIndex(place, size);
    else {
      const anchorId = "before" in place ? place.before : place.after;
      const anchor = this.store.getKanbanCard(anchorId);
      if (!anchor || anchor.groupId !== groupId || anchor.columnId !== column.id || anchor.parentId || anchor.id === record.id) {
        throw new CatervasError(400, `The card "${anchorId}" is not another card of the column "${column.name}", so the card cannot be put beside it.`);
      }
      index = clampIndex(this.store.kanbanPlaceInColumn(anchor, record.id) + ("after" in place ? 1 : 0), size);
    }
    this.store.moveKanbanCard(record.id, column.id, index, by);
    this.store.noteKanbanPerson(record.id, by === null ? person : null);
    if (column.id !== record.columnId) {
      const from = this.store.getKanbanColumn(record.columnId)?.name ?? "another column";
      this.store.addKanbanHistory(record.id, `moved it from ${from} to ${column.name}`, by, by === null ? person : null);
      // Sub-cards, the tasks and parts of epics included, start no job: an epic moves many cards, and each run of a job
      // spends the person's model.
      if (!record.parentId) this.emit("landed", { groupId, cardId: record.id, title: record.title, columnId: column.id, columnName: column.name, parentId: null, by });
    }
    // An ordinary card the person marked done, moved back out of the finished column, waits on them again.
    const marked = this.store.getKanbanAsk(record.id);
    if (marked?.kind === "none" && column.id !== record.columnId && finishedColumn(this.columns(groupId))?.id !== column.id) this.store.deleteKanbanAsk(record.id);
    this.changed(groupId);
    if (column.id !== record.columnId && record.parentId) this.finishPartsOf(groupId, record.parentId, column.id);
    if (column.id !== record.columnId && record.parentId) this.fillEpicOf(groupId, record.id);
    return this.card(groupId, record.id);
  }

  /** Delete a card, with its sub-cards. The dashboard says first how many sub-cards go with it. */
  removeCard(groupId: string, cardId: string, by: string | null = null, person: string | null = null): KanbanBoard {
    const record = this.cardRecord(groupId, cardId);
    // The cards outside it that waited for it, or for a card under it, lose that wait, and their history says so.
    const going = new Set([record.id, ...this.store.kanbanCardsUnder(record.id)]);
    const lost = this.store.listKanbanWaiters([...going]).filter((wait) => !going.has(wait.cardId));
    const titles = new Map([...going].map((id) => [id, this.store.getKanbanCard(id)?.title ?? id]));
    this.store.deleteKanbanCard(record.id);
    if (record.parentId) this.store.addKanbanHistory(record.parentId, `deleted the sub-card "${record.title}"`, by, by === null ? person : null);
    for (const wait of lost) this.store.addKanbanHistory(wait.cardId, `deleted "${titles.get(wait.waitsFor)}", which it waited for`, by, by === null ? person : null);
    this.changed(groupId);
    return this.boardPage(groupId);
  }

  /* ---------- Files on cards ---------- */

  /** Attach a file the workspace already keeps to a card. */
  attachFile(groupId: string, cardId: string, fileId: string, by: string | null, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const file = this.store.getFile(fileId);
    if (!file || file.groupId !== groupId) throw new CatervasError(404, `There is no file with the id "${fileId}" in this workspace.`);
    if (this.store.listKanbanFiles(record.id).length >= KANBAN_LIMITS.files) throw new CatervasError(400, `A card can hold at most ${KANBAN_LIMITS.files} files.`);
    this.store.attachKanbanFile(record.id, file.id, by, by === null ? person : null);
    this.store.addKanbanHistory(record.id, `attached the file "${file.name}"`, by, by === null ? person : null);
    this.changed(groupId);
    return this.card(groupId, record.id);
  }

  /** Take a file off a card. The file stays in the workspace. */
  detachFile(groupId: string, cardId: string, fileId: string, by: string | null, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const name = this.store.listKanbanFiles(record.id).find((each) => each.fileId === fileId)?.name;
    if (!this.store.detachKanbanFile(record.id, fileId)) throw new CatervasError(404, "That file is not attached to this card.");
    this.store.addKanbanHistory(record.id, `took the file "${name ?? "a file"}" off it`, by, by === null ? person : null);
    this.changed(groupId);
    return this.card(groupId, record.id);
  }

  /** Add a comment to a card. `author` is the agent writing it, or null for a person: `person`, when known. */
  comment(groupId: string, cardId: string, body: string, author: KanbanMember | null, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const text = body.trim();
    if (text === "") throw new CatervasError(400, "A comment needs some words.");
    if (author === null && text.length > KANBAN_LIMITS.comment) {
      throw new CatervasError(400, `A comment can be at most ${KANBAN_LIMITS.comment.toLocaleString("en-US")} characters long.`);
    }
    if (author !== null && text.length > KANBAN_LIMITS.agentComment) {
      throw new CatervasError(
        400,
        `This comment is ${text.length.toLocaleString("en-US")} characters long, and an agent's comment can be at most ${KANBAN_LIMITS.agentComment}. Write the result or the question in a few lines, put the detail in a page of the workspace or a pull request, and name that page or pull request in the comment.`,
      );
    }
    const writer = author === null && person !== null ? this.namedPerson(groupId, person) : null;
    this.store.insertKanbanComment(
      {
        id: newId("kcmt"),
        cardId: record.id,
        author: author?.id ?? null,
        authorName: author?.name ?? writer ?? "Owner",
        body: text,
        authorPerson: author === null ? person : null,
      },
      author?.name ?? null,
    );
    this.changed(groupId);
    const card = this.card(groupId, record.id);
    this.tellAboutComment(groupId, card, text, author, writer);
    return card;
  }

  /**
   * An agent asks the person something: a card given to the person, with the question as its title, the details
   * as its description, and the kind of answer it wants. The person answers it on Waiting on you, and the answer
   * goes back to the conversation the agent asked from, `conversation` when the call named one.
   */
  ask(groupId: string, input: NewKanbanAsk, asker: KanbanMember, conversation: string | null = null): KanbanCardDetail {
    const kind = input.kind;
    if (!["text", "choice", "yes-no", "action"].includes(kind)) {
      throw new CatervasError(400, 'The kind of answer is "text", "choice", "yes-no" or "action".');
    }
    const choices = kind === "choice" ? choiceList(input.choices ?? []) : [];
    const button = kind === "action" ? (input.button ?? "").replace(/\s+/g, " ").trim() || "Done" : null;
    if (button !== null && button.length > KANBAN_LIMITS.button) throw new CatervasError(400, `The button's words can be at most ${KANBAN_LIMITS.button} characters long.`);
    const assignee = input.assignee ?? "owner";
    if (assignee !== "owner" && !assignee.startsWith("person:")) throw new CatervasError(400, "A question is asked of the person, or of one of the workspace's people by name.");
    // The card is made, and its question kept, before anyone is told, so that the person never sees a bare card.
    const made = this.store.countKanbanCards(groupId);
    if (made >= KANBAN_LIMITS.cards) throw new CatervasError(400, `A board can hold at most ${KANBAN_LIMITS.cards} cards. Delete finished ones to make room.`);
    const columns = this.columns(groupId);
    const columnId = input.columnId === undefined ? columns[0]!.id : this.column(groupId, input.columnId).id;
    const id = newId("kcard");
    this.store.insertKanbanCard(
      {
        id,
        groupId,
        columnId,
        title: title(input.question),
        description: description(input.details ?? ""),
        assignee: this.assignee(groupId, assignee),
        dueDate: dueDate(input.dueDate ?? null),
        labels: labels(input.labels ?? []),
        createdBy: asker.name,
      },
      null,
      DEFAULT_OWNER,
    );
    this.store.saveKanbanAsk({ cardId: id, kind, choices, multiple: kind === "choice" && input.multiple === true, button, asker: asker.id, askerName: asker.name, conversation });
    this.notices?.followCard?.(asker.id, id, conversation);
    this.changed(groupId);
    return this.card(groupId, id);
  }

  /**
   * The person answers a card's question on Waiting on you, or marks an ordinary card given to them done, with a
   * note if they wrote one. The answer is kept on the card and written on it as a comment, the card goes to the
   * board's finished column, and the agent that asked, or made the card, is told in the conversation it asked
   * from. A question takes one answer: a second, as from another Owner a moment later, is refused.
   */
  answer(groupId: string, cardId: string, input: KanbanAnswer, person: string | null = null): KanbanCardDetail {
    const record = this.cardRecord(groupId, cardId);
    const ask = this.store.getKanbanAsk(record.id) ?? null;
    if (ask?.answer) throw new CatervasError(409, `This question was already answered${ask.answer.personName ? ` by ${ask.answer.personName}` : ""}.`);
    const text = (input.text ?? "").trim();
    if (text.length > KANBAN_LIMITS.answer) throw new CatervasError(400, `An answer can be at most ${KANBAN_LIMITS.answer.toLocaleString("en-US")} characters long.`);
    const kind = ask?.kind ?? "none";
    const offered = kind === "yes-no" ? ["Yes", "No"] : (ask?.choices ?? []);
    const picked = [...new Set(input.choices ?? [])];
    if (kind === "choice" || kind === "yes-no") {
      // The person may write their own answer instead of picking one of the choices offered.
      if (picked.length === 0 && text === "") throw new CatervasError(400, "Pick an answer, or write your own.");
      if (picked.some((choice) => !offered.includes(choice))) throw new CatervasError(400, "That answer is not one of the choices offered.");
      if (picked.length > 1 && !(kind === "choice" && ask?.multiple)) throw new CatervasError(400, "Pick one answer.");
    } else if (picked.length > 0) {
      throw new CatervasError(400, "This card offers no choices.");
    }
    if (kind === "text" && text === "") throw new CatervasError(400, "Write an answer.");
    const name = person !== null ? this.personName(groupId, person) : null;
    const kept = { text, choices: picked, personId: person, personName: name };
    if (ask === null) {
      this.store.saveKanbanAsk({ cardId: record.id, kind: "none", choices: [], multiple: false, button: null, asker: null, askerName: null, conversation: null });
    }
    if (!this.store.answerKanbanAsk(record.id, kept)) throw new CatervasError(409, "This question was already answered.");
    // The answer is written on the card too, so that the board shows it and agents reading the card find it.
    const said = answerWords(kind, ask?.button ?? null, picked, text);
    const writer = person !== null ? this.namedPerson(groupId, person) : null;
    this.store.insertKanbanComment(
      { id: newId("kcmt"), cardId: record.id, author: null, authorName: writer ?? name ?? "Owner", body: said, authorPerson: person },
      null,
    );
    const done = finishedColumn(this.columns(groupId));
    if (done && done.id !== record.columnId) {
      const size = this.store.countKanbanTopCards(groupId).get(done.id) ?? 0;
      this.store.moveKanbanCard(record.id, done.id, size, null);
      const from = this.store.getKanbanColumn(record.columnId)?.name ?? "another column";
      this.store.addKanbanHistory(record.id, `moved it from ${from} to ${done.name}`, null, person);
    }
    this.store.noteKanbanPerson(record.id, person);
    this.changed(groupId);
    const card = this.card(groupId, record.id);
    // Catervas acts on some answers itself, and then tells the agent the outcome instead.
    if (this.actions.some((action) => action.answered(groupId, card, { choices: picked, text, person, writer }) === true)) return card;
    this.tellAboutAnswer(groupId, card, ask, said, writer);
    return card;
  }

  /**
   * A person left a workspace: the cards given to them go back to nobody, each with a comment that names who
   * held it, so that the work is not lost from view. The comment is written by `by`, the person who removed them.
   */
  forgetPerson(groupId: string, personId: string, name: string, by: string | null): void {
    const cards = this.store.kanbanCardsGivenTo(groupId, personAssignee(personId));
    for (const card of cards) {
      this.store.updateKanbanCard(card.id, { ...card, assignee: null }, null);
      this.store.noteKanbanPerson(card.id, by);
      this.store.insertKanbanComment(
        {
          id: newId("kcmt"),
          cardId: card.id,
          author: null,
          authorName: by ? this.personName(groupId, by) ?? "Owner" : "Owner",
          body: `${name} held this card and has left the workspace, so it is now given to nobody.`,
          authorPerson: by,
        },
        null,
      );
    }
    if (cards.length > 0) this.emit("changed", groupId);
  }

  /** An agent was deleted: the cards given to it go back to nobody. */
  forgetAgent(agentId: string): void {
    for (const groupId of this.store.unassignKanbanCards(agentId)) this.emit("changed", groupId);
  }

  /* ---------- Finding things by the words an agent uses ---------- */

  /** A column by its id, or else by its name, ignoring capitals. */
  findColumn(groupId: string, idOrName: string): KanbanColumnView {
    const board = this.board(groupId);
    const wanted = idOrName.trim();
    const column =
      board.columns.find((each) => each.id === wanted) ??
      board.columns.find((each) => each.name.toLowerCase() === wanted.toLowerCase());
    if (!column) {
      const names = board.columns.map((each) => `"${each.name}"`).join(", ");
      throw new CatervasError(404, `This board has no column called "${wanted}". Its columns are ${names}.`);
    }
    return column;
  }

  /** A card by its id, or else by its exact title when only one card has it. */
  findCard(groupId: string, idOrTitle: string): KanbanCardView {
    const board = this.board(groupId);
    const wanted = idOrTitle.trim();
    const byId = board.cards.find((card) => card.id === wanted);
    if (byId) return byId;
    const byTitle = board.cards.filter((card) => card.title.toLowerCase() === wanted.toLowerCase());
    if (byTitle.length === 1) return byTitle[0]!;
    if (byTitle.length > 1) {
      throw new CatervasError(409, `More than one card is called "${wanted}"; name it by its id: ${byTitle.map((card) => card.id).join(", ")}.`);
    }
    throw new CatervasError(404, `This board has no card with the id or title "${wanted}". Use read_task_board to see its cards.`);
  }

  /**
   * Who a card is given to, from the words an agent uses: "owner", "the person" or "the Owners" for the
   * workspace's Owners, an agent's name or id, a person's name or email address, or "" or "nobody" for no one.
   * `self` is the agent asking, so that it can say "me".
   */
  assigneeFromWords(groupId: string, words: string, self?: KanbanMember): string | null {
    const text = words.trim().toLowerCase();
    if (text === "" || text === "nobody" || text === "no one" || text === "none") return null;
    if (["owner", "the owner", "owners", "the owners", "person", "the person", "you"].includes(text)) return "owner";
    if (self && (text === "me" || text === "myself")) return self.id;
    const member = this.members(groupId).find((each) => each.id.toLowerCase() === text || each.name.toLowerCase() === text);
    if (member) return member.id;
    const person = this.people(groupId).find((each) => each.name.toLowerCase() === text || each.id.toLowerCase() === text);
    if (person) return personAssignee(person.id);
    const agents = this.members(groupId).map((each) => `"${each.name}"`).join(", ");
    const people = this.people(groupId).map((each) => `"${each.name}"`).join(", ");
    throw new CatervasError(
      404,
      `This workspace has no agent or person called "${words.trim()}". A card can be given to the person, to one of its agents: ${agents || "it has none"}${people ? `, or to one of its people: ${people}` : ""}.`,
    );
  }

  /* ---------- Handing out cards ---------- */

  /** The workspace's rules for telling its agent about cards; the usual ones when there is no workspace to ask. */
  rules(groupId: string): KanbanRules {
    return this.notices?.rulesIn(groupId) ?? DEFAULT_KANBAN_RULES;
  }

  /** The rules changed: an open board is sent again. */
  refresh(groupId: string): void {
    this.emit("changed", groupId);
  }

  /** Who may give cards to agents on this board, in the words an agent reads. */
  handOutWords(_groupId: string): string {
    return "An agent may give a card to itself, to take up its work, or give a card to the person or to nobody. Only the person gives cards to other agents.";
  }

  /**
   * Whether this giver may give a card to this agent. The person always may.
   * An agent may take a card itself, or give it to a person or to nobody, but
   * never to another agent: the agents of a workspace work independently and
   * do not hand each other work (owner, 7 December 2026). They reach each
   * other only through comments on cards. A change from an outside
   * service, which is no agent of the workspace, is never held back.
   */
  private mayHandOut(groupId: string, assignee: string | null, by: string | null): void {
    // People are never held back, and anyone may give a card to a person.
    if (by === null || assignee === null || assignee === "owner" || assignee.startsWith("person:")) return;
    const giver = this.members(groupId).find((member) => member.name === by);
    if (!giver || assignee === giver.id) return;
    throw new CatervasError(
      403,
      "Only the person gives cards to other agents. Take the card yourself, or give it to the person or to nobody, and say in your reply who you think should have it.",
    );
  }

  /**
   * Tell an agent it was given a card, unless it gave the card to itself or the
   * person switched these messages off.
   */
  private tellAboutGiving(
    groupId: string,
    card: KanbanCardDetail,
    before: string | null,
    by: string | null,
    _isNew: boolean,
    continues: string | null = null,
    person: string | null = null,
  ): void {
    if (!this.notices) return;
    // A person named on the board is named to the agent too; otherwise it is "the person", as before.
    const personWords = (by === null && person !== null ? this.namedPerson(groupId, person) : null) ?? "The person";
    const rules = this.rules(groupId);
    const column = this.store.getKanbanColumn(card.columnId)?.name ?? "the board";
    const facts = [
      `"${card.title}" (card ${card.id}), in the column ${column}`,
      card.dueDate ? `, due ${card.dueDate}` : "",
      card.labels.length > 0 ? `, labelled ${card.labels.join(", ")}` : "",
      ".",
    ].join("");
    const description = card.description.trim() === "" ? [] : ["", "What it says:", card.description.trim().slice(0, 2000)];
    const giver = by === null ? personWords : by;
    // The work starts, also when an agent takes the card itself: a card with no acceptance checks gets the ones its
    // description names (core checksFromCard), with a failing test first on a card labelled Bug, before the agent is
    // told, so that its first message holds them.
    if (card.assignee?.kind === "agent" && card.assignee.id !== before) new CardProgress(this.store.context).makeFromCard(groupId, card.id, card.description, card.labels);
    if (card.assignee?.kind === "agent" && card.assignee.id !== before && card.assignee.name !== by) {
      if (!rules.tellAssignee) return;
      // A task of an epic is finished with finish_task, which its own lines say, so the usual last step is left out.
      const epicWords = this.epicTaskWords(groupId, card);
      const words = [
        `${giver} gave you a card on the workspace's board: ${facts}`,
        ...description,
        "",
        epicWords.length > 0
          ? "Read it in full with read_board_card. Move it to Doing with move_board_card when you start, and write what you did or what you need on it with comment_on_board_card."
          : "Read it in full with read_board_card. Move it to Doing with move_board_card when you start, write what you did or what you need on it with comment_on_board_card, and move it to Done when it is finished.",
        ...epicWords,
      ];
      this.notices.tellAboutCard(groupId, card.assignee.id, words.join("\n"), `Card "${card.title}" was given to ${card.assignee.name}.`, {
        cardId: card.id,
        continues,
        by,
      });
    }
  }

  /**
   * Tell the agent a card is given to that someone else wrote on it, in the card's own conversation, so that
   * a correction or an answer reaches the work it is about. What the agent writes on its own card is not
   * sent back to it, and moving a card between columns is not told, for it would only add noise.
   */
  private tellAboutComment(groupId: string, card: KanbanCardDetail, text: string, author: KanbanMember | null, writer: string | null): void {
    if (!this.notices) return;
    if (card.assignee?.kind !== "agent" && author === null) {
      // A person wrote on a card given to a person: the agent that asked it, or made it, is told, so that a reply
      // written on Waiting on you or on the board reaches the work it answers.
      const hearer = card.answerGoesTo;
      if (!hearer) return;
      const who = writer ?? "The person";
      const words = [
        hearer.because === "asked" || hearer.because === "made"
          ? `${who} wrote on the card "${card.title}" (card ${card.id}), which you gave to the person:`
          : `${who} wrote on the card "${card.title}" (card ${card.id}). ${this.insteadWords(card, hearer.because)}`,
        "",
        text.slice(0, 2000),
        ...this.cardFacts(card, hearer.because),
        "",
        hearer.because === "asked" || hearer.because === "made"
          ? "Take it into account in this work. Answer on the card with comment_on_board_card if they need an answer."
          : "Take it up: read the card with read_board_card, do what it now needs, and answer the person on the card with comment_on_board_card.",
      ];
      this.notices.tellAboutCard(groupId, hearer.id, words.join("\n"), `${who} wrote on card "${card.title}"; ${hearer.name} was told.`, { cardId: card.id });
      return;
    }
    if (card.assignee?.kind !== "agent" || card.assignee.id === author?.id) return;
    if (!this.rules(groupId).tellAssignee) return;
    const who = author === null ? (writer ?? "The person") : author.name;
    const words = [
      `${who} wrote on your card "${card.title}" (card ${card.id}):`,
      "",
      text.slice(0, 2000),
      "",
      "Take it into account in this card's work. Answer on the card with comment_on_board_card.",
    ];
    this.notices.tellAboutCard(groupId, card.assignee.id, words.join("\n"), `${who} wrote on card "${card.title}".`, { cardId: card.id, by: author?.name ?? null });
  }

  /**
   * Tell the agent that asked a card's question, or made the ordinary card, what the person answered, in the
   * conversation it asked from. The message repeats the question and the details, because it may open a new
   * conversation when the old one is gone. When that agent has left the workspace, the answer stays on the card.
   */
  private tellAboutAnswer(groupId: string, card: KanbanCardDetail, ask: KanbanAskRecord | null, said: string, writer: string | null): void {
    if (!this.notices) return;
    const hearer = card.answerGoesTo;
    if (!hearer) return;
    const who = writer ?? "The person";
    const own = hearer.because === "asked" || hearer.because === "made";
    const details = card.description.trim() === "" ? [] : ["", own ? "What you wrote with it:" : "What was written with it:", card.description.trim().slice(0, 2000)];
    const words = own
      ? ask
        ? [`${who} answered the question you asked on Waiting on you, "${card.title}" (card ${card.id}):`, "", said, ...details, "", "Go on with the work it was for. The card is now finished, so do not ask it again."]
        : [`${who} marked the card you gave them, "${card.title}" (card ${card.id}), as done:`, "", said, ...details, "", "Go on with the work it was for."]
      : [
          `${who} ${ask ? "answered the question" : "marked as done the card"} "${card.title}" (card ${card.id}). ${this.insteadWords(card, hearer.because)}`,
          "",
          said,
          ...details,
          "",
          "Take it up: carry on the work it was for. The card is finished, so do not ask the person again.",
        ];
    this.notices.tellAboutCard(groupId, hearer.id, words.join("\n"), `${who} answered card "${card.title}"; ${hearer.name} was told.`, { cardId: card.id });
  }

  /**
   * A card with the agent that hears what the person does on it filled in. Only a card given to a person that an
   * agent asked or made has one: that agent while it is in the workspace, or else the workspace's agent, so that an
   * answer never goes to nobody because the agent that asked has left.
   */
  /** Cards with the cards each waits for, and whether each of those is in the board's finished column. */
  private withWaits<T extends KanbanCardView>(columns: KanbanColumnRecord[], cards: T[]): T[] {
    const ids = cards.map((card) => card.id);
    const waits = this.store.listKanbanWaits(ids);
    // Epics are cards of the board, so only those are looked up.
    const epics = this.store.listKanbanEpics(cards.filter((card) => !card.parentId).map((card) => card.id));
    if (waits.size === 0 && epics.size === 0) return cards;
    const finished = finishedColumn(columns)?.id ?? null;
    return cards.map((card) => {
      const list = waits.get(card.id);
      const epic = epics.get(card.id);
      if (!list && !epic) return card;
      return {
        ...card,
        ...(list && { waitsFor: list.map((wait) => ({ id: wait.id, title: wait.title, done: wait.columnId === finished })) }),
        ...(epic && { epic: epicView(epic) }),
      };
    });
  }

  /**
   * The cards a card is to wait for, checked in plain words: cards of this workspace, not the card itself, not a card
   * above or under it (a card's parent is done only when the card is, so the wait could never end), and no circle.
   * The database checks the workspace, the card itself and the circle again.
   */
  private waitsFor(groupId: string, ids: string[], card: KanbanCardRecord | null): KanbanCardRecord[] {
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (unique.length > KANBAN_LIMITS.waits) throw new CatervasError(400, `A card can wait for at most ${KANBAN_LIMITS.waits} cards.`);
    const above = new Set<string>();
    const under = new Set<string>(card ? this.store.kanbanCardsUnder(card.id) : []);
    for (let at = card; at?.parentId; at = this.store.getKanbanCard(at.parentId) ?? null) above.add(at.parentId);
    return unique.map((id) => {
      const other = this.store.getKanbanCard(id);
      if (!other || other.groupId !== groupId) throw new CatervasError(404, `There is no card with the id "${id}" on this board to wait for.`);
      if (card && other.id === card.id) throw new CatervasError(400, "A card cannot wait for itself.");
      if (above.has(other.id)) throw new CatervasError(400, `"${card!.title}" sits inside "${other.title}", so it cannot wait for it: "${other.title}" is done only when the cards inside it are.`);
      if (under.has(other.id)) throw new CatervasError(400, `"${other.title}" sits inside "${card!.title}", so "${card!.title}" cannot wait for it. Its sub-cards are part of its own work.`);
      return other;
    });
  }

  private withHearer<T extends KanbanCardView>(groupId: string, card: T): T {
    if (card.assignee?.kind === "agent") return card;
    const asked = card.ask?.askedBy ?? null;
    const maker = asked ? null : card.createdBy;
    if (asked === null && (maker === null || /^owner$/i.test(maker))) return card;
    const members = this.members(groupId);
    const own = asked ? members.find((member) => member.id === asked.id) : members.find((member) => member.name === maker);
    if (own) return { ...card, answerGoesTo: { id: own.id, name: own.name, because: asked ? "asked" : "made" } };
    // The workspace's agent: the oldest one that does not only run jobs.
    const first = members.find((member) => member.jobsOnly !== true);
    return first ? { ...card, answerGoesTo: { id: first.id, name: first.name, because: "agent" } } : card;
  }

  /** Why this agent hears about a card another agent asked or made, which has left the workspace. */
  private insteadWords(card: KanbanCardView, _because: "asked" | "made" | "agent"): string {
    const gone = card.ask?.askedBy?.name ?? card.createdBy ?? "The agent that made it";
    return `${card.ask && card.ask.kind !== "none" ? `${gone} asked it` : `${gone} made it`} and is no longer in the workspace, so it comes to you as the workspace's agent.`;
  }

  /** For an agent hearing about a card it did not make: the question's kind and choices, so it knows what was asked. */
  private cardFacts(card: KanbanCardView, because: "asked" | "made" | "agent"): string[] {
    if (because === "asked" || because === "made") return [];
    return card.description.trim() === "" ? [] : ["", "What the card says:", card.description.trim().slice(0, 2000)];
  }

  /** An agent made a card given to the person: what the person writes on it goes to the conversation it made it from. */
  follow(agentId: string, cardId: string, conversation: string | null): void {
    this.notices?.followCard?.(agentId, cardId, conversation);
  }

  /* ---------- Inside ---------- */

  /** The columns of a board, in order. A board that was never opened gets its first columns now. */
  /** Whether a column is the board's finished column, where a card's work counts as done. */
  isFinishedColumn(groupId: string, columnId: string): boolean {
    return finishedColumn(this.columns(groupId))?.id === columnId;
  }

  /** The id of the board's finished column, or null when it has none. */
  finishedColumnId(groupId: string): string | null {
    return finishedColumn(this.columns(groupId))?.id ?? null;
  }

  private columns(groupId: string): KanbanColumnRecord[] {
    const columns = this.store.listKanbanColumns(groupId);
    if (columns.length > 0) return columns;
    this.store.insertKanbanColumns(
      groupId,
      KANBAN_FIRST_COLUMNS.map((name) => ({ id: newId("kcol"), name })),
      null,
      DEFAULT_OWNER,
    );
    return this.store.listKanbanColumns(groupId);
  }

  private column(groupId: string, columnId: string): KanbanColumnRecord {
    const column = this.store.getKanbanColumn(columnId);
    if (!column || column.groupId !== groupId) throw new CatervasError(404, `There is no column with the id "${columnId}" on this board.`);
    return column;
  }

  private cardRecord(groupId: string, cardId: string): KanbanCardRecord {
    const card = this.store.getKanbanCard(cardId);
    if (!card || card.groupId !== groupId) throw new CatervasError(404, `There is no card with the id "${cardId}" on this board.`);
    return card;
  }

  /**
   * The card a card is to sit inside, checked against the rules of sub-cards, in plain words: it is a card of this
   * workspace, not the card itself and not one of the card's own sub-cards, and the deepest card under the card
   * stays within KANBAN_LIMITS.levels. The database checks the same again.
   */
  private parentFor(groupId: string, parentId: string, card: KanbanCardRecord | null): KanbanCardRecord {
    const parent = this.store.getKanbanCard(parentId);
    if (!parent || parent.groupId !== groupId) throw new CatervasError(404, `There is no card with the id "${parentId}" on this board to put it inside.`);
    if (card && parent.id === card.id) throw new CatervasError(400, "A card cannot sit inside itself.");
    if (card && this.store.listKanbanEpics([card.id]).has(card.id)) throw new CatervasError(400, `"${card.title}" is an epic, and an epic is always a card of the board.`);
    if (card && this.store.kanbanCardsUnder(card.id).includes(parent.id)) {
      throw new CatervasError(400, `"${parent.title}" sits inside "${card.title}", so "${card.title}" cannot go inside it. A card cannot sit inside one of its own sub-cards.`);
    }
    const level = this.store.kanbanCardLevel(parent.id);
    const depth = card ? this.store.kanbanCardDepth(card.id) : 1;
    if (level + depth > KANBAN_LIMITS.levels) {
      if (level >= KANBAN_LIMITS.levels) {
        const above = parent.parentId ? this.store.getKanbanCard(parent.parentId) : undefined;
        throw new CatervasError(
          400,
          `"${parent.title}" is already on the third level, and cards go three levels deep at most: a card, its sub-cards and their sub-cards. Put it inside "${above?.title ?? "its card"}" instead.`,
        );
      }
      throw new CatervasError(
        400,
        `"${card!.title}" holds sub-cards, and inside "${parent.title}" they would sit deeper than the third level. Cards go three levels deep at most: a card, its sub-cards and their sub-cards.`,
      );
    }
    return parent;
  }

  /** "owner", the id of one of the workspace's agents, "person:" and the id of one of its people, or null. Anything else is refused. */
  private assignee(groupId: string, value: string | null): string | null {
    if (value === null || value === "") return null;
    if (value === "owner") return value;
    if (value.startsWith("person:") && this.people(groupId).some((person) => personAssignee(person.id) === value)) return value;
    if (!this.members(groupId).some((member) => member.id === value)) {
      throw new CatervasError(400, "A card can only be given to the Owners, to a person in this workspace or to one of its agents.");
    }
    return value;
  }

  /** The name to show for a person of a workspace, or null when they are not in it. */
  private personName(groupId: string, personId: string): string | null {
    return this.people(groupId).find((person) => person.id === personId)?.name ?? null;
  }

  /**
   * A person's name for what agents are told and what a comment says, in a workspace of several people. In a
   * workspace of one, null, so that the words are "the person", as before people could share a workspace.
   */
  private namedPerson(groupId: string, personId: string): string | null {
    return this.people(groupId).length > 1 ? this.personName(groupId, personId) : null;
  }

  /** The names of the agents and the people a card can be given to, by how a card keeps them. */
  private memberNames(groupId: string): Map<string, string> {
    return new Map([
      ...this.members(groupId).map((member) => [member.id, member.name] as const),
      ...this.people(groupId).map((person) => [personAssignee(person.id), person.name] as const),
    ]);
  }

  private changed(groupId: string): void {
    this.emit("changed", groupId);
  }
}

/** Cards in the board's order: by column, then from the top of each column; each card's sub-cards right after it, in their own order. */
function inBoardOrder(records: KanbanCardRecord[], columns: KanbanColumnRecord[]): KanbanCardRecord[] {
  const place = new Map(columns.map((column) => [column.id, column.position]));
  const byId = new Map(records.map((record) => [record.id, record]));
  // A card's place is the path from its card of the board down to it: the column, then each card's place and id on
  // the way. A card therefore comes right before its sub-cards, and each sub-card right before its own.
  const key = (record: KanbanCardRecord): (number | string)[] => {
    const chain = [record];
    for (let at = record; at.parentId && byId.has(at.parentId) && chain.length < 8; ) {
      at = byId.get(at.parentId)!;
      chain.unshift(at);
    }
    return [place.get(chain[0]!.columnId) ?? 0, ...chain.flatMap((card) => [card.position, card.id])];
  };
  const keys = new Map(records.map((record) => [record.id, key(record)]));
  return [...records].sort((a, b) => {
    const [ka, kb] = [keys.get(a.id)!, keys.get(b.id)!];
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) {
      const [x, y] = [ka[i]!, kb[i]!];
      const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      if (order !== 0) return order;
    }
    return ka.length - kb.length;
  });
}

/**
 * The board's search and "whose cards" choice as the database reads them. A word of the search also finds the
 * cards held by someone whose name holds it, as the dashboard's own search did: the Owners answer to "you" and
 * "owner". At most six words are used, each with at most six holders, and at most 20 holders are kept, so that a
 * query stays under the 100 values the cloud's database takes.
 */
function matchOf(query: KanbanPageQuery, names: Map<string, string>): KanbanMatch {
  const words = (query.search ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const heldBy = query.heldBy === undefined ? null : query.heldBy === "agents" ? "agents" : query.heldBy.slice(0, 20);
  if (words.length === 0 && heldBy === null) return NO_KANBAN_MATCH;
  const holders = [["owner", "you owner"] as const, ...[...names].map(([key, name]) => [key, name.toLowerCase()] as const)];
  return {
    words: words.map((text) => ({ text, holders: holders.filter(([, name]) => name.includes(text)).map(([key]) => key).slice(0, 6) })),
    heldBy,
  };
}

function view(
  record: KanbanCardRecord,
  commentCount: number,
  names: Map<string, string>,
  ask?: KanbanAskRecord,
  subCards?: { total: number; done: number },
  fileCount = 0,
): KanbanCardView {
  let assignee: KanbanAssignee | null = null;
  if (record.assignee === "owner") assignee = { kind: "owner" };
  else if (record.assignee !== null) {
    const name = names.get(record.assignee);
    // A card given to an agent or a person that has since left the workspace shows as given to nobody.
    if (name !== undefined) {
      assignee = record.assignee.startsWith("person:")
        ? { kind: "person", id: record.assignee.slice("person:".length), name }
        : { kind: "agent", id: record.assignee, name };
    }
  }
  const person = (id: string | null | undefined) => (id ? { id, name: names.get(personAssignee(id)) ?? "Someone who has left" } : null);
  return {
    id: record.id,
    columnId: record.columnId,
    title: record.title,
    description: record.description,
    assignee,
    dueDate: record.dueDate,
    labels: record.labels,
    position: record.position,
    revision: record.revision,
    commentCount,
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    createdByPerson: person(record.createdByPerson),
    updatedByPerson: person(record.updatedByPerson),
    parentId: record.parentId ?? null,
    startDate: record.startDate ?? null,
    priority: record.priority ?? null,
    subCards: subCards ?? null,
    waitsFor: [],
    epic: null,
    fileCount,
    ask: ask ? askView(ask) : null,
    answerGoesTo: null,
  };
}

/** For each card that holds sub-cards, how many it holds and how many sit in the board's finished column. */
function subCardCounts(records: KanbanCardRecord[], columns: KanbanColumnRecord[]): Map<string, { total: number; done: number }> {
  const finished = finishedColumn(columns)?.id ?? null;
  const counts = new Map<string, { total: number; done: number }>();
  for (const record of records) {
    if (!record.parentId) continue;
    const count = counts.get(record.parentId) ?? { total: 0, done: 0 };
    count.total += 1;
    if (record.columnId === finished) count.done += 1;
    counts.set(record.parentId, count);
  }
  return counts;
}

function historyView(line: KanbanHistoryRecord, names: Map<string, string>): KanbanHistoryLine {
  const by: KanbanHistoryLine["by"] = line.byName !== null
    ? { kind: "agent", name: line.byName }
    : line.byPerson
      ? { kind: "person", id: line.byPerson, name: names.get(personAssignee(line.byPerson)) ?? "Someone who has left" }
      : null;
  return { id: line.id, what: line.what, by, at: line.createdAt };
}

function fileView(file: KanbanCardFileRecord): KanbanCardFile {
  return { id: file.fileId, name: file.name, type: file.type, bytes: file.bytes, addedBy: file.addedBy, addedAt: file.createdAt };
}

/** The lines of history a change to a card's own fields writes, such as "set its priority to High". */
function changeLines(
  before: KanbanCardRecord,
  after: { title: string; assignee: string | null; dueDate: string | null; startDate: string | null; priority: KanbanPriority | null },
  names: Map<string, string>,
): string[] {
  const lines: string[] = [];
  if (after.title !== before.title) lines.push(`renamed it from "${before.title}" to "${after.title}"`);
  if (after.assignee !== before.assignee) {
    const whom = after.assignee === null ? null : after.assignee === "owner" ? "the Owners" : (names.get(after.assignee) ?? "someone");
    lines.push(whom === null ? "gave it to nobody" : `gave it to ${whom}`);
  }
  if (after.startDate !== (before.startDate ?? null)) lines.push(after.startDate ? `set its start day to ${after.startDate}` : "took away its start day");
  if (after.dueDate !== before.dueDate) lines.push(after.dueDate ? `set its due day to ${after.dueDate}` : "took away its due day");
  if (after.priority !== (before.priority ?? null)) lines.push(after.priority ? `set its priority to ${priorityName(after.priority)}` : "took away its priority");
  return lines;
}

/** A priority as people read it. */
export function priorityName(value: KanbanPriority): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** A priority, from the words a person or an agent uses, or null for none. */
function priority(value: string | null): KanbanPriority | null {
  if (value === null || value.trim() === "" || value.trim().toLowerCase() === "none") return null;
  const clean = value.trim().toLowerCase() as KanbanPriority;
  if (!KANBAN_PRIORITIES.includes(clean)) throw new CatervasError(400, `"${value.trim()}" is not a priority. A card's priority is Urgent, High, Normal or Low, or none.`);
  return clean;
}

/**
 * Run a change the database may refuse under the rules of sub-cards, and give its refusal as a fault the person or
 * the agent reads. The checks before it say the same in plainer words, so this is only reached by a race.
 */
function guarded(work: () => void): void {
  try {
    work();
  } catch (error) {
    const message = (error as Error).message ?? "";
    const rule = ["A sub-card must sit inside", "A sub-card cannot hold", "A card cannot sit inside", "A card that holds sub-cards", "Cards go three levels deep", "A card cannot wait", "A card can only wait", "Cards cannot wait", "An epic is a card"].find((words) => message.includes(words));
    if (rule) throw new CatervasError(400, message.slice(message.indexOf(rule)));
    throw error;
  }
}

function askView(ask: KanbanAskRecord): KanbanAskView {
  return {
    kind: ask.kind,
    choices: ask.kind === "yes-no" ? ["Yes", "No"] : ask.choices,
    multiple: ask.multiple,
    button: ask.button,
    askedBy: ask.asker !== null ? { id: ask.asker, name: ask.askerName ?? "An agent" } : null,
    answer: ask.answer
      ? {
          text: ask.answer.text,
          choices: ask.answer.choices,
          at: ask.answer.at,
          person: ask.answer.personId ? { id: ask.answer.personId, name: ask.answer.personName ?? "Someone" } : null,
        }
      : null,
  };
}

/** The column a finished card goes to: the first called "Done", "Finished" or "Complete(d)", or none. */
function finishedColumn(columns: KanbanColumnRecord[]): KanbanColumnRecord | null {
  return columns.find((column) => /^(done|finished|complete(d)?)$/i.test(column.name.trim())) ?? null;
}

/** The choices of a question: without blanks or repeats, each short, two at least and ten at most. */
function choiceList(values: string[]): string[] {
  const clean: string[] = [];
  for (const value of values) {
    const choice = value.replace(/\s+/g, " ").trim();
    if (choice === "") continue;
    if (choice.length > KANBAN_LIMITS.choice) throw new CatervasError(400, `A choice can be at most ${KANBAN_LIMITS.choice} characters long.`);
    if (!clean.some((each) => each.toLowerCase() === choice.toLowerCase())) clean.push(choice);
  }
  if (clean.length < 2) throw new CatervasError(400, 'A question of the kind "choice" needs at least two different choices, in "choices".');
  if (clean.length > KANBAN_LIMITS.choices) throw new CatervasError(400, `A question can offer at most ${KANBAN_LIMITS.choices} choices.`);
  return clean;
}

function commentView(record: KanbanCommentRecord): KanbanComment {
  return {
    id: record.id,
    author: record.author === null ? null : { id: record.author, name: record.authorName },
    // The name kept with the comment, so that a person who has left is still named on what they wrote.
    person: record.author === null && record.authorPerson ? { id: record.authorPerson, name: record.authorName } : null,
    body: record.body,
    createdAt: record.createdAt,
  };
}

/** The person's answer in the words written on the card and told to the agent. */
function answerWords(kind: KanbanAskKind, button: string | null, choices: string[], text: string): string {
  const note = text === "" ? "" : text;
  if (kind === "text") return `Answer: ${note}`;
  if ((kind === "choice" || kind === "yes-no") && choices.length === 0) return `Answer, in their own words instead of the choices offered: ${note}`;
  if (kind === "choice" || kind === "yes-no") return `Answer: ${choices.join(", ")}${note ? `\n\nNote: ${note}` : ""}`;
  if (kind === "action") return `Done: ${button ?? "Done"}${note ? `\n\nNote: ${note}` : ""}`;
  return `Marked as done${note ? `\n\nNote: ${note}` : "."}`;
}

function clampIndex(index: number, size: number): number {
  if (!Number.isFinite(index)) return size;
  return Math.max(0, Math.min(Math.floor(index), size));
}

function columnName(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (clean === "") throw new CatervasError(400, "A column needs a name.");
  if (clean.length > KANBAN_LIMITS.columnName) throw new CatervasError(400, `A column's name can be at most ${KANBAN_LIMITS.columnName} characters long.`);
  return clean;
}

function title(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "") throw new CatervasError(400, "A card needs a title.");
  if (clean.length > KANBAN_LIMITS.title) throw new CatervasError(400, `A card's title can be at most ${KANBAN_LIMITS.title} characters long.`);
  return clean;
}

function description(text: string): string {
  if (text.length > KANBAN_LIMITS.description) {
    throw new CatervasError(400, `A card's description can be at most ${KANBAN_LIMITS.description} characters long.`);
  }
  return text;
}

/** A due day, or a start day, as "YYYY-MM-DD", checked to be a real day of the calendar, or null. */
function dueDate(value: string | null, kind: "due" | "start" = "due"): string | null {
  if (value === null || value.trim() === "") return null;
  const text = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const day = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!match || !day || day.getUTCDate() !== Number(match[3]) || day.getUTCMonth() !== Number(match[2]) - 1) {
    throw new CatervasError(400, `"${text}" is not a day. Give a ${kind} day as year, month and day, such as 2026-12-31.`);
  }
  return text;
}

/** Labels without repeats or blanks, each short. */
function labels(values: string[]): string[] {
  const clean: string[] = [];
  for (const value of values) {
    const label = value.replace(/\s+/g, " ").trim();
    if (label === "") continue;
    if (label.length > KANBAN_LIMITS.label) throw new CatervasError(400, `A label can be at most ${KANBAN_LIMITS.label} characters long.`);
    if (!clean.some((each) => each.toLowerCase() === label.toLowerCase())) clean.push(label);
  }
  if (clean.length > KANBAN_LIMITS.labels) throw new CatervasError(400, `A card can have at most ${KANBAN_LIMITS.labels} labels.`);
  return clean;
}

function epicView(epic: KanbanEpicRecord): KanbanEpicView {
  return { state: epic.state, specPage: epic.specPage ? { id: epic.specPage, name: epic.specName ?? "" } : null, agentId: epic.agentId };
}

/** The title of the last part of every epic. */
export const EPIC_FINAL_CHECK = "Check the whole product";

/**
 * The cards of a new epic, checked against its rules in plain words, in the order they are to be made, parts first,
 * with the part "Check the whole product" added at the end when the agent left it out. A part sits directly in the
 * epic; a task sits in a part. Every card that holds no cards needs "done when" checks. Waits name keys of the same
 * epic, never the card itself or a card above or under it, and never form a circle, counting that a wait for a part
 * is a wait for every task inside it.
 */
export function checkEpicPlan(cards: NewEpicCard[]): NewEpicCard[] {
  if (cards.length === 0) throw new CatervasError(400, "An epic needs its parts and tasks in \"cards\".");
  if (cards.length > KANBAN_LIMITS.epicCards) throw new CatervasError(400, `An epic can be made with at most ${KANBAN_LIMITS.epicCards} cards. Make a smaller epic, or a second one.`);
  const byKey = new Map<string, NewEpicCard>();
  for (const card of cards) {
    if (!card.key) throw new CatervasError(400, `The card "${card.title}" has no "key". Give every card a short key of your own, such as "db-schema".`);
    if (byKey.has(card.key)) throw new CatervasError(400, `Two cards have the key "${card.key}". Each key must be different.`);
    if (!card.title?.trim()) throw new CatervasError(400, `The card "${card.key}" has no title.`);
    byKey.set(card.key, card);
  }
  for (const card of cards) {
    if (!card.parent) continue;
    const parent = byKey.get(card.parent);
    if (!parent) throw new CatervasError(400, `The card "${card.key}" names the part "${card.parent}", but no card has that key.`);
    if (parent.parent) {
      throw new CatervasError(400, `The card "${card.key}" sits in "${card.parent}", which is itself a task. An epic has three levels: the epic, its parts and their tasks. Put "${card.key}" in "${parent.parent}" instead.`);
    }
  }
  const hasChildren = new Set(cards.filter((card) => card.parent).map((card) => card.parent!));
  for (const card of cards) {
    if (hasChildren.has(card.key)) continue;
    if (!(card.doneWhen ?? []).some((check) => check.trim())) {
      throw new CatervasError(400, `The card "${card.key}" holds no tasks, so it is a task itself and needs "done_when": one to three checks anyone can test, such as "npm test passes and /signup saves a user".`);
    }
  }
  const above = (card: NewEpicCard) => (card.parent ? [card.parent] : []);
  for (const card of cards) {
    for (const key of card.waitsFor ?? []) {
      const other = byKey.get(key);
      if (!other) throw new CatervasError(400, `The card "${card.key}" waits for "${key}", but no card has that key. A card can only wait for cards of the same epic.`);
      if (key === card.key) throw new CatervasError(400, `The card "${card.key}" waits for itself.`);
      if (above(card).includes(key)) throw new CatervasError(400, `The card "${card.key}" waits for "${key}", the part it sits in. A part is done only when its tasks are, so that wait could never end.`);
      if (other.parent === card.key) throw new CatervasError(400, `The part "${card.key}" waits for "${key}", one of its own tasks. Its tasks are part of its own work.`);
    }
  }
  // A circle of waits, with each part counted as all of its tasks.
  const tasksOf = (key: string): string[] => (hasChildren.has(key) ? cards.filter((card) => card.parent === key).map((card) => card.key) : [key]);
  const leaves = cards.filter((card) => !hasChildren.has(card.key));
  const edges = new Map<string, string[]>();
  for (const leaf of leaves) {
    const waits = [...(leaf.waitsFor ?? []), ...(leaf.parent ? (byKey.get(leaf.parent)!.waitsFor ?? []) : [])];
    edges.set(leaf.key, [...new Set(waits.flatMap(tasksOf))]);
  }
  const state = new Map<string, "open" | "closed">();
  const visit = (key: string, path: string[]): void => {
    state.set(key, "open");
    for (const next of edges.get(key) ?? []) {
      if (state.get(next) === "open") {
        const circle = [...path.slice(path.indexOf(next)), key, next];
        throw new CatervasError(400, `These cards wait for each other in a circle, so none of them could ever start: ${circle.join(" waits for ")}. Remove one of the waits.`);
      }
      if (!state.has(next)) visit(next, [...path, key]);
    }
    state.set(key, "closed");
  };
  for (const leaf of leaves) if (!state.has(leaf.key)) visit(leaf.key, []);
  // Parts first, then tasks, each in the order given; then the final check, when the agent left it out.
  const parts = cards.filter((card) => !card.parent);
  const ordered = [...parts, ...cards.filter((card) => card.parent)];
  if (!parts.some((card) => card.title.trim().toLowerCase() === EPIC_FINAL_CHECK.toLowerCase())) {
    let key = "check-the-whole-product";
    while (byKey.has(key)) key += "-1";
    ordered.push({
      key,
      title: EPIC_FINAL_CHECK,
      description: "Follow the finished check on the spec page from start to end, on the newest version of the product. Write on this card each step and whether it passed.",
      doneWhen: ["Every step of the finished check on the spec page passes", "A comment on this card lists each step and whether it passed"],
      waitsFor: parts.map((card) => card.key),
    });
  }
  return ordered;
}

/** An area as Catervas compares it: trimmed, with no "./" before it and no "/" after it. */
function cleanArea(area: string): string {
  return area.trim().replace(/^\.\//, "").replace(/\/+$/, "").slice(0, 200);
}

/** Whether two areas overlap: the same, or one a folder that holds the other. */
export function areasOverlap(a: string, b: string): boolean {
  const [x, y] = [cleanArea(a).toLowerCase(), cleanArea(b).toLowerCase()];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** The name of an epic's branch: "epic-", a short form of its title, and the end of its id. */
export function epicBranch(title: string, cardId: string): string {
  const words = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");
  return `epic-${words || "work"}-${cardId.slice(-6)}`;
}
