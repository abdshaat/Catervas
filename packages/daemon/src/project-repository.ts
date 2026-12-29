import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readAgentText } from "@catervas/core/agent-files";
import { CatervasError } from "./errors.js";

/**
 * The repository of an agent whose project folder is still empty. The person chose the repositories of the workspace,
 * and an agent began without any of them: it had to find that out and copy one by itself (user test of 28 December
 * 2026). So Catervas puts a workspace's only repository into the empty folder before the first message arrives. With
 * several, the chat asks which one until the person's first message; from then on only the agent is told. A folder that holds anything belongs to the person and is never touched.
 */

/** What the chat says about the repository of an agent whose project folder is empty. */
export type ProjectRepository =
  | { state: "next"; fullName: string }
  | { state: "choose"; fullNames: string[] }
  | { state: "copying"; fullName: string }
  /** `fullNames` are all that the person can choose from, when there are several. */
  | { state: "failed"; fullName: string; reason: string; fullNames?: string[] };

/** The folder inside the project folder that git copies into, until the copy is whole. */
const COPY = /^\.catervas-copy-[0-9a-f]{8}$/;
/** How long a copy may take. */
export const COPY_LIMIT_MS = 5 * 60_000;
/** After a copy that failed, messages do not try again for this long. The person can, at once. */
const AGAIN_MS = 60_000;
/** The answer of the script when a file came into the folder meanwhile. */
const NOT_EMPTY = 3;

/**
 * Copies the repository "$1" into the folder it runs in, which was empty a moment ago. Git copies into the new folder
 * "$2" first. If anything else is there by then, only that new folder goes away again. The files of the repository are
 * written without the option that lets git write over a file, so nothing of the person is lost at any moment.
 */
export const COPY_SCRIPT = `url=$1 new=$2
away() { rm -rf "./$new"; exit "$1"; }
git clone --quiet --no-checkout "$url" "$new" || away 1
for each in * .[!.]* ..?*; do
  if [ "$each" != "$new" ] && { [ -e "$each" ] || [ -L "$each" ]; }; then away ${NOT_EMPTY}; fi
done
mv "$new/.git" .git || away 1
rmdir "$new"
git reset --quiet
git checkout-index --all --index
`;

export interface ProjectRepositoriesHost {
  /** The repositories that the person chose for the agent's workspace. None when they chose nothing. */
  chosen(agentId: string): readonly string[];
  /** The agent's project folder on this computer. */
  folder(agentId: string): string;
  /** Whether the agent has had a message of the person, in any thread. */
  hasHeard(agentId: string): boolean;
  /** Run COPY_SCRIPT in the agent's project folder, as the agent, for this repository and this new folder. */
  copy(agentId: string, fullName: string, into: string, signal: AbortSignal): Promise<{ code: number | null; output: string; timedOut?: boolean }>;
  /** The agent's view changed. */
  changed(agentId: string): void;
}

export class ProjectRepositories {
  private readonly copies = new Map<string, { fullName: string; done: Promise<void>; stop: AbortController }>();
  private readonly failures = new Map<string, { fullName: string; reason: string; at: number }>();

