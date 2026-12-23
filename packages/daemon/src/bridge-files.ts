import { attachmentKind, attachmentProblem, attachmentSize, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_VIDEO_BYTES, tooManySentence, type AgentEvent } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { AgentManager } from "./manager.js";

/**
 * Files carried between Slack or Discord and an agent. What comes in goes through the same checks and the same
 * saving as a file attached in the chat: each one is taken as an upload, which checks its bytes, and the message
 * then names the uploads. A file from a chat service is held in memory on its way, so that a video is held to the
 * limit of the other kinds here. What the agent gives with give_file goes out as an upload in the chat service.
 */

/** A file attached to a message in Slack or Discord, before its bytes are fetched. */
export interface IncomingFile {
  name: string;
  /** Its size as the chat service gives it, so that a file too large is refused before it is fetched. */
  bytes: number;
  /** Fetch its bytes from the chat service. */
  download(): Promise<Uint8Array>;
}

/** A file the agent gave, as it goes out to a chat service. */
export interface OutgoingFile {
  name: string;
  bytes: Uint8Array;
  /** The agent's one line about it, or null. */
  note: string | null;
}

export type GivenEvent = Extract<AgentEvent, { type: "file.given" }>;

/**
 * Take the files of one message for an agent, as the chat would: each is checked by its name and size, fetched,
 * then checked by its bytes and kept until the message is sent. Gives the ids of the files taken and one sentence
 * for each file refused, naming it. At most ten files go with one message, as in the chat.
 */
export async function takeIncoming(
  manager: AgentManager,
  agentId: string,
  files: readonly IncomingFile[],
  service: string,
): Promise<{ ids: string[]; refused: string[] }> {
  const ids: string[] = [];
  const refused: string[] = [];
  for (const [index, file] of files.entries()) {
    const name = file.name.trim() || "file";
    if (index >= MAX_ATTACHMENTS) {
      refused.push(`"${name}" was not passed on. ${tooManySentence()}`);
      continue;
    }
    const early = attachmentProblem(name, file.bytes, MAX_ATTACHMENT_BYTES);
    if (early) {
      const largeVideo = attachmentKind(name)?.group === "video" && file.bytes <= MAX_VIDEO_BYTES;
      const instead = largeVideo ? ` Open Catervas and attach it in the chat there, where a video can be up to ${attachmentSize(MAX_VIDEO_BYTES)}.` : "";
      refused.push(`"${name}" was not passed on. ${early}${instead}`);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await file.download();
    } catch (error) {
      refused.push(`"${name}" could not be fetched from ${service}, so it was not passed on: ${(error as Error).message}`);
      continue;
    }
    try {
      ids.push(manager.uploads.take(agentId, name, bytes).id);
    } catch (error) {
      if (!(error instanceof CatervasError)) throw error;
      refused.push(`"${name}" was not passed on. ${error.message}`);
    }
  }
  return { ids, refused };
}

/** The bytes Catervas kept of a file the agent gave. */
export async function givenFile(manager: AgentManager, event: GivenEvent): Promise<OutgoingFile> {
  const stream = await manager.files.open(event.fileId, event.groupId);
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) chunks.push(chunk);
  return { name: event.name, bytes: Buffer.concat(chunks), note: event.note };
}

/** What is said instead of the file, when the chat service cannot take it. */
export function givenInstead(agentName: string, event: GivenEvent, why: string): string {
  return `${agentName} gave you ${event.name} (${attachmentSize(event.bytes)})${event.note ? `: ${event.note}` : "."} ${why} Open Catervas to download it: it is under ${agentName}'s reply in this conversation.`;
}
