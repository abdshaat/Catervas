import { GitHubMark } from "./WorkspaceGitHub";
import {
  Archive,
  Check,
  Copy,
  Info,
  KeyRound,
  ListChecks,
  Palette,
  RefreshCw,
  RotateCcw,
  Stethoscope,
  TriangleAlert,
  UserRound,
  MessagesSquare,
  Repeat,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { OwnAppsList } from "./OwnAppSetup";
import type { AgentView, BackupInfo, Finding, GroupView, HarnessAccount, HarnessView } from "@catervas/daemon";
import {
  findingSummary,
  forgetQuestion,
  gitHubAccountUsers,
  modelAccountUsers,
  restoreCommand,
  sizeWords,
  sortFindings,
  usedByWords,
  whenWords,
  type GlobalSection,
} from "./globalSettings";
import { Section } from "./Settings";
import { store, useCatervas, type State } from "./store";
import { choiceOf } from "./firstUse";
import { setThemeChoice, useThemeChoice, type ThemeChoice } from "./theme";
import { Button, buttonClass, ConfirmButton, FIELD, PageHeader, ROW, rowTone } from "./ui";
import { hoursText, limitsOf } from "./loops";
import { AccountChoice, HarnessLogo } from "./Welcome";

const SECTIONS: { id: GlobalSection; label: string; icon: React.ReactNode }[] = [
  { id: "appearance", label: "Appearance", icon: <Palette size={15} aria-hidden className="max-sm:hidden" /> },
  { id: "accounts", label: "Accounts", icon: <KeyRound size={15} aria-hidden className="max-sm:hidden" /> },
  { id: "loops", label: "Loops", icon: <Repeat size={15} aria-hidden className="max-sm:hidden" /> },
  { id: "backups", label: "Backups", icon: <Archive size={15} aria-hidden className="max-sm:hidden" /> },
  { id: "check", label: "Setup check", icon: <Stethoscope size={15} aria-hidden className="max-sm:hidden" /> },
];

/** What a page fetched for itself: still coming, arrived, or failed with a reason. */
type Loaded<T> = { phase: "loading" } | { phase: "ready"; value: T; at: number } | { phase: "failed"; error: string };

/**
 * Settings that belong to the whole of Catervas rather than to one agent: how it
 * looks, the accounts every agent can share, backups, and Catervas's own check of
 * this computer. Each agent's own settings stay in its "⋯" menu.
 */
export function GlobalSettings({
  section,
  agents,
  groups,
  harnesses,
  accounts,
  github,
  onBack,
  alwaysBack = false,
}: {
  section: GlobalSection;
  agents: AgentView[];
  groups: GroupView[];
  harnesses: HarnessView[];
  accounts: HarnessAccount[];
  github: State["github"];
  onBack: () => void;
  alwaysBack?: boolean;
}) {
  // Kept here, so that moving between sections does not run the check or list the backups again.
  const { offers } = useCatervas();
  const [check, setCheck] = useState<Loaded<Finding[]> | null>(null);
  const [backups, setBackups] = useState<Loaded<BackupInfo[]> | null>(null);

  const runCheck = async () => {
    setCheck({ phase: "loading" });
    const result = await store.setupCheck();
    setCheck("error" in result ? { phase: "failed", error: result.error } : { phase: "ready", value: result, at: Date.now() });
  };
  const listBackups = async () => {
    setBackups((now) => (now?.phase === "ready" ? now : { phase: "loading" }));
    const result = await store.backups();
    setBackups("error" in result ? { phase: "failed", error: result.error } : { phase: "ready", value: result, at: Date.now() });
  };

  // Each is fetched the first time its section is opened.
  useEffect(() => {
    if (section === "check" && check === null) void runCheck();
    if (section === "backups" && backups === null) void listBackups();
  }, [section]);

  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Settings"
        subtitle="Choices for the whole of Catervas on this computer. Each agent's own settings are in the “⋯” menu beside its name."
        onBack={onBack}
        alwaysBack={alwaysBack}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label="Sections of the settings"
          className="flex shrink-0 gap-1 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:w-44 md:flex-col md:overflow-visible md:pr-0 md:pl-6"
        >
          {SECTIONS.filter((each) => each.id !== "loops" || offers.loops).map((each) => (
            <button
              key={each.id}
              aria-current={section === each.id ? "true" : undefined}
              onClick={() => store.setGlobalSection(each.id)}
              className={`${ROW} !w-auto shrink-0 md:!w-full ${rowTone(section === each.id)}`}
            >
              {each.icon}
              {each.label}
            </button>
          ))}
          {/* Discord moved here from the sidebar with the new layout of 2026-11-22; it keeps its own page. */}
          {offers.discord && (
            <button onClick={() => store.showPage("discord")} className={`${ROW} !w-auto shrink-0 md:!w-full ${rowTone(false)}`}>
              <MessagesSquare size={15} aria-hidden className="max-sm:hidden" />
              Discord
            </button>
          )}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="max-w-3xl space-y-4 px-4 pt-4 pb-10 md:px-6 md:pt-0">
            {section === "appearance" && (
              <>
                <Appearance />
                <FirstSteps />
              </>
            )}
            {section === "accounts" && (
              <Accounts agents={agents} groups={groups} harnesses={harnesses} accounts={accounts} github={github} />
            )}
            {section === "loops" && offers.loops && <LoopLimits />}
            {section === "backups" && <Backups loaded={backups} onReload={() => void listBackups()} />}
            {section === "check" && <SetupCheck loaded={check} onRun={() => void runCheck()} />}
          </div>
        </div>
      </div>
    </main>
  );
}

