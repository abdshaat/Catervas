import { Chooser } from "./Chooser";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, CheckCircle, ChevronRight, Mail, MailOpen } from "lucide-react";
import type { AgentView } from "@catervas/daemon";
import { Modal, Shelf } from "./Directory";
import { Button, FIELD } from "./ui";
import { call, HttpError, store, useCatervas } from "./store";
import { agentsOn, workspaceOnScreen } from "./space";

const names = { gmail: "Gmail", outlook: "Outlook" };
type Provider = keyof typeof names;
const providers = Object.keys(names) as Provider[];
type Review = {
  idOfReview: string;
  address: string;
  action: "search" | "read" | "send";
  query?: string;
  id?: string;
  google?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body?: string;
  replyTo?: string;
};
type AccountWay = "ready" | "sign-in" | "unavailable";
type Status = {
  address?: string;
  send: boolean;
  waiting: boolean;
  error?: string;
  review?: Review;
  /** How the mailbox was connected: with the person's own app, or with Catervas's app for a Catervas account. */
  way?: "own" | "account";
  /** Whether the account way is open to this person. An older service sends none. */
  ways?: { account: AccountWay };
};
type Accounts = Record<Provider, Status>;
const path = (agent: AgentView) => "/api/agents/" + agent.id + "/personal-mail";
// A startup check can fail or describe a service that has since restarted.
export async function loadMailAccounts(agent: AgentView, thread?: string): Promise<Accounts> {
  const query = thread ? "?thread=" + encodeURIComponent(thread) : "";
  const accounts = await call<Accounts>("GET", path(agent) + query);
  if (!accounts?.gmail || !accounts.outlook) throw new Error("Catervas did not return the email accounts. Try again.");
  return accounts;
}

