import { CatervasError } from "./errors.js";
import { REPORT_BLOCKER_TOOL, reportBlocker } from "./factory/blockers.js";
import { KANBAN_LIMITS, priorityName, type Kanban, type KanbanAssignee, type KanbanCardDetail, type KanbanCardView, type KanbanEpicNode, type KanbanPriority } from "./kanban.js";

/*
 * The tools an agent uses on its workspace's board of cards. They are part of
 * the catervas-workspace connection that every agent in a workspace already
 * has. Each description is written for an agent that knows nothing else about
 * the board, so it says what the board is and how the words it takes are read.
 */

/**
 * What the connection's instructions say about the board and about questions for the person: one line for each kind
 * of request, naming its tools. The instructions are cut at 4,096 characters by Claude Code, so everything else about
 * the board is in the descriptions of its tools, which an agent reads when it looks a tool up.
 */
export const KANBAN_INSTRUCTIONS = [
  '- Work to track, a task or something to do: a card on the board, with create_board_card. Give a card to yourself with given_to "me" when you take up its work. Move a card given to you with move_board_card, to "Doing" when you start and to "Done" when you finish, and say what you did on it with comment_on_board_card. A new column: create_board_column. read_task_board shows the board.',
  "- Questions for the person go on Waiting on you, never inside a page. A decision, a question, or something only they can do: ask_the_person, one question per call, then end your reply. A quick question while they are talking with you in this chat: ask_in_chat. A connector sign-in: ask_to_sign_in. A key, permission, account or payment that stops you and only they can give: report_blocker, never a question about merging or going on.",
].join("\n");

const card = { type: "string", description: "The card's id, such as kcard_1a2b3c4d5e, or its exact title when only one card has it." };
const column = { type: "string", description: 'The column\'s name, such as "Doing", or its id.' };
const givenTo = {
  type: "string",
  description:
    'Who the card is given to: "the person" for the person you work for (in a workspace of several people, its Owners), the name of one of the workspace\'s people, "me" for yourself, or "nobody". You may give a card to yourself, to take up its work, but only the person gives cards to other agents.',
};
const due = { type: "string", description: 'The day it is due, as year-month-day, such as "2026-12-31". Empty for no due day.' };
const start = { type: "string", description: 'The day work on it starts, as year-month-day, such as "2026-12-01". Empty for no start day.' };
const priority = { type: "string", enum: ["urgent", "high", "normal", "low", "none"], description: 'How urgent it is: "urgent", "high", "normal" or "low", or "none".' };
const labels = {
  type: "array",
  items: { type: "string" },
  description: 'Short labels, such as ["Bug", "Website"]. At most 10, each at most 32 characters.',
};

const waitsFor = {
  type: "array",
  items: { type: "string" },
  description:
    "The cards this one waits for, each by id or exact title: it is ready to start when every one of them is in the board's finished column, such as Done. Use it only where the work needs the other card's result. A card cannot wait for itself, for the card it sits inside or for its own sub-cards, and waits cannot form a circle.",
};

