import { AlertCircle, ExternalLink, Lock, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { GroupView, ListedRepository } from "@catervas/daemon";
import { Modal } from "./Directory";
import { LOGOS } from "./logos";
import { ChoiceSaver, orderedNames, repositoryRows, tick, type ChoiceView, type RepositoryChoiceRow } from "./repositoryChoice";
import { GitHubSection } from "./Settings";
import { store, type State } from "./store";
import { Button } from "./ui";

/**
 * GitHub's mark, in the interface's own ink. With `label`, the mark stands for the word "GitHub" (owner, 7 December
 * 2026: logos in place of service names), so it keeps the word for screen readers and as a tooltip.
 */
export function GitHubMark({ size = 16, className = "", label }: { size?: number; className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      className={className}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {label && <title>{label}</title>}
      <path d={LOGOS.github} />
    </svg>
  );
}

/**
 * Words with GitHub's mark in place of each word "GitHub" (owner, 7 December 2026: the logo wherever the name is). The
 * mark keeps the word for screen readers and as its tooltip, so the sentence reads the same aloud.
 */
export function withGitHubMarks(words: string, size = 13): ReactNode {
  const parts = words.split(/\bGitHub\b/);
  if (parts.length === 1) return words;
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <GitHubMark size={size} label="GitHub" className="mx-px inline-block align-[-0.15em]" />}
      {part}
    </Fragment>
  ));
}

/**
 * The heading of a workspace's GitHub window: the mark on its tile, with the word "GitHub" kept for screen readers, and
 * the account the workspace acts as. Until 7 December 2026 it also said "GitHub" and the workspace's name in words.
 */
export function GitHubHeading({ login }: { login: string | null }) {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-line-mid bg-raised text-ink">
        <GitHubMark size={20} />
      </span>
      <h2 className="min-w-0 text-[15px] font-semibold break-words">
        <span className="sr-only">GitHub: </span>
        {login ? (
          <>
            <span className="font-normal text-ink-2">Signed in as </span>
            {login}
          </>
        ) : (
          <span className="text-ink-2">Connect an account</span>
        )}
      </h2>
    </div>
  );
}

/** How many repositories the button says are connected, or nothing while the person has not chosen. */
export function repositoryCountWords(connected: string[] | null): string | null {
  if (connected === null) return null;
  return connected.length === 1 ? "1 repository" : `${connected.length} repositories`;
}

/**
 * The GitHub button at the right end of a workspace's row of tabs: GitHub's mark with the account the workspace acts
 * as, or the mark with "Connect" while it has none (the full words stay as its label and tooltip). It opens the
 * workspace's GitHub panel.
 */
export function WorkspaceGitHubButton({ group, github }: { group: GroupView; github: State["github"] }) {
  const [open, setOpen] = useState(false);
  const count = group.github ? repositoryCountWords(group.connectedRepositories ?? null) : null;
  const label = group.github
    ? `GitHub: ${group.name} acts as ${group.github.login}${count ? `, ${count} connected` : ""}`
    : "Connect GitHub to this workspace";
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        className="flex h-8 min-w-0 shrink items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink pointer-coarse:h-11"
      >
        <GitHubMark size={16} className="shrink-0 text-ink" />
        <span className="max-w-[12rem] truncate">{group.github ? group.github.login : "Connect"}</span>
        {count && <span className="tabular hidden text-[12px] font-normal text-ink-3 sm:inline">{count}</span>}
      </button>
      {open && (
        <Modal label={`GitHub for ${group.name}`} onClose={() => setOpen(false)}>
          <WorkspaceGitHubPanel group={group} github={github} autoStart />
        </Modal>
      )}
    </>
  );
}

