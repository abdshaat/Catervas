import { AlertCircle, Check, ExternalLink, Lock, Plus, RefreshCw, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import type { GroupView, RepositoryConnection, WorkspaceRepositories } from "@catervas/daemon";
import { Modal } from "./Directory";
import { LOGOS } from "./logos";
import { GitHubSection } from "./Settings";
import { store, type State } from "./store";
import { Button, ConfirmButton, FIELD } from "./ui";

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

/** A repository typed by hand, as "owner/name", or nothing when the words are not one. */
export function typedRepository(words: string): string | null {
  const trimmed = words.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  return /^[\w.-]+\/[\w.-]+$/.test(trimmed) ? trimmed : null;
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
          <Repositories key={group.github.id} group={group} accountId={group.github.id} login={group.github.login} />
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

/** A repository the person tried to connect that GitHub refused, kept on screen until they close it. */
type Refusal = { fullName: string; reason: string };

function Repositories({ group, accountId, login }: { group: GroupView; accountId: string; login: string }) {
  const [state, setState] = useState<WorkspaceRepositories | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refusal[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const connectedNames = group.connectedRepositories ?? null;

  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  const selection = connectedNames?.join(" ") ?? null;

  useEffect(() => {
    let current = true;
    setProblem(null);
    void store.workspaceRepositories(group.id).then(result => {
      if (!current) return;
      if ("error" in result) {
        setState(null);
        setProblem(result.error);
      } else setState(result.answer);
    });
    // Return from GitHub after changing the app's grants, including while the picker is open.
    window.addEventListener("focus", reload);
    return () => {
      current = false;
      window.removeEventListener("focus", reload);
    };
  }, [group.id, accountId, selection, refresh]);

  /** Send the whole new list, and keep what GitHub refused beside the list. */
  async function save(next: string[] | null, tried: string[] = []) {
    setBusy(true);
    setProblem(null);
    const result = await store.connectRepositories(group.id, next);
    setBusy(false);
    if ("error" in result) {
      setProblem(result.error);
      // Every repository tried could not be connected, for the same reason.
      setRefused((before) => [...before, ...tried.map((fullName) => ({ fullName, reason: result.error }))]);
      return false;
    }
    setState(result.answer);
    const triedKeys = new Set(tried.map((name) => name.toLowerCase()));
    const newlyRefused = result.answer.repositories
      .filter((each): each is Extract<RepositoryConnection, { status: "failed" }> => each.status === "failed")
      .filter((each) => triedKeys.has(each.fullName.toLowerCase()))
      .map((each) => ({ fullName: each.fullName, reason: each.reason }));
    setRefused((before) => [
      ...before.filter((each) => !triedKeys.has(each.fullName.toLowerCase())),
      ...newlyRefused,
    ]);
    return true;
  }

  const shown = (state?.repositories ?? []).filter(
    (each) => connectedNames?.some((name) => name.toLowerCase() === each.fullName.toLowerCase()) ?? false,
  );
  const chosen = connectedNames !== null;

  return (
    <section aria-label="Repositories the agents work on" className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h3 className="flex-1 text-[14px] font-semibold">Repositories the agents work on</h3>
        <Button variant="quiet" iconOnly aria-label="Check again with GitHub" title="Check again with GitHub" onClick={reload}>
          <RefreshCw size={14} aria-hidden />
        </Button>
      </div>
      {!chosen && state?.fromInstallation ? (
        state.repositories.length ? (
          <>
            <p className="text-[12px] text-ink-3">GitHub controls which repositories the agents can use.</p>
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {state.repositories.map(check => (
                <RepositoryRow key={check.fullName} name={check.fullName} check={check} checking={false} disabled={busy} />
              ))}
            </ul>
          </>
        ) : <p role="status">GitHub has not granted access to any repositories yet.</p>
      ) : !chosen && !problem && state ? (
        <p className="rounded-md bg-sunken px-3 py-2.5 text-ink-2">Until you choose, the agents can use every repository that {login} can access.</p>
      ) : chosen ? (
        <p className="text-[12px] text-ink-3">The agents can reach only these repositories.</p>
      ) : null}

      {problem && (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-fail-soft px-3 py-2 text-fail-ink">
          <AlertCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
          <span>{problem}</span>
        </p>
      )}

      {chosen && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {connectedNames.length === 0 && (
            <li className="px-3 py-2.5 text-ink-3">{withGitHubMarks("No repositories connected, so the agents cannot reach any on GitHub.")}</li>
          )}
          {connectedNames.map((name) => {
            const check = shown.find((each) => each.fullName.toLowerCase() === name.toLowerCase());
            return (
              <RepositoryRow
                key={name}
                name={check?.fullName ?? name}
                check={check ?? null}
                checking={state === null && problem === null}
                disabled={busy}
                onRemove={() => void save(connectedNames.filter((each) => each !== name))}
              />
            );
          })}
        </ul>
      )}

      {refused.length > 0 && (
        <ul aria-label="Repositories that could not be connected" className="space-y-2">
          {refused.map((each) => (
            <li key={each.fullName} role="alert" className="flex items-start gap-2 rounded-md bg-fail-soft px-3 py-2 text-fail-ink">
              <AlertCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{each.fullName} cannot be connected.</span> {each.reason}
              </span>
              <button
                type="button"
                aria-label={`Close the message about ${each.fullName}`}
                title="Close"
                className="shrink-0 rounded p-0.5 hover:bg-hover"
                onClick={() => setRefused((before) => before.filter((other) => other.fullName !== each.fullName))}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <AddRepositories
          accountId={accountId}
          refresh={refresh}
          already={connectedNames ?? []}
          busy={busy}
          onCancel={() => setAdding(false)}
          onConnect={async (picked) => {
            const done = await save([...(connectedNames ?? []), ...picked], picked);
            if (done) setAdding(false);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => setAdding(true)} disabled={busy}>
            <Plus size={15} aria-hidden />
            {chosen ? "Connect more repositories" : "Choose repositories"}
          </Button>
          {chosen && (
            <ConfirmButton confirmLabel="Let them use every repository" onConfirm={() => void save(null)}>
              Let the agents use every repository
            </ConfirmButton>
          )}
        </div>
      )}

      {state?.appSettingsUrl && (
        <p className="text-[12px] text-ink-3">
          Missing a repository?{" "}
          <a
            href={state.appSettingsUrl}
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

function RepositoryRow({
  name,
  check,
  checking,
  disabled,
  onRemove,
}: {
  name: string;
  check: RepositoryConnection | null;
  checking: boolean;
  disabled: boolean;
  onRemove?: () => void;
}) {
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-mono text-[12px]">{name}</span>
          {check?.status === "connected" && check.private && <Lock size={12} aria-label="Private" className="shrink-0 text-ink-3" />}
        </span>
        {check?.status === "failed" && (
          <span className="mt-0.5 block text-[12px] text-fail-ink">This repository cannot be connected. {check.reason}</span>
        )}
      </span>
      {check?.status === "connected" ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-run-soft px-2 py-0.5 text-[12px] font-medium text-run-ink">
          <Check size={12} aria-hidden />
          Connected
        </span>
      ) : check?.status === "failed" ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-fail-soft px-2 py-0.5 text-[12px] font-medium text-fail-ink">
          <AlertCircle size={12} aria-hidden />
          Not connected
        </span>
      ) : (
        <span className="shrink-0 text-[12px] text-ink-3">{checking ? "Checking…" : ""}</span>
      )}
      {onRemove && (
        <Button variant="quiet" iconOnly aria-label={`Disconnect ${name}`} title={`Disconnect ${name}`} disabled={disabled} onClick={onRemove}>
          <X size={14} aria-hidden />
        </Button>
      )}
    </li>
  );
}

/** The account's repositories to tick, with a search, and a way to type one that is not listed. */
function AddRepositories({
  refresh,
  accountId,
  already,
  busy,
  onCancel,
  onConnect,
}: {
  accountId: string;
  refresh: number;
  already: string[];
  busy: boolean;
  onCancel: () => void;
  onConnect: (picked: string[]) => Promise<void>;
}) {
  const [repos, setRepos] = useState<{ fullName: string; private: boolean }[] | null>(null);
  const [listProblem, setListProblem] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    let current = true;
    setListProblem(null);
    void store.repositories(accountId).then((list) => {
      if (!current) return;
      if (list) setRepos(list);
      else setListProblem("GitHub did not list the repositories. You can still type one below, as owner/name.");
    });
    return () => { current = false; };
  }, [accountId, refresh]);

  const taken = new Set(already.map((name) => name.toLowerCase()));
  const offered = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (repos ?? [])
      .filter((repo) => !taken.has(repo.fullName.toLowerCase()))
      .filter((repo) => words === "" || repo.fullName.toLowerCase().includes(words));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos, search, already.join(" ")]);
  const typed = typedRepository(search);
  const typedIsNew =
    typed !== null &&
    !taken.has(typed.toLowerCase()) &&
    !(repos ?? []).some((repo) => repo.fullName.toLowerCase() === typed.toLowerCase());
  const toggle = (name: string) =>
    setPicked((before) => (before.includes(name) ? before.filter((each) => each !== name) : [...before, name]));

  return (
    <div className="space-y-2 rounded-md border border-line p-3">
      <input
        type="search"
        autoFocus
        aria-label="Find a repository"
        placeholder="Find a repository, or type owner/name"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className={`${FIELD} w-full`}
      />
      {listProblem && <p className="text-[12px] text-fail-ink">{withGitHubMarks(listProblem, 12)}</p>}
      <div role="group" aria-label="Repositories to connect" className="max-h-64 overflow-y-auto">
        {repos === null && !listProblem && <p className="px-1 py-2 text-ink-3">{withGitHubMarks("Asking GitHub for the repositories…")}</p>}
        {typedIsNew && (
          <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 hover:bg-hover">
            <input type="checkbox" checked={picked.includes(typed)} onChange={() => toggle(typed)} />
            <span className="font-mono text-[12px]">{typed}</span>
            <span className="text-[12px] text-ink-3">typed, not in the list</span>
          </label>
        )}
        {offered.map((repo) => (
          <label key={repo.fullName} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 hover:bg-hover">
            <input type="checkbox" checked={picked.includes(repo.fullName)} onChange={() => toggle(repo.fullName)} />
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{repo.fullName}</span>
            {repo.private && <Lock size={12} aria-label="Private" className="shrink-0 text-ink-3" />}
          </label>
        ))}
        {repos !== null && offered.length === 0 && !typedIsNew && (
          <p className="px-1 py-2 text-ink-3">
            {repos.length === 0
              ? withGitHubMarks("GitHub lists no repositories for this account. Type one as owner/name to try it.")
              : search.trim() === ""
                ? "Every repository this account reaches is connected already."
                : "No repository matches. Type the whole name as owner/name to try one that is not listed."}
          </p>
        )}
      </div>
      {/* What is ticked stays in sight while the search shows other repositories. */}
      {picked.length > 0 && (
        <ul aria-label="Ticked to connect" className="flex flex-wrap gap-1.5 border-t border-line pt-2">
          {picked.map((name) => (
            <li key={name} className="inline-flex items-center gap-1 rounded-full bg-sunken py-0.5 pr-1 pl-2 font-mono text-[12px]">
              {name}
              <button type="button" aria-label={`Untick ${name}`} title={`Untick ${name}`} className="rounded-full p-0.5 hover:bg-hover" onClick={() => toggle(name)}>
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 border-t border-line pt-2">
        <Button variant="primary" disabled={picked.length === 0 || busy} onClick={() => void onConnect(picked)}>
          {busy ? "Connecting…" : picked.length <= 1 ? "Connect" : `Connect ${picked.length}`}
        </Button>
        <Button variant="quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
