/*
 * Personal email left Catervas (owner, 27 December 2026). A chat from before that day still holds the questions about
 * an email and the emails that the agent wrote, and says in one quiet line what came of each.
 */

const emails = (n: number) => (n === 1 ? "1 email" : `${n} emails`);

/** The line for one of them, or null where another line already says it. `done` is true when the person said yes. */
export function mailHistoryLine(item: { review: "email" | "drafts"; tool: string; choice?: string | null | undefined }, agentName: string): { done: boolean; words: string } | null {
  if (item.review === "email") {
    if (item.choice === "allow") return { done: true, words: `You let ${agentName} ${item.tool}.` };
    return { done: false, words: item.choice == null ? `Nobody answered, so ${agentName} did not ${item.tool}.` : `You did not let ${agentName} ${item.tool}.` };
  }
  if (item.choice == null) return { done: false, words: "Catervas no longer sends email, so these emails were not sent." };
  // "3/4" is three sent of four written, and "mailbox 3/4" three that went into the person's Drafts folder.
  const mailbox = item.choice.startsWith("mailbox ");
  const [sent = 0, total = 0] = item.choice.replace("mailbox ", "").split("/").map(Number);
  if (total === 0) return null;
  const service = item.tool.endsWith("Gmail") ? "Gmail" : "Outlook";
  if (mailbox && sent > 0) return { done: true, words: `${sent === 1 ? "1 draft" : `${sent} drafts`} went to your ${service}.` };
  if (sent === 0) return { done: false, words: total === 1 ? "You discarded the draft. Nothing was sent." : `You discarded ${total} drafts. Nothing was sent.` };
  return { done: true, words: `You sent ${emails(sent)} from ${service}.${total > sent ? ` You discarded ${total - sent}.` : ""}` };
}
