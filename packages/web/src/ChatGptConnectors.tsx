import type { ChatGptConnectorsView, ChatGptPart } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { ExternalLink, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { JustAdded, Note, PopularConnectors, Problem, SomeLogos, Steps } from "./AccountConnectors";
import { ServiceLogo } from "./Catalog";
import { byName, CHATGPT_DIRECTORY_PAGE, chatgptPage, chatgptPopularLeft, onCount, skillWords } from "./chatgptConnectorsLogic";
import { CHATGPT_POPULAR } from "./chatgptPopular";
import { restEndWords } from "./claudeConnectorsLogic";
import { claudeLogo } from "./claudeLogo";
import { Spinner } from "./ClaudeSignIn";
import { KindMark } from "./ModelCenter";
import { PlanSignIn } from "./PlanSignIn";
import { SIGN_IN_STOPPED } from "./quickStartLogic";
import { store, useCatervas } from "./store";
import { Button, Switch } from "./ui";

/** How old the lists may be before the tab reads them again when it opens. */
const FRESH_MS = 60_000;

/**
 * The tab ChatGPT Connectors of an agent on Codex (owner, 22 December 2026): the connectors and skills of the person's
 * own ChatGPT account. The account is a ChatGPT plan of the agent's Model center. The person connects services and
 * installs plugins at chatgpt.com, and switches each one on for this agent here. What they add from this tab is
 * switched on by itself.
 */
export function ChatGptConnectors({ agent }: { agent: AgentView }) {
  const view = useCatervas().chatgptConnectors[agent.id];
  /** The person went to chatgpt.com from here, so the account is read again when they come back. */
  const away = useRef(false);
  const plan = view?.plan?.sourceId ?? null;

  useEffect(() => {
    void store.loadChatGptConnectors(agent.id);
    void store.loadModelCenter(agent.id);
  }, [agent.id]);

  // When the tab opens, and again once a sign-in or the Model center gave the agent another plan.
  useEffect(() => {
    if (plan === null) return;
    const now = store.snapshot().chatgptConnectors[agent.id];
    if (now && !now.checking && (now.checkedAt === null || Date.now() - now.checkedAt > FRESH_MS)) void store.refreshChatGpt(agent.id);
  }, [agent.id, plan]);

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
          <p role="status" className="flex items-center gap-2 text-[13px] text-ink-3">
            <Spinner /> Reading the ChatGPT account…
          </p>
        ) : view.plan === null ? (
          <SignedOut agent={agent} />
        ) : (
          <SignedIn agent={agent} view={view} plan={view.plan} onChoose={choose} />
        )}
      </div>
    </div>
  );
}

/** Before the sign-in: what it gives, the three steps, and the one button. */
function SignedOut({ agent }: { agent: AgentView }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="panel overflow-hidden">
      <header className="flex items-center gap-3.5 border-b border-line px-5 py-4">
        <KindMark kind="chatgpt" size={40} />
        <div className="min-w-0">
          <h2 id={titleId} className="text-[15px] font-semibold text-balance [overflow-wrap:anywhere]">
            Give {agent.name} the connectors and skills of your ChatGPT account
          </h2>
          <p className="text-[13px] text-pretty text-ink-2">What you connect and install at chatgpt.com, without a second setup in Catervas.</p>
        </div>
      </header>
      <SomeLogos connectors={CHATGPT_POPULAR} />
      <Steps
        steps={[
          ["Sign in with ChatGPT", "On OpenAI's own page, with your ChatGPT plan."],
          ["Choose at chatgpt.com", "Connect Gmail, Google Drive, Slack or any other service there, and install plugins with skills."],
          [`Use them with ${agent.name}`, "Only what you switch on reaches this agent. Other agents get nothing."],
        ]}
      />
      <div className="border-t border-line bg-sunken px-5 py-4">
        <SignIn agent={agent} />
      </div>
    </section>
  );
}

/** The sign-in to a ChatGPT plan, the same as in the agent's chat and its Model center. The plan is kept there. */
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
      <>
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
      </>
    );
  }
  return (
    <div className="space-y-3">
      {problem && <Problem>{problem}</Problem>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="primary" disabled={starting} aria-busy={starting} icon={starting ? <Spinner /> : undefined} onClick={() => void signIn()}>
          Sign in with ChatGPT
        </Button>
        <p className="min-w-0 flex-1 basis-64 text-[12px] text-pretty text-ink-3">
          The plan goes in {agent.name}'s own Model center, on this computer, and {agent.name} thinks with it.
        </p>
      </div>
    </div>
  );
}

