import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { ChevronRight, ExternalLink, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, type RefObject } from "react";
import { AccountMark, JustAdded, Note, PopularConnectors, Problem, SomeLogos, Steps } from "./AccountConnectors";
import { ServiceLogo } from "./Catalog";
import { ClaudeSignInButton, ClaudeSignInWaiting, Spinner } from "./ClaudeSignIn";
import { wantAgentTab } from "./agentTabs";
import { CLAUDE_CONNECTORS_PAGE, CLAUDE_DIRECTORY_PAGE, connectPage, endsSoonWords, ownAccountWay, planWords, popularLeft, restEndWords, servicesOf, usedByWords, type Service } from "./claudeConnectorsLogic";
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
  const services = servicesOf(view.connectors);
  const on = view.connectors.filter((each) => each.on).length;
  // What was removed is still in the account, so there is nothing to connect.
  const popular = popularLeft([...services, ...view.removed.map((each) => ({ name: each.service }))]);
  const { catalog } = useCatervas();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const removedList = useRef<HTMLElement>(null);
  // The pressed button leaves the page with its row, so the keyboard goes to where the connector went.
  const remove = async (id: string) => {
    if (await store.removeClaude(agent.id, id, true)) requestAnimationFrame(() => removedList.current?.focus());
  };
  const putBack = async (id: string) => {
    if (await store.removeClaude(agent.id, id, false)) requestAnimationFrame(() => (removedList.current ?? heading.current)?.focus());
  };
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
      {view.nothingNew && !view.checking && (
        <p role="status" className="rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[13px] text-pretty">
          Nothing new came from claude.ai yet. Complete the sign-in there, with the Claude account shown above. Then come back to this page.
        </p>
      )}
      <JustAdded names={view.justAdded.map((each) => each.name)} agent={agent} onSwitchOff={() => void store.allowClaude(agent.id, view.justAdded.map((each) => each.id), false)} />

      <section aria-labelledby={headingId} className="space-y-3">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-64">
            <h2 ref={heading} id={headingId} tabIndex={-1} className="text-[15px] font-semibold outline-none">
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

        {services.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-mid px-4 py-8 text-center">
            <p className="text-[13px] font-medium">
              {view.checkedAt === null && view.checking ? "Reading the connectors…" : view.removed.length > 0 ? "You removed every connector from this list" : "No connectors in this Claude account yet"}
            </p>
            <p className="mt-1 text-[12px] text-pretty text-ink-3">What you connect at claude.ai from here is switched on for {agent.name}.</p>
          </div>
        ) : (
          <ul className="panel divide-y divide-line">
            {services.map((service) => (
              <ServiceRow key={service.name} agent={agent} service={service} way={ownAccountWay(service, catalog)} onChoose={onChoose} onRemove={(id) => void remove(id)} />
            ))}
          </ul>
        )}
        {view.removed.length > 0 && <Removed agent={agent} removed={view.removed} summary={removedList} onPutBack={(id) => void putBack(id)} />}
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
        {services.some((each) => each.name === "Gmail") && <Note>To show the address of a Gmail account, Catervas looks at one conversation with a sent email. It keeps only the address of the sender.</Note>}
        <Note>
          Catervas's levels of access do not cover these connectors. Claude Code asks you before it uses one, unless {agent.name}'s mode or approvals let it act alone.
        </Note>
      </div>
    </>
  );
}