export const KANBAN_TOOLS = [
  {
    name: "ask_the_person",
    description:
      'Ask the person you work for a question, a decision, or something they must do, on Waiting on you. It becomes a card given to the person, which they answer in place: in their own words ("text"), by picking one or more of a few choices ("choice"), by yes or no ("yes-no"), or by pressing a button once they have done what you asked ("action", such as making a Discord app). On every kind, the person can also write their own answer instead of a choice or the button: a "choice" or "yes-no" answer then comes back with no choice picked, in their words, and on an "action" card their words come as a reply while the card stays open. The question also shows in the chat you asked it from, answerable there too. Use it whenever you need the person to decide something, answer a question, choose, say yes or no, or do something only they can do, such as making a Discord app, signing in somewhere or paying for something. Their answer is written on the card and comes back to you in this conversation, so end your reply after asking, and go on when it arrives. Ask one question per call, written so it can be answered without reading anything else; put what they need to know in "details", with links to pages as [[Page name]]. Never write "open questions" into a page, a report or a plan instead, where nobody is told they wait: when a page needs the answer, name the page in "details" and write the answer into the page once it comes. A quick question while the person is talking with you in a chat may instead go on a card in that chat, with ask_in_chat.',
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "The question, in one plain sentence of at most 200 characters, such as \"Should the free plan include the voice feature?\"" },
        kind: {
          type: "string",
          enum: ["text", "choice", "yes-no", "action"],
          description:
            '"text" for an answer in their own words, "choice" to pick from "choices", "yes-no" for yes or no, and "action" for something they must do and then report done.',
        },
        details: {
          type: "string",
          description: "What the person needs to know to answer: the background, what each choice would mean, and your recommendation. Markdown; name pages as [[Page name]].",
        },
        choices: { type: "array", items: { type: "string" }, description: 'For "choice": two to ten short choices, each at most 120 characters.' },
        multiple: { type: "boolean", description: 'For "choice": true when several choices may be picked. Left out, one.' },
        button: {
          type: "string",
          description: 'For "action": the words on the button they press when it is done, such as "I made the Discord app". Left out, "Done".',
        },
        ask: {
          type: "string",
          description: 'Whom to ask: "the person" (in a workspace of several people, its Owners), or the name of one of its people. Left out, the person.',
        },
        column: { ...column, description: `${column.description} Left out, the board's first column. Where the board has a column for the person's own tasks, put it there.` },
        due,
        labels,
      },
      required: ["question", "kind"],
    },
  },
  {
    name: "read_task_board",
    description:
      "Read the workspace's board of cards: its columns from left to right, and in each column its cards from top to bottom, with each card's id, title, who it is given to, due day, priority, labels and number of comments. A card that holds sub-cards lists them under it, with how many are done, and a sub-card lists its own sub-cards the same way. A new board has the columns To do, Doing and Done. The board is not a whiteboard; whiteboards are in the catervas-whiteboard connection. When the person gives you a card, Catervas tells you in a message that opens a new conversation named after the card, and what others write on the card later comes to that conversation. Make a new column with create_board_column. Only the person can delete a card or a column.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_epic",
    description: [
      "Make an epic: one card that holds a whole project, with its parts and tasks inside it, so that when every card is done the product works. Use it to build a project or product from scratch, after you wrote its spec as a page (see spec_page).",
      "An epic has three levels: the epic, its parts (cards with no \"parent\", such as \"Payments\"), and the tasks in each part (cards whose \"parent\" is a part's key). A task is small enough for one agent to finish in one conversation: about one pull request, page or check. A part with no tasks is a task itself. Give each piece of setup, such as a database, a task of its own.",
      "Every card that holds no cards needs \"done_when\": one to three checks anyone can test, with at least one failure case, that pass with only this card and the cards it waits for done. If a check needs another card's work, make this card wait for it. A part with tasks needs none: Catervas moves it to Done when its tasks are, and the epic when its parts are.",
      "\"waits_for\": keys of cards that must be in Done first. Use it only where the work needs their result. A wait for a part is a wait for every task in it. No wait for itself, its own part or its own tasks, and no circle.",
      "Catervas adds the last part, \"Check the whole product\", which waits for every other part. Leave it out.",
      "To build an application that a person will approve and Catervas will run: first read the workspace's knowledge pages and the repository's rules, such as AGENTS.md. List the spec's \"requirements\", give each task the ids it \"covers\" and \"fails_when\", what it must refuse, and start with a setup task. Every requirement needs a task that covers it with a failure check.",
      "Nothing is saved if a rule fails; the answer says what to change. The epic starts as a draft. When the person starts it, Catervas gives the ready tasks to the agent they chose, two at most at the same time, each in its own conversation.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What the finished product is, in a few words, such as \"Booking website for the grooming shop\"." },
        spec_page: {
          type: "string",
          description:
            'The spec page, by its id, name or path. A spec page has these parts, in this order: Goal (what the finished product does, for whom); Users and their main tasks; In scope, and a list "Not in this epic"; How it is built (the parts, the technology, where data is kept, and every name that tasks share, such as files, element ids, class names, routes and function names, so that tasks running at the same time match); Decisions (each choice a task depends on, which you asked the person about with ask_the_person); The finished check (the steps a person follows to see the product work from start to end).',
        },
        description: { type: "string", description: "One or two sentences on the goal. Markdown is kept as written." },
        cards: {
          type: "array",
          description: `The parts and tasks, at most ${KANBAN_LIMITS.epicCards}.`,
          items: {
            type: "object",
            properties: {
              key: { type: "string", description: 'A short name of your own, different for each card, such as "db-schema".' },
              title: { type: "string" },
              parent: { type: "string", description: "The key of the part it sits in. Left out, it is a part." },
              description: { type: "string", description: "What to do, with the files, pages or links it needs." },
              done_when: { type: "array", items: { type: "string" }, description: "One to three checks anyone can test, needed on every card that holds no cards." },
              waits_for: { type: "array", items: { type: "string" }, description: "The keys of the cards that must be done first." },
              areas: {
                type: "array",
                items: { type: "string" },
                description: 'The folders, files or named pieces of the product it changes, such as "src/storage/" or "database tables". Two tasks that share an area never run at the same time, so give tasks separate areas where you can.',
              },
              covers: { type: "array", items: { type: "string" }, description: "The ids of the requirements this task builds, on a task only." },
              fails_when: { type: "array", items: { type: "string" }, description: 'What this task must refuse, each a check that must fail, such as "a manager cannot approve their own expense".' },
            },
            required: ["key", "title"],
          },
        },
        requirements: {
          type: "array",
          description: "For an application built from an approved spec: each requirement of the spec, with a short id.",
          items: { type: "object", properties: { id: { type: "string", description: 'Such as "R1".' }, text: { type: "string" } }, required: ["id", "text"] },
        },
      },
      required: ["title", "spec_page", "cards"],
    },
  },
  {
    name: "finish_task",
    description:
      'Finish a task of an epic: write its hand-over note and move it to Done, in one step. The tasks that waited for it read the note in their first message, so say what you built, where it is, how to use it, what they must call and must not change, and the small choices you made. A task of an epic can only reach Done this way. Use it when the task\'s "Done when" checks pass.',
    inputSchema: {
      type: "object",
      properties: { card, note: { type: "string", description: "The hand-over note, in plain words, at most 4,000 characters." } },
      required: ["card", "note"],
    },
  },
  {
    name: "read_epic",
    description:
      'Read an epic: its state, its spec page, how many of its tasks are done, its tree of parts and tasks with what each still waits for, and "readyNow": the tasks whose waits are all done and that nobody has yet.',
    inputSchema: { type: "object", properties: { card: { ...card, description: `The epic: ${card.description}` } }, required: ["card"] },
  },
  {
    name: "read_board_card",
    description:
      "Read one card of the board in full: its column, title, description, who it is given to, start and due days, priority, labels, the card it sits inside if it is a sub-card, its sub-cards, its files, and its comments and history, oldest first.",
    inputSchema: { type: "object", properties: { card }, required: ["card"] },
  },
  {
    name: "create_board_card",
    description:
      `Make a card on the board, for a piece of work to track. It goes at the bottom of the column you name, or of the first column (usually To do). Use it when the person asks you to track work, add a task or note something to do, rather than a list on a page. With "inside", it is a sub-card of that card instead: a smaller piece of its work, listed at the end of its sub-cards and not in the board's columns. A sub-card can hold sub-cards of its own, so cards go three levels deep at most: a card, its sub-cards and their sub-cards. Only the title is needed. For a whole project or product built from scratch, use create_epic instead. Answers with the card as it was saved, including its id. Example: {"title": "Send the December invoices", "column": "To do", "given_to": "me", "due": "2026-12-05"}.`,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What the work is, in a few words." },
        column,
        description: { type: "string", description: "More detail, in plain words. Markdown is kept as written." },
        given_to: givenTo,
        due,
        start,
        priority,
        labels,
        inside: { ...card, description: `The card this one is a sub-card of: ${card.description} It can be a sub-card itself, but not one of the third level. Left out, a card of the board.` },
        waits_for: waitsFor,
      },
      required: ["title"],
    },
  },
  {
    name: "change_board_card",
    description:
      "Change a card's title, description, who it is given to, start or due day, priority or labels, or the card it sits inside. Give only what changes; the rest stays as it is. To move a card to another column, use move_board_card.",
    inputSchema: {
      type: "object",
      properties: {
        card,
        title: { type: "string" },
        description: { type: "string", description: "The whole new description; it replaces the old one." },
        given_to: givenTo,
        due,
        start,
        priority,
        labels: { ...labels, description: `${labels.description} The list replaces the card's labels.` },
        waits_for: { ...waitsFor, description: `${waitsFor.description} The list replaces the cards it waited for; an empty list makes it wait for none.` },
        inside: {
          type: "string",
          description:
            'The card to put it inside, by id or exact title, which makes it a sub-card; or "the board" to take a sub-card out and make it a card of the board again. A card cannot go inside one of its own sub-cards, and the cards under it must stay within three levels.',
        },
      },
      required: ["card"],
    },
  },
  {
    name: "move_board_card",
    description:
      'Move a card to another column, or to another place in its own column. For example, move a card to "Doing" when you start its work and to "Done" when it is finished. It goes to the bottom of the column unless you give a position. Keep the cards given to you up to date this way, and write what you did or what you need on the card with comment_on_board_card. Example: {"card": "Send the December invoices", "column": "Doing"}.',
    inputSchema: {
      type: "object",
      properties: {
        card,
        column,
        position: { type: "number", description: "Where in the column it goes, counted from 1 at the top. Left out, it goes to the bottom." },
      },
      required: ["card", "column"],
    },
  },
  {
    name: "comment_on_board_card",
    description:
      `Write a comment on a card, which the person and the other people of the workspace read on the card. Use it to say what you did, what you found or what you need, in plain words and in a few lines: at most ${KANBAN_LIMITS.agentComment} characters. Put longer detail in a page of the workspace or a pull request, and name it in the comment.`,
    inputSchema: {
      type: "object",
      properties: { card, text: { type: "string", description: `The comment, at most ${KANBAN_LIMITS.agentComment} characters.` } },
      required: ["card", "text"],
    },
  },
  {
    name: "create_board_column",
    description:
      'Make a new column on the workspace\'s board of cards, such as "Review" or "Waiting on the client". It goes at the right end of the board, or at the place you give, counted from 1 at the left. A column\'s name is unique on its board, and a board holds at most 20 columns. Answers with the board\'s columns from left to right. Only the person can rename, delete or reorder columns. Example: {"name": "Review", "position": 3}.',
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The new column's name, in a few words." },
        position: { type: "number", description: "Where the column goes, counted from 1 at the left. Left out, at the right end." },
      },
      required: ["name"],
    },
  },
  REPORT_BLOCKER_TOOL,
] as const;

