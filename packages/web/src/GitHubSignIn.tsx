import { useEffect, useEffectEvent, useRef, useState, type MouseEvent } from "react";
import type { GitHubAccount, SignInAttempt } from "@catervas/daemon";
import { CopyButton } from "./CopyButton";
import { comeBackToApp, inDesktopApp } from "./desktopApp";
import { store } from "./store";
import { Button, buttonClass } from "./ui";

/** When a refused sign-in can be tried again, in the person's own time. */
export function retryWords(at: number, now = Date.now(), locale?: string, timeZone?: string): string {
  // Rounded up to the whole minute, so that the time said is never too early.
  const when = new Date(Math.ceil(at / 60_000) * 60_000);
  const time = when.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone });
  const day = (moment: number | Date) => new Date(moment).toLocaleDateString("en-CA", { timeZone });
  return `Or try again after ${time}${day(when) === day(now) ? "" : " tomorrow"}.`;
}

/** The code to type on GitHub, who gets the account, and which account GitHub connects. */
export function SignInCode({ code, address, target, onOpen }: {
  code: string;
  address: string;
  /** Who gets the account, such as a workspace. Left out where the account is only added to Catervas. */
  target?: string;
  onOpen: (event: MouseEvent) => void;
}) {
  return (
    <>
      <p>Enter this code on GitHub to connect{target ? ` an account to ${target}` : ""}.</p>
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-[22px] font-medium tracking-[0.12em]">{code}</p>
        <CopyButton text={code} label="Copy code" words="Copy code" />
      </div>
      <p className="text-ink-2 [overflow-wrap:anywhere]">
        {`GitHub connects the account that your browser is signed in to. For a different account, open ${address.replace(/^https?:\/\//, "")} in a private window.`}
      </p>
      <a href={address} target="_blank" rel="noreferrer" className={buttonClass({ variant: "primary" })} onClick={onOpen}>
        Open GitHub
      </a>
    </>
  );
}

/** GitHub approves a person and grants repository access separately. Keep the tab
 * opened by their click so that the second step needs no new pop-up. */
export function useGitHubSignIn(
  onReady: (account: GitHubAccount) => void,
  start = false,
  /** Who gets the account: its id, and the words that name it on the card. Left out in Settings. */
  target?: { id: string; words: string },
) {
  const [attempt, setAttempt] = useState<SignInAttempt>();
  const [account, setAccount] = useState<GitHubAccount>();
  const [installUrl, setInstallUrl] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [retry, setRetry] = useState(0);
  const tab = useRef<Window | null>(null);
  const opened = useRef(false);
  const started = useRef(false);
  const ready = useEffectEvent(onReady);
  /** The sign-in that this card waits for. */
  const held = useRef<string | undefined>(undefined);
  /** Counts each time the card lets go, so that an answer that comes late is let go too. */
  const round = useRef(0);

  // Tell Catervas that nobody waits for this code any more, so that the next sign-in can show it.
  function letGo() {
    round.current++;
    if (held.current) store.releaseGitHubSignIn(held.current);
    held.current = undefined;
  }

  function clear() {
    letGo();
    tab.current = null;
    opened.current = false;
    setAttempt(undefined);
    setAccount(undefined);
    setInstallUrl(undefined);
    setProblem(undefined);
  }

  async function begin() {
    clear();
    const mine = round.current;
    setStarting(true);
    const answer = await store.beginGitHubSignIn(target?.id ?? null);
    if (mine !== round.current) {
      if (answer && "id" in answer) store.releaseGitHubSignIn(answer.id);
      return;
    }
    setStarting(false);
    if (!answer) return;
    if ("refused" in answer) {
      setProblem(answer.retryAt === null ? answer.refused : `${answer.refused} ${retryWords(answer.retryAt)}`);
    } else {
      held.current = answer.id;
      setAttempt(answer);
    }
  }

  // Closing the window of the card, leaving the page or reloading it lets go as Cancel does.
  const leave = useEffectEvent(() => {
    clear();
    setStarting(false);
  });
  useEffect(() => {
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      letGo();
      // React can run this effect again for the same card, which then starts again.
      started.current = false;
    };
  }, []);

  useEffect(() => {
    if (start && !started.current) {
      started.current = true;
      void begin();
    }
  }, [start]);

  useEffect(() => {
    if (!attempt || account || problem) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(id: string) {
      const result = await store.checkGitHubSignIn(id);
      if (cancelled) return;
      if (!result || result.status === "failed") setProblem(result?.error ?? "GitHub did not confirm the sign-in.");
      else if (result.account) setAccount(result.account);
      else timer = setTimeout(() => void poll(id), 2000);
    }
    timer = setTimeout(() => void poll(attempt.id), 2000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [attempt, account, problem]);

  useEffect(() => {
    if (!account || problem) return;
    let cancelled = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const signedIn = account;
    const deadline = Date.now() + 10 * 60_000;
    async function check() {
      if (busy || cancelled) return;
      busy = true;
      clearTimeout(timer);
      const result = await store.githubInstallation(signedIn.id);
      if (cancelled) return;
      if ("error" in result) return setProblem(result.error);
      const url = result.answer.installUrl;
      if (!url) {
        clear();
        comeBackToApp();
        ready(signedIn);
        return;
      }
      setInstallUrl(url);
      if (!opened.current) {
        opened.current = true;
        try {
          // The person is still in the browser, where the second step follows the first by itself.
          if (inDesktopApp()) window.open(url, "_blank");
          else if (tab.current && !tab.current.closed) tab.current.location.href = url;
        } catch {
          // GitHub or the browser can isolate the tab. The link below stays available.
        }
      }
      if (Date.now() >= deadline) return setProblem("GitHub did not confirm installation yet.");
      busy = false;
      timer = setTimeout(check, 5000);
    }
    void check();
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [account, retry, problem]);

  const panel = starting ? <p role="status">Contacting GitHub…</p> : attempt || account || problem ? (
    <div className="max-w-md space-y-2 rounded-md bg-sunken px-3.5 py-3 text-[13px]">
      {problem ? (
        <p role="alert">{problem}</p>
      ) : installUrl ? (
        <>
          <p>Choose repositories on GitHub and approve access for Catervas.</p>
          <a href={installUrl} target="_blank" rel="noreferrer" className={buttonClass({ variant: "primary" })}>
            Install Catervas
          </a>
          <p role="status">GitHub has not confirmed access yet. Some organizations require an administrator’s approval.</p>
        </>
      ) : account ? <p role="status">Checking access for {account.login}…</p> : attempt && (
        <SignInCode code={attempt.userCode} address={attempt.verificationUri} target={target?.words}
          onOpen={event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            // The desktop app hands the link to the browser and keeps no tab. A second try here opened the page twice.
            if (inDesktopApp()) return;
            // Only retain a tab for the GitHub device page. Other providers keep the isolated link.
            if (attempt.verificationUri !== "https://github.com/login/device") return;
            const child = window.open(attempt.verificationUri, "_blank");
            if (!child) return;
            event.preventDefault();
            tab.current = child;
          }} />
      )}
      <div className="flex flex-wrap gap-2">
        {(problem || installUrl) && (
          <Button variant="plain" onClick={() => {
            if (!account) return void begin();
            setProblem(undefined);
            setRetry(n => n + 1);
          }}>{account ? "Check again" : "Try again"}</Button>
        )}
        <Button variant="quiet" onClick={clear}>Cancel</Button>
      </div>
    </div>
  ) : null;
  return { panel, begin, chooseAccount: setAccount };
}
