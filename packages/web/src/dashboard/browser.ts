import {
  ComputerLink,
  RemoteError,
  makeKeyPair,
  makeSigningKey,
  keyCode,
  proofFor,
  signingKeyOf,
  toBase64url,
  fromBase64url,
  keyPairOf,
  type LinkState,
  type LiveMessage,
  type Socket,
} from "@catervas/remote";
import { forgetChoices } from "./desk";

export interface Session {
  id: string;
  email: string;
  token: string;
  registered: boolean;
  relay: string;
  devices: { id: string; name: string; seen: number }[];
  main: null | { version: number; id: string | null; name: string | null; key: string | null; legacy: boolean; seen: number | null };
}
type Secrets = { channel: string; signing: string };

// Keep device identity across reloads. Never put messages or workspace data in browser storage.
async function identity(session: Session, forget = false): Promise<Secrets> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("catervas-devices", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onerror = () => reject(new Error("This browser cannot save your sign-in. Allow site storage and try again."));
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("keys", "readwrite");
      const store = tx.objectStore("keys");
      const read = store.get(session.id);
      let saved: Secrets;
      read.onsuccess = () => {
        if (forget) {
          store.delete(session.id);
          return;
        }
        if (read.result) {
          saved = read.result;
          return;
        }
        if (session.registered) {
          reject(new RemoteError(401, "This browser needs a new sign-in."));
          return;
        }
        saved = { channel: toBase64url(makeKeyPair().secretKey), signing: toBase64url(makeSigningKey().secretKey) };
        store.put(saved, session.id);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(saved);
      };
      tx.onabort = () => {
        db.close();
        reject(new Error("Allow browser storage and try again."));
      };
    };
  });
}
async function result<T>(res: Response): Promise<T> {
  if (!res.ok)
    throw new RemoteError(
      res.status,
      res.status === 401
        ? "This session ended. Sign in again."
        : res.status === 422
          ? "Check the time and date on this device, then try again."
          : res.status === 429
            ? "Too many requests. Please wait a minute."
            : "Catervas cannot check access. Try again.",
    );
  return res.json();
}
export const sessionInfo = () => fetch("/dashboard/session", { cache: "no-store", signal: AbortSignal.timeout(12000) }).then(result<Session>);

export async function connectBrowser(session: Session) {
  const secrets = await identity(session);
  const signing = signingKeyOf(fromBase64url(secrets.signing));
  async function send<T>(path: string, value: unknown) {
    const body = JSON.stringify(value),
      address = location.origin + "/dashboard/" + path;
    const proof = proofFor("POST", address, body, session.id, signing, Date.now());
    return result<T>(
      await fetch(address, {
        method: "POST",
        body,
        headers: { "content-type": "application/json", "x-dashboard-token": session.token, "x-dashboard-proof": proof },
        signal: AbortSignal.timeout(12000),
      }),
    );
  }
  if (!session.registered) {
    const browser = /Firefox/.test(navigator.userAgent)
      ? "Firefox"
      : /Edg\//.test(navigator.userAgent)
        ? "Edge"
        : /Chrome/.test(navigator.userAgent)
          ? "Chrome"
          : /Safari/.test(navigator.userAgent)
            ? "Safari"
            : "Web browser";
    const platform = /Android/.test(navigator.userAgent)
      ? "Android"
      : /iPhone|iPad/.test(navigator.userAgent)
        ? "iOS"
        : /Windows/.test(navigator.userAgent)
          ? "Windows"
          : /Macintosh/.test(navigator.userAgent)
            ? "Mac"
            : /Linux/.test(navigator.userAgent)
              ? "Linux"
              : null;
    const name = platform ? browser + " on " + platform : browser;
    try {
      await send("register", { key: signing.publicJwk, channel: toBase64url(keyPairOf(fromBase64url(secrets.channel)).publicKey), name });
    } catch (error) {
      if (!(error instanceof RemoteError && error.status === 409)) throw error;
    }
  }
  return {
    /** The main computer shows this code too while it waits for the person's yes to this browser. */
    code: keyCode(toBase64url(keyPairOf(fromBase64url(secrets.channel)).publicKey)),
    async rename(name: string) {
      await send("rename", { computer: session.main?.id, name });
      window.dispatchEvent(new Event("focus"));
    },
    async remove(id: string) {
      await send("remove", { id });
      if (id === session.id) {
        await identity(session, true).catch(() => null);
        forgetChoices(localStorage);
        const channel = new BroadcastChannel("catervas-session");
        channel.postMessage(id);
        channel.close();
        location.replace("/dashboard");
      } else window.dispatchEvent(new Event("focus"));
    },
    open(onState: (state: LinkState) => void, onLive: (message: LiveMessage) => void) {
      const main = session.main;
      if (!main?.id || !main.key) return null;
      const computer = main.id;
      return new ComputerLink(
        {
          id: computer,
          name: main.name ?? "Main computer",
          relay: session.relay,
          key: main.key,
          phone: session.id,
          signingSecret: secrets.signing,
          channelSecret: secrets.channel,
        },
        {
          connect: () => {
            throw new Error("This browser requires a ticket.");
          },
          browserSocket: async () => {
            const { ticket } = await send<{ ticket: string }>("ticket", { computer });
            return new WebSocket(session.relay.replace(/^http/, "ws") + "/dashboard", ["catervas", "token." + ticket]) as unknown as Socket;
          },
          onState,
          onLive,
        },
      );
    },
  };
}
export type BrowserAccess = Awaited<ReturnType<typeof connectBrowser>>;