export const KANBAN_TOOL_NAMES = new Set<string>(KANBAN_TOOLS.map((tool) => tool.name));

/** The agent asking, which is also who a card can be given to as "me". */
export interface KanbanCaller {
  groupId: string;
  agentId: string;
  agentName: string;
  /** The conversation the call came from, when Catervas knows it, so that answers to a question go back there. */
  conversation?: string | null;
  /** Shows a question asked with ask_the_person in that conversation too, as a card answerable there. */
  showAskedCard?: (groupId: string, cardId: string) => void;
}

type Args = Record<string, unknown>;

function text(args: Args, name: string, optional = false): string | undefined {
  const value = args[name];
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value;
}

function textList(args: Args, name: string): string[] | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new CatervasError(400, `"${name}" must be a list of text.`);
  return value as string[];
}

/** Who a card is given to, in the words the agents use. */
function givenToWords(assignee: KanbanAssignee | null, self: string): string | null {
  if (assignee === null) return null;
  if (assignee.kind === "owner") return "the person";
  if (assignee.kind === "person") return assignee.name;
  return assignee.id === self ? "you" : assignee.name;
}

function cardSummary(card: KanbanCardView, self: string) {
  return {
    id: card.id,
    title: card.title,
    givenTo: givenToWords(card.assignee, self),
    due: card.dueDate,
    ...(card.startDate && { start: card.startDate }),
    ...(card.priority && { priority: priorityName(card.priority) }),
    labels: card.labels,
    comments: card.commentCount,
    ...(card.ask && card.ask.kind !== "none" && { question: card.ask.answer ? "answered" : "waiting for the person's answer" }),
    ...waitWords(card),
  };
}