  constructor(
    private readonly host: ProjectRepositoriesHost,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * What the chat of this agent says, or nothing when there is nothing to say. The question which repository it works
   * on ends with the person's first message: an agent that does no work on code would show it for ever.
   */
  view(agentId: string): ProjectRepository | undefined {
    const now = this.stateOf(agentId);
    return now?.state === "choose" && this.host.hasHeard(agentId) ? undefined : now;
  }

  private stateOf(agentId: string): ProjectRepository | undefined {
    const copying = this.copies.get(agentId);
    if (copying) return { state: "copying", fullName: copying.fullName };
    const chosen = this.host.chosen(agentId);
    if (chosen.length === 0 || !isEmpty(this.host.folder(agentId))) return undefined;
    const several = chosen.length > 1;
    const failure = this.failures.get(agentId);
    if (failure && has(chosen, failure.fullName)) {
      return { state: "failed", fullName: failure.fullName, reason: failure.reason, ...(several && { fullNames: [...chosen] }) };
    }
    return several ? { state: "choose", fullNames: [...chosen] } : { state: "next", fullName: chosen[0]! };
  }

  /** The same for the agent, as a line of the note on its messages. Empty when there is nothing to tell. */
  line(agentId: string): string {
    const chosen = this.host.chosen(agentId);
    if (chosen.length === 0) return "";
    const there = repositoryIn(this.host.folder(agentId));
    if (there !== null) return has(chosen, there) ? `- The repository ${there} is in your project folder: the folder itself is the copy, so work in it and do not clone it again.` : "";
    const now = this.stateOf(agentId);
    if (now?.state === "failed") return `- Catervas could not put ${now.fullName} into your project folder, which is empty: ${now.reason} If the work needs the repository, try to clone it yourself.`;
    if (now?.state === "choose") return `- Your project folder is empty, because the person connected several repositories. If the work needs one, clone it there. If you cannot tell which one, ask the person.`;
    return "";
  }

  /** Before a message goes to the agent: wait for a copy on its way, or put the only repository there. The message goes in any case. */
  async beforeMessage(agentId: string): Promise<void> {
    const copying = this.copies.get(agentId);
    if (copying) return copying.done;
    const chosen = this.host.chosen(agentId);
    if (chosen.length !== 1 || !isEmpty(this.host.folder(agentId))) return;
    const failure = this.failures.get(agentId);
    if (failure && failure.fullName === chosen[0] && this.now() - failure.at < AGAIN_MS) return;
    await this.start(agentId, chosen[0]!);
  }

  /** The person chose a repository for the empty folder, or asks for another try. The copy goes on after the answer. */
  choose(agentId: string, name: string, agentName: string): void {
    const fullName = this.host.chosen(agentId).find((each) => each.toLowerCase() === name.toLowerCase());
    if (!fullName) throw new CatervasError(409, `${name} is not one of the repositories connected to this workspace. Connect it first.`);
    const copying = this.copies.get(agentId);
    if (copying) throw new CatervasError(409, `Catervas already copies ${copying.fullName} for ${agentName}.`);
    if (!isEmpty(this.host.folder(agentId))) throw new CatervasError(409, `${agentName}'s project already holds files, so Catervas does not put a repository there.`);
    void this.start(agentId, fullName);
  }

  /**
   * The agent stops, which ends every program that runs as the agent, a copy too. The copy ends here first, so that
   * the chat says why. The next message tries again at once.
   */
  async stopped(agentId: string, agentName: string): Promise<void> {
    const copying = this.copies.get(agentId);
    copying?.stop.abort(`${agentName} stopped before the copy was complete.`);
    await copying?.done;
  }

  /** The agent is deleted: nothing is written any more while its folder goes. */
  async forget(agentId: string): Promise<void> {
    await this.stopped(agentId, "");
    this.failures.delete(agentId);
  }

  private start(agentId: string, fullName: string): Promise<void> {
    this.failures.delete(agentId);
    const stop = new AbortController();
    const done = this.copy(agentId, fullName, stop.signal)
      .catch((error: Error) => error.message)
      .then((reason) => {
        this.copies.delete(agentId);
        if (reason !== null) this.failures.set(agentId, { fullName, reason, at: stop.signal.aborted ? 0 : this.now() });
        this.host.changed(agentId);
      });
    this.copies.set(agentId, { fullName, done, stop });
    this.host.changed(agentId);
    return done;
  }

  /** Why the copy failed, in words, or null when it did not. */
  private async copy(agentId: string, fullName: string, signal: AbortSignal): Promise<string | null> {
    const folder = this.host.folder(agentId);
    removeCopies(folder);
    const result = await this.host.copy(agentId, fullName, `.catervas-copy-${randomBytes(4).toString("hex")}`, signal);
    removeCopies(folder);
    // A file that came meanwhile is the person's or the agent's own start, so the repository has no place there.
    if (result.code === 0 || result.code === NOT_EMPTY) return null;
    if (signal.aborted) return String(signal.reason);
    if (result.timedOut) return `The copy took longer than ${COPY_LIMIT_MS / 60_000} minutes.`;
    if (/not found/i.test(result.output)) return "GitHub does not show it to the connected account. It may not exist any more, or the account has no access to it.";
    const last = result.output.trim().split("\n").at(-1)?.replace(/^(fatal|error|remote|Catervas): */, "").trim();
    return last ? sentence(last) : "Git did not say why.";
  }
}

const has = (names: readonly string[], name: string) => names.some((each) => each.toLowerCase() === name.toLowerCase());
const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

/** Whether nothing is in the folder but a copy that Catervas itself left. A folder that cannot be read is not empty. */
function isEmpty(folder: string): boolean {
  let open: fs.Dir;
  try {
    open = fs.opendirSync(folder);
  } catch {
    return false;
  }
  try {
    for (let entry = open.readSync(); entry; entry = open.readSync()) if (!COPY.test(entry.name)) return false;
    return true;
  } finally {
    open.closeSync();
  }
}

/** Remove the unfinished copies that Catervas itself made. */
function removeCopies(folder: string): void {
  try {
    for (const name of fs.readdirSync(folder)) if (COPY.test(name)) fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  } catch {
    // The next copy tries again. It does not count as a file of the person.
  }
}

/** The repository, as "owner/name", whose copy the folder itself is, or null. */
function repositoryIn(folder: string): string | null {
  try {
    const config = readAgentText(folder, path.join(folder, ".git", "config")) ?? "";
    const origin = /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(\S+)/.exec(config)?.[1] ?? "";
    return /[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1] ?? null;
  } catch {
    return null;
  }
}
