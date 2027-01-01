import { catervasOpening, isCommandText, withoutWorkspaceNote } from "@catervas/core";
import { savedBy } from "./failedTools";

/*
 * What the chat says under a reply that claims work which its steps do not show (user test, 29 December 2026). A model
 * can write "I saved the plan in Artifacts" where it saved none, or "the reviewer found no issues" while the agent
 * reviewer had no work. The words of a reply can be read in a wrong way, so each line says only what Catervas knows of
 * the steps: it is true also where the agent meant something else. That a reply ran no command and changed no file is no
 * such line: the steps above the reply show it, and it stood below correct replies too.
 */

/** One step of a reply that ended. */
export interface TakenStep {
  name: string;
  /** The name that the call first had. Claude Code names a subagent's call "Task" and then after its work. */
  first: string;
  ok: boolean;
}

/** Another agent of the workspace, and whether it got work from this thread. */
export interface OtherAgent {
  name: string;
  handed: boolean;
}

export interface Reply {
  /** The message that began it, as it was sent. */
  asked: string;
  said: string;
  steps: readonly TakenStep[];
  /** The thread made, changed or showed an artifact. */
  artifact: boolean;
  /** Left out while they are not known. */
  others: readonly OtherAgent[];
}

/** Claude Code's first name of a call that starts a subagent. */
export const startsSubagent = (first: string): boolean => /^(?:Agent|Task)$/.test(first.trim());

/** What is not said to be done: a condition, an offer or an advice. */
const NOT_SAID_DONE = /\b(?:if|when|once|until|after|before|should|will|would|can|could|must|let me|not|never|cannot)\b|n['’]t\b/i;
const IN_ARTIFACTS = /\b(?:in|into|to|under) (?:the |your )?Artifacts\b/;
const PUT_THERE = /\b(?:read|open|find|see|saved|created|added|made|put|stored|wrote|written|ready|available)\b/i;
const MAYBE = /\b(?:if|when|once|should|will|would|could|not)\b|n['’]t\b/i;
const CHANGES_ARTIFACT = /^(?:create|edit|rewrite|write|append|draw|restore|rename|move)_/;

/** The sentences of a text without its blocks of code. What stands in backticks counts as one sign. */
function sentences(text: string): string[] {
  return text
    .replace(/```[^]*?(?:```|$)/g, "\n")
    .replace(/`[^`\n]*`/g, "`")
    .replace(/\*+|__/g, "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((each) => each.trim())
    .filter(Boolean);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ACTED = /(?:found|finds|reviewed|approved|checked|confirmed|verified|tested|reported|reports|said|says|finished|completed|agreed|looked|ran|fixed|corrected|answered|replied|passed|gave)/.source;

/** The lines about other agents of the workspace: one that the reply, or the message, says had a part, and that got no work. */
function aboutOthers({ steps, others }: Reply, asked: string, said: readonly string[]): string[] {
  const own = steps.some((step) => startsSubagent(step.first));
  return others.flatMap(({ name, handed }) => {
    if (handed || !`${asked}\n${said.join("\n")}`.toLowerCase().includes(name.toLowerCase())) return [];
    const named = `(?<![\\p{L}\\p{N}_-])${escaped(name)}(?![\\p{L}\\p{N}_-]|['’]s)`;
    const acted = new RegExp(`${named}(?: agent)?,? (?:(?:has|have|also|just|already|then|now) )*${ACTED}\\b|\\b(?:reviewed|approved|checked|confirmed|verified|tested) by (?:the )?(?:agent )?${named}`, "iu");
    const claimed = said.some((sentence) => !NOT_SAID_DONE.test(sentence.replace(new RegExp(named, "giu"), "")) && acted.test(sentence));
    const wanted = own && new RegExp(`\\b(?:ask|tell|have|let|give|hand|get|send|use)\\b.*${named}`, "iu").test(asked);
    if (!claimed && !wanted) return [];
    return [`${name} got no work from this thread.${own ? ` The agent used a subagent of its own, which has none of ${name}'s instructions.` : ""}`];
  });
}

/** The words that a reply answers: those of the person, or of the agent that handed the work over. Null for any other. */
function askedIn(message: string): string | null {
  const text = withoutWorkspaceNote(message).body;
  const opening = catervasOpening(text);
  if (opening) return opening.from === null ? null : opening.body;
  return isCommandText(text) ? null : text;
}

/** The lines under a reply for what it claims and its steps do not show. */
export function unprovenClaims(reply: Reply): string[] {
  const asked = askedIn(reply.asked);
  const said = sentences(reply.said);
  const others = aboutOthers(reply, asked ?? "", said);
  if (asked === null) return others;
  const changed = reply.artifact || reply.steps.some((step) => step.ok && CHANGES_ARTIFACT.test(savedBy(step.name) ?? ""));
  const artifacts = !changed && !asked.trim().endsWith("?") && said.some((sentence) => IN_ARTIFACTS.test(sentence) && PUT_THERE.test(sentence) && !MAYBE.test(sentence));
  return artifacts ? ["No artifact was made or changed in this reply.", ...others] : others;
}
