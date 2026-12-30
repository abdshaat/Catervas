import { useSyncExternalStore } from "react";

/**
 * The places of the browser dashboard and their addresses. The address stands after a # and holds ids only, so that
 * the account service that serves the page never gets it. With an address for each place, the browser's own Back works,
 * and a page that is loaded again shows what it showed before.
 */
export type Route =
  | { at: "home" }
  | { at: "search" }
  | { at: "waiting" }
  | { at: "settled" }
  | { at: "artifacts" }
  | { at: "artifact"; id: string; /** Its workspace, where a thread or a list names it. Another one can be on the screen. */ group?: string }
  | { at: "schedule" }
  | { at: "devices" }
  | { at: "agent"; agent: string }
  | { at: "thread"; agent: string; session: string };

const PLACES = ["search", "waiting", "settled", "artifacts", "schedule", "devices"] as const;
/** An id as Catervas writes them, so that an address by hand asks the computer for nothing else. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export function readRoute(hash: string): Route {
  const [at, first = "", second = "", ...rest] = hash.replace(/^#?\/?/, "").split("/");
  if (rest.length > 0) return { at: "home" };
  if (at === "artifact" && ID.test(first) && ID.test(second)) return { at: "artifact", id: first, group: second };
  if (at === "thread" && ID.test(first) && ID.test(second)) return { at: "thread", agent: first, session: second };
  if (second === "" && ID.test(first)) {
    if (at === "agent") return { at: "agent", agent: first };
    if (at === "artifact") return { at: "artifact", id: first };
  }
  const place = PLACES.find((each) => each === at);
  return place && first === "" ? { at: place } : { at: "home" };
}

export function addressOf(route: Route): string {
  switch (route.at) {
    case "home":
      return "#/";
    case "thread":
      return `#/thread/${route.agent}/${route.session}`;
    case "agent":
      return `#/agent/${route.agent}`;
    case "artifact":
      return `#/artifact/${route.id}${route.group ? `/${route.group}` : ""}`;
    default:
      return `#/${route.at}`;
  }
}

export interface Place {
  route: Route;
  /** Whether a list on the page before opened this one, so that its bar has Back. */
  back: boolean;
  /** How the place was reached. One that a list opened comes in from the right. */
  came: "opened" | "pushed" | "browser";
  /** Whether the sidebar covers this place on a small screen. It has a step of its own, so that Back closes it. */
  side: boolean;
}
/** `over` is the step of a sheet that covers the place, so that Back closes the sheet. */
type Step = { back?: boolean; side?: boolean; over?: number } | null;

const step = () => history.state as Step;
const read = (came: Place["came"]): Place => ({ route: readRoute(location.hash), back: step()?.back === true, came, side: step()?.side === true });
let place: Place | null = null;
const listeners = new Set<() => void>();
const changed = (next: Place) => {
  place = next;
  for (const listener of listeners) listener();
};
const moved = () => changed(read("browser"));
const listen = (listener: () => void) => {
  if (listeners.size === 0) addEventListener("popstate", moved);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) removeEventListener("popstate", moved);
  };
};
/** A page that is loaded again begins with the sidebar and each sheet closed. */
const first = (): Place => {
  if (step()?.side || step()?.over) history.replaceState({ back: step()?.back === true }, "", location.hash);
  return read("browser");
};
const now = () => (place ??= first());

/**
 * How far down each place was when the person left it, by its address. Back leads to the same row of a list again. A
 * place that is opened from the sidebar begins at its top.
 */
const tops = new Map<string, number>();
export const keepTop = (address: string, top: number): void => void tops.set(address, top);
export const topOf = (address: string): number | undefined => {
  if (now().came === "browser") return tops.get(address);
  tops.delete(address);
  return undefined;
};

export const usePlace = (): Place => useSyncExternalStore(listen, now, now);

/** Go to a place of the sidebar. The same place again adds no step to the browser's Back. */
export function open(route: Route): void {
  const address = addressOf(route);
  // It is on the screen already, under the sidebar.
  if (step()?.side && address === (location.hash || "#/")) return hideSide();
  // The step that the open sidebar has becomes the step of the place.
  if (step()?.side || step()?.over || address === (location.hash || "#/")) history.replaceState({}, "", address);
  else history.pushState({}, "", address);
  changed({ route, back: false, came: "opened", side: false });
}

/** Open something from a list. Its bar leads back to that list. */
export function push(route: Route): void {
  // The step that an open sheet has becomes the step of the place.
  if (step()?.over) history.replaceState({ back: true }, "", addressOf(route));
  else history.pushState({ back: true }, "", addressOf(route));
  changed({ route, back: true, came: "pushed", side: false });
}

/** Put another place where this one is, such as the thread that a first message made. */
export function become(route: Route): void {
  history.replaceState(history.state, "", addressOf(route));
  changed({ ...now(), route, came: "opened" });
}

export const goBack = (): void => history.back();

export function showSide(): void {
  if (now().side) return;
  history.pushState({ back: now().back, side: true }, "", location.hash || "#/");
  changed({ ...now(), side: true });
}
export function hideSide(): void {
  if (!now().side) return;
  changed({ ...now(), side: false });
  if (step()?.side) history.back();
}

/** Give an open sheet a step of its own. `gone` hears that Back closed it. The answer closes the sheet's step. */
export function coverPlace(gone: () => void): () => void {
  const depth = (step()?.over ?? 0) + 1;
  history.pushState({ back: now().back, over: depth }, "", location.hash || "#/");
  const back = () => {
    // Another sheet that lay over this one was closed.
    if ((step()?.over ?? 0) >= depth) return;
    removeEventListener("popstate", back);
    gone();
  };
  addEventListener("popstate", back);
  return () => {
    removeEventListener("popstate", back);
    // Something in the sheet that opened a place took the step already.
    if ((step()?.over ?? 0) >= depth) history.back();
  };
}
