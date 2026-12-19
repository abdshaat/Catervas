import { CatervasError } from "./errors.js";
import type { AgentManager } from "./manager.js";

/**
 * A message typed in Slack or Discord while the agent works (owner, 5 December 2026). When the agent's program can
 * read a message in the middle of its work, the message goes into that work, as "Send now" does in the chat. When
 * it cannot, or the message carries files, the message waits and goes once the reply has ended, as a message
 * written in the chat while the agent is busy does. Before this, the agent's program refused such a message.
 */

/** How a message reached the agent: as a new message, into the work that was going, or not yet. */
export type Delivery = "sent" | "steered" | "waits";

/** Send a message from Slack or Discord, into the agent's work when it is busy in the conversation and can take one. */
export async function deliver(manager: AgentManager, agentId: string, sessionId: string, text: string, uploads: readonly string[]): Promise<Delivery> {
  // A person wrote it: the thread is not settled until the agent answers the message with a request tool.
  manager.notePersonMessage(agentId, sessionId);
  if (!manager.busyIn(agentId, sessionId)) {
    await manager.prompt(agentId, sessionId, text, undefined, uploads);
    return "sent";
  }
  // Steering carries words only, so a message with files waits for the end of the reply.
  if (uploads.length === 0 && text.trim() !== "" && manager.get(agentId).canSteer) {
    try {
      return (await manager.steer(agentId, sessionId, text)) === "steered" ? "steered" : "sent";
    } catch (error) {
      // The program refused it, such as Goose in the moment before it tells which turn is going: the message waits.
      if (!(error instanceof CatervasError) || error.status !== 409) throw error;
    }
  }
  return "waits";
}

/** The messages from one Slack thread or Discord channel that wait for the end of the agent's reply. */
export class WaitingMessages {
  private sessionId: string | null = null;
  private texts: string[] = [];
  private uploads: string[] = [];

  /**
   * Keep a message until the reply in its conversation ends. When the message is for another conversation, the
   * earlier ones go with it there, so that none is lost.
   */
  add(sessionId: string, text: string, uploads: readonly string[]): void {
    this.sessionId = sessionId;
    if (text.trim() !== "") this.texts.push(text.trim());
    this.uploads.push(...uploads);
  }

  /** Whether messages wait for the end of the reply in this conversation. */
  waitsFor(sessionId: string | null): boolean {
    return sessionId !== null && this.sessionId === sessionId && (this.texts.length > 0 || this.uploads.length > 0);
  }

  /** The waiting messages as one, in the order they were written, and an empty list after. */
  take(): { sessionId: string; text: string; uploads: string[] } | null {
    if (this.sessionId === null || (this.texts.length === 0 && this.uploads.length === 0)) return null;
    const taken = { sessionId: this.sessionId, text: this.texts.join("\n\n"), uploads: this.uploads };
    this.clear();
    return taken;
  }

  private clear(): void {
    this.sessionId = null;
    this.texts = [];
    this.uploads = [];
  }
}

/** The line shown under a message that went into the agent's work, or that waits. */
export function deliveryNote(delivery: Delivery, name: string): string | null {
  if (delivery === "steered") return `Sent into ${name}'s work. ${name} reads it at the next pause.`;
  if (delivery === "waits") return `${name} is still working, so this message waits and goes when the reply ends.`;
  return null;
}
