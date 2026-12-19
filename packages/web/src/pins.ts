import { useEffect, useState } from "react";

/**
 * What a person pinned to a workspace's Home (the owner's design of 2026-11-22): a page of the workspace, or a link to
 * anywhere. Pins are kept in this browser, one list per workspace.
 */
export type Pin = { kind: "item"; id: string } | { kind: "link"; url: string; label: string };

const key = (groupId: string) => `catervas.pins.${groupId}`;
const listeners = new Set<() => void>();

/** Whether a link may be pinned: only a web address, so that a pin never runs anything when pressed. */
export function pinnableUrl(text: string): string | null {
  const trimmed = text.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Read a list of pins as saved, keeping only what is well formed. */
export function parsePins(saved: string | null): Pin[] {
  try {
    const list = JSON.parse(saved ?? "[]") as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (pin): pin is Pin =>
        typeof pin === "object" &&
        pin !== null &&
        ((pin.kind === "item" && typeof pin.id === "string") ||
          (pin.kind === "link" && typeof pin.url === "string" && pinnableUrl(pin.url) !== null && typeof pin.label === "string")),
    );
  } catch {
    return [];
  }
}

export function readPins(groupId: string): Pin[] {
  try {
    return parsePins(localStorage.getItem(key(groupId)));
  } catch {
    return [];
  }
}

function writePins(groupId: string, pins: Pin[]): void {
  try {
    localStorage.setItem(key(groupId), JSON.stringify(pins));
  } catch {
    // The pins still hold until the page is closed.
  }
  for (const listener of listeners) listener();
}

export function isPinned(pins: Pin[], itemId: string): boolean {
  return pins.some((pin) => pin.kind === "item" && pin.id === itemId);
}

export function pinItem(groupId: string, itemId: string): void {
  const pins = readPins(groupId);
  if (!isPinned(pins, itemId)) writePins(groupId, [...pins, { kind: "item", id: itemId }]);
}

export function pinLink(groupId: string, url: string, label: string): void {
  writePins(groupId, [...readPins(groupId), { kind: "link", url, label: label.trim() || new URL(url).hostname }]);
}

export function unpin(groupId: string, pin: Pin): void {
  writePins(
    groupId,
    readPins(groupId).filter((each) => (pin.kind === "item" ? !(each.kind === "item" && each.id === pin.id) : !(each.kind === "link" && each.url === pin.url))),
  );
}

/**
 * The pins to show: every link, and each pinned page that the workspace still lists. A page that was deleted, and a
 * spreadsheet pinned before spreadsheets left Catervas in December 2026, are passed over without a word.
 */
export function shownPins(pins: Pin[], items: { id: string }[]): Pin[] {
  return pins.filter((pin) => pin.kind === "link" || items.some((item) => item.id === pin.id));
}

/** A workspace's pins, kept up to date when a menu anywhere pins or unpins something. */
export function usePins(groupId: string): Pin[] {
  const [pins, setPins] = useState(() => readPins(groupId));
  useEffect(() => {
    const update = () => setPins(readPins(groupId));
    update();
    listeners.add(update);
    window.addEventListener("storage", update);
    return () => {
      listeners.delete(update);
      window.removeEventListener("storage", update);
    };
  }, [groupId]);
  return pins;
}