const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const linkStyle = "inline-flex items-center gap-1 font-medium text-ink underline underline-offset-4";
function Mark({ service }: { service: Provider }) {
  return (
    <span
      aria-hidden
      className={
        "grid size-10 shrink-0 place-items-center rounded-xl " +
        (service === "gmail" ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-700")
      }
    >
      {service === "gmail" ? <Mail size={21} /> : <MailOpen size={21} />}
    </span>
  );
}
export function matchesMail(query: string) {
  return providers.filter((k) =>
    (names[k] + " email " + (k === "gmail" ? "Google" : "Microsoft Hotmail")).toLowerCase().includes(query.trim().toLowerCase()),
  );
}
export function mailAgents(state: Parameters<typeof workspaceOnScreen>[0]) {
  const workspace = workspaceOnScreen(state);
  return agentsOn(workspace, state.agents, state.groups).filter((a) => a.group?.id === workspace && !a.jobsOnly);
}

export function MailLibrary({ query = "" }: { query?: string }) {
  const [selected, select] = useState<Provider>();
  const state = useCatervas();
  const eligible = mailAgents(state);
  const services = matchesMail(query);
  if (!services.length) return null;
  return (
    <Shelf title="Personal email" note="Choose one agent in a private workspace. You approve each message.">
      <div className="grid gap-3 md:grid-cols-2">
        {services.map((k) => (
          <button
            type="button"
            key={k}
            aria-label={"Connect " + names[k]}
            className="flex items-center gap-3 rounded-xl border border-line p-3 text-left hover:bg-sunken"
            onClick={() => select(k)}
          >
            <Mark service={k} />
            <span className="flex-1">
              <strong className="text-sm font-semibold">{names[k]}</strong>
              <span className="block text-xs text-ink-3">
                {k === "gmail" ? "Google personal setup" : "Personal, work or school account"}
              </span>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
      {selected && <Setup agents={eligible} provider={selected} close={() => select(undefined)} />}
    </Shelf>
  );
}

function Setup({ agents, provider, close }: { agents: AgentView[]; provider: Provider; close: () => void }) {
  const [id, setId] = useState(agents[0]?.id);
  const agent = agents.find((a) => a.id === id);
  return (
    <Modal label={"Connect " + names[provider]} onClose={close}>
      <div className="flex items-center gap-3 pr-6">
        <Mark service={provider} />
        <div>
          <h2 className="text-base font-semibold">{names[provider]}</h2>
          <p className="text-ink-3">Personal connection</p>
        </div>
      </div>
      {!agent ? (
        <p className="mt-4">Choose a private workspace that has a chat agent.</p>
      ) : (
        <>
          {agents.length > 1 ? (
            <label className="mt-4 block">
              Agent in {agent.group?.name}
              <Chooser
                look="field"
                label={`Agent in ${agent.group?.name}`}
                className="mt-1 w-full"
                value={agent.id}
                onChange={setId}
                choices={agents.map((agent) => ({ value: agent.id, name: agent.name, agent }))}
              />
            </label>
          ) : (
            <p className="mt-3 text-ink-2">
              {agent.group?.name} · {agent.name}
            </p>
          )}
          <Steps
            key={agent.id + provider}
            agent={agent}
            service={provider}
            finish={() => {
              close();
              void store.selectAgent(agent.id, "chat");
            }}
          />
        </>
      )}
    </Modal>
  );
}
/**
 * True when the setup first asks how to connect: with Catervas's own app for a Catervas account, or with the person's
 * own app (owner, 21 December 2026). Where the account way is not offered, the own-app steps show at once, as before.
 */
export function offersAccountWay(status: Status): boolean {
  return !status.address && !status.waiting && (status.ways?.account === "ready" || status.ways?.account === "sign-in");
}

/** The first screen when both ways are offered. */
export function ChooseWay({
  service,
  account,
  busy,
  connect,
  signIn,
  own,
}: {
  service: Provider;
  account: "ready" | "sign-in";
  busy: boolean;
  connect: () => void;
  signIn: () => void;
  own: () => void;
}) {
  const company = service === "gmail" ? "Google" : "Microsoft";
  return (
    <div className="mt-4 space-y-4 leading-relaxed">
      <h3 className="text-lg font-semibold">How do you want to connect {names[service]}?</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="space-y-2 rounded-lg border border-line p-3">
          <h4 className="font-medium">Sign in to Catervas</h4>
          <p className="text-[13px] text-ink-2">Use Catervas's own app. One press, no registration. Limits apply to each account.</p>
          {account === "ready" ? (
            <Button variant="primary" disabled={busy} onClick={connect}>
              Connect with your Catervas account
            </Button>
          ) : (
            <>
              <p className="text-[13px] text-ink-2">After you link this computer, Catervas continues here.</p>
              <Button variant="primary" onClick={signIn}>
                Sign in to Catervas
              </Button>
            </>
          )}
        </section>
        <section className="space-y-2 rounded-lg border border-line p-3">
          <h4 className="font-medium">Use your own app</h4>
          <p className="text-[13px] text-ink-2">
            Register a free app of your own with {company}, by numbered steps. Your email never passes through catervas.com.
          </p>
          <Button onClick={own}>Use your own app</Button>
        </section>
      </div>
    </div>
  );
}

function Steps({ agent, service, finish }: { agent: AgentView; service: Provider; finish: () => void }) {
  const google = service === "gmail",
    company = google ? "Google" : "Microsoft";
  const resume = "mail-step:" + agent.id + ":" + service;
  const [registered, register] = useState(sessionStorage.getItem(resume) === "registered");
  const [step, setStep] = useState(sessionStorage.getItem(resume) === "2" ? 2 : 1);
  const [status, setStatus] = useState<Status>();
  const [client, setClient] = useState(""),
    [secret, setSecret] = useState(""),
    [tenant, setTenant] = useState(""),
    [work, setWork] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [url, setUrl] = useState(""),
    [upgrade, setUpgrade] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const model = agent.modelPicks?.choices.find((v) => v.value === agent.modelPicks?.value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const connected = !!status?.address;
  const stage = status?.waiting || upgrade ? 3 : connected ? 4 : step;
  const endpoint = path(agent);
  const [missing, setMissing] = useState(false);
  /** The person chose the own-app steps, or pressed Sign in to Catervas and waits for the link. */
  const [chose, setChose] = useState<"own" | "signing-in" | null>(null);
  const [attempt, retry] = useState(0);
  function report(problem: unknown) {
    if (problem instanceof HttpError && problem.status === 404 && problem.message === "There is nothing at this address.") {
      setMissing(true);
      setSecret("");
      setUrl("");
    } else setError((problem as Error).message);
  }
  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const result = (await loadMailAccounts(agent))[service];
        if (!active) return;
        setStatus(result);
        if (result.waiting) timer = window.setTimeout(refresh, 1200);
        else if (result.address) {
          sessionStorage.removeItem(resume);
          setUrl("");
          setUpgrade(false);
          setSecret("");
        }
      } catch (e) {
        if (active) report(e);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [endpoint, service, !!status?.waiting, attempt]);
  // While the person links this computer in another tab, look again every 2 seconds, so that the setup continues here.
  useEffect(() => {
    if (chose !== "signing-in" || status?.ways?.account !== "sign-in") return;
    const timer = window.setInterval(() => retry((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, [chose, status?.ways?.account]);
  useEffect(() => {
    heading.current?.focus();
  }, [stage, !!status, registered]);
  function move(n: number) {
    setError("");
    setStep(n);
    sessionStorage.setItem(resume, n === 1 ? "1" : "2");
  }
  function check() {
    if (google ? !/^[\w-]+\.apps\.googleusercontent\.com$/.test(client.trim()) : !guid.test(client.trim()))
      return setError(
        google
          ? "Copy the complete Client ID. It ends in .apps.googleusercontent.com."
          : "Copy the Application (client) ID from Overview.",
      );
    if (google && !secret.trim()) return setError("Enter the client secret from Google Cloud.");
    if (!google && work && !guid.test(tenant.trim())) return setError("Copy the Directory (tenant) ID from Overview.");
    move(3);
  }
  async function act(action: string, way?: "account") {
    setBusy(true);
    setError("");
    try {
      const response = await call<Status & { url?: string }>("POST", endpoint, {
        provider: service,
        action,
        ...(way === "account"
          ? { way: "account" }
          : action === "connect"
          ? { clientId: client.trim(), ...(google ? { secret: secret.trim() } : { tenant: work ? tenant.trim() : "consumers" }) }
          : {}),
      });
      if (response.url) {
        setUrl(response.url);
        setStatus({ ...status!, error: undefined, waiting: true });
        window.open(response.url, "_blank", "noopener,noreferrer");
      } else {
        setStatus(response);
        setUpgrade(false);
        setUrl("");
        if (action === "disconnect") {
          setClient("");
          setSecret("");
          setTenant("");
          move(1);
        }
      }
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  const failure = error || status?.error;
  const field = (label: string, value: string, change: (text: string) => void, hidden = false) => (
    <label className="block font-medium">
      {label}
      <input
        className={FIELD + " mt-1 w-full font-normal"}
        type={hidden ? "password" : "text"}
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          setError("");
          change(e.target.value);
        }}
      />
    </label>
  );
  if (missing)
    return (
      <div className="mt-4 space-y-3">
        <p className="text-xs text-ink-3">Step 1 of 4</p>
        <h3 className="text-base font-semibold">Catervas cannot reach {names[service]} setup</h3>
        <p role="alert">
          The local service did not recognize the email request. If you use the development branch, rebuild Catervas.
          Then restart the service from that build and try again.
        </p>
        <Button
          variant="primary"
          onClick={() => {
            setStatus(undefined);
            setMissing(false);
            setError("");
            retry((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  if (!status)
    return (
      <div className="mt-4 space-y-3">
        <p role={error ? "alert" : "status"}>{error || "Catervas checks access…"}</p>
        {error && (
          <Button
            onClick={() => {
              setError("");
              retry((n) => n + 1);
            }}
          >
            Try again
          </Button>
        )}
      </div>
    );
  if (offersAccountWay(status) && chose !== "own" && local)
    return (
      <>
        <ChooseWay
          service={service}
          account={status.ways!.account as "ready" | "sign-in"}
          busy={busy}
          connect={() => void act("connect", "account")}
          signIn={() => {
            setChose("signing-in");
            void store.signInAccount();
          }}
          own={() => setChose("own")}
        />
        {failure && <p role="alert">{failure}</p>}
      </>
    );
  return (
    <div className="mt-4 space-y-4 leading-relaxed">
      <div className="flex items-center gap-2">
        <span className="text-xs text-ink-3">Step {stage} of 4</span>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={"h-1 flex-1 rounded-full " + (n <= stage ? "bg-ink" : "bg-sunken")} />
        ))}
      </div>
      <h3 className="text-lg font-semibold outline-none" tabIndex={-1} ref={heading}>
        {stage === 1
          ? google
            ? "Create your Google connection"
            : registered
              ? "Allow Outlook to return to Catervas"
              : "Check your access to Microsoft Entra"
          : stage === 2
            ? "Enter your " + company + " details"
            : stage === 3
              ? status.waiting
                ? "Finish in the " + company + " tab"
                : upgrade
                  ? "Enable sending"
                  : "Review read access"
              : "Check your account"}
      </h3>
      {!local && stage !== 4 ? (
        <p role="alert">Open Catervas on the computer that runs it. The provider must return to that computer.</p>
      ) : (
        <>
          {stage === 1 && (
            <>
              <p>
                {google
                  ? "Use the Google account that owns your mailbox. Google opens in another tab."
                  : registered
                    ? "Keep the app registration open in Microsoft Entra."
                    : "You need a Microsoft Entra directory that lets you register an app. An Outlook.com address alone does not give you a directory."}
              </p>
              <a
                className={linkStyle}
                target="_blank"
                rel="noreferrer"
                href={
                  google
                    ? "https://console.cloud.google.com/auth/overview/personal?apis=ws%2Cwsmcp%2Ctasksmcp&clientType=desktop&isAgent=true"
                    : "https://entra.microsoft.com/"
                }
              >
                Open {google ? "Google Cloud" : "Microsoft Entra"} <ArrowUpRight size={15} />
              </a>
              <ol className="list-decimal space-y-2 rounded-xl bg-sunken py-3 pr-4 pl-9">
                {google ? (
                  <>
                    <li>
                      Choose a personal project or create <b>Catervas Mail</b>.
                    </li>
                    <li>
                      Select <b>Desktop app</b>. Enter <b>Catervas</b> as the name.
                    </li>
                    <li>
                      Check <b>Use this client for an AI-powered agent</b>.
                    </li>
                    <li>
                      Review the terms. If you agree, select <b>Continue</b>.
                    </li>
                    <li>Keep the Client ID and Client Secret tab open.</li>
                  </>
                ) : (
                  <>
                    {!registered ? (
                      <>
                        <li>
                          Open <b>Entra ID → App registrations → New registration</b>. Enter <b>Catervas Mail</b>.
                        </li>
                        <li>
                          Choose <b>Personal Microsoft accounts only</b>. For work or school, select <b>Single tenant only</b>{" "}
                          instead. Select <b>Register</b>.
                        </li>
                      </>
                    ) : (
                      <>
                        <li>
                          Open <b>Authentication → Add a platform → Mobile and desktop applications</b>.
                        </li>
                        <li>
                          Enter <code>http://localhost</code> and select <b>Configure</b>.
                        </li>
                        <li>
                          Open <b>API permissions → Add a permission → Microsoft Graph → Delegated permissions</b>.
                        </li>
                        <li>
                          Select <b>Mail.Read</b> and <b>User.Read</b>. Select <b>Add permissions</b>. Return to <b>Overview</b>.
                        </li>
                      </>
                    )}
                  </>
                )}
              </ol>
              {!registered && (
                <details>
                  <summary className="cursor-pointer font-medium">
                    What if I cannot {google ? "create a project" : "register an app"}?
                  </summary>
                  <p className="mt-2">
                    {google ? "Choose an existing personal project." : "Check your directory in Microsoft Entra."} If your
                    organisation blocks access, ask your administrator for permission. You can resume later.
                  </p>
                </details>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {registered && (
                  <Button
                    className="mr-auto"
                    onClick={() => {
                      register(false);
                      move(1);
                    }}
                  >
                    Back
                  </Button>
                )}
                {google || registered ? (
                  <Button variant="primary" onClick={() => move(2)}>
                    I have my details
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => {
                      register(true);
                      sessionStorage.setItem(resume, "registered");
                    }}
                  >
                    I registered the app
                  </Button>
                )}
              </div>
            </>
          )}
          {stage === 2 && (
            <>
              <p>
                Copy the values from {google ? "Google Cloud" : "Overview in Microsoft Entra"}. Catervas keeps them on this
                computer. Never paste them into chat.
              </p>
              {!google && (
                <label className="block">
                  Account type
                  <Chooser
                    look="field"
                    label="Account type"
                    className="mt-1 w-full"
                    value={work ? "work" : "personal"}
                    onChange={(next) => setWork(next === "work")}
                    choices={[{ value: "personal", name: "Personal" }, { value: "work", name: "Work or school" }]}
                  />
                </label>
              )}
              {field(google ? "Client ID" : "Application (client) ID", client, setClient)}
              {google
                ? field("Client secret", secret, setSecret, true)
                : work && field("Directory (tenant) ID", tenant, setTenant)}
              <div className="flex justify-between">
                <Button onClick={() => move(1)}>Back</Button>
                <Button variant="primary" onClick={check}>
                  Check details
                </Button>
              </div>
            </>
          )}
          {stage === 3 &&
            (status.waiting ? (
              <>
                <p>Choose your account and review the permissions. This page updates when you return.</p>
                {url && (
                  <a className={linkStyle} href={url} target="_blank" rel="noreferrer">
                    Open {company} again <ArrowUpRight size={15} />
                  </a>
                )}
                <div>
                  <Button disabled={busy} onClick={() => void act("cancel")}>
                    Cancel sign-in
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p>
                  {upgrade
                    ? "Use " + status.address + ". Permission to send does not send a message. You still approve each message."
                    : "Catervas checks your address. You approve each search and read. This step grants no send access."}
                </p>
                {upgrade && !google && (
                  <p>
                    In Microsoft Entra, add <b>Mail.Send</b> under Microsoft Graph delegated permissions if your organisation
                    requires it.
                  </p>
                )}
                <aside className="rounded-xl bg-sunken p-3">
                  <b>
                    {agent.name} · {model ? [model.name, model.description].filter(Boolean).join(" · ") : agent.harness.id}
                  </b>
                  <p>
                    The model provider can receive email text. Chat history can keep replies after you disconnect. Anyone who
                    later joins this workspace can see its history.
                  </p>
                </aside>
                <div className="flex flex-wrap justify-between gap-2">
                  <Button
                    onClick={() => {
                      setUpgrade(false);
                      move(2);
                    }}
                  >
                    Back
                  </Button>
                  <Button disabled={busy} variant="primary" onClick={() => void act(upgrade ? "enable" : "connect")}>
                    Continue with {company}
                  </Button>
                </div>
              </>
            ))}
          {stage === 4 && (
            <>
              <div className="flex gap-3 rounded-xl bg-sunken p-4">
                <CheckCircle className="text-green-700" size={20} />
                <div className="min-w-0">
                  <b className="break-all">{status.address}</b>
                  <p>{status.send ? "Read access and approval for each send" : "Read access · Drafts stay in chat"}</p>
                </div>
              </div>
              <p>Check the address before you continue. If it differs, disconnect this account.</p>
              {!status.send && <Button onClick={() => setUpgrade(true)}>Enable sending</Button>}
              <div className="flex flex-wrap justify-between gap-2">
                <Button disabled={busy} onClick={() => void act("disconnect")}>
                  Disconnect
                </Button>
                <Button variant="primary" onClick={finish}>
                  Return to chat
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {failure && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {failure}
        </p>
      )}
      {!google && status.error && (
        <Button
          onClick={() =>
            void navigator.clipboard
              .writeText(
                "Please review my Catervas Mail registration in Microsoft Entra. I need delegated User.Read and Mail.Read access" +
                  (connected ? " and Mail.Send" : "") +
                  ".",
              )
              .then(
                () => setError("Request copied."),
                () => setError("Ask your administrator to check the app permissions."),
              )
          }
        >
          Copy request
        </Button>
      )}
    </div>
  );
}

export function ChatMail({ agent, thread, busy }: { agent: AgentView; thread: string | null; busy: boolean }) {
  const [accounts, setAccounts] = useState<Accounts>(),
    [error, setError] = useState(""),
    [locked, lock] = useState(false);
  useEffect(() => {
    if (!thread || !busy) return;
    let active = true,
      timer: number;
    async function check() {
      try {
        const data = await loadMailAccounts(agent, thread!);
        if (active) setAccounts(data);
      } catch (problem) {
        if (active) setAccounts(undefined);
        if (problem instanceof HttpError && [401, 403, 404].includes(problem.status)) return;
      }
      if (active) timer = window.setTimeout(check, 1500);
    }
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
      setAccounts(undefined);
    };
  }, [agent.id, thread, busy]);
  const provider = busy && providers.find((p) => accounts?.[p].review);
  const review = provider && accounts?.[provider].review;
  async function answer(allow: boolean) {
    if (!review || locked) return;
    lock(true);
    try {
      await call("POST", path(agent), { action: "answer", provider, thread, id: review.idOfReview, allow });
      setAccounts(undefined);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      {review && provider && (
        <Modal label="Review email" onClose={() => void answer(false)}>
          <h2 className="mb-3 text-base font-semibold">
            {names[provider]} ·{" "}
            {review.action === "send" ? "Review message" : review.action === "read" ? "Read email" : "Search email"}
          </h2>
          <p className="break-all">Account · {review.address}</p>
          {review.action === "send" ? (
            <div className="my-3 space-y-2 break-words">
              <p>To · {review.to?.join(", ")}</p>
              <p>Cc · {review.cc?.join(", ") || "None"}</p>
              <p>Bcc · {review.bcc?.join(", ") || "None"}</p>
              {review.replyTo && <p className="break-all">Reply to message · {review.replyTo}</p>}
              <strong>{review.subject}</strong>
              <p className="whitespace-pre-wrap rounded-lg bg-sunken p-3">{review.body}</p>
            </div>
          ) : (
            <p className="my-3 break-all">{review.query || review.id}</p>
          )}
          {review.google && <p className="my-3 whitespace-pre-wrap break-words">{review.google}</p>}
          <p className="mb-3 text-ink-3">
            {review.action === "send"
              ? "To edit the draft, cancel and ask for a change."
              : "Only approve mail from a trusted source. The model can receive the text."}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-between">
            <Button disabled={locked} onClick={() => void answer(false)}>
              Cancel
            </Button>
            <Button disabled={locked} variant="primary" onClick={() => void answer(true)}>
              {review.google ? "Allow once" : review.action === "send" ? "Send" : "Allow once"}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
