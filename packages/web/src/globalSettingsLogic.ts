import type { AgentView, BackupState, Finding, GroupView, OldKind, OldThings, StoragePart, StorageView } from "@catervas/daemon";

/** The sections of the Settings page for the whole of Catervas. */
export type GlobalSection = "appearance" | "notices" | "questions" | "accounts" | "usage" | "code-review" | "loops" | "backups" | "check";

/** "Ada", "Ada and Bo", "Ada, Bo and Cy", "Ada, Bo and 3 more". */
export function namesInWords(names: string[], shown = 3): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length <= shown) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const head = names.slice(0, shown - 1);
  return `${head.join(", ")} and ${names.length - head.length} more`;
}

/**
 * Who acts as a GitHub account: workspaces that have it, and agents that have it
 * as their own. An agent that only has it from its workspace is counted through
 * the workspace, so that forgetting the account names each holder once.
 */
export function gitHubAccountUsers(
  accountId: string,
  agents: AgentView[],
  groups: GroupView[],
): { workspaces: string[]; agents: string[] } {
  return {
    workspaces: groups.filter((group) => group.github?.id === accountId).map((group) => group.name),
    agents: agents
      .filter((agent) => agent.github?.id === accountId && !agent.githubInherited)
      .map((agent) => agent.name),
  };
}

/** One line under an account: who uses it, or that nobody does. */
export function usedByWords(users: { workspaces?: string[]; agents: string[] }): string {
  const workspaces = users.workspaces ?? [];
  const parts: string[] = [];
  if (workspaces.length > 0) {
    parts.push(`${workspaces.length === 1 ? "the workspace" : "the workspaces"} ${namesInWords(workspaces)}`);
  }
  if (users.agents.length > 0) parts.push(namesInWords(users.agents));
  if (parts.length === 0) return "Not used by any agent yet.";
  return `Used by ${parts.join(" and by ")}.`;
}

/** What forgetting an account will change, said before it is done. */
export function forgetQuestion(users: { workspaces?: string[]; agents: string[] }, what: "model" | "github"): string {
  const holders = [...(users.workspaces ?? []).map((name) => `the workspace ${name}`), ...users.agents];
  if (holders.length === 0) return "Nothing uses it, so nothing else changes.";
  const named = namesInWords(holders, 3).replace(/ more$/, " others");
  const who = named.charAt(0).toUpperCase() + named.slice(1);
  return what === "model"
    ? `${who} will have no saved sign-in until you choose one.`
    : `${who} will stop acting as this account until you connect one.`;
}

/** A size a person can read: "820 KB", "3.4 MB", "1.2 GB". */
export function sizeWords(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** When a backup was made, in the computer's own time: "Today at 14:02", "Yesterday at 09:15", "12 Nov 2026 at 09:15". */
export function whenWords(time: number, now: Date = new Date(), locale?: string): string {
  const at = new Date(time);
  const clock = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, now)) return `Today at ${clock}`;
  if (sameDay(at, yesterday)) return `Yesterday at ${clock}`;
  return `${at.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })} at ${clock}`;
}

/** A backup's size. One of an earlier version did not write its size down. */
export function backupSizeWords(bytes: number | null): string {
  return bytes === null ? "Size not known" : sizeWords(bytes);
}

/** How far a backup is, for the bar and the line under it. No percentage while Catervas still counts the files. */
export function backupProgressWords(state: Extract<BackupState, { phase: "running" }>): { percent: number | null; words: string } {
  if (state.stage === "counting") return { percent: null, words: `Counting your files: ${state.files.toLocaleString("en-US")} so far` };
  return { percent: Math.min(99, Math.floor(state.done * 100)), words: `${sizeWords(state.bytes)} of ${sizeWords(state.totalBytes)} copied` };
}

/** How the last backup ended, or nothing when there was none. */
export function backupEndWords(state: BackupState): string {
  if (state.phase === "failed") return `The backup was not made. ${state.error}`;
  if (state.phase === "stopped") return "You stopped the backup. Catervas removed its unfinished copy.";
  if (state.phase !== "done") return "";
  const { bytes, unread } = state.backup;
  const missing = unread === 0 ? "" : ` Catervas could not read ${unread === 1 ? "1 file" : `${unread} files`}, so the backup does not hold ${unread === 1 ? "it" : "them"}.`;
  return `Backup made, ${backupSizeWords(bytes)}.${missing}`;
}

/** What each part of the room is, in the person's words. */
export const PART_WORDS: Record<StoragePart, { label: string; about: string }> = {
  backups: { label: "Backups", about: "The backups in the list above." },
  copies: { label: "Copies from updates", about: "Copies of the database that Catervas made before an update changed it." },
  database: { label: "Conversations and pages", about: "The database with your conversations, pages, jobs and settings." },
  downloads: { label: "Downloads of programs", about: "Files that programs of your agents download again when they need them." },
  agents: { label: "Agents' own folders", about: "Settings, sign-ins, skills and the programs' own records of each conversation." },
  projects: { label: "Project folders", about: "Your agents' work. Catervas never deletes anything here." },
  other: { label: "Everything else", about: "Pictures, attached files, connectors and logs." },
};

