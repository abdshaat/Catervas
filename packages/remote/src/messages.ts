import { z } from "zod";

/**
 * What the phone and the computer say to each other inside the encrypted channel, as JSON. The computer checks every
 * message of a phone against these shapes; the phone checks the computer's outer shape.
 */

/** What the phone says of itself when it pairs, in the first message of the handshake. */
export const PairAsk = z.object({
  name: z.string().trim().min(1).max(60),
  platform: z.enum(["ios", "android", "web"]),
  /** The key the phone signs its requests to the relay with. */
  key: z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string().length(43), y: z.string().length(43) }),
});
export type PairAsk = z.infer<typeof PairAsk>;

export const PairAnswer = z.union([
  z.object({ ok: z.literal(true), phone: z.string().min(1).max(80), computer: z.string() }),
  z.object({ ok: z.literal(false), words: z.string() }),
]);
export type PairAnswer = z.infer<typeof PairAnswer>;

/** What the computer says of itself in the handshake of every later connection. */
export const Hello = z.object({
  computer: z.string(),
  version: z.string(),
  /** What this Catervas can do for a phone beyond the first version, by name. One from before 27 December 2026 says none. */
  can: z.array(z.string()).optional(),
});
export type Hello = z.infer<typeof Hello>;

export const CallMethod = z.enum(["GET", "POST", "PUT"]);
export type CallMethod = z.infer<typeof CallMethod>;

export const PhoneMessage = z.discriminatedUnion("t", [
  /**
   * `once` names something the person does one time, such as sending a message. A phone that lost the answer asks again
   * with the same name, and the computer gives the first answer instead of doing it twice.
   */
  z.object({ t: z.literal("call"), id: z.number().int().positive(), method: CallMethod, path: z.string().max(2000), body: z.unknown().optional(), once: z.string().min(8).max(64).optional() }),
  /** Hear an agent's events: everything after the number given, or only what happens from now on. */
  z.object({ t: z.literal("follow"), agentId: z.string().min(1).max(100), after: z.number().int().min(0).optional() }),
  z.object({ t: z.literal("leave"), agentId: z.string().min(1).max(100) }),
  z.object({ t: z.literal("ping") }),
]);
export type PhoneMessage = z.infer<typeof PhoneMessage>;

export const ComputerMessage = z.discriminatedUnion("t", [
  z.object({ t: z.literal("answer"), id: z.number(), status: z.number(), body: z.unknown() }),
  z.object({ t: z.literal("live"), messages: z.array(z.looseObject({ type: z.string() })) }),
  z.object({ t: z.literal("pong") }),
]);
export type ComputerMessage = z.infer<typeof ComputerMessage>;
/** One change as the dashboard's own live stream sends it, such as { type: "event", agentId, seq, event }. */
export type LiveMessage = Extract<ComputerMessage, { t: "live" }>["messages"][number];

/** Why the relay ended a connection, as the code of the WebSocket's close. */
export const CLOSED = {
  /** The computer is off, asleep or not online. */
  offline: 4404,
  /** The phone was removed, or its account may not connect. */
  refused: 4403,
  /** A newer connection of the same computer took this one's place. */
  replaced: 4409,
  tooMuch: 4429,
  /** Something in the encrypted channel could not be read or understood. A new connection begins afresh. */
  broken: 4400,
  /** The person asked this computer to wait for their yes before a new phone connects. */
  waiting: 4401,
} as const;
