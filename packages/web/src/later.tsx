import { useEffect, useState, type ReactNode } from "react";

/** A part of the dashboard whose code loads apart from the rest, because it is large. */
export interface Later<T> {
  /** The part, once its code is here. */
  loaded: T | null;
  /** Loads the code, one time. After a failure the next call tries again. */
  load: () => Promise<T>;
}

/** The style files that the browser could not load. */
const broken = new Set<HTMLLinkElement>();
let mending: Promise<unknown> = Promise.resolve();

function noteBroken({ target }: Event) {
  if ((target as HTMLLinkElement | null)?.rel === "stylesheet") broken.add(target as HTMLLinkElement);
}

/** Asks for a style file again: the browser does that only for a new element. */
function askAgain(link: HTMLLinkElement): Promise<void> {
  const next = link.cloneNode() as HTMLLinkElement;
  broken.delete(link);
  return new Promise((done, fail) => {
    next.addEventListener("load", () => done());
    next.addEventListener("error", () => fail(new Error(`Could not load the styles ${next.href}`)));
    if (link.isConnected) link.replaceWith(next);
    else document.head.appendChild(next);
  });
}

/**
 * Loads the code of a part together with its styles. Vite asks for a style file one time only, also when it could not
 * load. Without this, the next try gave the part without its styles, and nobody was told.
 */
async function withStyles<T>(get: () => Promise<T>): Promise<T> {
  // An element tells its failure only to itself, but the page can listen on the way to it.
  document.addEventListener("error", noteBroken, true);
  mending = mending.catch(() => undefined).then(() => Promise.all([...broken].map(askAgain)));
  await mending;
  return get();
}

export function later<T>(get: () => Promise<T>): Later<T> {
  let loading: Promise<T> | null = null;
  const part: Later<T> = {
    loaded: null,
    load: () =>
      (loading ??= withStyles(get).then(
        (loaded) => (part.loaded = loaded),
        (error: unknown) => {
          loading = null;
          throw error;
        },
      )),
  };
  return part;
}

/**
 * Shows a part that loads later, and `meanwhile` until its code is here. It takes the place of React's `lazy` with
 * `Suspense`, which shows a loaded part only 300 ms after the word "Loading" came. The editor of a small document is
 * here after 80 ms, so the first document after each start of the dashboard took 330 ms and the second one 30 ms.
 */
export function WhenLoaded<T>({ part, meanwhile, children }: { part: Later<T>; meanwhile: ReactNode; children: (loaded: T) => ReactNode }) {
  const [, look] = useState(0);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const missing = part.loaded === null;
  useEffect(() => {
    if (!missing) return;
    let here = true;
    part.load().then(
      () => here && look((times) => times + 1),
      (error: unknown) => here && setFailure({ error }),
    );
    return () => {
      here = false;
    };
  }, [part, missing]);
  // The part around it says that this could not be shown.
  if (failure) throw failure.error;
  return part.loaded === null ? meanwhile : children(part.loaded);
}

/** How long after the start of the dashboard the first of these parts loads, so that Home comes first. */
const AFTER_START_MS = 1_000;

/**
 * Loads parts that a person will probably open, one after another, each in a moment when the browser has nothing else
 * to do. Then the first document opens as quickly as the second one. One that cannot load is tried again when it is
 * opened. A browser that must save data loads each part only when it is opened.
 */
export function loadWhenQuiet(parts: Later<unknown>[]): void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const [next, ...others] = parts;
  if (!next) return;
  setTimeout(() => {
    const load = () => void next.load().catch(() => undefined).then(() => loadWhenQuiet(others));
    // Safari does not tell when it has nothing to do.
    if (typeof requestIdleCallback === "function") requestIdleCallback(load);
    else load();
  }, AFTER_START_MS);
}