/** What the person took off the list. Catervas cannot take it out of the Claude account, so this says where that is done. */
function Removed({ agent, removed, summary, onPutBack }: { agent: AgentView; removed: ClaudeConnectorsView["removed"]; summary: RefObject<HTMLElement | null>; onPutBack: (id: string) => void }) {
  return (
    <details className="group">
      <summary ref={summary} className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 text-[13px] text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} aria-hidden className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        {removed.length === 1 ? "1 removed connector" : `${removed.length} removed connectors`}
      </summary>
      <ul className="panel mt-2 divide-y divide-line">
        {removed.map((each) => {
          // Without an address, only claude.ai's own name tells two accounts of one connector apart.
          const name = each.address ? each.service : each.name;
          return (
            <li key={each.id} className="flex items-center gap-3.5 px-4 py-2">
              <ServiceLogo name={each.service} src={claudeLogo(each.service)} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] leading-5" title={name}>
                  {name}
                </span>
                {each.address && <span className="block text-[12px] leading-5 [overflow-wrap:anywhere] text-ink-3">{each.address}</span>}
              </span>
              <Button dense onClick={() => onPutBack(each.id)} aria-label={`Put ${accountWords(name, each.address)} back in the list of ${agent.name}`}>
                Put back
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[12px] text-pretty text-ink-3">
        {agent.name} cannot use {removed.length === 1 ? "this connector. It is" : "these connectors. They are"} still in your Claude account. To delete a connector there too, open{" "}
        <a href={CLAUDE_CONNECTORS_PAGE} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
          your connectors at claude.ai
        </a>
        .
      </p>
    </details>
  );
}

/** "Gmail, one@example.com," so that the buttons of two accounts of one connector sound different. */
function accountWords(name: string, which: string | null): string {
  return which ? `${name}, ${which},` : name;
}

/** The small bin at the end of a row. Nothing is lost by it, so it asks nothing: the connector can be put back below the list. */
function RemoveButton({ agent, account, name, which, onRemove }: { agent: AgentView; account: Service["accounts"][number]; name: string; which: string | null; onRemove: (id: string) => void }) {
  return (
    <Button variant="quiet" iconOnly dense title="Remove from this list" aria-label={`Remove ${accountWords(name, which)} from the list of ${agent.name}`} onClick={() => onRemove(account.id)}>
      <Trash2 size={13} aria-hidden />
    </Button>
  );
}

/**
 * One service of the account. With one account it is a single row. With several, each account shows inside it with the
 * workspace it belongs to, because claude.ai gives a second one only a name such as "Gmail 1f2e3d4c".
 */
function ServiceRow({ agent, service, way, onChoose, onRemove }: { agent: AgentView; service: Service; way: ReturnType<typeof ownAccountWay>; onChoose: (page: string) => void; onRemove: (id: string) => void }) {
  const { name, accounts } = service;
  const only = accounts.length === 1 ? accounts[0]! : null;
  const here = agent.group?.name ?? agent.name;
  const logo = claudeLogo(name);
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3.5">
        <ServiceLogo name={name} src={claudeLogo(name)} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-5 font-medium" title={name}>
            {name}
          </span>
          {only?.address && <span className="block text-[12px] leading-5 [overflow-wrap:anywhere] text-ink-2">{only.address}</span>}
          {only ? <State agent={agent} account={only} /> : <span className="block text-[12px] leading-5 text-ink-3">{accounts.length} accounts</span>}
        </span>
        {only && only.usedBy === null && only.state === "sign-in" && (
          <Button dense onClick={() => onChoose(connectPage(name))} aria-label={`Connect ${name} at claude.ai`}>
            Connect
          </Button>
        )}
        {way === "claude" && (
          <Button dense onClick={() => onChoose(CLAUDE_CONNECTORS_PAGE)} aria-label={`Connect another ${name} account at claude.ai`}>
            Connect another account <ExternalLink size={12} aria-hidden />
          </Button>
        )}
        {way === "catervas" && (
          <Button dense onClick={() => wantAgentTab("connectors")} aria-label={`Connect another ${name} account in Catervas`}>
            Connect in Catervas
          </Button>
        )}
        {only && <AccountSwitch agent={agent} account={only} label={`${name} for ${agent.name}`} />}
        {only && <RemoveButton agent={agent} account={only} name={name} which={only.address} onRemove={onRemove} />}
      </div>
      {!only && (
        // A well of its own, a small logo and the connector's name in each row: without them the accounts read as connectors.
        <ul aria-label={`${name} accounts`} className="mt-2.5 divide-y divide-line rounded-lg border border-line bg-sunken px-3 sm:ml-[50px]">
          {accounts.map((each) => {
            const owner = each.usedBy ? `Account of ${each.usedBy.workspace ?? each.usedBy.agent}` : null;
            // claude.ai names the first account as the connector itself, which says nothing in a row inside that connector.
            const first = each.name === name;
            const title = each.address ?? owner ?? (each.on ? `Account of ${here}` : first ? "First account" : each.name);
            const which = each.address ?? (owner ? `the account of ${each.usedBy!.workspace ?? each.usedBy!.agent}` : each.on ? `the account of ${here}` : first ? "the first account" : each.name);
            return (
              <li key={each.id} className="flex items-center gap-3 py-2">
                {logo && <img src={logo} alt="" width={16} height={16} className="mt-0.5 shrink-0 self-start" />}
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-5 [overflow-wrap:anywhere]">{title}</span>
                  {each.usedBy ? (
                    <span className="block text-[12px] leading-5 text-pretty text-ink-3">
                      {each.address ? `${name} account of ${each.usedBy.workspace ?? each.usedBy.agent}, not available here` : `${name} account · Not available here`}
                    </span>
                  ) : (
                    <State agent={agent} account={each} of={name} />
                  )}
                </span>
                <AccountSwitch agent={agent} account={each} label={`${name} for ${agent.name}, ${which}`} />
                <RemoveButton agent={agent} account={each} name={name} which={which} onRemove={onRemove} />
              </li>
            );
          })}
        </ul>
      )}
      {way !== null && (
        <p className="mt-1 pl-[50px] text-[12px] text-pretty text-ink-3">
          {way === "claude"
            ? `At claude.ai, open ${name} and press "Add another account". Sign in with the account for ${agent.name}. It is on here when you come back.`
            : way === "catervas"
              ? `Claude has only one connection to ${name}. Catervas can connect another one, for ${agent.name} alone.`
              : `Claude has only one connection to ${name}. For another one, sign ${agent.name} in to another Claude account.`}
        </p>
      )}
    </li>
  );
}

/** The state of an account in words. With `of`, the row of one account among several also names its connector. */
function State({ agent, account, of }: { agent: AgentView; account: Service["accounts"][number]; of?: string }) {
  const words = account.usedBy
    ? usedByWords(account.usedBy)
    : account.state === "sign-in"
      ? "Not connected at claude.ai yet"
      : account.state === "problem"
        ? "Claude could not reach this service"
        : account.on
          ? `On for ${agent.name}`
          : "Off";
  // Who has it is what the person needs here, so on a phone it takes a second line.
  const lines = account.usedBy ? "leading-4" : "leading-5 text-pretty";
  return <span className={`block text-[12px] ${lines} ${account.state === "problem" ? "text-fail-ink" : "text-ink-3"}`}>{of ? `${of} account · ${words}` : words}</span>;
}

/** None for an account of another workspace, or one that claude.ai has no authorization for. */
function AccountSwitch({ agent, account, label }: { agent: AgentView; account: Service["accounts"][number]; label: string }) {
  if (account.usedBy !== null || (account.state !== "ready" && !account.on)) return null;
  return <Switch label={label} on={account.on} onChange={(next) => void store.allowClaude(agent.id, [account.id], next)} />;
}
