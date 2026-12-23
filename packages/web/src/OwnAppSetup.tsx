import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import { newSignInTab } from "./desktopApp";
import { store, useCatervas } from "./store";
import { Button, buttonClass, ConfirmButton, FIELD } from "./ui";
import { opensTab, PROVIDER_NAME, PROVIDER_USE, type AppProvider, type OwnAppView } from "./ownApps";

/*
 * The numbered steps for registering an app of the person's own with a service, shown the first time they press a
 * sign-in button for it on their own computer, and from Settings. Each step is one action, with the exact words of
 * the service's own page in bold, a button to copy anything to be pasted there, and a link to open the page. The
 * steps were checked against each service's documentation on 27 November 2026.
 */

/** Something the person copies into the service's page, with a button that copies it. */
function CopyValue({ value, label, block = false }: { value: string; label: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      () => undefined,
    );
  const button = (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
      className={`${buttonClass({ variant: "quiet", dense: true })} shrink-0`}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
  if (block) {
    return (
      <span className="mt-1.5 block rounded-md border border-line bg-sunken">
        <span className="flex items-center justify-between border-b border-line px-2.5 py-1 text-[12px] text-ink-3">
          {label}
          {button}
        </span>
        <pre className="max-h-40 overflow-auto px-2.5 py-2 font-mono text-[11.5px] leading-snug">{value}</pre>
      </span>
    );
  }
  return (
    <span className="mt-1.5 flex items-center gap-2 rounded-md border border-line bg-sunken py-1 pr-1 pl-2.5">
      <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{value}</code>
      {button}
    </span>
  );
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
      {children}
      <ExternalLink size={12} aria-hidden />
    </a>
  );
}

const B = ({ children }: { children: ReactNode }) => <b className="font-semibold">{children}</b>;

/** The steps for one service, each one action. */
export function setupSteps(provider: AppProvider, app: Pick<OwnAppView, "returnAddress" | "manifest">): { steps: ReactNode[]; note?: ReactNode } {
  const returnAddress = app.returnAddress ?? "";
  switch (provider) {
    case "microsoft":
      return {
        steps: [
          <>
            Open <Link href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">App registrations in Microsoft Entra</Link> and
            sign in with your Microsoft account.
          </>,
          <>
            Press <B>New registration</B>.
          </>,
          <>
            In <B>Name</B>, type <B>Catervas</B>.
          </>,
          <>
            Under <B>Supported account types</B>, choose <B>Any Entra ID Tenant + Personal Microsoft accounts</B>.
          </>,
          <>
            Press <B>Register</B>.
          </>,
          <>
            The app&rsquo;s page opens. Copy its <B>Application (client) ID</B> and paste it into the box at the bottom of this window.
          </>,
          <>
            In the menu on the left, under <B>Manage</B>, press <B>Authentication</B>. Then press <B>Add Redirect URI</B> (on some pages it is
            called <B>Add a platform</B>).
          </>,
          <>
            Choose <B>Mobile and desktop applications</B>.
          </>,
          <>
            Under <B>Custom redirect URIs</B>, paste this address, then press <B>Configure</B>.
            <CopyValue value={returnAddress} label="the address" />
          </>,
        ],
        note: (
          <>
            If Microsoft says you need a directory or a subscription first, make a free Azure account at{" "}
            <Link href="https://azure.microsoft.com/free">azure.microsoft.com/free</Link>, then start again at step 1. Microsoft asks for a card to check who
            you are, and charges nothing for this.
          </>
        ),
      };
    case "google":
      return {
        steps: [
          <>
            Open <Link href="https://console.cloud.google.com/auth/overview/personal">Google&rsquo;s page for a personal app</Link> and sign in with the
            Google account whose calendar or Search Console you want to connect.
          </>,
          <>Keep the project name Google suggests.</>,
          <>
            Under <B>Application type</B>, choose <B>Desktop app</B>.
          </>,
          <>
            Tick the box to agree to Google&rsquo;s terms, and press <B>Continue</B>.
          </>,
          <>
            A box called <B>OAuth client created</B> opens. Copy the <B>Client ID</B> and paste it into the first box at the bottom of this window.
          </>,
          <>
            Copy the <B>Client secret</B> from the same box and paste it into the second box. Google shows it in full only this once.
          </>,
          <>
            Open <Link href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">the Google Calendar API</Link> and press{" "}
            <B>Enable</B>. If Google asks which project, choose the one it just made.
          </>,
          <>
            If you use the Google Search Console connector, also open{" "}
            <Link href="https://console.cloud.google.com/apis/library/searchconsole.googleapis.com">the Google Search Console API</Link> and press <B>Enable</B>, in the
            same project.
          </>,
        ],
        note: <>Only the Google account that made the app can sign in with it, so use the same account in step 1 and when you sign in.</>,
      };
    case "slack":
      return {
        steps: [
          <>
            Open <Link href="https://api.slack.com/apps">Slack&rsquo;s page for your apps</Link> and sign in to your Slack workspace.
          </>,
          <>
            Press <B>Create New App</B>, then choose <B>From a manifest</B>.
          </>,
          <>
            Choose the Slack workspace your agents should read, and press <B>Next</B>.
          </>,
          <>
            Choose <B>JSON</B>, delete the text already in the box, and paste this text instead. Press <B>Next</B>.
            <CopyValue value={app.manifest ?? ""} label="Text for Slack" block />
          </>,
          <>
            Press <B>Create</B>.
          </>,
          <>
            On the page that opens, find <B>App Credentials</B>. Copy the <B>Client ID</B> and paste it into the box at the bottom of this window.
          </>,
        ],
        note: <>If your Slack workspace only allows approved apps, Slack asks its administrator to approve this one when you sign in.</>,
      };
    case "github":
      return {
        steps: [
          <>
            Open <Link href="https://github.com/settings/applications/new">GitHub&rsquo;s page for a new OAuth app</Link> and sign in.
          </>,
          <>
            In <B>Application name</B>, type <B>Catervas</B>.
          </>,
          <>
            In <B>Homepage URL</B>, paste this address.
            <CopyValue value="https://catervas.com" label="the address" />
          </>,
          <>
            In <B>Authorization callback URL</B>, paste this address. Catervas does not use it, but GitHub asks for one.
            <CopyValue value="http://127.0.0.1" label="the address" />
          </>,
          <>
            Tick <B>Enable Device Flow</B>.
          </>,
          <>
            Untick <B>Expire user access tokens</B>. Catervas on your computer does not renew GitHub sign-ins yet, so with it ticked, agents would lose GitHub after
            eight hours.
          </>,
          <>
            Press <B>Register application</B>.
          </>,
          <>
            The app&rsquo;s page opens. Copy the <B>Client ID</B> and paste it into the box at the bottom of this window. You do not need a client secret.
          </>,
        ],
      };
  }
}

