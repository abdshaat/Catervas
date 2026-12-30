import { z } from "zod";
import type { PhoneAbout, PhonePiece, PhoneStep } from "@catervas/remote";
import { CatervasError } from "../errors.js";
import type { AgentManager } from "../manager.js";
import type { RouteTable } from "../routes.js";

/**
 * Files and long texts of a thread, for a phone. One call of a phone holds at most a megabyte, and a slow line must bring
 * its answer within half a minute, so a file goes in pieces both ways. A phone names what it wants by the number of the
 * message or the step in the thread, never by a place on this computer.
 */

/** What this Catervas can do for a phone, told in the handshake, so that a phone offers nothing that would be refused. */
export const PHONE_CAN = ["files", "choices", "steps", "about", "search"] as const;

/** The most bytes of one piece on its way to a phone. A phone sends pieces of a quarter of that. */
export const PIECE_BYTES = 1024 * 1024;
/** The most letters of what went into a step, or came out of it, that a phone is sent. */
const STEP_LETTERS = 300_000;

const Part = z.strictObject({
  name: z.string().min(1).max(300),
  size: z.number().int().min(0),
  at: z.number().int().min(0),
  data: z.base64().max(PIECE_BYTES),
});
const Place = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);

/** The pictures that every browser shows. A drawing (SVG) can hold a script, so it is a file like any other here. */
const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

function pieceOf(name: string, whole: number, bytes: Uint8Array): PhonePiece {
  return { name, picture: PICTURES[/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? null, bytes: whole, data: Buffer.from(bytes).toString("base64") };
}

/** One piece of a file that is read from its beginning, as the files of a workspace are. */
async function skipTo(stream: ReadableStream<Uint8Array>, from: number): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let at = 0;
  // Leaving the loop closes the file.
  for await (const chunk of stream) {
    const start = Math.max(0, from - at);
    if (start < chunk.byteLength) pieces.push(chunk.subarray(start, from + PIECE_BYTES - at));
    at += chunk.byteLength;
    if (at >= from + PIECE_BYTES) break;
  }
  return Buffer.concat(pieces);
}

/** A text or an object as it is, or its beginning when it is too long for a phone. */
function fitting(value: unknown): unknown {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text === undefined || text.length <= STEP_LETTERS ? value : `${text.slice(0, STEP_LETTERS)}\n… The rest is on your computer.`;
}

/** Their rights are in ROUTE_ACCESS (access.ts), as those of every route. */
export function registerPhoneReading(routes: RouteTable, manager: AgentManager): void {
  routes.put<{ Params: { id: string; upload: string } }>("/api/agents/:id/uploads/:upload", async (request) => {
    const { data, ...part } = Part.parse(request.body);
    manager.get(request.params.id);
    return manager.uploads.part(request.params.id, request.params.upload, part, Buffer.from(data, "base64"));
  });

  routes.get<{ Params: { id: string; session: string; event: string; index: string; piece: string } }>("/api/agents/:id/sessions/:session/sent/:event/:index/:piece", async (request): Promise<PhonePiece> => {
    const { id, session, event, index, piece } = request.params;
    const { name, bytes } = await manager.sentFile(id, session, Place.parse(event), Place.parse(index));
    const from = Place.parse(piece) * PIECE_BYTES;
    return pieceOf(name, bytes.byteLength, bytes.subarray(from, from + PIECE_BYTES));
  });

  routes.get<{ Params: { id: string; file: string; piece: string } }>("/api/groups/:id/given/:file/:piece", async (request): Promise<PhonePiece> => {
    const { id, file: fileId, piece } = request.params;
    const file = manager.files.get(fileId, id);
    return pieceOf(file.name, file.bytes, await skipTo(await manager.files.open(file.id, id), Place.parse(piece) * PIECE_BYTES));
  });

  routes.get<{ Params: { id: string; session: string; event: string } }>("/api/agents/:id/sessions/:session/steps/:event", async (request): Promise<PhoneStep> => {
    const { input, output } = manager.step(request.params.id, request.params.session, Place.parse(request.params.event));
    return { ...(input !== undefined && { input: fitting(input) }), ...(output !== undefined && { output: fitting(output) }) };
  });

  routes.get<{ Params: { id: string; session: string } }>("/api/agents/:id/sessions/:session/about", async (request): Promise<PhoneAbout> => {
    const { id, session } = request.params;
    if (!manager.sessions(id).some((each) => each.id === session)) throw new CatervasError(404, "There is no conversation with that id.");
    return {
      requests: manager.requestsOf(id, session).map((request) => ({
        id: request.id,
        words: request.words,
        state: request.state,
        result: request.result,
        pullRequests: request.pullRequests.map(({ url, repo, number, state, title, unseen }) => ({ url, repo, number, state, title, ...(unseen && { unseen }) })),
      })),
      made: manager.overview(id, session).outputs.map((made) =>
        made.kind === "item"
          ? { kind: "item", id: made.itemId, name: made.name }
          : made.kind === "file"
            ? { kind: "file", groupId: made.groupId, id: made.fileId, name: made.name, bytes: made.bytes }
            : { kind: "outside", name: made.link.title || made.link.url, url: made.link.url },
      ),
    };
  });
}