/* ---------- Appearance ---------- */

/**
 * The three looks, each with a small drawing of the page in that look. The
 * drawings use the themes' own colours from the brand kit, written out here
 * because the page's colour roles only hold the theme that is showing.
 */
const LOOKS: { id: ThemeChoice; label: string; detail: string }[] = [
  { id: "light", label: "Light", detail: "Dark words on a white page with a light grey sidebar, as Catervas first opens." },
  { id: "dark", label: "Dark", detail: "Light words on a near-black page." },
  { id: "system", label: "Match my computer", detail: "Follows your computer's setting, day and night." },
];

const PAINT = {
  dark: { page: "#14161a", panel: "#1c1f24", line: "rgb(247 244 238 / 0.1)", ink: "#f7f4ee", quiet: "#9a9ea6", accent: "#f7f4ee" },
  light: { page: "#ffffff", panel: "#f7f7f5", line: "rgb(20 22 26 / 0.12)", ink: "#14161a", quiet: "#575b63", accent: "#14161a" },
};

function Miniature({ look }: { look: "dark" | "light" }) {
  const paint = PAINT[look];
  return (
    <svg viewBox="0 0 120 68" className="block h-full w-full" aria-hidden preserveAspectRatio="none">
      <rect width="120" height="68" fill={paint.page} />
      <rect width="34" height="68" fill={paint.panel} />
      <line x1="34.5" y1="0" x2="34.5" y2="68" stroke={paint.line} />
      <rect x="6" y="7" width="10" height="4" rx="1" fill={paint.ink} />
      {/* The small square of the logo, in Catervas yellow in both themes. */}
      <rect x="18" y="7" width="4" height="4" rx="1" fill="#ffc23d" />
      {[18, 26, 34, 42].map((y, index) => (
        <rect key={y} x="6" y={y} width={index === 1 ? 22 : 17} height="3" rx="1.5" fill={paint.quiet} opacity={index === 1 ? 0.9 : 0.55} />
      ))}
      <rect x="42" y="8" width="36" height="5" rx="1.5" fill={paint.ink} />
      <rect x="42" y="17" width="56" height="3" rx="1.5" fill={paint.quiet} opacity="0.6" />
      <rect x="94" y="7" width="20" height="7" rx="2" fill={paint.accent} />
      <rect x="42" y="27" width="72" height="34" rx="3" fill={paint.panel} stroke={paint.line} />
      {[35, 43, 51].map((y) => (
        <rect key={y} x="48" y={y} width={y === 43 ? 40 : 52} height="3" rx="1.5" fill={paint.quiet} opacity="0.55" />
      ))}
    </svg>
  );
}

