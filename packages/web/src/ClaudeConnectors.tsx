import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { Check, ChevronDown, CircleAlert, ExternalLink, Info, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ServiceLogo } from "./Catalog";
import { ClaudeSignInButton, ClaudeSignInWaiting, Spinner } from "./ClaudeSignIn";
import { CLAUDE_DIRECTORY_PAGE, connectPage, endsSoonWords, inOrder, listWords, planWords, popularLeft, restEndWords } from "./claudeConnectorsLogic";
import { claudeLogo } from "./claudeLogo";
import { POPULAR_CONNECTORS, type PopularConnector } from "./claudePopular";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

/** How old a list may be before the tab reads it again when it opens. */
const FRESH_MS = 60_000;
/** How many popular connectors show before "Show all". */
const FIRST_ROWS = 12;

/**
 * The tab Claude Connectors of an agent on Claude Code (owner, 22 December 2026): the connectors of the person's own
 * Claude account. The person signs in on Anthropic's page, chooses connectors at claude.ai, and switches each one on
 * for this agent here. What they connect at claude.ai from this tab is switched on by itself.
 */
export function ClaudeConnectors({ agent }: { agent: AgentView }) {
  const view = useCatervas().claudeConnectors[agent.id];
  /** The person went to claude.ai from here, so the list is read again when they come back. */
  const away = useRef(false);

  useEffect(() => {
    void store.loadClaudeConnectors(agent.id).then((now) => {
      if (now && !now.checking && !now.signingIn && (now.checkedAt === null || Date.now() - now.checkedAt > FRESH_MS)) void store.refreshClaude(agent.id);
    });
  }, [agent.id]);

  useEffect(() => {
    const back = () => {
      if (!away.current || document.visibilityState !== "visible") return;
      void store.refreshClaude(agent.id);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [agent.id]);

  const choose = (page: string) => {
    away.current = true;
    window.open(page, "_blank", "noopener");
    void store.chooseClaude(agent.id);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container mx-auto max-w-3xl space-y-6 px-4 pt-6 pb-12 md:px-6">
        {!view ? (
          <p role="status" className="flex items-center gap-2 text-[13px] text-ink-3">
            <Spinner /> Reading the Claude account…
          </p>
        ) : view.account === null ? (
          <SignedOut agent={agent} view={view} />
        ) : (
          <SignedIn agent={agent} view={view} account={view.account} onChoose={choose} />
        )}
      </div>
    </div>
  );
}

function ClaudeMark({ size = 40 }: { size?: number }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-lg border border-line bg-canvas" style={{ width: size, height: size }}>
      <img src="/logos/claude.svg" alt="" width={size * 0.56} height={size * 0.56} />
    </span>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-[13px] text-pretty text-fail-ink">
      <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

/** Before the sign-in: what it gives, the three steps, and the one button. */
function SignedOut({ agent, view }: { agent: AgentView; view: ClaudeConnectorsView }) {
  const titleId = useId();
  const steps: [string, string][] = [
    ["Sign in to Claude", "On Anthropic's own page, with your Claude plan."],
    ["Choose at claude.ai", "Connect Gmail, Google Calendar, Microsoft 365 or any other service there."],
    [`Use them with ${agent.name}`, "Only what you switch on reaches this agent. Other agents get nothing."],
  ];
  return (
    <section aria-labelledby={titleId} className="panel overflow-hidden">
      <header className="flex items-center gap-3.5 border-b border-line px-5 py-4">
        <ClaudeMark />
        <div className="min-w-0">
          <h2 id={titleId} className="text-[15px] font-semibold text-balance [overflow-wrap:anywhere]">
            Give {agent.name} the connectors of your Claude account
          </h2>
          <p className="text-[13px] text-pretty text-ink-2">The services that you connect at claude.ai, without a second setup in Catervas.</p>
        </div>
      </header>
      <ul aria-label="Some of the connectors" className="flex flex-wrap gap-2 border-b border-line px-5 py-4">
        {POPULAR_CONNECTORS.slice(0, FIRST_ROWS).map((each) => (
          <li key={each.id} title={each.name}>
            <span className="sr-only">{each.name}</span>
            <ServiceLogo name={each.name} src={claudeLogo(each.logo)} size={36} />
          </li>
        ))}
      </ul>
      <ol className="grid gap-x-6 gap-y-4 px-5 py-5 @2xl:grid-cols-3">
        {steps.map(([title, text], at) => (
          <li key={title} className="flex gap-3">
            <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-line-mid text-[12px] font-medium text-ink-2">
              {at + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] leading-6 font-medium [overflow-wrap:anywhere]">{title}</span>
              <span className="block text-[12px] text-pretty text-ink-3">{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="space-y-3 border-t border-line bg-sunken px-5 py-4">
        {view.problem && !view.signingIn && <Problem>{view.problem}</Problem>}
        {view.signingIn ? (
          <ClaudeSignInWaiting agentId={agent.id} {...view.signingIn} />
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <ClaudeSignInButton agentId={agent.id} />
            <p className="min-w-0 flex-1 basis-64 text-[12px] text-pretty text-ink-3">
              Claude Code keeps the sign-in on this computer. Catervas does not read it. An API key or a pasted token has no connectors.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function SignedIn({ agent, view, account, onChoose }: { agent: AgentView; view: ClaudeConnectorsView; account: NonNullable<ClaudeConnectorsView["account"]>; onChoose: (page: string) => void }) {
  const ends = endsSoonWords(account.endsAt, Date.now());
  const rows = inOrder(view.connectors);
  const on = rows.filter((each) => each.on).length;
  const popular = popularLeft(view.connectors);
  const headingId = useId();
  return (
    <>
      <section aria-label="Claude account" className="panel flex flex-wrap items-center gap-x-3.5 gap-y-3 px-4 py-3">
        <ClaudeMark size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium" title={account.email ?? undefined}>
            {account.email ?? "Your Claude account"}
          </p>
          <p className="text-[12px] text-ink-3">
            {planWords(account.plan)}
            {ends && <span className="text-wait-ink">{`  ·  ${ends}`}</span>}
          </p>
        </div>
        {ends && (
          <Button dense onClick={() => void store.signInClaude(agent.id)}>
            Sign in again
          </Button>
        )}
        <ConfirmButton
          dense
          confirmLabel="Sign out"
          question={on > 0 ? `${agent.name} loses ${on === 1 ? "1 connector" : `${on} connectors`}.` : undefined}
          aria-label={`Sign ${agent.name} out of Claude`}
          onConfirm={() => void store.signOutClaude(agent.id)}
        >
          Sign out
        </ConfirmButton>
      </section>

      {view.signingIn && (
        <div className="panel bg-sunken px-4 py-3">
          <ClaudeSignInWaiting agentId={agent.id} {...view.signingIn} />
        </div>
      )}
      {view.problem && <Problem>{view.problem}</Problem>}
      {view.justAdded.length > 0 && (
        <div role="status" className="pop-in flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[13px]">
          <Check size={15} aria-hidden className="shrink-0 text-run-ink" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {listWords(view.justAdded)} {view.justAdded.length === 1 ? "is" : "are"} on for {agent.name}.
          </span>
          <Button dense variant="quiet" onClick={() => void store.allowClaude(agent.id, view.justAdded, false)}>
            Switch off
          </Button>
        </div>
      )}

      <section aria-labelledby={headingId} className="space-y-3">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-64">
            <h2 id={headingId} className="text-[15px] font-semibold">
              Connectors in this Claude account
            </h2>
            <p className="text-[12px] text-pretty text-ink-3">
              {agent.name} can use only what is on. A change starts {agent.name} again, and its task carries on.
            </p>
          </div>
          <Button
            variant="quiet"
            iconOnly
            title="Read the list again"
            aria-label="Read the list again"
            disabled={view.checking}
            aria-busy={view.checking}
            onClick={() => void store.refreshClaude(agent.id)}
          >
            <RefreshCw size={15} aria-hidden className={view.checking ? "animate-spin motion-reduce:animate-none" : ""} />
          </Button>
          <Button variant="primary" icon={<Plus size={15} aria-hidden />} onClick={() => onChoose(CLAUDE_DIRECTORY_PAGE)}>
            Add from Claude <ExternalLink size={13} aria-hidden />
          </Button>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-mid px-4 py-8 text-center">
            <p className="text-[13px] font-medium">{view.checkedAt === null && view.checking ? "Reading the connectors…" : "No connectors in this Claude account yet"}</p>
            <p className="mt-1 text-[12px] text-pretty text-ink-3">What you connect at claude.ai from here is switched on for {agent.name}.</p>
          </div>
        ) : (
          <ul className="panel divide-y divide-line">
            {rows.map((row) => (
              <li key={row.name} className="flex items-center gap-3.5 px-4 py-3">
                <ServiceLogo name={row.name} src={claudeLogo(row.name)} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] leading-5 font-medium" title={row.name}>
                    {row.name}
                  </span>
                  <span className={`block truncate text-[12px] leading-5 ${row.state === "problem" ? "text-fail-ink" : "text-ink-3"}`}>
                    {row.state === "sign-in" ? "Not connected at claude.ai yet" : row.state === "problem" ? "Claude could not reach this service" : row.on ? `On for ${agent.name}` : "Off"}
                  </span>
                </span>
                {row.state === "sign-in" && (
                  <Button dense onClick={() => onChoose(connectPage(row.name))} aria-label={`Connect ${row.name} at claude.ai`}>
                    Connect
                  </Button>
                )}
                {(row.state === "ready" || row.on) && (
                  <Switch label={`${row.name} for ${agent.name}`} on={row.on} onChange={(next) => void store.allowClaude(agent.id, [row.name], next)} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Popular agent={agent} connectors={popular} onChoose={onChoose} />

      <div className="space-y-1.5 text-[12px] text-pretty text-ink-3">
        {on > 0 && view.limitedUntil !== null && (
          <Note>This Claude plan is at its limit until {restEndWords(view.limitedUntil)}. The connectors pause until then.</Note>
        )}
        {on > 0 && view.otherKey && (
          <Note>
            While a connector is on, {agent.name} thinks with this Claude plan before the other keys in its Model center. At the plan's limit, {agent.name} moves to the next key without these connectors.
          </Note>
        )}
        <Note>
          Catervas's levels of access do not cover these connectors. Claude Code asks you before it uses one, unless {agent.name}'s mode or approvals let it act alone.
        </Note>
      </div>
    </>
  );
}

/** The connectors that people use most with Claude and this account does not have, and the way to all the others. */
function Popular({ agent, connectors, onChoose }: { agent: AgentView; connectors: readonly PopularConnector[]; onChoose: (page: string) => void }) {
  const [all, setAll] = useState(false);
  const headingId = useId();
  const shown = all ? connectors : connectors.slice(0, FIRST_ROWS);
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div>
        <h2 id={headingId} className="text-[15px] font-semibold">
          Popular with Claude
        </h2>
        <p className="text-[12px] text-pretty text-ink-3">Press one to connect it at claude.ai. When you come back, it is on for {agent.name}.</p>
      </div>
      {shown.length > 0 && (
        <ul className="grid gap-2 @lg:grid-cols-2">
          {shown.map((each) => (
            <li key={each.id}>
              <button
                type="button"
                onClick={() => onChoose(connectPage(each.name))}
                aria-label={`Connect ${each.name} at claude.ai`}
                className="press group flex w-full items-center gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5 text-left hover:border-line-strong hover:bg-hover"
              >
                <ServiceLogo name={each.name} src={claudeLogo(each.logo)} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] leading-5 font-medium">{each.name}</span>
                  <span className="block truncate text-[12px] leading-5 text-ink-3" title={each.about}>
                    {each.about}
                  </span>
                </span>
                <Plus size={16} aria-hidden className="shrink-0 text-ink-3 group-hover:text-ink" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!all && connectors.length > FIRST_ROWS && (
        <Button variant="quiet" icon={<ChevronDown size={14} aria-hidden />} onClick={() => setAll(true)}>
          Show all {connectors.length}
        </Button>
      )}
      <button
        type="button"
        onClick={() => onChoose(CLAUDE_DIRECTORY_PAGE)}
        className="press flex w-full items-center gap-3 rounded-lg border border-dashed border-line-strong px-4 py-3.5 text-left hover:border-ink hover:bg-hover"
      >
        <ClaudeMark size={36} />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] leading-5 font-medium">Add more connectors from Claude</span>
          <span className="block text-[12px] leading-5 text-pretty text-ink-3">Open the whole directory at claude.ai, and connect any service there.</span>
        </span>
        <ExternalLink size={16} aria-hidden className="shrink-0 text-ink-2" />
      </button>
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2">
      <Info size={13} aria-hidden className="mt-[3px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
