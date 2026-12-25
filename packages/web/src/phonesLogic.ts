import { encode } from "uqr";
import type { PhonesView, PhoneView } from "@catervas/daemon";

/*
 * Phones and browsers, as Settings shows them (owner, 21 December 2026): the switches, the code that adds a phone, and
 * the devices that reach this computer. The daemon's side is `phones/phones.ts`.
 */

/** What stands beside the switch for phones. */
export function phonesLine(view: PhonesView): string {
  if (!view.linked) return "Sign in to your Catervas account first. Your phone finds this computer through it.";
  if (!view.on) return "Phones: off. No phone can reach this computer.";
  if (view.online === false) return "Phones: on, but this computer cannot reach catervas.com now. It tries again by itself.";
  if (view.phones.length === 0) return `Phones: on. In the Catervas app on your phone, sign in${view.email ? ` as ${view.email}` : ""}. This computer then shows there.`;
  return "Phones: on. Your phone reaches this computer while it is awake and online.";
}

/** What stands beside the switch for browsers. */
export function browsersLine({ on, online }: PhonesView["browsers"]): string {
  if (!on) return "Browsers: off. No browser at catervas.com can reach this computer.";
  if (online === false) return "Browsers: on, but this computer cannot reach catervas.com now. It tries again by itself.";
  return "Browsers: on. A browser that signs in to your account at catervas.com can control your agents.";
}

const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** What stands under the name of a device: when it was last here, and when it came for the first time. */
export function deviceLine(phone: PhoneView, now: number): string {
  return phone.allowed ? `${phoneSeen(phone, now)}. Added on ${dayOf(phone.addedAt)}.` : phoneSeen(phone, now);
}

/** When a phone or a browser was last here, in words. */
export function phoneSeen(phone: PhoneView, now: number): string {
  if (!phone.allowed) return `Waits for your yes. Allow it only if the ${phone.way === "browser" ? "browser" : "phone"} shows all of ${phone.code}`;
  if (phone.connected) return "Connected now";
  if (phone.lastSeenAt === null) return "Not used yet";
  const minutes = Math.floor((now - phone.lastSeenAt) / 60_000);
  if (minutes < 1) return "Used a moment ago";
  if (minutes < 60) return `Used ${minutes} min ago`;
  if (minutes < 24 * 60) return `Used ${Math.floor(minutes / 60)} h ago`;
  return `Last used on ${dayOf(phone.lastSeenAt)}`;
}

/** The minutes and seconds a code still works, such as "4:09". */
export function timeLeft(until: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A QR code as one path of a drawing, with the quiet border that a camera needs around it. */
export function qrPath(text: string): { size: number; path: string } {
  const { size, data } = encode(text, { ecc: "L", border: 4 });
  let path = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    });
  });
  return { size, path };
}