/** The first-use answer: change it, or bring the checklist back after hiding it. */
function FirstSteps() {
  const { firstUse } = useCatervas();
  const [editing, setEditing] = useState<string | null>(null);
  if (!firstUse) return null;
  const chosen = firstUse.use ? choiceOf(firstUse.use) : null;
  return (
    <Section
      title="First steps"
      icon={<ListChecks size={15} aria-hidden />}
      hint="The checklist that takes you to your first finished piece of work, picked by the kind of your first project."
    >
      <p className="text-[13px]">
        {chosen ? (
          <>
            You chose <b className="font-medium">{chosen.title}</b>
            {firstUse.hidden ? ", and the checklist is hidden." : ". The checklist is on the workspace's Home."}
          </>
        ) : (
          "You have not chosen the kind of your first project, so there is no checklist."
        )}
      </p>
      {firstUse.words !== null && editing === null && (
        <div className="mt-3">
          <p className="text-[13px] font-medium">In your own words</p>
          <p className="mt-0.5 text-[13px] text-ink-2">&ldquo;{firstUse.words}&rdquo;</p>
          <p className="mt-0.5 text-[12px] text-ink-3">Kept on this computer only, and never sent anywhere.</p>
          <div className="mt-1.5 flex gap-2">
            <Button dense onClick={() => setEditing(firstUse.words ?? "")}>
              Change
            </Button>
            <Button dense variant="quiet" onClick={() => void store.changeFirstUse({ words: null })}>
              Remove
            </Button>
          </div>
        </div>
      )}
      {editing !== null && (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            void store.changeFirstUse({ words: editing }).then(() => setEditing(null));
          }}
        >
          <label className="block text-[13px] font-medium">
            In your own words
            <input
              className="field mt-1 block w-full max-w-lg"
              value={editing}
              maxLength={300}
              autoFocus
              onChange={(event) => setEditing(event.target.value)}
            />
          </label>
          <div className="mt-1.5 flex gap-2">
            <Button dense type="submit" variant="primary">
              Save
            </Button>
            <Button dense variant="quiet" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {chosen && firstUse.hidden && (
          <Button onClick={() => void store.changeFirstUse({ hidden: false })}>Show the checklist again</Button>
        )}
        <Button onClick={() => store.askFirstUse(true)}>{chosen ? "Change the kind" : "Choose the kind"}</Button>
      </div>
    </Section>
  );
}

/**
 * The limits every loop has unless it has its own: after how many rounds, or how long of work, a loop stops and
 * asks the person whether to go on (owner's decision, 23 November 2026: 20 rounds or 2 hours by default).
 */
function LoopLimits() {
  const [saved, setSaved] = useState<{ rounds: number; minutes: number } | null>(null);
  const [rounds, setRounds] = useState("");
  const [hours, setHours] = useState("");
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const show = (value: { rounds: number; minutes: number }) => {
    setSaved(value);
    setRounds(String(value.rounds));
    setHours(hoursText(value.minutes));
  };
  useEffect(() => {
    store.loopSettings().then(show, (error: Error) => setSaid({ ok: false, words: `The loop settings could not be read: ${error.message}` }));
  }, []);
  const save = async () => {
    const limits = limitsOf(rounds, hours);
    if ("problem" in limits) return setSaid({ ok: false, words: limits.problem });
    try {
      show(await store.setLoopSettings(limits));
      setSaid({ ok: true, words: "Saved. Every loop without limits of its own follows these from its next start." });
    } catch (error) {
      setSaid({ ok: false, words: (error as Error).message });
    }
  };
  return (
    <Section
      title="When a loop stops to ask you"
      icon={<Repeat size={15} aria-hidden />}
      hint="A loop asks whether to go on after this many rounds or hours of work, whichever comes first."
    >
      {saved === null && !said && <p className="text-[13px] text-ink-3">Reading the settings.</p>}
      {saved !== null && (
        <div className="space-y-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5">
              After
              <input className={`${FIELD} w-20`} inputMode="numeric" aria-label="Rounds" value={rounds} onChange={(event) => setRounds(event.target.value)} />
              rounds
            </label>
            <label className="flex items-center gap-1.5">
              or
              <input className={`${FIELD} w-20`} inputMode="decimal" aria-label="Hours of work" value={hours} onChange={(event) => setHours(event.target.value)} />
              hours of work
            </label>
          </div>
          <p className="text-[12px] text-ink-3">Each loop can have limits of its own instead, set on the loop in an agent's Loops tab.</p>
          <Button onClick={() => void save()}>Save</Button>
        </div>
      )}
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`mt-2 text-[12px] ${said.ok ? "text-ink-2" : "text-fail-ink"}`}>
          {said.words}
        </p>
      )}
    </Section>
  );
}