/** What a card waits for, in the words an agent reads: the cards not done yet, or that it is ready. Nothing when it waits for none. */
function waitWords(card: KanbanCardView): { waitsFor?: string[]; ready?: boolean } {
  if (card.waitsFor.length === 0) return {};
  const open = card.waitsFor.filter((wait) => !wait.done);
  return open.length === 0 ? { ready: true } : { waitsFor: open.map((wait) => `${wait.title} (${wait.id})`), ready: false };
}

/**
 * A sub-card in a list under its card: enough to name it and see where it stands. Given `subsOf`, a sub-card that
 * holds sub-cards of its own lists them under it in the same way.
 */
function subCardSummary(card: KanbanCardView, self: string, columnName: (id: string) => string | null, subsOf?: (id: string) => KanbanCardView[]): Record<string, unknown> {
  return {
    id: card.id,
    title: card.title,
    column: columnName(card.columnId),
    givenTo: givenToWords(card.assignee, self),
    due: card.dueDate,
    ...(card.priority && { priority: priorityName(card.priority) }),
    ...waitWords(card),
    ...(card.subCards && {
      subCards: subsOf
        ? { done: `${card.subCards.done} of ${card.subCards.total}`, cards: subsOf(card.id).map((sub) => subCardSummary(sub, self, columnName, subsOf)) }
        : { done: `${card.subCards.done} of ${card.subCards.total}` },
    }),
  };
}

