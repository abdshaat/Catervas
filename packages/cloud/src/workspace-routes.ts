import { z } from "zod";
import {
  BoardScope,
  CreateBoardInput,
  MAX_ATTACHMENT_BYTES,
  RenameBoardInput,
  SaveBoardInput,
  UpdateGroupInput,
  type CardWork,
  type CardWorkState,
} from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import { kanbanPageQuery, type KanbanCardDetail } from "../../daemon/src/kanban.js";
import { pageTextAnswer } from "../../daemon/src/page-search.js";
import { downloadDisposition, isPicture, MAX_FILE_BYTES } from "../../daemon/src/files.js";
import { parseJobSave } from "../../daemon/src/job-book.js";
import { parseLoopSave, parseLoopTemplateDetails } from "../../daemon/src/loop-book.js";
import { RouteTable, type RouteRequest } from "../../daemon/src/routes.js";
import type { Workspace } from "./workspace.js";
import { startFactoryRun, type StartReadiness } from "../../daemon/src/factory/start.js";
import { approveMaintenancePolicy } from "../../daemon/src/factory/maintenance.js";
import { syncImprovements } from "../../daemon/src/factory/improvement.js";
import { maintenanceWithHealth, parseStopBody, setHealthStopped } from "../../daemon/src/factory/health.js";
import type { FactoryRunner } from "../../daemon/src/factory/execute.js";

/*
 * The calls a workspace's object answers, by the same methods, paths and bodies as the daemon's routes in
 * `packages/daemon/src/api.ts`, so that the dashboard makes the same calls to either host. The Worker has
 * already found the person and checked, from `ROUTE_ACCESS`, that they may make the call in this workspace.
 * `test/workspace-routes.test.ts` checks that every route here is one the daemon serves, with the same right.
 *
 * The bodies are read with the same rules as the daemon's; they are written again here, not shared, while the
 * daemon's routes are still changing in stage 2. Joining the two is left for when stage 2 is merged.
 */

const NewItemBody = z.object({
  kind: z.enum(["page", "spreadsheet"]),
  name: z.string().min(1).max(200),
  folderId: z.string().max(100).nullable().optional(),
  parentId: z.string().max(100).nullable().optional(),
  emoji: z.string().max(40).nullable().optional(),
});
const ChangeItemBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
    folderId: z.string().max(100).nullable().optional(),
    parentId: z.string().max(100).nullable().optional(),
    before: z.string().max(100).nullable().optional(),
    emoji: z.string().max(40).nullable().optional(),
  })
  .refine(
    (body) => body.name !== undefined || body.folderId !== undefined || body.parentId !== undefined || body.emoji !== undefined,
    "Give a new name, a folder, a page to sit inside or an emoji.",
  )
  .refine((body) => body.before === undefined || body.parentId !== undefined, "Give the page it sits inside with the page to put it before.");
const NewFolderBody = z.object({ name: z.string().min(1).max(120), parentId: z.string().max(100).nullable().optional() });
const ChangeFolderBody = z
  .object({ name: z.string().min(1).max(120).optional(), parentId: z.string().max(100).nullable().optional() })
  .refine((body) => body.name !== undefined || body.parentId !== undefined, "Give a new name or a folder to move it into.");
const ItemContentBody = z.object({ content: z.unknown(), revision: z.number().int().min(1) });
const KanbanColumnBody = z.object({ name: z.string().max(200) });
const KanbanColumnChangeBody = z
  .object({ name: z.string().max(200).optional(), index: z.number().int().min(0).optional() })
  .refine((body) => body.name !== undefined || body.index !== undefined, "Give a new name or a new place.");
