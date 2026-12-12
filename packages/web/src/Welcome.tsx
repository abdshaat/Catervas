import { newAgentChoices, startWords } from "./cloudWords";
import { ExternalLink, Info, LoaderCircle, RefreshCw, Settings as SettingsIcon } from "lucide-react";
import { useId, useState } from "react";
import type { HarnessAccount, HarnessView } from "@catervas/daemon";
import { workspaceAgentName } from "@catervas/core";
import { LOGOS } from "./logos";
import { store, useCatervas } from "./store";
import { choiceOf } from "./firstUse";
import { catoProgram } from "./workspaceProgram";
import { programOf } from "./cato";
import { PROGRAM_WORDS } from "./WorkspaceProgram";
import { FirstUseInvite } from "./FirstUse";
import { Button, Cato, FIELD, LogoLockup, ThemeChoiceControl } from "./ui";
import type { Where } from "./where";
export type { Where } from "./where";

/** The one question asked when an agent is created on a harness the user already uses. */
export function ImportQuestion({
  harness,
  onAnswer,
  onCancel,
}: {
  harness: HarnessView;
  onAnswer: (importContext: boolean) => void;
  /** Goes back to the question before. */
  onCancel?: () => void;
}) {
  return (
    <div className="pop-in px-4 py-3">
      <p className="text-[13px] font-medium">Bring over your existing {harness.name} setup?</p>
      <p className="mt-0.5 text-[13px] text-ink-2">
        We found your {listWords(harness.context)}. The agent gets its own copy, so nothing it does
        later changes your own setup.
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {onCancel && (
          <Button variant="quiet" onClick={onCancel}>
            Back
          </Button>
        )}
        <Button onClick={() => onAnswer(false)}>Start fresh</Button>
        <Button variant="primary" onClick={() => onAnswer(true)}>
          Bring it over
        </Button>
      </div>
    </div>
  );
}

/**
 * A harness's mark on a small neutral tile, in the interface's own ink, only to
 * say which program it is. A harness Catervas has no mark for shows its first letter.
 */
export function HarnessLogo({ harness, size = 36 }: { harness: Pick<HarnessView, "id" | "name">; size?: number }) {
  const outline = LOGOS[harness.id];
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line-mid bg-raised text-ink"
      style={{ width: size, height: size }}
    >
      {outline ? (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
          <path d={outline} />
        </svg>
      ) : (
        <span className="font-display font-semibold text-ink-2" style={{ fontSize: size * 0.42 }}>
          {harness.name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

/**
 * The facts about an installed harness that most people never need (its
 * version), behind a small details button. They show while the button is
 * pointed at or has keyboard focus, and a tap gives it focus on a phone.
 */
function HarnessDetails({ harness }: { harness: HarnessView }) {
  const id = useId();
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label={`Details about ${harness.name}`}
        title={`Details about ${harness.name}`}
        aria-describedby={id}
        className="inline-flex size-6 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink max-sm:size-11"
      >
        <Info size={13} aria-hidden />
      </button>
      <span
        role="tooltip"
        id={id}
        className="pop pointer-events-none invisible absolute top-full left-0 z-20 mt-1 w-max max-w-64 px-3 py-2 text-[12px] opacity-0 transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        <span className="block text-ink-3">Version</span>
        <span className="block font-mono text-ink">{harness.version ?? "Not reported by the program"}</span>
      </span>
    </span>
  );
}

/**
 * A harness that is not on this machine. Catervas offers to install it with the
 * fixed command its makers publish, after showing that command and asking;
 * then it looks again, and the harness moves up to the installed list.
 */
function MissingHarness({ harness }: { harness: HarnessView }) {
  const [step, setStep] = useState<"idle" | "confirm" | "installing">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const canInstall = harness.install !== null && harness.supported;
  async function install() {
    setStep("installing");
    setProblem(null);
    const failed = await store.installHarness(harness.id);
    setStep("idle");
    setProblem(failed);
  }
  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-3">
        <HarnessLogo harness={harness} />
        <div className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold">{harness.name}</span>
          <p className="text-[12px] text-ink-2">{harness.supported ? "Not found on this machine." : harness.reason}</p>
        </div>
        {harness.install && (
          <a
            href={harness.install.docs}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-hover hover:text-ink max-sm:hidden"
          >
            How to install
            <ExternalLink size={12} aria-hidden />
          </a>
        )}
        {canInstall && step === "idle" && <Button onClick={() => setStep("confirm")}>Install</Button>}
        {step === "installing" && (
          <span role="status" className="inline-flex items-center gap-2 text-[13px] text-ink-2">
            <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
            Installing…
          </span>
        )}
      </div>
      {step === "confirm" && harness.install && (
        <div className="pop-in border-t border-line bg-sunken px-4 py-3">
          <p className="text-[13px] font-medium">Install {harness.name} on this computer?</p>
          <p className="mt-0.5 text-[13px] text-pretty text-ink-2">
            Catervas runs this command for you. It downloads {harness.name} from its makers on the internet and can take a few
            minutes.
          </p>
          <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-ink">
            {harness.install.command}
          </pre>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => setStep("idle")}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void install()}>
              Install {harness.name}
            </Button>
          </div>
        </div>
      )}
      {step === "installing" && (
        <p className="border-t border-line bg-sunken px-4 py-2.5 text-[12px] text-ink-2">
          This can take a few minutes. You can keep using Catervas.
        </p>
      )}
      {problem && (
        <div role="alert" className="border-t border-line bg-fail-soft px-4 py-2.5 text-[12px] text-pretty text-fail-ink">
          {problem}{" "}
          {harness.install && (
            <a href={harness.install.docs} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              Read {harness.name}&rsquo;s instructions
            </a>
          )}
        </div>
      )}
    </li>
  );
}