/** A priority from an agent's words; "none" or empty for none. */
function priorityWords(args: Args): KanbanPriority | null | undefined {
  const value = args.priority;
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new CatervasError(400, '"priority" is "urgent", "high", "normal", "low" or "none".');
  const clean = value.trim().toLowerCase();
  if (clean === "" || clean === "none") return null;
  if (!["urgent", "high", "normal", "low"].includes(clean)) throw new CatervasError(400, '"priority" is "urgent", "high", "normal", "low" or "none".');
  return clean as KanbanPriority;
}

/** A card's question and answer, in the words an agent reads. */
function askWords(card: KanbanCardView) {
  const ask = card.ask;
  if (!ask) return {};
  const answer = ask.answer
    ? {
        ...(ask.answer.choices.length > 0 && { picked: ask.answer.choices }),
        // Words with no choice picked are the person's own answer in place of the choices, not a note on one.
        ...(ask.answer.text !== "" && { [ask.kind === "text" || (ask.answer.choices.length === 0 && ask.kind !== "action") ? "text" : "note"]: ask.answer.text }),
        by: ask.answer.person?.name ?? "the person",
        at: new Date(ask.answer.at).toISOString(),
      }
    : null;
  if (ask.kind === "none") return { markedDone: answer };
  return {
    question: {
      kind: ask.kind,
      ...(ask.kind === "choice" && { choices: ask.choices, multiple: ask.multiple }),
      ...(ask.kind === "action" && { button: ask.button }),
      askedBy: ask.askedBy?.name ?? null,
      answer: answer ?? "not answered yet",
    },
  };
}

/** An epic in the words an agent reads: its state, spec page, progress, tree and the tasks that can start now. */
function epicInFull(kanban: Kanban, caller: KanbanCaller, cardId: string) {
  const read = kanban.readEpic(caller.groupId, cardId);
  const columns = kanban.board(caller.groupId).columns;
  const columnName = (id: string) => columns.find((each) => each.id === id)?.name ?? null;
  const node = (each: KanbanEpicNode): Record<string, unknown> => ({
    id: each.card.id,
    title: each.card.title,
    column: columnName(each.card.columnId),
    givenTo: givenToWords(each.card.assignee, caller.agentId),
    ...(each.card.waitsFor.some((wait) => !wait.done) && { waitsFor: each.card.waitsFor.filter((wait) => !wait.done).map((wait) => `${wait.title} (${wait.id})`) }),
    ...(each.children.length === 0 && !each.done && { ready: each.ready }),
    ...(each.children.length > 0 && { cards: each.children.map(node) }),
  });
  return {
    id: read.card.id,
    title: read.card.title,
    state: read.card.epic?.state ?? null,
    specPage: read.card.epic?.specPage?.name ?? null,
    column: columnName(read.card.columnId),
    tasksDone: `${read.tasks.done} of ${read.tasks.total}`,
    parts: read.tree.map(node),
    readyNow: read.readyNow.map((card) => ({ id: card.id, title: card.title })),
  };
}