const KanbanNewCardBody = z.object({
  title: z.string().max(1000),
  columnId: z.string().max(100).optional(),
  description: z.string().max(40_000).optional(),
  assignee: z.string().max(100).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  labels: z.array(z.string().max(200)).max(50).optional(),
  /** The card it sits inside, which makes it a sub-card. */
  parentId: z.string().max(100).nullable().optional(),
  startDate: z.string().max(40).nullable().optional(),
  priority: z.enum(["urgent", "high", "normal", "low"]).nullable().optional(),
  /** The cards it waits for, by id: it is ready when every one of them is in the finished column. The list replaces the old one. */
  waitsFor: z.array(z.string().max(100)).max(50).optional(),
  index: z.number().int().min(0).optional(),
});
const KanbanCardChangeBody = z.object({
  title: z.string().max(1000).optional(),
  description: z.string().max(40_000).optional(),
  assignee: z.string().max(100).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  labels: z.array(z.string().max(200)).max(50).optional(),
  /** The card it sits inside, or null to make a sub-card a card of the board. */
  parentId: z.string().max(100).nullable().optional(),
  startDate: z.string().max(40).nullable().optional(),
  priority: z.enum(["urgent", "high", "normal", "low"]).nullable().optional(),
  /** The cards it waits for, by id: it is ready when every one of them is in the finished column. The list replaces the old one. */
  waitsFor: z.array(z.string().max(100)).max(50).optional(),
  revision: z.number().int().min(1).optional(),
});
/** Where a moved card goes: a place from the top, or beside another card of the column, which is how a column shown a page at a time says it. */
const KanbanMoveBody = z.object({
  columnId: z.string().max(100),
  index: z.number().int().min(0).nullable().optional(),
  before: z.string().max(100).optional(),
  after: z.string().max(100).optional(),
});
/** The place a move asks for, as Kanban.moveCard takes it. */
const placeOf = (body: z.infer<typeof KanbanMoveBody>) =>
  body.before !== undefined ? { before: body.before } : body.after !== undefined ? { after: body.after } : (body.index ?? null);
const KanbanCommentBody = z.object({ body: z.string().max(20_000) });
/** A file the workspace keeps, to attach to a card. */
const KanbanFileBody = z.object({ fileId: z.string().min(1).max(100) });
/** The person's answer to a card's question, or the note with which they mark an ordinary card done. */
const KanbanAnswerBody = z.object({ choices: z.array(z.string().max(200)).max(20).optional(), text: z.string().max(20_000).optional() });
const JobSwitchBody = z.object({ on: z.boolean() });
/** Making a job: the whole job (see JobSave), and optionally the whiteboard to draw it on. */
const JobCreateBody = z.object({ drawOn: z.string().min(1).nullable().optional() }).passthrough();
const JobDrawBody = z.object({ board: z.string().min(1) });

type Params = { id: string; column?: string; card?: string; number?: string; fileId?: string; message?: string };

/** The person a call is from, which the Worker found and checked. */
function personOf(request: RouteRequest): { id: string } {
  if (!request.person) throw new CatervasError(401, "Not signed in.");
  return request.person;
}

/** What the workspace's object answers about the agents' work on cards, which needs its agents (card kcard_0ca36d0a96). */
export interface CloudCardWorkRoutes {
  marks(groupId: string): Record<string, CardWorkState>;
  work(groupId: string, card: KanbanCardDetail): Promise<CardWork | null>;
  /** The workspace's GitHub sign-in and Model center, for starting a software factory run. Left out, no run starts. */
  factoryReadiness?(): Promise<StartReadiness>;
  /** The runner that stops a run, where the host offers runs. */
  factoryRunner?: FactoryRunner;
}

/** How many entries of a workspace's record of its agents' actions one read gives, as on a person's own computer. */
const ACTIVITY_PAGE = 100;