/** The account a workspace acts as on GitHub, and the repositories its agents work on. */
export function WorkspaceGitHubPanel({ group, github, autoStart = false }: { group: GroupView; github: State["github"]; autoStart?: boolean }) {
  const [changing, setChanging] = useState(false);
  useEffect(() => setChanging(false), [group.github?.id]);
  return (
    <div className="space-y-4 pr-8">
      <GitHubHeading login={group.github?.login ?? null} />
      {group.github && !changing ? (
        <>
          <Repositories key={`${group.id}:${group.github.id}`} group={group} accountId={group.github.id} />
          <div className="border-t border-line pt-3">
            <Button variant="quiet" onClick={() => setChanging(true)}>
              Change the account
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-ink-2">{withGitHubMarks("The agents will use this account on GitHub.")}</p>
          <GitHubSection agent={group} github={github} autoStart={autoStart && github.available && !github.accounts.length} />
          {changing && (
            <Button variant="quiet" onClick={() => setChanging(false)}>
              Back to the repositories
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The repositories the agents work on: one list, on screen as soon as the account is connected, with a tick for each
 * repository that is saved at once (owner, 22 December 2026: a second list behind a button showed the same ones again).
 */
function Repositories({ group, accountId }: { group: GroupView; accountId: string }) {
  const connectedNames = group.connectedRepositories ?? null;
  const [view, setView] = useState<ChoiceView | null>(null);
  const [saver] = useState(
    () => new ChoiceSaver(connectedNames, (choice) => store.connectRepositories(group.id, choice), setView),
  );
  const { choice, saving, saved, refused, checks, problem: saveProblem } = view ?? saver.view;
  const [repos, setRepos] = useState<ListedRepository[] | null>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [appSettingsUrl, setAppSettingsUrl] = useState<string | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // The list keeps its height while a search makes it shorter, so that the window does not move under the pointer.
  const list = useRef<HTMLUListElement>(null);
  const [fullHeight, setFullHeight] = useState(0);
  // "Only the ones I tick" is pressed, and nothing is ticked yet, so nothing is saved either.
  const [narrowing, setNarrowing] = useState(false);
  const lastTicked = useRef<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const name = useId();

  useEffect(() => {
    let current = true;
    const version = saver.version;
    void Promise.all([store.repositoriesToChoose(accountId), store.workspaceRepositories(group.id)]).then(([list, state]) => {
      if (!current) return;
      setLoadProblem("error" in list ? list.error : "error" in state ? state.error : null);
      if ("answer" in state) {
        saver.loaded(state.answer, version);
        setAppSettingsUrl(state.answer.appSettingsUrl);
      }
      const listed = "answer" in list ? list.answer : null;
      if (listed) setRepos(listed);
      setOrder((before) => (listed ? orderedNames(before, listed, saver.view.choice) : before));
    });
    return () => {
      current = false;
    };
  }, [group.id, accountId, refresh, saver]);

  useEffect(() => {
    // The person comes back from GitHub, where they gave the app more repositories.
    const reload = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener("focus", reload);
      saver.flush();
    };
  }, [saver]);

  // The choice changed somewhere else, such as in another window.
  const selection = connectedNames?.join(" ") ?? null;
  useEffect(() => {
    if (saver.isNews(connectedNames)) setRefresh((value) => value + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, saver]);

  const choose = (next: string[] | null) => {
    if (choice?.length) lastTicked.current = choice;
    setNarrowing(false);
    saver.choose(next);
  };
  const every = choice === null && !narrowing;
  const rows = repositoryRows({ order, repos: repos ?? [], choice, checks, refused, search });
  const usable = (repos ?? []).filter((repo) => !repo.reason).length;
  const problem = saveProblem ?? loadProblem;

  return (
    <section aria-label="Repositories the agents work on" className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-[14px] font-semibold">Repositories the agents work on</h3>
        <span role="status" className="text-[12px] text-ink-3">
          {saving ? "Saving…" : saved ? "Saved" : ""}
        </span>
        <Button
          variant="quiet"
          iconOnly
          aria-label="Check again with GitHub"
          title="Check again with GitHub"
          onClick={() => setRefresh((value) => value + 1)}
        >
          <RefreshCw size={14} aria-hidden />
        </Button>
      </div>

      <div role="radiogroup" aria-label="Which repositories" className="space-y-1">
        <label className="flex cursor-pointer items-start gap-2 py-0.5">
          <input type="radio" name={name} className="mt-[3px]" checked={every} onChange={() => (choice === null ? setNarrowing(false) : choose(null))} />
          <span>
            All repositories{repos && usable > 0 ? ` (${usable})` : ""}
            <span className="block text-[12px] text-ink-3">This includes the ones that you add later.</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 py-0.5">
          <input
            type="radio"
            name={name}
            className="mt-[3px]"
            checked={!every}
            onChange={() => (lastTicked.current.length > 0 ? choose(lastTicked.current) : setNarrowing(true))}
          />
          <span>Only the ones that I tick{choice?.length ? ` (${choice.length})` : ""}</span>
        </label>
      </div>

      {problem && (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-fail-soft px-3 py-2 text-fail-ink">
          <AlertCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
          <span>{problem}</span>
        </p>
      )}

      <div className="overflow-hidden rounded-md border border-line bg-raised">
        <input
          type="search"
          aria-label="Find a repository"
          placeholder="Find a repository, or type owner/name"
          value={search}
          onChange={(event) => {
            if (!search) setFullHeight(list.current?.offsetHeight ?? 0);
            setSearch(event.target.value);
          }}
          className="block h-9 w-full border-b border-line bg-transparent px-3 text-[13px] placeholder:text-ink-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
        />
        <ul
          ref={list}
          aria-label="Repositories"
          style={search ? { minHeight: fullHeight } : undefined}
          className="more-below max-h-72 overflow-y-auto py-1"
        >
          {rows.map((row) => (
            <RepositoryRow key={row.fullName.toLowerCase()} row={row} onTick={() => choose(tick(choice, row.fullName))} />
          ))}
          {rows.length === 0 && (
            <li className="px-3 py-2 text-ink-3">
              {repos === null
                ? problem
                  ? "Type a repository as owner/name to add it."
                  : withGitHubMarks("Asking GitHub for the repositories…")
                : search.trim()
                  ? "No repository matches. Type the whole name as owner/name."
                  : withGitHubMarks("GitHub has not given Catervas any repositories yet.")}
            </li>
          )}
        </ul>
      </div>

      {narrowing ? (
        <p className="text-[12px] text-ink-3">Tick a repository. Until then, the agents can use all of them.</p>
      ) : choice?.length === 0 ? (
        <p role="status" className="text-[12px] text-ink-2">
          {withGitHubMarks("Nothing is ticked, so the agents cannot use any repository on GitHub.", 12)}
        </p>
      ) : null}

      {appSettingsUrl && (
        <p className="text-[12px] text-ink-3">
          Missing a repository?{" "}
          <a
            href={appSettingsUrl}
            target="_blank"
            rel="noreferrer"
            title="Give Catervas's GitHub app more repositories on GitHub"
            className="inline-flex items-center gap-1 text-ink underline"
          >
            <GitHubMark size={12} />
            Give the app more repositories
            <ExternalLink size={12} aria-hidden />
          </a>
        </p>
      )}
    </section>
  );
}

function RepositoryRow({ row, onTick }: { row: RepositoryChoiceRow; onTick: () => void }) {
  const reasonId = useId();
  return (
    <li>
      <label
        className={`flex items-start gap-2 px-3 py-1.5 pointer-coarse:py-2.5 ${row.blocked ? "cursor-not-allowed" : "cursor-pointer hover:bg-hover"}`}
      >
        <input
          type="checkbox"
          className="mt-[2px] shrink-0"
          checked={row.ticked}
          disabled={row.blocked}
          onChange={onTick}
          aria-describedby={row.reason ? reasonId : undefined}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={`truncate font-mono text-[12px] ${row.blocked ? "text-ink-3" : ""}`} title={row.fullName}>
              {row.fullName}
            </span>
            {row.private && <Lock size={12} aria-label="Private" className="shrink-0 text-ink-3" />}
            {row.typed && <span className="shrink-0 text-[12px] text-ink-3">not in the list</span>}
          </span>
          {row.reason && (
            <span id={reasonId} className={`mt-0.5 block text-[12px] ${row.blocked ? "text-ink-3" : "text-fail-ink"}`}>
              {row.reason}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}