function Appearance() {
  const choice = useThemeChoice();
  return (
    <Section
      title="Theme"
      icon={<Palette size={15} aria-hidden />}
      hint="Remembered in this browser. The sidebar's foot has the same choice."
    >
      <fieldset>
        <legend className="sr-only">Theme</legend>
        <div className="grid max-w-2xl gap-3 sm:grid-cols-3">
          {LOOKS.map((look) => {
            const chosen = choice === look.id;
            return (
              <label
                key={look.id}
                className={`group/look flex cursor-pointer overflow-hidden max-sm:items-center sm:flex-col rounded-lg border transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${
                  chosen ? "border-line-strong bg-active" : "border-line bg-panel hover:border-line-mid"
                }`}
              >
                <span className="relative block aspect-[120/68] border-line max-sm:w-28 max-sm:shrink-0 max-sm:border-r sm:border-b">
                  {look.id === "system" ? (
                    <>
                      <span className="absolute inset-0">
                        <Miniature look="dark" />
                      </span>
                      {/* The light half is laid over the dark one on a diagonal, as day over night. */}
                      <span className="absolute inset-0 [clip-path:polygon(62%_0,100%_0,100%_100%,38%_100%)]">
                        <Miniature look="light" />
                      </span>
                    </>
                  ) : (
                    <Miniature look={look.id} />
                  )}
                </span>
                <span className="flex items-start gap-2.5 px-3 py-2.5">
                  <input
                    type="radio"
                    name="global-theme"
                    className="mt-[3px]"
                    checked={chosen}
                    onChange={() => setThemeChoice(look.id)}
                  />
                  <span className="min-w-0">
                    <span className={`block text-[13px] ${chosen ? "font-medium text-ink" : "text-ink"}`}>{look.label}</span>
                    <span className="block text-[12px] text-ink-3">{look.detail}</span>
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </Section>
  );
}

/* ---------- Accounts ---------- */

function Accounts({
  agents,
  groups,
  harnesses,
  accounts,
  github,
}: {
  agents: AgentView[];
  groups: GroupView[];
  harnesses: HarnessView[];
  accounts: HarnessAccount[];
  github: State["github"];
}) {
  const { offers } = useCatervas();
  // An account can outlive its harness; it is then named plainly rather than by its id.
  const harnessOf = (id: string) =>
    harnesses.find((harness) => harness.id === id) ?? {
      id,
      name: `${id.charAt(0).toUpperCase()}${id.slice(1).replace(/-/g, " ")} (not installed)`,
    };
  return (
    <>
      <Section
        title="Model accounts"
        icon={<KeyRound size={15} aria-hidden />}
        hint="Keys and sign-ins saved for an agent program, which any agent on that program can use."
        info="A model account is how an agent program such as Claude Code or Codex is signed in to its maker's service. When you save a key in an agent's Settings, under Agent program, Catervas keeps it encrypted on this computer and lists it here, so the other agents on that program can use it with one click. Forgetting one here takes it away from every agent that uses it."
      >
        {accounts.length === 0 ? (
          <p className="max-w-prose text-[13px] text-ink-2">
            No model accounts are saved yet. Saving a key in an agent&rsquo;s Settings, under Agent program, keeps it here for
            every agent on that harness.
          </p>
        ) : (
          <ul className="divide-y divide-line" aria-label="Saved model accounts">
            {accounts.map((account) => {
              const users = { agents: modelAccountUsers(account.id, agents) };
              const harness = harnessOf(account.harnessId);
              return (
                <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                  <HarnessLogo harness={harness} size={28} />
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-[13px] font-medium">{account.label}</span>
                    <span className="block text-[12px] text-ink-3">
                      {harness.name}. {usedByWords(users)}
                    </span>
                  </span>
                  <ConfirmButton
                    aria-label={`Forget ${account.label}`}
                    confirmLabel="Forget it everywhere"
                    question={forgetQuestion(users, "model")}
                    onConfirm={() => void store.forgetHarnessAccount(account.id)}
                  >
                    Forget…
                  </ConfirmButton>
                </li>
              );
            })}
          </ul>
        )}
        {harnesses.some((harness) => accounts.some((account) => account.harnessId === harness.id)) && (
          <div className="mt-4 border-t border-line pt-4">
            <AccountChoice harnesses={harnesses} accounts={accounts} />
          </div>
        )}
      </Section>

      <Section
        title="GitHub accounts"
        icon={<GitHubMark size={15} />}
        hint="The accounts agents and workspaces can act as on GitHub."
        info="Connecting an account here only makes it known to Catervas. To have an agent or a workspace act as it, choose it in that agent's Settings, under Access, or on the workspace's Shared access tab. Forgetting an account here stops everything that acts as it."
      >
        {github.accounts.length > 0 && (
          <ul className="mb-3 divide-y divide-line" aria-label="Connected GitHub accounts">
            {github.accounts.map((account) => {
              const users = gitHubAccountUsers(account.id, agents, groups);
              return (
                <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                  <span
                    aria-hidden
                    className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-line-mid bg-raised text-ink-2"
                  >
                    <UserRound size={14} />
                  </span>
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-[13px] font-medium">{account.login}</span>
                    <span className="block text-[12px] text-ink-3 [overflow-wrap:anywhere]">
                      {account.email ? `${account.email}. ` : ""}
                      {usedByWords(users)}
                    </span>
                  </span>
                  <ConfirmButton
                    aria-label={`Forget ${account.login}`}
                    confirmLabel="Forget it everywhere"
                    question={forgetQuestion(users, "github")}
                    onConfirm={() => void store.forgetGitHubAccount(account.id)}
                  >
                    Forget…
                  </ConfirmButton>
                </li>
              );
            })}
          </ul>
        )}
        {github.available ? (
          <ConnectGitHub first={github.accounts.length === 0} />
        ) : (
          <p className="max-w-prose text-[13px] text-ink-2">
            GitHub sign-in is not set up for this installation yet, so no account can be connected.
          </p>
        )}
      </Section>

      {offers.ownApps && (
        <Section
          title="Your own apps"
          icon={<KeyRound size={15} aria-hidden />}
          hint="Catervas signs you in to Microsoft, Google, Slack and GitHub through catervas.com. Here you can use an app of your own instead."
          info="Catervas on your own computer carries no app of its own with these services. It signs you in through catervas.com, which holds Catervas's apps, finishes the sign-in, hands it back to this computer and keeps nothing. If you prefer, register a free app of your own with a service here, by numbered steps; Catervas keeps its ID on this computer only and uses it instead."
        >
          <OwnAppsList />
        </Section>
      )}
    </>
  );
}

/** Connecting one more GitHub account, with the code GitHub asks for. */
function ConnectGitHub({ first }: { first: boolean }) {
  const [attempt, setAttempt] = useState<{ id: string; userCode: string; verificationUri: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // While a sign-in is in progress, keep asking whether it has been confirmed.
  useEffect(() => {
    if (!attempt) return;
    const timer = setInterval(async () => {
      const now = await store.checkGitHubSignIn(attempt.id);
      if (!now || now.status === "waiting") return;
      clearInterval(timer);
      setAttempt(null);
      if (now.status === "done" && now.account) setDone(now.account.login);
    }, 2000);
    return () => clearInterval(timer);
  }, [attempt]);

  if (attempt) {
    return (
      <div className="max-w-md rounded-md bg-sunken px-3.5 py-3">
        <p className="text-[13px]">Enter this code on GitHub to connect:</p>
        <p className="mt-1.5 font-mono text-[22px] font-medium tracking-[0.12em]">{attempt.userCode}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <a href={attempt.verificationUri} target="_blank" rel="noreferrer" className={buttonClass({ variant: "primary" })}>
            Open GitHub
          </a>
          <span className="flex items-center gap-2 text-[13px] text-ink-3" aria-live="polite">
            <span className="pulse inline-block size-2 rounded-full bg-wait" />
            Waiting for you to confirm…
          </span>
          <Button variant="quiet" onClick={() => setAttempt(null)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant={first ? "plain" : "quiet"}
        onClick={async () => {
          setDone(null);
          const started = await store.beginGitHubSignIn();
          if (started) setAttempt(started);
        }}
      >
        {first ? "Connect a GitHub account" : "Connect another account"}
      </Button>
      {done && (
        <span role="status" className="text-[13px] text-ink-2">
          Connected {done}. Choose it in an agent&rsquo;s or a workspace&rsquo;s settings to use it.
        </span>
      )}
    </div>
  );
}

/* ---------- Backups ---------- */

function Backups({ loaded, onReload }: { loaded: Loaded<BackupInfo[]> | null; onReload: () => void }) {
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<BackupInfo | null>(null);
  const list = loaded?.phase === "ready" ? loaded.value : [];
  return (
    <>
      <Section
        title="Backups"
        icon={<Archive size={15} aria-hidden />}
        hint="A copy of your agents, conversations, keys and settings, kept on this computer."
        info="A backup holds the record of your agents and their conversations, the saved keys and sign-ins together with what unlocks them, the connectors and skills, and each agent's own settings. Project folders are not copied: they can be large, and the code in them belongs in its repository. Because a backup can unlock your keys, it is kept inside Catervas's own folder and is as private as that folder."
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            disabled={making}
            onClick={async () => {
              setMaking(true);
              setMade(null);
              const backup = await store.makeBackup();
              setMaking(false);
              if (backup) {
                setMade(backup);
                onReload();
              }
            }}
          >
            {making ? "Making a backup…" : "Make a backup now"}
          </Button>
          <span role="status" className="text-[13px] text-ink-2">
            {made && !making ? `Backup made, ${sizeWords(made.bytes)}. It is safe to keep working.` : ""}
          </span>
        </div>

        <div className="mt-5">
          {(loaded === null || loaded.phase === "loading") && <SkeletonRows label="Listing the backups…" />}
          {loaded?.phase === "failed" && (
            <div className="flex flex-wrap items-center gap-3">
              <p role="alert" className="text-[13px] text-fail-ink">
                The backups could not be listed. {loaded.error}
              </p>
              <Button variant="quiet" onClick={onReload}>
                Try again
              </Button>
            </div>
          )}
          {loaded?.phase === "ready" && list.length === 0 && (
            <p className="max-w-prose text-[13px] text-ink-2">
              No backups yet. Make one before a big change, such as updating Catervas or deleting agents.
            </p>
          )}
          {list.length > 0 && (
            <>
              <h4 className="text-[12px] font-medium text-ink-3">
                {list.length === 1 ? "1 backup" : `${list.length} backups`}, newest first
              </h4>
              <ul className="mt-1 divide-y divide-line" aria-label="Backups on this computer">
                {list.map((backup) => (
                  <li key={backup.name} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="tabular block text-[13px] font-medium">{whenWords(backup.createdAt)}</span>
                      <span className="block truncate text-[12px] text-ink-3">
                        <span className="tabular">{sizeWords(backup.bytes)}</span>
                        <span aria-hidden> · </span>
                        <span className="font-mono">{backup.name}</span>
                      </span>
                    </span>
                    <CopyButton text={restoreCommand(backup.name)} label={`Copy the command that puts back ${whenWords(backup.createdAt)}'s backup`} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Section>

      <Section
        title="Putting a backup back"
        icon={<RotateCcw size={15} aria-hidden />}
        hint="This replaces what Catervas holds now with the backup's copy, so it is done with Catervas stopped."
      >
        <ol className="max-w-prose list-decimal space-y-1.5 pl-5 text-[13px] marker:text-ink-3">
          <li>Stop every agent, then stop Catervas with <Kbd>catervas stop</Kbd> in a terminal.</li>
          <li>
            Copy the command beside the backup you want, with the <Copy size={12} aria-label="copy" className="inline align-[-1px]" /> button,
            and run it in the same terminal.
          </li>
          <li>Start Catervas again with <Kbd>catervas start</Kbd>.</li>
        </ol>
        <p className="mt-2 max-w-prose text-[12px] text-ink-3">
          Project folders are not touched. Anything done since the backup was made, such as new agents or new
          conversations, is replaced by the backup&rsquo;s copy.
        </p>
      </Section>
    </>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-[5px] border border-line-mid bg-sunken px-1.5 py-px font-mono text-[12px]">{children}</kbd>;
}

/** A small button that copies a command, and says so for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      variant="quiet"
      dense
      icon={copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : `Copy “${text}”`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        } catch {
          // Without the clipboard (an address that is not secure), the title still shows the command.
          window.prompt("Copy this command:", text);
        }
      }}
    >
      <span className="max-sm:sr-only">{copied ? "Copied" : "Copy command"}</span>
    </Button>
  );
}

/* ---------- Setup check ---------- */

function SetupCheck({ loaded, onRun }: { loaded: Loaded<Finding[]> | null; onRun: () => void }) {
  const running = loaded === null || loaded.phase === "loading";
  const sorted = loaded?.phase === "ready" ? sortFindings(loaded.value) : [];
  const needs = sorted.filter((finding) => finding.level !== "ok");
  const fine = sorted.filter((finding) => finding.level === "ok");
  // Kept here, because the list is drawn again after "Check again" and would otherwise close.
  const [fineOpen, setFineOpen] = useState(false);
  return (
    <Section
      title="Setup check"
      icon={<Stethoscope size={15} aria-hidden />}
      hint="Catervas looks over this computer and says what works and what needs attention."
      info="The check looks for the programs Catervas relies on (Node.js, git and npm), the agent programs installed on this computer, GitHub sign-in, Discord, and each agent's problems and missing sign-ins. It changes nothing. It is the same check as the catervas doctor command."
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="plain" icon={<RefreshCw size={14} aria-hidden className={running ? "animate-spin motion-reduce:animate-none" : ""} />} disabled={running} onClick={onRun}>
          {running ? "Checking…" : "Check again"}
        </Button>
        {loaded?.phase === "ready" && (
          <span className="tabular text-[12px] text-ink-3">Checked {lowerFirst(whenWords(loaded.at))}</span>
        )}
      </div>

      <div className="mt-4" aria-live="polite" aria-busy={running}>
        {running && <SkeletonRows label="Checking this computer. It takes a few seconds." />}
        {loaded?.phase === "failed" && (
          <p role="alert" className="text-[13px] text-fail-ink">
            The check could not run. {loaded.error}
          </p>
        )}
        {loaded?.phase === "ready" && (
          <>
            <p className="text-[13px] font-medium">{findingSummary(loaded.value)}</p>
            {needs.length > 0 && (
              <ul className="mt-2 divide-y divide-line" aria-label="What needs attention or is worth knowing">
                {needs.map((finding, index) => (
                  <FindingRow key={index} finding={finding} />
                ))}
              </ul>
            )}
            {fine.length > 0 && (
              <details
                className="group/fine mt-3"
                open={fineOpen}
                onToggle={(event) => setFineOpen(event.currentTarget.open)}
              >
                <summary className="flex h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-2 -ml-2 text-[13px] text-ink-2 select-none hover:bg-hover hover:text-ink [&::-webkit-details-marker]:hidden">
                  <Check size={14} aria-hidden className="text-ink-3" />
                  <span className="group-open/fine:hidden">Show the {fine.length === 1 ? "1 thing" : `${fine.length} things`} that are fine</span>
                  <span className="hidden group-open/fine:inline">Hide what is fine</span>
                </summary>
                <ul className="mt-1 divide-y divide-line">
                  {fine.map((finding, index) => (
                    <FindingRow key={index} finding={finding} />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

/** "Today at 14:02" becomes "today at 14:02", leaving the time's own letters alone. */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function FindingRow({ finding }: { finding: Finding }) {
  const mark =
    finding.level === "problem" ? (
      <TriangleAlert size={14} className="text-fail-ink" aria-label="Needs attention" />
    ) : finding.level === "note" ? (
      <Info size={14} className="text-ink-3" aria-label="Worth knowing" />
    ) : (
      <Check size={14} className="text-ink-3" aria-label="Fine" />
    );
  return (
    <li className="flex items-start gap-2.5 py-2 text-[13px]">
      <span className="mt-[3px] flex shrink-0">{mark}</span>
      <span className={`min-w-0 [overflow-wrap:anywhere] ${finding.level === "ok" ? "text-ink-2" : "text-ink"}`}>{finding.text}</span>
    </li>
  );
}

/** Grey bars where a list will be, while it is fetched. */
function SkeletonRows({ label }: { label: string }) {
  return (
    <div role="status">
      <p className="text-[12px] text-ink-3">{label}</p>
      <ul aria-hidden className="mt-2 divide-y divide-line">
        {[72, 56, 64].map((width) => (
          <li key={width} className="flex items-center gap-2.5 py-2.5">
            <span className="pulse size-3.5 rounded-[4px] bg-active" />
            <span className="pulse h-3 rounded bg-active" style={{ width: `${width}%` }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
