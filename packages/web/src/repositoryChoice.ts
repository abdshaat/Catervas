import type { ListedRepository, RepositoryConnection, WorkspaceRepositories } from "@catervas/daemon";

// The choice of the repositories that a workspace's agents work on, apart from how it is drawn: one list with a tick
// for each repository, saved at each tick. `null` stands for every repository the account reaches.

export type Choice = string[] | null;

/** How long a tick waits for the next one, so that quick ticks go to GitHub's checks together. */
export const SAVE_DELAY_MS = 400;

const key = (name: string) => name.toLowerCase();
const has = (names: string[], name: string) => names.some((each) => key(each) === key(name));

/** A repository typed by hand, as "owner/name", or nothing when the words are not one. */
export function typedRepository(words: string): string | null {
  const trimmed = words.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/(?<!\/)\/+$/, "");
  return /^[\w.-]+\/[\w.-]+$/.test(trimmed) ? trimmed : null;
}

/** The choice after a click on one repository. While every one is in use, the click keeps the agents to that one. */
export function tick(choice: Choice, name: string): string[] {
  if (choice === null) return [name];
  return has(choice, name) ? choice.filter((each) => key(each) !== key(name)) : [...choice, name];
}

/**
 * The order of the list. It starts with the ticked repositories, then as GitHub lists them, and from then on a row
 * keeps its place under the person's pointer: new ones go to the end, and ones that are gone leave.
 */
export function orderedNames(before: string[], repos: ListedRepository[], choice: Choice): string[] {
  const listed = repos.map((repo) => repo.fullName);
  const ticked = choice ?? [];
  if (before.length === 0) {
    const nameOf = (name: string) => listed.find((each) => key(each) === key(name)) ?? name;
    return [...ticked.map(nameOf), ...listed.filter((name) => !has(ticked, name))];
  }
  const kept = before.filter((name) => has(listed, name) || has(ticked, name));
  return [...kept, ...[...listed, ...ticked.filter((name) => !has(listed, name))].filter((name) => !has(kept, name))];
}

export interface RepositoryChoiceRow {
  fullName: string;
  private: boolean;
  ticked: boolean;
  /** Why the agents cannot use it, in GitHub's or Catervas's words. */
  reason: string | null;
  /** True when it cannot be ticked, because GitHub already said that nobody here can push to it. */
  blocked: boolean;
  /** True for a name the person typed that GitHub does not list. */
  typed: boolean;
}

export function repositoryRows({
  order,
  repos,
  choice,
  checks,
  refused,
  search,
}: {
  order: string[];
  repos: ListedRepository[];
  choice: Choice;
  checks: RepositoryConnection[];
  refused: ReadonlyMap<string, string>;
  search: string;
}): RepositoryChoiceRow[] {
  const listed = new Map(repos.map((repo) => [key(repo.fullName), repo]));
  const checked = new Map(checks.map((check) => [key(check.fullName), check]));
  const names = [...order];
  for (const name of [...(choice ?? []), ...refused.keys()]) if (!has(names, name)) names.push(name);
  const words = search.trim().toLowerCase();
  const shown = names.filter((name) => key(name).includes(words));
  const typed = typedRepository(search);
  if (typed && !has(names, typed)) shown.unshift(typed);
  return shown.map((fullName) => {
    const repo = listed.get(key(fullName));
    const check = checked.get(key(fullName));
    const ticked = has(choice ?? [], fullName);
    const failed = ticked && check?.status === "failed" ? check.reason : null;
    const refusal = [...refused].find(([name]) => key(name) === key(fullName))?.[1] ?? null;
    return {
      fullName,
      private: repo?.private ?? (check?.status === "connected" && check.private),
      ticked,
      reason: failed ?? repo?.reason ?? (ticked ? null : refusal),
      blocked: !ticked && repo?.reason !== undefined,
      typed: !has(names, fullName),
    };
  });
}