export const OLD_WORDS: Record<OldKind, { label: string; one: string; many: string }> = {
  copies: { label: "Copies from updates", one: "copy", many: "copies" },
  backups: { label: "Backups", one: "backup", many: "backups" },
  downloads: { label: "Downloads of programs that nobody used", one: "folder", many: "folders" },
  conversations: { label: "Conversations that nobody used", one: "conversation", many: "conversations" },
};

const counted = (count: number, { one, many }: { one: string; many: string }) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** The line under a kind of old data: how much there is, and what stays although it is old. */
export function oldThingsWords({ kind, count, kept }: Pick<OldThings, "kind" | "count" | "kept">): string {
  const stays =
    kept === 0 ? ""
    : kind === "backups" ? "The newest backup stays."
    : `${counted(kept, OLD_WORDS[kind])} ${kept === 1 ? "stays, because it waits for you or holds" : "stay, because they wait for you or hold"} open work.`;
  return [count === 0 ? "Nothing this old." : `${counted(count, OLD_WORDS[kind])}.`, stays].filter(Boolean).join(" ");
}

/** What the chosen kinds come to together. */
export function chosenOld(things: readonly OldThings[], chosen: ReadonlySet<OldKind>): { count: number; bytes: number; kinds: OldKind[] } {
  const mine = things.filter((each) => chosen.has(each.kind) && each.count > 0);
  return { count: mine.reduce((sum, each) => sum + each.count, 0), bytes: mine.reduce((sum, each) => sum + each.bytes, 0), kinds: mine.map((each) => each.kind) };
}

/** The question before the deletion, with everything that goes: "2 backups and 14 conversations". */
export function deleteOldQuestion(things: readonly OldThings[], chosen: ReadonlySet<OldKind>): string {
  const names = things.filter((each) => chosen.has(each.kind) && each.count > 0).map((each) => counted(each.count, OLD_WORDS[each.kind]));
  return `Delete ${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} for good? You cannot get them back.`;
}

/** What the last deletion came to. */
export function cleanedWords(cleaned: NonNullable<StorageView["cleaned"]>): string {
  const count = cleaned.things.reduce((sum, each) => sum + each.count, 0);
  if (count === 0 && cleaned.failed === 0) return "There was nothing to delete.";
  const parts = [`Catervas deleted ${sizeWords(cleaned.bytes)}.`];
  if (cleaned.later >= 1_000_000) parts.push(`${sizeWords(cleaned.later)} of it is free again after the next start of Catervas.`);
  if (cleaned.reused >= 1_000_000) parts.push(`The database keeps ${sizeWords(cleaned.reused)} of it for new conversations.`);
  if (cleaned.failed > 0) parts.push(`${cleaned.failed === 1 ? "1 thing stays" : `${cleaned.failed} things stay`}, because Catervas could not delete ${cleaned.failed === 1 ? "it" : "them"} or somebody used ${cleaned.failed === 1 ? "it" : "them"} in the meantime.`);
  return parts.join(" ");
}

/**
 * A command of Catervas as the person types it here. A copy of the repository has no `catervas` command, and its update
 * command names its folder, such as "cd /home/sam/Catervas && scripts/update.sh".
 */
export function ownCommandFrom(update: string | undefined, args: string): string {
  const folder = update?.endsWith("scripts/update.sh") ? update.slice(0, -"scripts/update.sh".length) : null;
  return folder === null ? `catervas ${args}` : `${folder}${args === "start" ? "scripts/start.sh" : `scripts/catervas.sh ${args}`}`;
}

/** The command that puts a backup back, for the person to copy. */
export function restoreCommand(name: string, update?: string): string {
  return ownCommandFrom(update, `restore ${name}`);
}

const ORDER: Record<Finding["level"], number> = { problem: 0, todo: 1, note: 2, ok: 3 };

/** Problems first, then things left to do, then things worth knowing, then what is fine, each in the order the check found them. */
export function sortFindings(findings: Finding[]): Finding[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => ORDER[a.finding.level] - ORDER[b.finding.level] || a.index - b.index)
    .map(({ finding }) => finding);
}

/** The one sentence above the check's findings. */
export function findingSummary(findings: Finding[]): string {
  const count = (level: Finding["level"]) => findings.filter((finding) => finding.level === level).length;
  const problems = count("problem");
  const notes = count("note");
  const fine = count("ok");
  if (findings.length === 0) return "The check found nothing to report.";
  const todo = count("todo");
  const rest: string[] = [];
  if (todo > 0) rest.push(`${todo} ${todo === 1 ? "thing is" : "things are"} left to do`);
  if (notes > 0) rest.push(`${notes} ${notes === 1 ? "thing is" : "things are"} worth knowing`);
  if (fine > 0) rest.push(`${fine} ${fine === 1 ? "thing is" : "things are"} fine`);
  const tail = rest.length === 3 ? `${rest[0]}, ${rest[1]} and ${rest[2]}` : rest.join(" and ");
  const calm = todo > 0 ? "Nothing is wrong." : "Nothing needs your attention.";
  if (problems === 0) return tail ? `${calm} ${capital(tail)}.` : calm;
  const lead = `${problems} ${problems === 1 ? "thing needs" : "things need"} your attention`;
  return tail ? `${lead}. ${capital(tail)}.` : `${lead}.`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
