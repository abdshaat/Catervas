/**
 * The width of the Progress panel beside the chat, which the person changes by dragging its left edge (owner,
 * 19 December 2026). Until then it was always 24rem. The browser remembers the width the person chose.
 */

/** The width the panel has until the person drags it, and again after a double press on its edge. */
export const PANEL_DEFAULT = 384;
/** Narrower than this, the rows of the panel no longer fit their words. */
export const PANEL_MIN = 288;
/** Wider than this, the panel takes more than it needs on a large screen. */
export const PANEL_MAX = 720;
/** While the panel sits beside the chat, the chat keeps at least this width. */
export const CHAT_MIN = 420;
/** While the panel covers the chat on a narrower screen, this much of the chat stays in sight at its left. */
const COVER_GAP = 48;
/** How far one press of an arrow key moves the edge; with Shift, four times as far. */
export const KEY_STEP = 16;

/** Where the browser remembers the width. */
const WIDTH_KEY = "catervas.chatPanel.width";

/**
 * How wide the panel may grow in the chat's area of this width. Beside the chat, the chat keeps CHAT_MIN; over it,
 * a strip of the chat stays in sight. Never less than PANEL_MIN, so that a small window still shows the panel whole.
 */
export function roomForPanel(areaWidth: number, besideChat: boolean): number {
  const room = besideChat ? areaWidth - CHAT_MIN : areaWidth - COVER_GAP;
  return Math.max(PANEL_MIN, Math.min(PANEL_MAX, Math.floor(room)));
}

/** A width the panel can take: whole pixels, between PANEL_MIN and the room there is. */
export function clampPanelWidth(width: number, room: number = PANEL_MAX): number {
  if (!Number.isFinite(width)) return Math.min(PANEL_DEFAULT, room);
  return Math.round(Math.max(PANEL_MIN, Math.min(width, room, PANEL_MAX)));
}

/** The width the person chose last time, or the default. */
export function rememberedPanelWidth(): number {
  try {
    const saved = localStorage.getItem(WIDTH_KEY);
    return saved === null ? PANEL_DEFAULT : clampPanelWidth(Number(saved));
  } catch {
    return PANEL_DEFAULT;
  }
}

/** Remember the width the person chose. */
export function savePanelWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_KEY, String(clampPanelWidth(width)));
  } catch {
    // A browser that keeps nothing still keeps the width for this visit.
  }
}
