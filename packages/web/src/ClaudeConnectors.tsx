import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { ExternalLink, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { AccountMark, JustAdded, Note, PopularConnectors, Problem, SomeLogos, Steps } from "./AccountConnectors";
import { ServiceLogo } from "./Catalog";
import { ClaudeSignInButton, ClaudeSignInWaiting, Spinner } from "./ClaudeSignIn";
import { wantAgentTab } from "./agentTabs";
import { CLAUDE_CONNECTORS_PAGE, CLAUDE_DIRECTORY_PAGE, connectPage, endsSoonWords, inOrder, ownAccountWay, planWords, popularLeft, restEndWords, usedByWords } from "./claudeConnectorsLogic";
import { claudeLogo } from "./claudeLogo";
import { POPULAR_CONNECTORS } from "./claudePopular";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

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

function ClaudeMark({ size }: { size?: number }) {
  return <AccountMark src="/logos/claude.svg" {...(size !== undefined && { size })} />;
}

/** Before the sign-in: what it gives, the three steps, and the one button. */
function SignedOut({ agent, view }: { agent: AgentView; view: ClaudeConnectorsView }) {
  const titleId = useId();
  const steps: [string, string][] = [
    ["Sign in to Claude", "On Anthropic's own page, with your Claude plan."],
    ["Choose at claude.ai", "Connect Gmail, Google Calendar, Microsoft 365 or any other service there."],
    [`Use them with ${agent.name}`, "Only what you switch on reaches this agent. No other workspace can use the same account."],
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
      <SomeLogos connectors={POPULAR_CONNECTORS} />
      <Steps steps={steps} />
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
  const { catalog } = useCatervas();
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
      <JustAdded names={view.justAdded.map((each) => each.name)} agent={agent} onSwitchOff={() => void store.allowClaude(agent.id, view.justAdded.map((each) => each.id), false)} />

      <section aria-labelledby={headingId} className="space-y-3">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-64">
            <h2 id={headingId} className="text-[15px] font-semibold">
              Connectors in this Claude account
            </h2>
            <p className="text-[12px] text-pretty text-ink-3">
              {agent.name} can use only what is on. No other workspace can then use the same account.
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
              <Row key={row.id} agent={agent} row={row} way={ownAccountWay(row, rows, catalog)} onChoose={onChoose} />
            ))}
          </ul>
        )}
      </section>

      <PopularConnectors
        agent={agent}
        maker="Claude"
        site="claude.ai"
        mark={<ClaudeMark size={36} />}
        connectors={popular}
        onChoose={(each) => onChoose(connectPage(each.name))}
        onAll={() => onChoose(CLAUDE_DIRECTORY_PAGE)}
      />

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

/** One connection of the account. One that another workspace has cannot be switched on, and says how to get another. */
function Row({ agent, row, way, onChoose }: { agent: AgentView; row: ClaudeConnectorsView["connectors"][number]; way: ReturnType<typeof ownAccountWay>; onChoose: (page: string) => void }) {
  const service = row.name.replace(/ \(\d+\)$/, "");
  const state = row.usedBy
    ? usedByWords(row.usedBy)
    : row.state === "sign-in"
      ? "Not connected at claude.ai yet"
      : row.state === "problem"
        ? "Claude could not reach this service"
        : row.on
          ? `On for ${agent.name}`
          : "Off";
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3.5">
        <ServiceLogo name={service} src={claudeLogo(service)} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-5 font-medium" title={row.name}>
            {row.name}
          </span>
          {/* Who has it is what the person needs here, so on a phone it takes a second line. */}
          <span className={`block text-[12px] ${row.usedBy ? "leading-4" : "truncate leading-5"} ${row.state === "problem" ? "text-fail-ink" : "text-ink-3"}`}>{state}</span>
        </span>
        {row.usedBy === null && row.state === "sign-in" && (
          <Button dense onClick={() => onChoose(connectPage(row.name))} aria-label={`Connect ${row.name} at claude.ai`}>
            Connect
          </Button>
        )}
        {way === "claude" && (
          <Button dense onClick={() => onChoose(CLAUDE_CONNECTORS_PAGE)} aria-label={`Connect another ${service} account at claude.ai`}>
            Connect another account <ExternalLink size={12} aria-hidden />
          </Button>
        )}
        {way === "catervas" && (
          <Button dense onClick={() => wantAgentTab("connectors")} aria-label={`Connect another ${service} account in Catervas`}>
            Connect in Catervas
          </Button>
        )}
        {row.usedBy === null && (row.state === "ready" || row.on) && (
          <Switch label={`${row.name} for ${agent.name}`} on={row.on} onChange={(next) => void store.allowClaude(agent.id, [row.id], next)} />
        )}
      </div>
      {way !== null && (
        <p className="mt-1 pl-[50px] text-[12px] text-pretty text-ink-3">
          {way === "claude"
            ? `At claude.ai, open ${service} and press "Add another account". Sign in with the account for ${agent.name}. It is on here when you come back.`
            : way === "catervas"
              ? `Claude has only one connection to ${service}. Catervas can connect another one, for ${agent.name} alone.`
              : `Claude has only one connection to ${service}. For another one, sign ${agent.name} in to another Claude account.`}
        </p>
      )}
    </li>
  );
}
