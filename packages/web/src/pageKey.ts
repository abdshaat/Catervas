/**
 * What this page shows Catervas beside its cookie (security audit of 25 December 2026).
 *
 * The browser gives the dashboard's cookie to every port of 127.0.0.1, so a page that an agent serves can receive it.
 * The key here stays in the page's own storage, which belongs to one port. The page never sends the key. It sends
 * proofs: the key over a random number that Catervas made when it started (packages/daemon/src/page-key.ts).
 */
const SAVED = "catervas.page";

let held: string | null = null;
let proof: string | null = null;
/** The proofs for addresses that the browser opens by itself, one for each kind. Each opens only its own kind. */
let looks: Record<"file" | "export" | "frame", string> | null = null;
let proving: Promise<void> | null = null;

function savedKey(): string | null {
  try {
    return localStorage.getItem(SAVED) ?? held;
  } catch {
    return held;
  }
}

async function over(key: string, words: string): Promise<string> {
  const bytes = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", bytes.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const made = new Uint8Array(await crypto.subtle.sign("HMAC", secret, bytes.encode(words)));
  return Array.from(made, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Make the proofs for the Catervas that runs now. Without a key, or without an answer, nothing changes. */
export function provePage(): Promise<void> {
  const key = savedKey();
  if (key === null) return Promise.resolve();
  proving ??= (async () => {
    try {
      const response = await fetch("/api/auth", { cache: "no-store" });
      const { start } = (await response.json()) as { start?: unknown };
      if (response.ok && typeof start === "string") {
        const [page, file, download, frame] = await Promise.all([over(key, start), over(key, `${start} look file`), over(key, `${start} look export`), over(key, `${start} look frame`)]);
        proof = page;
        looks = { file, export: download, frame };
      }
    } catch {
      // Catervas does not answer. The next request asks again.
    }
  })().finally(() => (proving = null));
  return proving;
}

/** Keep the key that Catervas gave at the sign-in. */
export async function keepPageKey(key: string): Promise<void> {
  held = key;
  try {
    localStorage.setItem(SAVED, key);
  } catch {
    // Without storage, this tab stays signed in until it closes.
  }
  await provePage();
}

/** `fetch` for Catervas's own addresses, with the page's proof. After a restart of Catervas, it proves the page again. */
export async function ownFetch(url: string, options?: RequestInit): Promise<Response> {
  if (!url.startsWith("/") || url.startsWith("//") || savedKey() === null) return fetch(url, options);
  if (proof === null) await provePage();
  const send = () => {
    if (proof === null) return fetch(url, options);
    const headers = new Headers(options?.headers);
    headers.set("x-catervas-page", proof);
    return fetch(url, { ...options, headers });
  };
  const shown = proof;
  const response = await send();
  if (response.status !== 401) return response;
  const said = (await response.clone().json().catch(() => null)) as { signedOut?: unknown } | null;
  if (said?.signedOut !== true) return response;
  await provePage();
  return proof === shown ? response : send();
}

/** The protocols of a live connection to Catervas. A page cannot give a WebSocket a header, so the proof goes here. */
export function liveProtocols(): string[] {
  return proof === null ? [] : ["catervas", `page.${proof}`];
}

/** An address that the browser itself opens: a picture, a download or a preview. */
export function shownAddress(url: string): string {
  if (looks === null) return url;
  const kind = /\/export\/download(?:\?|$)/.test(url) ? "export" : /\/design-systems\/[^/]+\/frame\//.test(url) ? "frame" : "file";
  return `${url}${url.includes("?") ? "&" : "?"}look=${looks[kind]}`;
}