/** The window with the steps, shown while `appSetup` is set. It is mounted once, beside the rest of the dashboard. */
export function OwnAppSetup() {
  const { appSetup, ownApps } = useCatervas();
  if (!appSetup) return null;
  const app = ownApps?.find((candidate) => candidate.provider === appSetup.provider);
  return <SetupWindow key={appSetup.provider} provider={appSetup.provider} signsIn={appSetup.signsIn} app={app ?? null} />;
}

function SetupWindow({ provider, signsIn, app }: { provider: AppProvider; signsIn: boolean; app: OwnAppView | null }) {
  const name = PROVIDER_NAME[provider];
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    first.current?.focus();
  }, []);
  const { steps, note } = setupSteps(provider, { returnAddress: app?.returnAddress ?? null, manifest: app?.manifest ?? null });
  const needsSecret = provider === "google";
  const close = () => store.finishAppSetup(null);

  async function save() {
    setProblem(null);
    setSaving(true);
    // The sign-in page opens in a new tab, and only a tab opened by the person's own press is allowed.
    const tab = signsIn && opensTab(provider) ? newSignInTab() : null;
    const saved = await store.saveOwnApp(provider, clientId, needsSecret ? secret : undefined);
    setSaving(false);
    if (saved.error) {
      tab?.close();
      setProblem(saved.error);
      return;
    }
    store.finishAppSetup({ tab });
  }

  // A dialog of the browser's own, shown above everything else: a connector's card, itself such a dialog, waits
  // for this one when its sign-in needs an app first, so this must open on top of it.
  return (
    <dialog
      ref={dialog}
      aria-labelledby="own-app-title"
      onClose={close}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="m-auto w-[min(560px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/40"
    >
      <div className="pop relative flex max-h-[calc(100vh-2rem)] w-full flex-col">
        <div className="flex items-start gap-3 border-b border-line px-5 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id="own-app-title" ref={first} tabIndex={-1} className="text-[16px] font-semibold outline-none">
              Set up {name} sign-in
            </h2>
            <p className="mt-1 text-[13px] text-ink-2">
              {app?.relay
                ? `Catervas signs you in to ${name} through catervas.com. If you prefer, register a free app of your own with ${name} instead, and Catervas uses it for ${PROVIDER_USE[provider]}. You do this once, and it takes about five minutes.`
                : `Catervas's sign-in with ${name} at catervas.com is not ready yet. To sign in for ${PROVIDER_USE[provider]} now, register a free app of your own with ${name}. You do this once, and it takes about five minutes.`}
            </p>
          </div>
          <button type="button" aria-label="Close" title="Close (Esc)" onClick={() => dialog.current?.close()} className={buttonClass({ variant: "quiet", iconOnly: true })}>
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ol className="space-y-3">
            {steps.map((step, index) => (
              <li key={index} className="flex gap-3 text-[13.5px] leading-relaxed">
                <span
                  aria-hidden
                  className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-sunken text-[12px] font-semibold text-ink-2 tabular-nums"
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="sr-only">Step {index + 1}. </span>
                  {step}
                </span>
              </li>
            ))}
          </ol>
          {note && <p className="mt-4 rounded-md bg-sunken px-3 py-2 text-[12.5px] text-ink-2">{note}</p>}
        </div>

        <form
          className="space-y-2.5 border-t border-line px-5 pt-3 pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="block text-[12.5px] font-medium">
            {provider === "microsoft" ? "Application (client) ID" : "Client ID"}
            <input
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder={`Paste the ${name} app's ID`}
              className={`${FIELD} mt-1 w-full font-mono text-[12.5px] placeholder:font-sans`}
            />
          </label>
          {needsSecret && (
            <label className="block text-[12.5px] font-medium">
              Client secret
              <input
                type="password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste the Google app's secret"
                className={`${FIELD} mt-1 w-full font-mono text-[12.5px] placeholder:font-sans`}
              />
            </label>
          )}
          {problem && (
            <p role="alert" className="text-[12.5px] text-fail-ink">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" type="submit" disabled={saving || clientId.trim() === "" || (needsSecret && secret.trim() === "")}>
              {saving ? "Saving…" : signsIn ? "Save and sign in" : "Save"}
            </Button>
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <span className="ml-auto text-[12px] text-ink-3">Kept on this computer only.</span>
          </div>
        </form>
      </div>
    </dialog>
  );
}

/** Settings' list of the person's own apps, to set one up before it is needed, change it or forget it. */
export function OwnAppsList() {
  const { ownApps } = useCatervas();
  if (!ownApps) return <p className="text-[13px] text-ink-3">Reading…</p>;
  return (
    <ul className="divide-y divide-line" aria-label="Your own apps">
      {ownApps.map((app) => (
        <li key={app.provider} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
          <span className="min-w-0 flex-1 basis-56">
            <span className="block text-[13px] font-medium">{PROVIDER_NAME[app.provider]}</span>
            <span className="block text-[12px] text-ink-3 [overflow-wrap:anywhere]">
              For {PROVIDER_USE[app.provider]}.{" "}
              {app.ready
                ? `Your own app, with the ID ${app.clientId}.`
                : app.relay
                  ? "Signs in through catervas.com. Set up an app of your own only if you prefer one."
                  : "Not ready on catervas.com yet. Catervas shows the steps for an app of your own when you sign in."}
              {app.fixed && " Given as a setting when Catervas started, so it is changed there."}
            </span>
          </span>
          {!app.fixed && (
            <Button dense variant={app.ready ? "quiet" : "plain"} onClick={() => void store.setUpApp(app.provider, false)}>
              {app.ready ? "Change…" : "Set up…"}
            </Button>
          )}
          {!app.fixed && app.ready && (
            <ConfirmButton
              dense
              aria-label={`Forget the ${PROVIDER_NAME[app.provider]} app`}
              confirmLabel="Forget the app"
              question={`Sign-ins made with it stop working the next time ${PROVIDER_NAME[app.provider]} asks Catervas to renew them.`}
              onConfirm={() => void store.removeOwnApp(app.provider)}
            >
              Forget…
            </ConfirmButton>
          )}
        </li>
      ))}
    </ul>
  );
}