/** The workspace's routes, answered over its object's own parts. */
export function workspaceRoutes(workspace: Workspace, cards?: CloudCardWorkRoutes): RouteTable {
  const routes = new RouteTable();
  const { items, kanban, files, notices } = workspace;
  const mine = (id: string) => workspace.mustBe(id);

  // The workspace itself: its name, its goal, and the rules of its board.
  routes.patch<{ Params: Params }>("/api/groups/:id", async (request) => workspace.update(mine(request.params.id), UpdateGroupInput.parse(request.body)));

  // The workspace's goal, which the person sets by changing the workspace itself and hands to its agent here.
  routes.get<{ Params: Params }>("/api/groups/:id/goal", async (request) => notices.goal(mine(request.params.id)));
  routes.post<{ Params: Params }>("/api/groups/:id/goal/start", async (request) => notices.startGoal(mine(request.params.id)));

  // Loops on an agent's Loops tab, kept as jobs of the workspace, as on the daemon. The Worker sends these calls here
  // rather than to the agent's object, and the loop book refuses an agent that is not one of this workspace's.
  type LoopParams = { id: string; loop: string };
  type TemplateParams = { id: string; template: string };
  const { loops } = workspace;
  routes.get<{ Params: Params }>("/api/agents/:id/loops", async (request) => loops.list(request.params.id));
  routes.post<{ Params: Params }>("/api/agents/:id/loops", async (request, reply) => reply.code(201).send(loops.create(request.params.id, parseLoopSave(request.body))));
  routes.post<{ Params: Params }>("/api/agents/:id/loops/describe", async (request, reply) =>
    reply.code(202).send(await loops.describe(request.params.id, z.object({ words: z.string() }).parse(request.body).words)),
  );
  routes.put<{ Params: LoopParams }>("/api/agents/:id/loops/:loop", async (request) => loops.save(request.params.id, request.params.loop, parseLoopSave(request.body)));
  routes.delete<{ Params: LoopParams }>("/api/agents/:id/loops/:loop", async (request, reply) => {
    await loops.delete(request.params.id, request.params.loop);
    return reply.code(204).send();
  });
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/start", async (request, reply) => reply.code(202).send(loops.start(request.params.id, request.params.loop)));
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/stop", async (request) =>
    loops.stop(request.params.id, request.params.loop, z.object({ now: z.boolean().optional() }).parse(request.body ?? {}).now === true),
  );
  routes.get<{ Params: Params }>("/api/agents/:id/loop-templates", async (request) => loops.templates(request.params.id));
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/template", async (request, reply) =>
    reply.code(201).send(loops.saveAsTemplate(request.params.id, request.params.loop, parseLoopTemplateDetails(request.body))),
  );
  routes.put<{ Params: TemplateParams }>("/api/agents/:id/loop-templates/:template", async (request) =>
    loops.editTemplate(request.params.id, request.params.template, parseLoopTemplateDetails(request.body)),
  );
  routes.delete<{ Params: TemplateParams }>("/api/agents/:id/loop-templates/:template", async (request, reply) => {
    loops.deleteTemplate(request.params.id, request.params.template);
    return reply.code(204).send();
  });

  // Jobs, each kept on its own in the workspace and run by one of its agents, as on the daemon.
  const { jobBook, jobs } = workspace;
  const jobOf = (jobId: string) => jobBook.job(jobId, { groupId: workspace.spec().id }).id;
  routes.get<{ Params: Params }>("/api/groups/:id/jobs", async (request) => jobBook.list({ groupId: mine(request.params.id) }));
  routes.post<{ Params: Params }>("/api/groups/:id/jobs", async (request, reply) => {
    const groupId = mine(request.params.id);
    const body = JobCreateBody.parse(request.body ?? {});
    // A new job is made switched off: the person switches it on once it is as they want it.
    const made = jobBook.create({ groupId }, parseJobSave(request.body), { on: false, drawOn: body.drawOn ?? null });
    return reply.code(201).send(jobBook.detail(made.id));
  });
  routes.get<{ Params: Params }>("/api/jobs/:id", async (request) => jobBook.detail(jobOf(request.params.id)));
  routes.put<{ Params: Params }>("/api/jobs/:id", async (request) => jobBook.detail(jobBook.save(jobOf(request.params.id), parseJobSave(request.body)).id));
  routes.put<{ Params: Params }>("/api/jobs/:id/switch", async (request) => {
    jobBook.setOn(jobOf(request.params.id), JobSwitchBody.parse(request.body).on);
    return jobBook.detail(request.params.id);
  });
  // The keys one of a job's own connectors needs, which the job holds for its runs alone.
  routes.put<{ Params: Params & { name: string } }>("/api/jobs/:id/connectors/:name/keys", async (request) => {
    const jobId = jobOf(request.params.id);
    const values = z.record(z.string().min(1).max(200), z.string().max(20_000)).parse(request.body);
    await workspace.setJobKeys(jobId, request.params.name, values);
    return jobBook.detail(jobId);
  });
  routes.post<{ Params: Params }>("/api/jobs/:id/run", async (request, reply) => reply.code(202).send(jobBook.runNow(jobOf(request.params.id))));
  routes.get<{ Params: Params }>("/api/jobs/:id/runs", async (request) => jobBook.runs(jobOf(request.params.id)));
  routes.delete<{ Params: Params }>("/api/jobs/:id", async (request, reply) => {
    jobBook.delete(jobOf(request.params.id));
    return reply.code(204).send();
  });
  routes.put<{ Params: Params }>("/api/jobs/:id/drawing", async (request) => {
    jobBook.drawOn(jobOf(request.params.id), JobDrawBody.parse(request.body).board);
    return jobBook.detail(request.params.id);
  });
  routes.delete<{ Params: Params }>("/api/jobs/:id/drawing", async (request) => {
    jobBook.removeDrawing(jobOf(request.params.id));
    return jobBook.detail(request.params.id);
  });
  // The same, for a job named by the whiteboard it is drawn on, as the whiteboard's job card does.
  type JobParams = { kind: string; id: string; workflow: string };
  const drawnJob = (params: JobParams) => {
    workspace.board(BoardScope.parse({ kind: params.kind, id: params.id }));
    return jobOf(params.workflow);
  };
  routes.put<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow", async (request) => {
    jobs.setEnabled(drawnJob(request.params), JobSwitchBody.parse(request.body).on);
    return { ok: true };
  });
  routes.post<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow/run", async (request, reply) => reply.code(202).send(jobs.runNow(drawnJob(request.params))));
  routes.get<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow/runs", async (request) => jobs.history(drawnJob(request.params)));
  routes.post<{ Params: Params }>("/api/job-runs/:id/stop", async (request) => {
    await jobs.stopRun(request.params.id);
    return { ok: true };
  });

  // Whiteboards.
  routes.post<{ Params: Params }>("/api/groups/:id/boards", async (request, reply) =>
    reply.code(201).send(workspace.createBoard(mine(request.params.id), CreateBoardInput.parse(request.body ?? {}))),
  );
  routes.patch<{ Params: { id: string } }>("/api/boards/board/:id", async (request) =>
    workspace.renameBoard(request.params.id, RenameBoardInput.parse(request.body)),
  );
  routes.delete<{ Params: { id: string } }>("/api/boards/board/:id", async (request, reply) => {
    workspace.deleteBoard(request.params.id);
    return reply.code(204).send();
  });
  routes.get<{ Params: { kind: string; id: string } }>("/api/boards/:kind/:id", async (request) => workspace.board(BoardScope.parse(request.params)));
  routes.put<{ Params: { kind: string; id: string } }>("/api/boards/:kind/:id", { bodyLimit: 8 * 1024 * 1024 }, async (request) => {
    const body = SaveBoardInput.parse(request.body);
    return workspace.saveBoard(BoardScope.parse(request.params), body.doc, body.version);
  });

  // Pictures.
  routes.post<{ Params: Params; Querystring: { name?: string } }>("/api/groups/:id/files", { bodyLimit: MAX_FILE_BYTES }, async (request, reply) => {
    const groupId = mine(request.params.id);
    if (!(request.body instanceof Uint8Array)) {
      throw new CatervasError(415, "Send the picture itself, with the type the browser gives it, such as image/png.");
    }
    return reply.code(201).send(await files.add(groupId, request.query.name ?? "", request.body, null));
  });
  routes.get<{ Params: Params }>("/api/groups/:id/files", async (request) => files.list(mine(request.params.id)));
  routes.get<{ Params: Params; Querystring: { download?: string } }>("/api/groups/:id/files/:fileId", async (request, reply) => {
    const file = files.get(request.params.fileId!, mine(request.params.id));
    const stream = await files.open(file.id, file.groupId);
    return reply
      .header("Content-Type", file.type)
      .header("Content-Length", file.bytes)
      // Only a picture is shown; any other file, or one asked for as a download, is saved under its name.
      .header("Content-Disposition", isPicture(file.type) && request.query.download === undefined ? "inline" : downloadDisposition(file.name))
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header("Cache-Control", "private, max-age=31536000, immutable")
      .send(stream);
  });

  // Pages and spreadsheets.
  routes.post<{ Params: Params }>("/api/groups/:id/items", async (request, reply) => {
    const body = NewItemBody.parse(request.body);
    const groupId = mine(request.params.id);
    if (body.kind === "page" && (body.folderId ?? null) === null) {
      return reply.code(201).send(items.createPage(groupId, body.name, null, "", body.parentId ?? null, body.emoji ?? null));
    }
    return reply.code(201).send(items.create(groupId, body.kind, body.name, null, "", undefined, undefined, body.folderId ?? null));
  });
  routes.get<{ Params: Params }>("/api/items/:id", async (request) => items.get(workspace.item(request.params.id)));
  // Who has the page open: the agents that read it lately. Which people have it open is not told in the cloud yet,
  // because the workspace's live connections do not say what each person is looking at.
  routes.get<{ Params: Params }>("/api/items/:id/viewers", async (request) => {
    const itemId = workspace.item(request.params.id);
    return { itemId, people: [], agents: items.agentReaders(itemId) };
  });
  routes.get<{ Params: Params }>("/api/items/:id/connections", async (request) => items.connections(workspace.item(request.params.id)));
  routes.put<{ Params: Params }>("/api/items/:id/content", { bodyLimit: 9 * 1024 * 1024 }, async (request) => {
    const body = ItemContentBody.parse(request.body);
    return items.saveFromDashboard(workspace.item(request.params.id), body.content, body.revision);
  });
  routes.patch<{ Params: Params }>("/api/items/:id", async (request) => {
    const body = ChangeItemBody.parse(request.body);
    const id = workspace.item(request.params.id);
    if (body.folderId !== undefined) items.moveItem(id, body.folderId);
    if (body.parentId !== undefined) items.movePage(id, body.parentId, undefined, body.before);
    if (body.emoji !== undefined) items.setEmoji(id, body.emoji);
    return body.name !== undefined ? items.rename(id, body.name) : items.get(id);
  });
  routes.delete<{ Params: Params }>("/api/items/:id", async (request) => items.remove(workspace.item(request.params.id)));
  routes.post<{ Params: Params }>("/api/items/:id/undelete", async (request) => items.undelete(workspace.item(request.params.id)));
  routes.delete<{ Params: Params }>("/api/items/:id/for-good", async (request) => items.removeForGood(workspace.item(request.params.id)));
  routes.post<{ Params: Params }>("/api/groups/:id/deleted-pages/seen", async (request, reply) => {
    items.deletedListSeen(mine(request.params.id));
    return reply.code(204).send();
  });
  routes.get<{ Params: Params }>("/api/items/:id/versions", async (request) => items.versions(workspace.item(request.params.id)));
  routes.get<{ Params: Params }>("/api/items/:id/versions/:number", async (request) =>
    items.readVersion(workspace.item(request.params.id), Number(request.params.number)),
  );
  routes.post<{ Params: Params }>("/api/items/:id/versions/:number/restore", async (request) =>
    items.restoreVersion(workspace.item(request.params.id), Number(request.params.number)),
  );
  routes.post<{ Params: Params }>("/api/items/:id/seen", async (request) => items.seen(workspace.item(request.params.id)));

  // Folders.
  routes.post<{ Params: Params }>("/api/groups/:id/folders", async (request, reply) => {
    const body = NewFolderBody.parse(request.body);
    return reply.code(201).send(items.createFolder(mine(request.params.id), body.name, body.parentId ?? null));
  });
  routes.patch<{ Params: Params }>("/api/folders/:id", async (request) =>
    items.updateFolder(workspace.folder(request.params.id), ChangeFolderBody.parse(request.body)),
  );
  routes.delete<{ Params: Params }>("/api/folders/:id", async (request) => items.removeFolder(workspace.folder(request.params.id)));

  // The board of cards. What a person does here is done by them, so the agent is null and the person is named.
  // The dashboard reads one page of each column at a time, newest first.
  // What the workspace's agents did, and as which account, newest first; "before" pages back through older entries.
  // The agents' objects send each entry to the workspace's object (card kcard_d62c7a2659).
  routes.get<{ Params: Params; Querystring: { before?: string } }>("/api/groups/:id/activity", async (request) => {
    const groupId = mine(request.params.id);
    const before = Number(request.query?.before);
    return workspace.store.activity(groupId, Number.isInteger(before) && before > 0 ? before : null, ACTIVITY_PAGE);
  });
  // The pages whose name or text holds the words, for the command bar's search (card kcard_c288074ce2).
  routes.get<{ Params: Params; Querystring: { words?: string } }>("/api/groups/:id/pages/search", async (request) =>
    pageTextAnswer(items.searchPages(mine(request.params.id), String(request.query?.words ?? "").slice(0, 200))),
  );
  routes.get<{ Params: Params }>("/api/groups/:id/kanban", async (request) => kanban.boardPage(mine(request.params.id), kanbanPageQuery(request.query)));
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/columns", async (request, reply) =>
    reply.code(201).send(kanban.addColumn(mine(request.params.id), KanbanColumnBody.parse(request.body).name, null)),
  );
  routes.patch<{ Params: Params }>("/api/groups/:id/kanban/columns/:column", async (request) => {
    const body = KanbanColumnChangeBody.parse(request.body);
    const id = mine(request.params.id);
    const column = request.params.column!;
    if (body.name !== undefined) kanban.renameColumn(id, column, body.name, null);
    return body.index !== undefined ? kanban.moveColumn(id, column, body.index, null) : kanban.boardPage(id);
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/kanban/columns/:column", async (request) =>
    kanban.removeColumn(mine(request.params.id), request.params.column!, null),
  );
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards", async (request, reply) =>
    reply.code(201).send(kanban.addCard(mine(request.params.id), KanbanNewCardBody.parse(request.body), null, null, personOf(request).id)),
  );
  // What the agent does with each card it has a conversation for, for the mark on the card's tile, and with an opened
  // card (card kcard_0ca36d0a96). Where the deployment has no agents' objects, a card shows no work.
  routes.get<{ Params: Params }>("/api/groups/:id/kanban/work", async (request) => ({ cards: cards ? cards.marks(mine(request.params.id)) : {} }));
  routes.get<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) => {
    const groupId = mine(request.params.id);
    const detail = kanban.card(groupId, request.params.card!);
    const work = cards ? await cards.work(groupId, detail) : null;
    return work ? { ...detail, work } : detail;
  });
  routes.patch<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) => {
    const { revision, ...change } = KanbanCardChangeBody.parse(request.body);
    return kanban.changeCard(mine(request.params.id), request.params.card!, change, null, revision, null, personOf(request).id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/move", async (request) => {
    const body = KanbanMoveBody.parse(request.body);
    return kanban.moveCard(mine(request.params.id), request.params.card!, body.columnId, placeOf(body), null, personOf(request).id);
  });
  // An epic is started and paused only by a person (owner, 9 December 2026): the person chooses its one agent.
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/epic/start", async (request) =>
    kanban.startEpic(mine(request.params.id), request.params.card!, z.object({ agentId: z.string().max(100) }).parse(request.body).agentId, personOf(request).id),
  );
  // A person approves an epic's spec and starts its software factory run (card kcard_ba550eaf53), as on the daemon.
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/factory-run", async (request, reply) => {
    const groupId = mine(request.params.id);
    if (!cards?.factoryReadiness) throw new CatervasError(503, "This Catervas cannot start a software factory run.");
    // The epic checks the agent when it starts, in the same step as the run is saved.
    return reply.code(201).send(startFactoryRun(workspace.store, kanban, groupId, request.params.card!, request.body, personOf(request).id, await cards.factoryReadiness()));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/factory-run/stop", async (request) => {
    const groupId = mine(request.params.id);
    const stopped = cards?.factoryRunner?.stop(groupId, request.params.card!);
    if (!stopped) throw new CatervasError(404, "This epic has no run going.");
    return stopped;
  });
  routes.get<{ Params: Params }>("/api/groups/:id/factory/runs", async (request) => workspace.store.factoryRuns(mine(request.params.id)));
  // A delivered application's maintenance policy, which only a person approves, as on the daemon.
  routes.get<{ Params: Params }>("/api/groups/:id/factory/maintenance", async (request) => maintenanceWithHealth(workspace.store, mine(request.params.id), Date.now()));
  routes.put<{ Params: Params }>("/api/groups/:id/factory/maintenance", async (request) => {
    const groupId = mine(request.params.id);
    const policy = approveMaintenancePolicy(workspace.store, groupId, request.body, personOf(request).id);
    workspace.jobs.syncHealth(groupId, policy.applicationId);
    // Each target of the policy gets its improvement and card (card kcard_9871f621fb), even while the checks pass.
    syncImprovements(workspace.store, kanban, groupId, policy.applicationId, workspace.jobs.membersOf(groupId));
    return policy;
  });
  // Stop or resume one application's health checks (card kcard_1fe3900834), as on the daemon.
  routes.post<{ Params: Params }>("/api/groups/:id/factory/maintenance/stop", async (request) => {
    const groupId = mine(request.params.id);
    const { applicationId, stopped } = parseStopBody(request.body);
    const state = setHealthStopped(workspace.store, groupId, applicationId, stopped, personOf(request).id, workspace.jobs.membersOf(groupId), Date.now());
    workspace.jobs.refresh();
    if (!stopped) syncImprovements(workspace.store, kanban, groupId, applicationId, workspace.jobs.membersOf(groupId));
    return state;
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/epic/pause", async (request) => kanban.pauseEpic(mine(request.params.id), request.params.card!, personOf(request).id));
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/comments", async (request, reply) =>
    reply
      .code(201)
      .send(kanban.comment(mine(request.params.id), request.params.card!, KanbanCommentBody.parse(request.body).body, null, personOf(request).id)),
  );
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/answer", async (request) =>
    kanban.answer(mine(request.params.id), request.params.card!, KanbanAnswerBody.parse(request.body), personOf(request).id),
  );
  routes.delete<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) =>
    kanban.removeCard(mine(request.params.id), request.params.card!, null, personOf(request).id),
  );
  // A file attached to a card: the file itself, with its name in the address, or a file the workspace already keeps.
  routes.post<{ Params: Params; Querystring: { name?: string } }>("/api/groups/:id/kanban/cards/:card/files", { bodyLimit: MAX_ATTACHMENT_BYTES + 1024 }, async (request, reply) => {
    const groupId = mine(request.params.id);
    kanban.card(groupId, request.params.card!);
    const fileId =
      request.body instanceof Uint8Array
        ? (await files.attach(groupId, request.query.name ?? "", request.body, null)).id
        : KanbanFileBody.parse(request.body).fileId;
    return reply.code(201).send(kanban.attachFile(groupId, request.params.card!, fileId, null, personOf(request).id));
  });
  routes.delete<{ Params: Params & { fileId: string } }>("/api/groups/:id/kanban/cards/:card/files/:fileId", async (request) =>
    kanban.detachFile(mine(request.params.id), request.params.card!, (request.params as { fileId: string }).fileId, null, personOf(request).id),
  );

  return routes;
}