/** "settings", "1 skill" and "memory" become "settings, 1 skill and memory". */
function listWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}


/**
 * The first question asked when an agent is created: where it should run. The container comes first and is marked
 * as recommended; "On this computer" stays a choice, and says plainly that it is not separated from the person's
 * files or from other agents. The container choice stays on screen when it cannot be used, with the reason. The
 * person always presses one.
 */
export function WhereQuestion({
  harness,
  containers,
  onAnswer,
  onCancel,
}: {
  harness: HarnessView;
  containers: boolean;
  onAnswer: (where: Where) => void;
  /** Goes back without making an agent. */
  onCancel?: () => void;
}) {
  const canContainer = containers && harness.container;
  // Nothing is focused when the question opens, as before for a first visit: it opens inside menus that close on
  // any scroll. The recommended choice comes first, so it is also the first one Tab reaches.
  const reason = !harness.container
    ? `${harness.name} cannot run in a container yet.`
    : !containers
      ? "Docker was not found, or it is not running. Install and start Docker, then check again, and this choice becomes available."
      : null;
  const choice =
    "block w-full rounded-md border border-line-mid bg-transparent px-3 py-2 text-left text-[13px] transition-colors hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-line-mid disabled:hover:bg-transparent";
  return (
    <div className="pop-in px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium">Where should this agent run?</p>
        {onCancel && (
          <Button variant="quiet" dense onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      <div className="mt-2.5 space-y-2">
        <button type="button" className={choice} disabled={!canContainer} onClick={() => onAnswer("docker")}>
          <span className="flex items-center gap-2 font-medium">
            In a container
            <span className="rounded-full border border-line-mid px-1.5 text-[11px] font-normal text-ink-2">Recommended</span>
          </span>
          <span className="block text-ink-2">
            It gets its own files and network, which is safer than this computer but not perfect. It needs Docker, and
            its first start takes a few minutes.
          </span>
        </button>
        {reason && <p className="text-[13px] text-ink-2">{reason}</p>}
        <button type="button" className={choice} onClick={() => onAnswer("local")}>
          <span className="block font-medium">On this computer</span>
          <span className="block text-ink-2">
            It runs as you, so it can read your files and the other agents on this computer. Choose this only for an
            agent you trust.
          </span>
        </button>
      </div>
    </div>
  );
}

/**
 * Which saved account new agents on each harness are signed in with. Shown
 * only once an account has been saved, so a first-time user never meets it.
 */
export function AccountChoice({
  harnesses,
  accounts,
}: {
  harnesses: HarnessView[];
  accounts: HarnessAccount[];
}) {
  const withAccounts = harnesses.filter((harness) =>
    accounts.some((account) => account.harnessId === harness.id),
  );
  if (withAccounts.length === 0) return null;
  return (
    <div className="space-y-2">
      {withAccounts.map((harness) => (
        <label key={harness.id} className="block text-[13px]">
          <span className="block font-medium">Sign new {harness.name} agents in with</span>
          <select
            className={`${FIELD} mt-1`}
            value={store.accountForNew(harness.id)?.id ?? ""}
            onChange={(event) => store.setAccountForNew(harness.id, event.target.value || null)}
          >
            {accounts
              .filter((account) => account.harnessId === harness.id)
              .map((account) => (
                <option key={account.id} value={account.id}>
                  {account.label}
                </option>
              ))}
            <option value="">Nothing. I will sign each one in myself.</option>
          </select>
        </label>
      ))}
    </div>
  );
}

/** The first thing a new user sees: what Catervas found on the machine, and one button to begin. */
export function Welcome({
  harnesses,
  containers,
  accounts,
  onPage,
}: {
  harnesses: HarnessView[];
  containers: boolean;
  accounts: HarnessAccount[];
  /** Opens a page that does not need an agent. */
  onPage: (page: "groups" | "library" | "discord" | "settings") => void;
}) {
  const [starting, setStarting] = useState<string | null>(null);
  // Programs that are installed but that Catervas cannot run yet are listed apart, so a newcomer does not read them as a fault to fix.
  // Cato, Catervas's own agent, comes first, also before Catervas installs it; the others follow under "Other agent programs".
  const cato = catoProgram(harnesses);
  const found = harnesses.filter((harness) => harness !== cato && harness.installed && harness.supported);
  const unusable = harnesses.filter((harness) => harness.installed && !harness.supported);
  const missing = harnesses.filter((harness) => harness !== cato && !harness.installed);
  const firstSupported = cato?.id ?? found[0]?.id;

  const [asking, setAsking] = useState<string | null>(null);
  const [where, setWhere] = useState<Where | null>(null);

  const { groups, firstUse, offers } = useCatervas();
  // The first agent always goes into a workspace, because an agent made outside one can never be
  // moved into one, and so could never use pages, the board or jobs (owner's decision, 2026-11-19).
  const firstWorkspace = groups[0] ?? null;
  const workspaceName = firstUse?.use ? choiceOf(firstUse.use).workspace : "My first workspace";

  const choices = newAgentChoices(offers);
  // Where the host runs the agents, nothing is installed on the person's computer, and the words say so.
  const words = startWords(offers, found.length + (cato ? 1 : 0), firstWorkspace?.name ?? null, workspaceName, Boolean(firstUse?.use && !firstUse.hidden));

  async function begin(harnessId: string, place: Where, importContext: boolean) {
    setAsking(null);
    setWhere(null);
    setStarting(harnessId);
    let groupId = firstWorkspace?.id ?? null;
    // A workspace made here gets its agent from the choice just made, named after the workspace as every first agent is.
    let agentName: string | undefined;
    if (groupId === null && (await store.createGroup(workspaceName, false))) {
      groupId = store.snapshot().selectedGroupId;
      agentName = workspaceAgentName(workspaceName, new Set(store.snapshot().agents.map((agent) => agent.name)));
    }
    if (groupId !== null) await store.createAgent(harnessId, place, importContext, groupId, agentName);
    setStarting(null);
  }

  /** One program's row: its mark, its name and line, and the button that starts an agent on it. */
  function row(harness: HarnessView) {
    return (
      <li key={harness.id}>
        <div className="flex items-center gap-3 px-4 py-3">
          {harness === cato ? <Cato program={programOf(harness.id)} size={36} /> : <HarnessLogo harness={harness} />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="text-[13px] font-semibold">{harness.name}</span>
              {harness.installed && <HarnessDetails harness={harness} />}
            </div>
            <p className="text-[12px] text-ink-2">
              {harness === cato
                ? [harness.description, harness.installed ? null : PROGRAM_WORDS.install].filter(Boolean).join(" ")
                : harness.supported
                  ? words.installed
                  : harness.reason}
            </p>
          </div>
          {harness.supported && asking !== harness.id && (
            <Button
              variant={harness.id === firstSupported ? "primary" : "plain"}
              disabled={starting !== null}
              aria-busy={starting === harness.id}
              onClick={() => {
                setWhere(null);
                // Where the host runs agents itself, there is nothing to ask: the agent is made at once.
                if (!newAgentChoices(offers).askWhere) void begin(harness.id, "docker", false);
                else setAsking(harness.id);
              }}
            >
              {starting === harness.id ? "Starting…" : "Start an agent"}
            </Button>
          )}
        </div>
        {asking === harness.id && (
          <div className="border-t border-line bg-sunken">
            {where === null ? (
              <WhereQuestion
                harness={harness}
                containers={containers}
                onCancel={() => setAsking(null)}
                onAnswer={(place) => {
                  if (harness.context.length > 0) setWhere(place);
                  else void begin(harness.id, place, false);
                }}
              />
            ) : (
              <ImportQuestion
                harness={harness}
                onCancel={() => setWhere(null)}
                onAnswer={(yes) => void begin(harness.id, where, yes)}
              />
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <main className="fade-in flex h-full flex-col items-center overflow-y-auto px-4 py-[8vh] md:px-6">
      {/* The logo arrives piece by piece and the sections follow it in (styles.css). */}
      <div className="stagger w-full max-w-2xl">
        <LogoLockup size={60} className="mb-12" arrive />
        <div className="pb-5">
          {/* The owner's headline of 27 November 2026, with the one sentence about Catervas under it (words.lead). */}
          <h1 className="text-[40px] leading-[1.02] font-bold text-balance md:text-[52px]">Every project gets its own agent.</h1>
          <p className="mt-4 max-w-[34rem] text-[16px] leading-relaxed text-ink-2">
            {words.lead}
          </p>
          {/* Cato, one for each agent program, beside the three words a newcomer needs first. */}
          <div className="mt-6 flex items-start gap-4">
            <div className="flex shrink-0 items-end gap-1.5 pt-1" aria-hidden>
              <Cato program="goose" workspaceColour="teal" size={34} alive />
              <Cato program="claude" workspaceColour="violet" size={34} alive className="[&_.cato-figure]:[animation-delay:-0.9s]" />
              <Cato program="codex" workspaceColour="moss" size={34} alive className="[&_.cato-figure]:[animation-delay:-1.8s]" />
            </div>
            <dl className="max-w-[30rem] space-y-1.5 text-[13px] text-ink-2">
              <div>
                <dt className="inline font-semibold text-ink">An agent</dt>{" "}
                <dd className="inline">is an AI assistant with its own name and accounts.</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-ink">A workspace</dt>{" "}
                <dd className="inline">holds one project's pages, board, accounts and agent.</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-ink">An agent program</dt>{" "}
                <dd className="inline">gives an AI model its tools, such as Claude Code.</dd>
              </div>
            </dl>
          </div>
          <div className="mt-8 space-y-3">
            <FirstUseInvite />
          </div>
          <h2 className="mt-10 font-display text-[18px] font-semibold">{words.heading}</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">{words.body}</p>
        </div>

        <div className="panel">
          {cato && (
            <ul className="divide-y divide-line">
              {row(cato)}
            </ul>
          )}
          {found.length > 0 && (
            <section aria-labelledby="other-programs" className={cato ? "border-t border-line" : ""}>
              {cato && (
                <h3 id="other-programs" className="px-4 pt-3 pb-1 text-[12px] font-medium text-ink-3">
                  {PROGRAM_WORDS.others}
                </h3>
              )}
              <ul className="divide-y divide-line">{found.map(row)}</ul>
            </section>
          )}

          {unusable.length > 0 && (
            <section aria-labelledby="not-usable" className={found.length > 0 ? "border-t border-line" : ""}>
              <h3 id="not-usable" className="px-4 pt-3 pb-1 text-[12px] font-medium text-ink-3">
                Installed, but Catervas cannot use it yet
              </h3>
              <ul className="divide-y divide-line">
                {unusable.map((harness) => (
                  <li key={harness.id} className="flex items-center gap-3 px-4 py-3">
                    <HarnessLogo harness={harness} />
                    <div className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{harness.name}</span>
                      <p className="text-[12px] text-ink-2">{harness.reason}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {missing.length > 0 && !offers.hostedAgents && (
            <section aria-labelledby="not-installed" className={found.length + unusable.length > 0 ? "border-t border-line" : ""}>
              <h3 id="not-installed" className="px-4 pt-3 pb-1 text-[12px] font-medium text-ink-3">
                Not installed on this machine
              </h3>
              <ul className="divide-y divide-line">
                {missing.map((harness) => (
                  <MissingHarness key={harness.id} harness={harness} />
                ))}
              </ul>
            </section>
          )}

          {found.some((harness) => accounts.some((account) => account.harnessId === harness.id)) && (
            <div className="border-t border-line px-4 py-3">
              <AccountChoice harnesses={found} accounts={accounts} />
            </div>
          )}

          {choices.fromFile && (
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 border-t border-line px-4 py-2">
              <span className="flex items-center gap-1">
                <label className="inline-flex h-8 cursor-pointer items-center rounded-md px-3 text-[13px] font-medium text-ink-2 hover:bg-hover hover:text-ink focus-within:outline-2 focus-within:outline-focus">
                  Start from a saved file
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void store.importAgent(file);
                    }}
                  />
                </label>
                <Button
                  variant="quiet"
                  iconOnly
                  aria-label="Look for agent programs again"
                  title="Look for agent programs again"
                  icon={<RefreshCw size={14} aria-hidden />}
                  onClick={() => void store.refreshHarnesses()}
                />
              </span>
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center gap-1">
          <Button variant="quiet" onClick={() => onPage("groups")}>
            Workspaces
          </Button>
          <Button variant="quiet" onClick={() => onPage("library")}>
            Library
          </Button>
          {offers.discord && (
            <Button variant="quiet" onClick={() => onPage("discord")}>
              Discord
            </Button>
          )}
          {offers.settings && (
            <Button variant="quiet" iconOnly aria-label="Settings" title="Settings" icon={<SettingsIcon size={15} aria-hidden />} onClick={() => onPage("settings")} />
          )}
        </div>
        <ThemeChoiceControl className="mt-6 border-t border-line pt-3" />
      </div>
    </main>
  );
}
