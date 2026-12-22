import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { fromBase64url, toBase64url, utf8 } from "./bytes.js";
import { RemoteError, type PairedComputer } from "./client.js";
import type { PairAsk } from "./messages.js";
import { keyPairOf, makeKeyPair } from "./noise.js";
import { isRelayAddress } from "./pairing.js";
import { makeSigningKey, proofFor, signingKeyOf } from "./proof.js";

/**
 * A phone that signs in to the person's Catervas account and then finds their computers by itself (owner, 22 December
 * 2026). The app opens a page of the account service in the phone's browser, the person signs in there and says yes,
 * and the browser comes back to the app with a code. The code is of no use to anyone else: the app collects it with a
 * one-time secret and with the key it began with, and neither left the phone.
 */
export const ACCOUNTS_URL = "https://accounts.catervas.com";
export const PHONE_RETURN = "catervas://signed-in";

/** The account of this phone, as its keychain holds it. */
export interface PhoneAccount {
  accounts: string;
  /** The id the account service gave this phone. */
  phone: string;
  email: string;
  name: string;
  channelSecret: string;
  signingSecret: string;
}

export interface SignInBegun {
  /** The page to open in the phone's browser. */
  url: string;
  accounts: string;
  state: string;
  verifier: string;
  challenge: string;
  channelSecret: string;
  signingSecret: string;
}

export type Ask = (address: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const UNREACHABLE = "catervas.com could not be reached. Check the connection of this phone, then try again.";

export function beginSignIn(accounts: string, me: { name: string; platform: PairAsk["platform"] }, returnTo = PHONE_RETURN): SignInBegun {
  const channel = makeKeyPair();
  const signing = makeSigningKey();
  const verifier = toBase64url(randomBytes(32));
  const challenge = toBase64url(sha256(utf8(verifier)));
  const state = toBase64url(randomBytes(24));
  const ask = { name: me.name, platform: me.platform, channel: toBase64url(channel.publicKey), key: toBase64url(utf8(JSON.stringify(signing.publicJwk))), return: returnTo, challenge, state };
  const query = Object.entries(ask).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  return { url: `${accounts}/phone/sign-in?${query}`, accounts, state, verifier, challenge, channelSecret: toBase64url(channel.secretKey), signingSecret: toBase64url(signing.secretKey) };
}

const Collected = z.object({ phone: z.string().min(1), account: z.object({ email: z.string(), name: z.string() }) });

async function answerOf(asked: ReturnType<Ask>): Promise<{ ok: boolean; status: number; body: unknown }> {
  const response = await asked.catch(() => {
    throw new RemoteError(0, UNREACHABLE);
  });
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) };
}
const wordsOf = (body: unknown, otherwise: string) => (typeof (body as { words?: unknown } | null)?.words === "string" ? (body as { words: string }).words : otherwise);

/** The browser came back to the app at this address: collect the sign-in. */
export async function finishSignIn(begun: SignInBegun, cameBackTo: string, ask: Ask, now: () => number = Date.now): Promise<PhoneAccount> {
  const query = new Map((cameBackTo.split("?")[1] ?? "").split("#")[0]!.split("&").map((part) => part.split("=") as [string, string | undefined]));
  const code = query.get("code") ?? "";
  if (query.get("state") !== begun.state || code === "") throw new RemoteError(400, "This sign-in was not started here, or it is too old. Try again.");
  const address = `${begun.accounts}/phone/collect`;
  const body = JSON.stringify({ code: decodeURIComponent(code), verifier: begun.verifier });
  const proof = proofFor("POST", address, body, begun.challenge, signingKeyOf(fromBase64url(begun.signingSecret)), now());
  const collect = () => answerOf(ask(address, { method: "POST", headers: { "content-type": "application/json", "x-catervas-proof": proof }, body }));
  // A lost answer is asked for once more. The service gives the same phone for the same code and key.
  const answer = await collect().catch(collect);
  const collected = Collected.safeParse(answer.body);
  if (!answer.ok || !collected.success) throw new RemoteError(answer.status, wordsOf(answer.body, "catervas.com could not finish the sign-in. Try again."));
  const { phone, account } = collected.data;
  return { accounts: begun.accounts, phone, ...account, channelSecret: begun.channelSecret, signingSecret: begun.signingSecret };
}

const Found = z.object({
  account: z.object({ email: z.string(), name: z.string() }),
  relay: z.string().nullable(),
  computers: z.array(z.object({ id: z.string().min(1).max(80), name: z.string().max(80), channel: z.string().length(43) })),
});

function signed(account: PhoneAccount, method: "GET" | "POST", path: string, body: string, now: number) {
  const address = `${account.accounts}${path}`;
  return { address, headers: { "x-catervas-phone": account.phone, "x-catervas-proof": proofFor(method, address, body, account.phone, signingKeyOf(fromBase64url(account.signingSecret)), now) } };
}

/** The computers of the account that let phones in. A RemoteError with the status 401 says that this phone was signed out. */
export async function computersOf(account: PhoneAccount, ask: Ask, now: () => number = Date.now): Promise<PairedComputer[]> {
  const { address, headers } = signed(account, "GET", "/phone/computers", "", now());
  const answer = await answerOf(ask(address, { method: "GET", headers }));
  const found = Found.safeParse(answer.body);
  if (!answer.ok || !found.success) throw new RemoteError(answer.status, wordsOf(answer.body, "catervas.com could not list your computers. Try again."));
  const { relay, computers } = found.data;
  if (relay === null || !isRelayAddress(relay)) return [];
  return computers.map(({ id, name, channel }) => ({ id, name, relay, key: channel, phone: account.phone, channelSecret: account.channelSecret, signingSecret: account.signingSecret }));
}

/** Sign this phone out of the account. The phone forgets its keys either way. */
export async function leaveAccount(account: PhoneAccount, ask: Ask, now: () => number = Date.now): Promise<void> {
  const { address, headers } = signed(account, "POST", "/phone/leave", "{}", now());
  await ask(address, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" }).catch(() => null);
}

/** The public half of a phone's key for the encrypted channel, for tests and for showing which phone this is. */
export const channelKeyOf = (account: Pick<PhoneAccount, "channelSecret">): string => toBase64url(keyPairOf(fromBase64url(account.channelSecret)).publicKey);
