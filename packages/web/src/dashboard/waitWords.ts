import type { Session } from "./browser";

/**
 * What a browser says while its account has no main computer that it can reach. Each reason needs another step from
 * the person, so none of them may only say "open Catervas": that alone changes nothing for a computer that is not
 * chosen yet, or that signed out.
 */
export function waitWords(main: Session["main"]): { title: string; text: string } | null {
  if (!main) return null;
  const on = main.name ? `On ${main.name}` : "On the computer that runs your agents";
  const settings = `${on}, open Catervas, then Settings, then Accounts. Under Catervas account, select`;
  if (main.legacy)
    return {
      title: "Choose your main computer",
      text: `${main.name ? `${main.name} is linked to your account, but it is not your main computer yet.` : "Your account has no main computer yet."} ${settings} Use this as my main computer. This page will then connect automatically.`,
    };
  if (!main.id)
    return { title: "Your main computer is signed out", text: `${settings} Sign in. This page will then connect automatically.` };
  if (main.version !== 1)
    return { title: "Update your main computer", text: `Update Catervas on ${main.name ?? "your main computer"} before you reconnect.` };
  return {
    title: "Waiting for your main computer",
    text: `Open Catervas on ${main.name ?? "your main computer"}. If it needs an update, update it there. We will reconnect automatically.`,
  };
}

/** What Try again found, so that a press that changes nothing still gives an answer. */
export function triedWords(at: Date): string {
  return `Checked at ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}. Your main computer is not connected yet.`;
}