export interface ChoiceView {
  /** The choice as the list shows it: the person's latest ticks, saved or not yet. */
  choice: Choice;
  saving: boolean;
  /** True after a save in which nothing was refused, until the next tick. */
  saved: boolean;
  problem: string | null;
  /** The repositories that GitHub refused, each with the reason. */
  refused: ReadonlyMap<string, string>;
  /** What GitHub said about each saved repository. */
  checks: RepositoryConnection[];
}

type Send = (choice: Choice) => Promise<{ answer: WorkspaceRepositories } | { error: string }>;

/**
 * Saves the choice at each tick. The list shows a tick at once, one save runs at a time, and the latest choice wins. A
 * repository that GitHub refuses loses its tick and shows the reason; the others stay.
 */
export class ChoiceSaver {
  view: ChoiceView;
  /** Goes up with each tick and each save, so that an answer asked for before them is known to be old. */
  version = 0;
  private confirmed: Choice;
  private next: { choice: Choice } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(
    saved: Choice,
    private readonly send: Send,
    private readonly onChange: (view: ChoiceView) => void,
  ) {
    this.confirmed = saved;
    this.view = { choice: saved, saving: false, saved: false, problem: null, refused: new Map(), checks: [] };
  }

  choose(choice: Choice): void {
    this.version++;
    this.next = { choice };
    // A repository tried again starts without the reason of the last time.
    const refused = new Map([...this.view.refused].filter(([name]) => !has(choice ?? [], name)));
    this.show({ choice, saving: true, saved: false, problem: null, refused });
    if (this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** Send what still waits now, such as when the window closes. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.next && !this.running) void this.run();
  }

  /** What Catervas holds, read when the window was at `version`. Older than the person's last tick, it is left out. */
  loaded(answer: WorkspaceRepositories, version: number): void {
    if (version !== this.version || this.next || this.running) return;
    this.confirmed = answer.connected;
    this.show({ choice: answer.connected, checks: answer.repositories, problem: null });
  }

  /** Whether `saved` is news: a choice made somewhere else, rather than this list's own save. */
  isNews(saved: Choice): boolean {
    return !this.next && !this.running && !sameChoice(saved, this.confirmed);
  }

  private async run(): Promise<void> {
    this.running = true;
    while (this.next) {
      const { choice } = this.next;
      this.next = null;
      const result = await this.send(choice);
      this.version++;
      if ("error" in result) {
        // A newer choice is tried in its turn, and says itself whether it fails.
        if (!this.next) this.show({ choice: this.confirmed, problem: result.error });
        continue;
      }
      const { connected, repositories } = result.answer;
      this.confirmed = connected;
      const refused = new Map(this.view.refused);
      const lost = (choice ?? []).filter((name) => !has(connected ?? [], name));
      for (const name of lost) {
        const check = repositories.find((each) => key(each.fullName) === key(name));
        refused.set(name, check?.status === "failed" ? check.reason : "GitHub did not accept it.");
      }
      const newer = this.newerChoice(lost);
      if (newer === undefined) this.show({ choice: connected, checks: repositories, refused, saved: lost.length === 0 });
      else {
        this.next = { choice: newer };
        this.show({ choice: newer, checks: repositories, refused });
      }
    }
    this.running = false;
    this.show({ saving: false });
  }

  /** The choice made while the last save ran, without what GitHub refused in it; nothing when no save is left to do. */
  private newerChoice(lost: string[]): Choice | undefined {
    if (!this.next) return undefined;
    const { choice } = this.next;
    this.next = null;
    if (choice === null || lost.length === 0) return choice;
    const left = choice.filter((name) => !has(lost, name));
    // Only refused ones were ticked, so what is saved stays, and that can be every repository.
    return left.length === 0 && choice.length > 0 ? undefined : left;
  }

  private show(change: Partial<ChoiceView>): void {
    this.view = { ...this.view, ...change };
    this.onChange(this.view);
  }
}

function sameChoice(one: Choice, other: Choice): boolean {
  if (one === null || other === null) return one === other;
  return one.length === other.length && one.every((name) => has(other, name));
}