function cardInFull(kanban: Kanban, caller: KanbanCaller, detail: KanbanCardDetail) {
  const columns = kanban.board(caller.groupId).columns;
  const columnName = (id: string) => columns.find((each) => each.id === id)?.name ?? null;
  return {
    id: detail.id,
    column: columnName(detail.columnId),
    position: detail.position + 1,
    title: detail.title,
    description: detail.description,
    givenTo: givenToWords(detail.assignee, caller.agentId),
    due: detail.dueDate,
    start: detail.startDate,
    priority: detail.priority ? priorityName(detail.priority) : null,
    labels: detail.labels,
    ...(detail.parent && { insideCard: { id: detail.parent.id, title: detail.parent.title } }),
    ...(detail.waitsFor.length > 0 && {
      waitsFor: detail.waitsFor.map((wait) => ({ id: wait.id, title: wait.title, done: wait.done })),
      ready: detail.waitsFor.every((wait) => wait.done),
    }),
    ...(detail.subCardList.length > 0 && {
      subCards: {
        done: `${detail.subCards?.done ?? 0} of ${detail.subCardList.length}`,
        cards: detail.subCardList.map((sub) => subCardSummary(sub, caller.agentId, columnName)),
      },
    }),
    ...(detail.files.length > 0 && { files: detail.files.map((file) => ({ id: file.id, name: file.name, type: file.type, bytes: file.bytes })) }),
    ...(detail.areas.length > 0 && { areas: detail.areas }),
    ...(detail.handover && { handoverNote: detail.handover.note }),
    ...askWords(detail),
    comments: detail.comments.map((comment) => ({
      by: comment.author === null ? (comment.person?.name ?? "the person") : comment.author.id === caller.agentId ? "you" : comment.author.name,
      text: comment.body,
      at: new Date(comment.createdAt).toISOString(),
    })),
    ...(detail.history.length > 0 && {
      history: detail.history.map((line) => ({
        what: line.what,
        by: line.by === null ? "the person" : line.by.kind === "agent" ? (line.by.name === caller.agentName ? "you" : line.by.name) : line.by.name,
        at: new Date(line.at).toISOString(),
      })),
    }),
  };
}

