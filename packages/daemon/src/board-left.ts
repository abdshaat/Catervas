import { describeWorkflow, type JobStepInput } from "@catervas/core";
import { parseJobSave, type JobBook } from "./job-book.js";
import type { WorkspaceItems } from "./items.js";
import type { Store } from "./store.js";
import type { BoardArchiveRows } from "./store-workspace.js";

/*
 * The board, its cards and epics, and the software factory left Catervas with threads (owner, 19 December 2026:
 * "cards has to go, epics also go"). At the first start after the change, before any job can run:
 *
 * - each workspace whose board held cards gets a page "Board archive", with every column, card and comment, so that
 *   nothing on the board is lost; the cards that were not finished come first, as a checklist;
 * - the board's tables, its epics' and the software factory's are dropped;
 * - each job that woke when a card landed in a column, or that ran a health check of the factory, is switched off,
 *   loses that wake-up or step, and gets a note that says why.
 *
 * It runs in code, not in a step of the database's layout, because only code writes pages and a job's steps.
 */

export const BOARD_ARCHIVE_NAME = "Board archive";
export const BOARD_ARCHIVE_EMOJI = "🗂️";

/** The note a job that woke when a card landed in a column is given. */
export const CARD_WAKE_LEFT_NOTE =
  "The board left Catervas, so this job no longer wakes when a card lands in a column. Give it a schedule or a pull request comment before you switch it on.";
/** The note a job with a Check health step is given. */
export const HEALTH_LEFT_NOTE = "Health checks left Catervas with the software factory, so this job's Check health step was taken out. Look at its steps before you switch it on.";

const FINISHED = /^(done|finished|complete(d)?)$/i;

/** The page that keeps a workspace's board. */
export function boardArchiveMarkdown(rows: BoardArchiveRows, people: (assignee: string | null) => string, now: Date): string {
  const columnName = new Map(rows.columns.map((column) => [column.id, column.name]));
  const finished = new Set(rows.columns.filter((column) => FINISHED.test(column.name.trim())).map((column) => column.id));
  const comments = new Map<string, BoardArchiveRows["comments"]>();
  for (const comment of rows.comments) comments.set(comment.cardId, [...(comments.get(comment.cardId) ?? []), comment]);
  const line = (words: string) => words.replace(/\s+/g, " ").trim();
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const lines: string[] = [
    `The board, its cards and epics left Catervas on ${day(now.getTime())}: each conversation is a thread now, and Waiting on you lists every thread that is not settled. This page keeps everything the board held, so that nothing is lost.`,
    "",
    "To go on with a card that was not finished, open a new thread with an agent and paste the card's title and text.",
    "",
  ];
  const open = rows.cards.filter((card) => !finished.has(card.columnId) && card.parentId === null && (card.askKind === null || card.answeredAt === null));
  lines.push("## Not finished when the board left", "");
  if (open.length === 0) lines.push("Every card was finished.", "");
  for (const card of open) {
    lines.push(`- [ ] **${line(card.title)}** (${columnName.get(card.columnId) ?? "?"}, given to ${people(card.assignee)}${card.askKind ? ", a question that waited for an answer" : ""})`);
  }
  lines.push("");
  for (const column of rows.columns) {
    lines.push(`## ${line(column.name)}`, "");
    const top = rows.cards.filter((card) => card.columnId === column.id && card.parentId === null);
    if (top.length === 0) lines.push("No cards.", "");
    const write = (card: BoardArchiveRows["cards"][number], depth: number) => {
      const pad = "  ".repeat(depth);
      lines.push(`${pad}- **${line(card.title)}**: given to ${people(card.assignee)}, made ${day(card.createdAt)}${card.dueDate ? `, due ${card.dueDate}` : ""}`);
      for (const text of card.description.trim().split("\n").filter((each) => each.trim() !== "")) lines.push(`${pad}  > ${text}`);
      for (const comment of comments.get(card.id) ?? []) lines.push(`${pad}  - ${line(comment.author)}, ${day(comment.createdAt)}: ${line(comment.body)}`);
      if (depth < 4) for (const sub of rows.cards.filter((each) => each.parentId === card.id)) write(sub, depth + 1);
    };
    for (const card of top) write(card, 0);
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Write each workspace's page "Board archive", then drop the board's tables. Safe to run at every start: once the
 * tables are gone, it does nothing. A page that cannot be written leaves the tables in place, so that the next start
 * tries again and nothing is lost.
 */
export function archiveBoards(store: Store, items: WorkspaceItems, people: (groupId: string, assignee: string | null) => string, now = new Date()): number {
  if (!store.boardTablesLeft()) return 0;
  let written = 0;
  try {
    for (const groupId of store.groupsWithCards()) {
      const rows = store.boardArchiveRows(groupId);
      items.createPage(groupId, BOARD_ARCHIVE_NAME, null, boardArchiveMarkdown(rows, (assignee) => people(groupId, assignee), now), null, BOARD_ARCHIVE_EMOJI);
      written++;
    }
  } catch (error) {
    console.error(`Catervas could not write a page "${BOARD_ARCHIVE_NAME}": ${(error as Error).message}. The board stays until the next start.`);
    return written;
  }
  store.dropBoardTables();
  return written;
}

/**
 * Switch off each job that woke when a card landed in a column or ran a Check health step, take that out, and give it
 * a note. Gives the number of jobs changed.
 */
export function noteJobsFromBoard(store: Store, book: JobBook): number {
  let noted = 0;
  for (const job of store.listJobs()) {
    const steps = job.workflow.steps;
    const cardWake = steps.some((step) => step.kind === "wake" && step.card !== undefined);
    const health = steps.some((step) => step.kind === "health");
    if (!cardWake && !health) continue;
    try {
      const described = describeWorkflow({ ...job.workflow, steps: steps.filter((step) => step.kind !== "health").map((step) => (step.kind === "wake" ? { ...step, card: undefined } : step)) });
      const notes: JobStepInput[] = [
        ...(cardWake ? [{ key: "board-left", kind: "note" as const, title: "The board left", instructions: CARD_WAKE_LEFT_NOTE }] : []),
        ...(health ? [{ key: "health-left", kind: "note" as const, title: "Health checks left", instructions: HEALTH_LEFT_NOTE }] : []),
      ];
      store.setJobEnabled(job.id, false, Date.now());
      book.save(job.id, parseJobSave({ ...described, steps: [...described.steps.filter((step) => step.kind !== "health"), ...notes], runner: job.workflow.runnerId ?? null }), undefined, { unready: true });
      noted++;
    } catch (error) {
      store.setJobEnabled(job.id, false, Date.now());
      console.error(`Catervas could not give the job "${job.workflow.name}" (${job.id}) its note about the board: ${(error as Error).message}. It stays switched off.`);
    }
  }
  return noted;
}
