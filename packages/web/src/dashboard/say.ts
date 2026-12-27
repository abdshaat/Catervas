import type { LinkState } from "@catervas/remote";

/** What a place says while the main computer cannot be used, or null while it can or while the browser connects. */
export function awayWords(state: LinkState, computer: string, code: string, seen: number | null, problem: string): { title: string; detail: string; retry: boolean } | null {
  // The page asks the account service all the time. While that fails, an open connection to the computer goes on.
  if (problem && state !== "online" && state !== "waiting") return { title: "No connection", detail: problem, retry: true };
  switch (state) {
    case "online":
    case "connecting":
      return null;
    case "computer-away":
      return { title: `${computer} is away`, detail: `It is off, asleep or offline.${seen ? ` Last contact: ${momentWords(seen, Date.now())}.` : ""} This page connects again by itself.`, retry: true };
    case "no-network":
      return { title: "No connection", detail: `This page cannot reach ${computer}. Check the internet connection of this device.`, retry: true };
    case "waiting":
      return { title: "Allow this browser on the computer", detail: `On ${computer}, open Settings, Accounts, Phones and browsers. Select Allow only if the computer shows all of this code: ${code}.`, retry: true };
    case "removed":
      return { title: "This session ended", detail: "This browser no longer has access. Sign in again.", retry: false };
  }
}

/** A moment that passed, in the device's own time, such as "today, 14:05". */
export function momentWords(at: number, now: number): string {
  const day = (moment: number) => new Date(moment).setHours(0, 0, 0, 0);
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return `today, ${time}`;
  if (days === 1) return `yesterday, ${time}`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return `${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(!sameYear && { year: "numeric" }) })}, ${time}`;
}