export function callKanbanTool(kanban: Kanban, caller: KanbanCaller, name: string, args: Args): unknown {
  const { groupId, agentId, agentName } = caller;
  const self = { id: agentId, name: agentName };
  const assignee = () => {
    const words = text(args, "given_to", true);
    return words === undefined ? undefined : kanban.assigneeFromWords(groupId, words, self);
  };
  const earlier = () => {
    const words = text(args, "continues", true);
    return words === undefined || words.trim() === "" ? null : kanban.findCard(groupId, words).id;
  };
  const dueDay = (name = "due") => {
    const value = text(args, name, true);
    return value === undefined ? undefined : value.trim() === "" ? null : value;
  };
  /** The cards named in "waits_for", by id, or undefined when left out. */
  const waits = () => {
    const list = textList(args, "waits_for");
    return list === undefined ? undefined : list.map((words) => kanban.findCard(groupId, words).id);
  };
  /** The card named in "inside": its id, null for "the board", or undefined when left out. */
  const inside = () => {
    const words = text(args, "inside", true);
    if (words === undefined) return undefined;
    if (["", "the board", "board", "none", "nobody", "nothing"].includes(words.trim().toLowerCase())) return null;
    return kanban.findCard(groupId, words).id;
  };
  switch (name) {
    case "read_task_board": {
      const board = kanban.board(groupId);
      const columnName = (id: string) => board.columns.find((each) => each.id === id)?.name ?? null;
      const subsOf = (id: string) => board.cards.filter((card) => card.parentId === id);
      return {
        whoGivesOutCards: kanban.handOutWords(groupId),
        // In a workspace of several people, who they are, so that a card can be given to one by name.
        ...((board.people ?? []).length > 1 && {
          people: (board.people ?? []).map((person) => `${person.name} (${person.role === "owner" ? "Owner" : "Member"})`),
        }),
        columns: board.columns.map((each) => ({
          id: each.id,
          name: each.name,
          cards: board.cards
            .filter((card) => card.columnId === each.id && card.parentId === null)
            .map((card) => ({
              ...cardSummary(card, agentId),
              ...(card.subCards && {
                subCards: { done: `${card.subCards.done} of ${card.subCards.total}`, cards: subsOf(card.id).map((sub) => subCardSummary(sub, agentId, columnName, subsOf)) },
              }),
            })),
        })),
      };
    }
    case "create_epic": {
      const list = args.cards;
      if (!Array.isArray(list) || list.some((each) => typeof each !== "object" || each === null)) throw new CatervasError(400, '"cards" must be a list of cards, each with a "key" and a "title".');
      const words = (value: unknown, field: string): string[] | undefined => {
        if (value === undefined) return undefined;
        if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new CatervasError(400, `"${field}" must be a list of text.`);
        return value as string[];
      };
      const spec = args.spec_page_id && typeof args.spec_page_id === "string" ? { id: args.spec_page_id, name: String(args.spec_page_name ?? text(args, "spec_page")) } : null;
      const { epic, keys } = kanban.createEpic(
        groupId,
        {
          title: text(args, "title")!,
          description: text(args, "description", true),
          specPage: spec,
          cards: (list as Record<string, unknown>[]).map((each) => ({
            key: typeof each.key === "string" ? each.key : "",
            title: typeof each.title === "string" ? each.title : "",
            parent: typeof each.parent === "string" ? each.parent : undefined,
            description: typeof each.description === "string" ? each.description : undefined,
            doneWhen: words(each.done_when, "done_when"),
            waitsFor: words(each.waits_for, "waits_for"),
            areas: words(each.areas, "areas"),
            covers: words(each.covers, "covers"),
            failsWhen: words(each.fails_when, "fails_when"),
          })),
          ...(Array.isArray(args.requirements) && {
            requirements: (args.requirements as Record<string, unknown>[]).map((each) => ({ id: typeof each?.id === "string" ? each.id : "", text: typeof each?.text === "string" ? each.text : "" })),
          }),
        },
        agentName,
      );
      return {
        ...epicInFull(kanban, caller, epic.id),
        keys,
        next: "The epic is a draft. Tell the person it is ready for them to read on the board, and that nothing starts until they start it.",
      };
    }
    case "finish_task": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      return cardInFull(kanban, caller, kanban.finishTask(groupId, found.id, text(args, "note")!, agentName));
    }
    case "read_epic": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      return epicInFull(kanban, caller, found.id);
    }
    case "read_board_card": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      return cardInFull(kanban, caller, kanban.card(groupId, found.id));
    }
    case "create_board_card": {
      const columnWords = text(args, "column", true);
      const made = kanban.addCard(
        groupId,
        {
          title: text(args, "title")!,
          columnId: columnWords === undefined || columnWords.trim() === "" ? undefined : kanban.findColumn(groupId, columnWords).id,
          description: text(args, "description", true),
          assignee: assignee() ?? null,
          dueDate: dueDay() ?? null,
          startDate: dueDay("start") ?? null,
          priority: priorityWords(args) ?? null,
          labels: textList(args, "labels"),
          parentId: inside() ?? null,
          waitsFor: waits(),
        },
        agentName,
        earlier(),
      );
      // A card given to a person: what they write on it comes back to this conversation.
      if (made.assignee?.kind === "owner" || made.assignee?.kind === "person") kanban.follow(agentId, made.id, caller.conversation ?? null);
      return cardInFull(kanban, caller, made);
    }
    case "report_blocker": {
      const asked = reportBlocker(kanban, groupId, self, caller.conversation ?? null, args);
      caller.showAskedCard?.(groupId, asked.id);
      return { message: `Reported on Waiting on you as card ${asked.id}. End your reply now: you are told once when the person has done it and Catervas has checked it.`, card: asked.id };
    }
    case "ask_the_person": {
      const kind = text(args, "kind")!;
      if (!["text", "choice", "yes-no", "action"].includes(kind)) throw new CatervasError(400, '"kind" is "text", "choice", "yes-no" or "action".');
      const multiple = args.multiple;
      if (multiple !== undefined && typeof multiple !== "boolean") throw new CatervasError(400, '"multiple" is true or false.');
      const whom = text(args, "ask", true);
      const target = whom === undefined || whom.trim() === "" ? "owner" : kanban.assigneeFromWords(groupId, whom, self);
      if (target === null || (target !== "owner" && !target.startsWith("person:"))) {
        throw new CatervasError(400, '"ask" names the person, or one of the workspace\'s people. Only a person can be asked.');
      }
      const asked = kanban.ask(
        groupId,
        {
          question: text(args, "question")!,
          details: text(args, "details", true),
          kind: kind as "text" | "choice" | "yes-no" | "action",
          choices: textList(args, "choices"),
          multiple: multiple === true,
          button: text(args, "button", true) ?? null,
          assignee: target,
          columnId: (() => {
            const words = text(args, "column", true);
            return words === undefined || words.trim() === "" ? undefined : kanban.findColumn(groupId, words).id;
          })(),
          dueDate: dueDay() ?? null,
          labels: textList(args, "labels"),
        },
        self,
        caller.conversation ?? null,
      );
      caller.showAskedCard?.(groupId, asked.id);
      const where = caller.showAskedCard ? "on Waiting on you, and in this chat too" : "on Waiting on you";
      return {
        ...cardInFull(kanban, caller, asked),
        next: `The person sees this ${where}. Their answer comes to you in this conversation as a new message, so end your reply now rather than wait for it.`,
      };
    }
    case "change_board_card": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      const changed = kanban.changeCard(
        groupId,
        found.id,
        {
          title: text(args, "title", true),
          description: text(args, "description", true),
          assignee: assignee(),
          dueDate: dueDay(),
          startDate: dueDay("start"),
          priority: priorityWords(args),
          labels: textList(args, "labels"),
          parentId: inside(),
          waitsFor: waits(),
        },
        agentName,
        undefined,
        earlier(),
      );
      return cardInFull(kanban, caller, changed);
    }
    case "move_board_card": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      const target = kanban.findColumn(groupId, text(args, "column")!);
      const position = args.position;
      if (position !== undefined && (typeof position !== "number" || !Number.isFinite(position) || position < 1)) {
        throw new CatervasError(400, '"position" is a number counted from 1 at the top of the column.');
      }
      const moved = kanban.moveCard(groupId, found.id, target.id, position === undefined ? null : Math.floor(position) - 1, agentName);
      return cardInFull(kanban, caller, moved);
    }
    case "comment_on_board_card": {
      const found = kanban.findCard(groupId, text(args, "card")!);
      return cardInFull(kanban, caller, kanban.comment(groupId, found.id, text(args, "text")!, self));
    }
    case "create_board_column": {
      const position = args.position;
      if (position !== undefined && (typeof position !== "number" || !Number.isFinite(position) || position < 1)) {
        throw new CatervasError(400, '"position" is a number counted from 1 at the left of the board.');
      }
      let board = kanban.addColumn(groupId, text(args, "name")!, agentName);
      if (position !== undefined) {
        const made = board.columns[board.columns.length - 1]!;
        board = kanban.moveColumn(groupId, made.id, Math.floor(position) - 1, agentName);
      }
      return { columns: board.columns.map((each, index) => ({ id: each.id, name: each.name, position: index + 1 })) };
    }
    default:
      throw new CatervasError(400, `There is no board tool called "${name}".`);
  }
}
