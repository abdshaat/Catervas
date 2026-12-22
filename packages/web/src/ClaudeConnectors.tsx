import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { Check, CircleAlert, ExternalLink, Info, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ServiceLogo } from "./Catalog";
import { CLAUDE_CONNECTORS_PAGE, claudeLogo, endsSoonWords, inOrder, listWords, planWords } from "./claudeConnectors";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, FIELD, Switch } from "./ui";

/** How old a list may be before the tab reads it again when it opens. */
const FRESH_MS = 60_000;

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

  const choose = () => {
    away.current = true;
    window.open(CLAUDE_CONNECTORS_PAGE, "_blank", "noopener");
    void store.chooseClaude(agent.id);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6 pb-12 md:px-6">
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

function Spinner() {
  return <LoaderCircle size={14} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />;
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
  const [starting, setStarting] = useState(false);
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
          <Waiting agent={agent} {...view.signingIn} />
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              variant="primary"
              disabled={starting}
              aria-busy={starting}
              icon={starting ? <Spinner /> : undefined}
              onClick={() => {
                setStarting(true);
                void store.signInClaude(agent.id).finally(() => setStarting(false));
              }}
            >
              Sign in to Claude
            </Button>
            <p className="min-w-0 flex-1 basis-64 text-[12px] text-pretty text-ink-3">
              Claude Code keeps the sign-in on this computer. Catervas does not read it. An API key or a pasted token has no connectors.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/** A sign-in that waits for the person: its page again, and for a browser on another computer the page that shows a code. */
function Waiting({ agent, page, codePage }: { agent: AgentView } & NonNullable<ClaudeConnectorsView["signingIn"]>) {
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const codeId = useId();
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <span className="flex items-center gap-2 text-ink-2">
          <Spinner />
          {page ? "Finish the sign-in on Claude's page. This page then changes by itself." : "Claude Code prepares the sign-in page…"}
        </span>
        {page && (
          <a href={page} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
            Open the page again <ExternalLink size={12} aria-hidden />
          </a>
        )}
        <Button dense variant="quiet" onClick={() => void store.cancelClaudeSignIn(agent.id)}>
          Cancel
        </Button>
      </div>
      {codePage && (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            setSent(true);
            void store.sendClaudeCode(agent.id, code.trim()).then((ok) => {
              if (!ok) setSent(false);
            });
          }}
        >
          <label htmlFor={codeId} className="block text-[12px] text-ink-2">
            Is this browser not on the computer that runs Catervas?{" "}
            <a href={codePage} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              Get a code from Claude
            </a>
            , then paste the code here.
          </label>
          <span className="flex max-w-md items-center gap-2">
            <input id={codeId} className={`${FIELD} min-w-0 flex-1`} autoComplete="off" spellCheck={false} value={code} disabled={sent} onChange={(event) => setCode(event.target.value)} />
            <Button type="submit" disabled={code.trim().length < 4 || sent} aria-busy={sent}>
              Continue
            </Button>
          </span>
        </form>
      )}
    </div>
  );
}

function SignedIn({ agent, view, account, onChoose }: { agent: AgentView; view: ClaudeConnectorsView; account: NonNullable<ClaudeConnectorsView["account"]>; onChoose: () => void }) {
  const ends = endsSoonWords(account.endsAt, Date.now());
  const rows = inOrder(view.connectors);
  const on = rows.filter((each) => each.on).length;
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
          <Waiting agent={agent} {...view.signingIn} />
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
          <Button variant="primary" onClick={onChoose}>
            Choose at claude.ai <ExternalLink size={13} aria-hidden />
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
                <ServiceLogo name={claudeLogo(row.name)} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] leading-5 font-medium" title={row.name}>
                    {row.name}
                  </span>
                  <span className={`block truncate text-[12px] leading-5 ${row.state === "problem" ? "text-fail-ink" : "text-ink-3"}`} title={row.host}>
                    {row.state === "sign-in" ? "Not connected at claude.ai yet" : row.state === "problem" ? "Claude could not reach this service" : row.on ? `On for ${agent.name}` : "Off"}
                  </span>
                </span>
                {row.state === "ready" || row.on ? (
                  <Switch label={`${row.name} for ${agent.name}`} on={row.on} onChange={(next) => void store.allowClaude(agent.id, [row.name], next)} />
                ) : row.state === "sign-in" ? (
                  <Button dense onClick={onChoose} aria-label={`Connect ${row.name} at claude.ai`}>
                    Connect
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="space-y-1.5 text-[12px] text-pretty text-ink-3">
        {view.usesPlan && view.hasKey && (
          <Note>
            While a connector is on, {agent.name} thinks with this Claude plan. The key in its Model center waits until every connector here is off.
          </Note>
        )}
        <Note>
          Catervas's levels of access do not cover these connectors. Claude Code asks you before it uses one, unless {agent.name}'s mode or approvals let it act alone.
        </Note>
      </div>
    </>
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