function SignedIn({ agent, view, plan, onChoose }: { agent: AgentView; view: ChatGptConnectorsView; plan: NonNullable<ChatGptConnectorsView["plan"]>; onChoose: (page: string) => void }) {
  const on = onCount(view);
  const reading = view.checkedAt === null && view.problem === null;
  return (
    <>
      <section aria-label="ChatGPT account" className="panel flex flex-wrap items-center gap-x-3.5 gap-y-3 px-4 py-3">
        <KindMark kind="chatgpt" size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium" title={plan.name}>
            {plan.name}
          </p>
          <p className="text-[12px] text-ink-3">A ChatGPT plan in {agent.name}'s Model center</p>
        </div>
        {agent.group && (
          <Button dense onClick={() => store.openModelCenter(agent.group!.id, agent.id)}>
            Open Model center
          </Button>
        )}
        <Button
          variant="quiet"
          iconOnly
          title="Read the account again"
          aria-label="Read the account again"
          disabled={view.checking}
          aria-busy={view.checking}
          onClick={() => void store.refreshChatGpt(agent.id)}
        >
          <RefreshCw size={15} aria-hidden className={view.checking ? "animate-spin motion-reduce:animate-none" : ""} />
        </Button>
      </section>

      {view.problem && <Problem>{view.problem}</Problem>}
      <JustAdded names={view.justAdded.map((each) => each.name)} agent={agent} onSwitchOff={() => void store.allowChatGpt(agent.id, view.justAdded, false)} />

      <Part
        title="Connectors in this ChatGPT account"
        about={`${agent.name} can use only what is on. A change starts ${agent.name} again, and its task carries on.`}
        add="Add from ChatGPT"
        onAdd={() => onChoose(CHATGPT_DIRECTORY_PAGE)}
        empty={reading ? "Reading the connectors…" : "No connectors in this ChatGPT account yet"}
        emptyAbout={`What you connect at chatgpt.com from here is switched on for ${agent.name}.`}
        rows={byName(view.connectors).map((each) => (
          <Row
            key={each.id}
            agent={agent}
            part="connector"
            each={each}
            logo={claudeLogo(each.name)}
            state={each.on ? `On for ${agent.name}` : "Off"}
            {...(each.gone && { onConnect: () => onChoose(each.page ?? chatgptPage(each)) })}
          />
        ))}
      />

      <Part
        title="Skills in this ChatGPT account"
        about={`ChatGPT keeps skills in plugins. ${agent.name} gets the skills of each plugin that is on.`}
        add="Add a plugin"
        onAdd={() => onChoose(CHATGPT_DIRECTORY_PAGE)}
        empty={reading ? "Reading the plugins…" : "No plugins with skills in this ChatGPT account yet"}
        emptyAbout={`A plugin that you install at chatgpt.com from here is switched on for ${agent.name}.`}
        rows={byName(view.plugins).map((each) => (
          <Row
            key={each.id}
            agent={agent}
            part="plugin"
            each={each}
            logo={claudeLogo(each.name)}
            state={skillWords(each)}
            {...(each.gone && { onConnect: () => onChoose(CHATGPT_DIRECTORY_PAGE) })}
          />
        ))}
      />

      <PopularConnectors
        agent={agent}
        maker="ChatGPT"
        site="chatgpt.com"
        mark={<KindMark kind="chatgpt" size={36} />}
        connectors={chatgptPopularLeft(view.connectors)}
        onChoose={(each) => onChoose(chatgptPage(each))}
        onAll={() => onChoose(CHATGPT_DIRECTORY_PAGE)}
      />

      <div className="space-y-1.5 text-[12px] text-pretty text-ink-3">
        {on > 0 && view.limitedUntil !== null && (
          <Note>This ChatGPT plan is at its limit until {restEndWords(view.limitedUntil)}. Its connectors and skills pause until then.</Note>
        )}
        {on > 0 && view.otherKey && (
          <Note>
            While something is on, {agent.name} thinks with this ChatGPT plan before the others in its Model center. At the plan's limit, {agent.name} moves to the next one without these connectors and skills.
          </Note>
        )}
        <Note>
          Catervas's levels of access do not cover these connectors. Codex asks you before it changes or sends something with one, unless {agent.name}'s mode or approvals let it act alone. It can read without a question.
        </Note>
      </div>
    </>
  );
}

/** One of the two lists, with its button to add more. */
function Part({ title, about, add, onAdd, empty, emptyAbout, rows }: { title: string; about: string; add: string; onAdd: () => void; empty: string; emptyAbout: string; rows: ReactNode[] }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={headingId} className="text-[15px] font-semibold">
            {title}
          </h2>
          <p className="text-[12px] text-pretty text-ink-3">{about}</p>
        </div>
        <Button icon={<Plus size={15} aria-hidden />} onClick={onAdd}>
          {add} <ExternalLink size={13} aria-hidden />
        </Button>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-mid px-4 py-6 text-center">
          <p className="text-[13px] font-medium">{empty}</p>
          <p className="mt-1 text-[12px] text-pretty text-ink-3">{emptyAbout}</p>
        </div>
      ) : (
        <ul className="panel divide-y divide-line">{rows}</ul>
      )}
    </section>
  );
}

function Row({ agent, part, each, logo, state, onConnect }: {
  agent: AgentView;
  part: ChatGptPart;
  each: { id: string; name: string; on: boolean; gone?: true };
  logo: string | null;
  state: string;
  /** Given where the account no longer has it. */
  onConnect?: () => void;
}) {
  return (
    <li className="flex items-center gap-3.5 px-4 py-3">
      <ServiceLogo name={each.name} src={logo} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] leading-5 font-medium" title={each.name}>
          {each.name}
        </span>
        <span className={`block truncate text-[12px] leading-5 ${each.gone ? "text-fail-ink" : "text-ink-3"}`} title={each.gone ? undefined : state}>
          {each.gone ? "No longer in this ChatGPT account" : state}
        </span>
      </span>
      {onConnect && (
        <Button dense onClick={onConnect} aria-label={`Add ${each.name} at chatgpt.com`}>
          Add again
        </Button>
      )}
      <Switch label={`${each.name} for ${agent.name}`} on={each.on} onChange={(next) => void store.allowChatGpt(agent.id, [{ part, id: each.id }], next)} />
    </li>
  );
}
