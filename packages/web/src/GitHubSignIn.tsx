import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { GitHubAccount, SignInAttempt } from "@catervas/daemon";
import { comeBackToApp, inDesktopApp } from "./desktopApp";
import { store } from "./store";
import { Button, buttonClass } from "./ui";

/** GitHub approves a person and grants repository access separately. Keep the tab
 * opened by their click so that the second step needs no new pop-up. */
export function useGitHubSignIn(onReady: (account: GitHubAccount) => void, start = false) {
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

  function clear() {
    tab.current = null;
    opened.current = false;
    setAttempt(undefined);
    setAccount(undefined);
    setInstallUrl(undefined);
    setProblem(undefined);
  }

  async function begin() {
    clear();
    setStarting(true);
    try {
      setAttempt(await store.beginGitHubSignIn());
    } finally {
      setStarting(false);
    }
  }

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

  const panel = starting ? <p role="status">Contacting GitHub…</p> : attempt || account ? (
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
        <>
          <p>Enter this code on GitHub to connect.</p>
          <p className="font-mono text-[22px] font-medium tracking-[0.12em]">{attempt.userCode}</p>
          <a href={attempt.verificationUri} target="_blank" rel="noreferrer" className={buttonClass({ variant: "primary" })}
            onClick={event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              // The desktop app hands the link to the browser and keeps no tab. A second try here opened the page twice.
              if (inDesktopApp()) return;
              // Only retain a tab for the GitHub device page. Other providers keep the isolated link.
              if (attempt.verificationUri !== "https://github.com/login/device") return;
              const child = window.open(attempt.verificationUri, "_blank");
              if (!child) return;
              event.preventDefault();
              tab.current = child;
            }}>
            Open GitHub
          </a>
        </>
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
