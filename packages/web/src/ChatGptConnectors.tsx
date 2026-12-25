import { PLAN_WARNINGS, type ChatGptConnectorsView, type ChatGptItem } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { ChevronRight, ExternalLink, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { JustAdded, Note, PopularConnectors, Problem, SomeLogos } from "./AccountConnectors";
import { ServiceLogo } from "./Catalog";
import { accountWords, byName, CHATGPT_DIRECTORY_PAGE, chatgptPage, chatgptPopularLeft, itemWords } from "./chatgptConnectorsLogic";
import { CHATGPT_POPULAR } from "./chatgptPopular";
import { restEndWords, usedByWords } from "./claudeConnectorsLogic";
import { claudeLogo } from "./claudeLogo";
import { Spinner } from "./ClaudeSignIn";
import { KindMark } from "./ModelCenter";
import { PlanSignIn } from "./PlanSignIn";
import { PlanWarning } from "./PlanWarning";
import { SIGN_IN_STOPPED } from "./quickStartLogic";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

/** How old the list may be before the tab reads it again when it opens. */
const FRESH_MS = 60_000;

/**
 * The tab ChatGPT Connectors of an agent on Codex (owner, 22 December 2026): the person's ChatGPT account, and one list
 * of what they added there, with one switch each. They add connectors and plugins at chatgpt.com, and what they add
 * from this tab is on for this agent when they come back.
 */
export function ChatGptConnectors({ agent }: { agent: AgentView }) {
  const view = useCatervas().chatgptConnectors[agent.id];
  /** The person went to chatgpt.com from here, so the account is read again when they come back. */
  const away = useRef(false);
  const source = view?.account?.sourceId ?? null;

  useEffect(() => {
    void store.loadChatGptConnectors(agent.id);
    void store.loadModelCenter(agent.id);
  }, [agent.id]);

  // When the tab opens, and again once the agent has another ChatGPT account.
  useEffect(() => {
    if (source === null) return;
    const now = store.snapshot().chatgptConnectors[agent.id];
    if (now && !now.checking && (now.checkedAt === null || Date.now() - now.checkedAt > FRESH_MS)) void store.refreshChatGpt(agent.id);
  }, [agent.id, source]);

  useEffect(() => {
    const back = () => {
      if (!away.current || document.visibilityState !== "visible") return;
      void store.refreshChatGpt(agent.id);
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
    void store.chooseChatGpt(agent.id);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container mx-auto max-w-3xl space-y-6 px-4 pt-6 pb-12 md:px-6">
        {!view ? (
          <Waiting />
        ) : view.account === null ? (
          <SignedOut agent={agent} />
        ) : (
          <SignedIn agent={agent} view={view} account={view.account} onChoose={choose} />
        )}
      </div>
    </div>
  );
}

/** Before the sign-in: what it gives, and the one button. */
function SignedOut({ agent }: { agent: AgentView }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="panel overflow-hidden">
      <div className="flex flex-col items-center px-6 pt-10 pb-8 text-center">
        <KindMark kind="chatgpt" size={56} />
        <h2 id={titleId} className="mt-5 text-[20px] leading-7 font-semibold text-balance [overflow-wrap:anywhere]">
          Connect {agent.name} to your ChatGPT account
        </h2>
        <p className="mt-1.5 max-w-md text-[13px] text-pretty text-ink-2">
          {agent.name} can then use the connectors and skills that you add in ChatGPT. Only what you switch on here reaches {agent.name}.
        </p>
        <div className="mt-6 w-full max-w-md">
          <SignIn agent={agent} />
        </div>
      </div>
      <SomeLogos connectors={CHATGPT_POPULAR} last />
    </section>
  );
}

/** The sign-in to a ChatGPT plan, the same as in the agent's chat. */
function SignIn({ agent }: { agent: AgentView }) {
  const signingIn = useCatervas().modelCenters[agent.id]?.signingIn ?? null;
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef(0);

  async function signIn(way: "browser" | "code" = "browser") {
    const mine = ++attempt.current;
    setProblem(null);
    setStarting(true);
    const refused = await store.signInChatGpt(agent.id, way);
    // A sign-in that was stopped answers late, and the one that took its place goes on.
    if (mine !== attempt.current) return;
    if (refused && refused !== SIGN_IN_STOPPED) setProblem(refused);
    setStarting(false);
  }
  async function stop() {
    attempt.current++;
    await store.stopPlanSignIn(agent.id);
    setStarting(false);
  }

  if (signingIn) {
    return (
      <div className="rounded-lg border border-line bg-sunken px-4 py-3 text-left">
        <PlanSignIn
          agentId={agent.id}
          name="ChatGPT"
          signingIn={signingIn}
          {...(signingIn.kind === "chatgpt" && { onUseCode: () => void stop().then(() => signIn("code")) })}
        />
        {signingIn.kind && (
          <Button variant="quiet" dense className="mt-2 -ml-2" onClick={() => void stop()}>
            Cancel
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3">
      {problem && <Problem>{problem}</Problem>}
      <PlanWarning warning={PLAN_WARNINGS.chatgptSignIn} className="max-w-md" />
      <Button variant="primary" disabled={starting} aria-busy={starting} icon={starting ? <Spinner /> : undefined} onClick={() => void signIn()}>
        Sign in with ChatGPT
      </Button>
      <p className="text-[12px] text-pretty text-ink-3">You approve on OpenAI's page. {agent.name} then thinks with your ChatGPT plan.</p>
    </div>
  );
}

function SignedIn({ agent, view, account, onChoose }: { agent: AgentView; view: ChatGptConnectorsView; account: NonNullable<ChatGptConnectorsView["account"]>; onChoose: (page: string) => void }) {
  const headingId = useId();
  const items = byName(view.items);
  const added = items.filter((each) => !each.builtIn);
  const builtIn = items.filter((each) => each.builtIn);
  const on = items.some((each) => each.on);
  return (
    <>
      <header className="flex flex-wrap items-center justify-end gap-x-3.5 gap-y-2">
        <KindMark kind="chatgpt" size={44} />
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-[17px] leading-6 font-semibold">ChatGPT</h2>
          <p className="truncate text-[13px] text-ink-3" title={accountWords(account.name)}>
            {accountWords(account.name)}
          </p>
        </div>
        <Button
          variant="quiet"
          iconOnly
          title="Look again"
          aria-label="Look again what this account has"
          disabled={view.checking}
          aria-busy={view.checking}
          onClick={() => void store.refreshChatGpt(agent.id)}
        >
          <RefreshCw size={15} aria-hidden className={view.checking ? "animate-spin motion-reduce:animate-none" : ""} />
        </Button>
        <ConfirmButton
          dense
          confirmLabel="Sign out"
          question={`${agent.name} loses this ChatGPT plan.`}
          aria-label={`Sign ${agent.name} out of ChatGPT`}
          onConfirm={() => void store.removeModelSource(agent.id, account.sourceId)}
        >
          Sign out
        </ConfirmButton>
      </header>

      {view.problem && <Problem>{view.problem}</Problem>}
      <JustAdded names={view.justAdded.map((each) => each.name)} agent={agent} onSwitchOff={() => void store.allowChatGpt(agent.id, view.justAdded.map((each) => each.id), false)} />

      <section aria-labelledby={headingId} className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 id={headingId} className="min-w-0 flex-1 text-[15px] font-semibold">
            Your connectors and skills
          </h3>
          <Button variant={added.length > 0 ? "plain" : "primary"} icon={<Plus size={15} aria-hidden />} onClick={() => onChoose(CHATGPT_DIRECTORY_PAGE)}>
            Add from ChatGPT <ExternalLink size={13} aria-hidden />
          </Button>
        </div>
        {view.checkedAt === null && view.problem === null ? (
          <Waiting />
        ) : added.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line-mid px-4 py-7 text-center">
            <p className="text-[13px] font-medium">You added nothing in ChatGPT yet</p>
            <p className="mt-1 text-[12px] text-pretty text-ink-3">Press a service below to connect it. When you come back, it is on for {agent.name}.</p>
          </div>
        ) : (
          <Rows agent={agent} items={added} onChoose={onChoose} />
        )}
      </section>

      <PopularConnectors
        agent={agent}
        maker="ChatGPT"
        site="chatgpt.com"
        mark={<KindMark kind="chatgpt" size={36} />}
        connectors={chatgptPopularLeft(view.items)}
        onChoose={(each) => onChoose(chatgptPage(each))}
        onAll={() => onChoose(CHATGPT_DIRECTORY_PAGE)}
      />

      {builtIn.length > 0 && (
        <details className="group" open={builtIn.some((each) => each.on)}>
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 text-[13px] font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} aria-hidden className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            Comes with ChatGPT
            <span className="font-normal text-ink-3">{builtIn.length}</span>
          </summary>
          <div className="mt-2">
            <Rows agent={agent} items={builtIn} onChoose={onChoose} />
          </div>
        </details>
      )}

      <div className="space-y-1.5 text-[12px] text-pretty text-ink-3">
        {on && view.limitedUntil !== null && <Note>This ChatGPT plan is at its limit until {restEndWords(view.limitedUntil)}. What is on here pauses until then.</Note>}
        {on && view.otherKey && (
          <Note>
            {agent.name} thinks with this ChatGPT plan first. At its limit, {agent.name} goes on with the next plan, without what is on here.
          </Note>
        )}
        <Note>
          Codex asks you before it changes or sends something with a connector, unless {agent.name}'s mode or approvals let it act alone. It can read without a question.
        </Note>
      </div>
    </>
  );
}

/** The place of the list while the account is read for the first time, which takes a few seconds. */
function Waiting() {
  return (
    <div role="status" className="panel divide-y divide-line">
      <span className="sr-only">Reading your ChatGPT account…</span>
      {[36, 28, 44].map((width) => (
        <div key={width} aria-hidden className="flex animate-pulse items-center gap-3.5 px-4 py-3 motion-reduce:animate-none">
          <span className="size-9 shrink-0 rounded-md bg-sunken" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 rounded bg-sunken" style={{ width: `${width}%` }} />
            <span className="block h-2.5 rounded bg-sunken" style={{ width: `${width + 18}%` }} />
          </span>
          <span className="h-5 w-9 shrink-0 rounded-full bg-sunken" />
        </div>
      ))}
    </div>
  );
}

function Rows({ agent, items, onChoose }: { agent: AgentView; items: ChatGptItem[]; onChoose: (page: string) => void }) {
  return (
    <ul className="panel divide-y divide-line">
      {items.map((each) => {
        const logo = claudeLogo(each.name);
        return (
          <li key={each.id} className="flex items-center gap-3.5 px-4 py-3">
            {each.builtIn && logo === null ? <KindMark kind="chatgpt" size={36} /> : <ServiceLogo name={each.name} src={logo} size={36} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] leading-5 font-medium" title={each.name}>
                {each.name}
              </span>
              <span className={`block truncate text-[12px] leading-5 ${each.gone ? "text-fail-ink" : "text-ink-3"}`} title={each.usedBy ? `For a separate one, sign ${agent.name} in with another ChatGPT account.` : each.gone ? undefined : (each.skills?.join(", ") || each.about) ?? undefined}>
                {each.usedBy ? usedByWords(each.usedBy) : each.gone ? "No longer in your ChatGPT account" : itemWords(each)}
              </span>
            </span>
            {each.gone && (
              <Button dense onClick={() => onChoose(each.page ?? CHATGPT_DIRECTORY_PAGE)} aria-label={`Add ${each.name} at chatgpt.com again`}>
                Add again
              </Button>
            )}
            {(each.usedBy === null || each.on) && <Switch label={`${each.name} for ${agent.name}`} on={each.on} onChange={(next) => void store.allowChatGpt(agent.id, [each.id], next)} />}
          </li>
        );
      })}
    </ul>
  );
}
