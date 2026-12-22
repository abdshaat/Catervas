import { encode } from "uqr";
import type { PhonesView, PhoneView } from "@catervas/daemon";

/*
 * Phones, as Settings shows them (owner, 21 December 2026): the switch, the code that adds a phone, and the phones of
 * this computer. The daemon's side is `phones/phones.ts`.
 */

/** What stands beside the switch. */
export function phonesLine(view: PhonesView): string {
  if (!view.linked) return "Sign in to your Catervas account first. Your phone finds this computer through it.";
  if (!view.on) return "Off. No phone can reach this computer.";
  if (view.online === false) return "On, but this computer cannot reach catervas.com now. It tries again by itself.";
  if (view.phones.length === 0) return `On. In the Catervas app on your phone, sign in${view.email ? ` as ${view.email}` : ""}. This computer then shows there.`;
  return "On. Your phone reaches this computer while it is awake and online.";
}

/** When a phone was last here, in words. */
export function phoneSeen(phone: PhoneView, now: number): string {
  if (!phone.allowed) return `Waits for your yes. Allow it only if the phone shows ${phone.code}`;
  if (phone.connected) return "Connected now";
  if (phone.lastSeenAt === null) return "Not used yet";
  const minutes = Math.floor((now - phone.lastSeenAt) / 60_000);
  if (minutes < 1) return "Used a moment ago";
  if (minutes < 60) return `Used ${minutes} min ago`;
  if (minutes < 24 * 60) return `Used ${Math.floor(minutes / 60)} h ago`;
  return `Last used on ${new Date(phone.lastSeenAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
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
