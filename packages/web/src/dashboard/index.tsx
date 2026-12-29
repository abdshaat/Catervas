import { ArrowUpRight } from "lucide-react";
import { createRoot } from "react-dom/client";
import { useState, useEffect } from "react";
import { RemoteError } from "@catervas/remote";
import { Logo, Cato } from "../ui";
import { openWith } from "../theme";
import { connectBrowser, sessionInfo, type BrowserAccess, type Session } from "./browser";
import { fitScreen } from "./page";
import { triedWords, waitWords } from "./waitWords";
import { Workspace } from "./workspace";
import "../styles.css";
import "./remote.css";

// It follows the light or dark setting of the phone, as the phone app does, until the person chooses.
openWith("system");
fitScreen();
function Dashboard() {
  const [ready, setReady] = useState<{ session: Session; access: BrowserAccess } | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [expired, setExpired] = useState(false);
  /** The press of Try again: null before one, then "now" while it looks, then what it found. */
  const [tried, setTried] = useState<string | null>(null);
  useEffect(() => {
    let done = false,
      busy = false;
    const channel = new BroadcastChannel("catervas-session");
    let current: Session | null = null;
    const end = () => {
      if (done) return;
      done = true;
      setReady(null);
      setExpired(true);
      setError("This browser no longer has access.");
    };
    channel.onmessage = (event) => {
      if (event.data === current?.id) end();
    };
    async function check() {
      if (done || busy) return;
      busy = true;
      try {
        const session = await sessionInfo();
        if (done) return;
        if (current && current.id !== session.id) return end();
        if (
          !current ||
          JSON.stringify(current.main) !== JSON.stringify(session.main) ||
          JSON.stringify(current.devices) !== JSON.stringify(session.devices)
        ) {
          const access = await connectBrowser(session);
          if (done) return;
          if (!session.registered) {
            const registered = await sessionInfo();
            if (done) return;
            if (registered.id !== session.id) return end();
            session.devices = registered.devices;
            session.registered = true;
          }
          current = session;
          setReady({ access, session });
          // The answer to an earlier press is old news when this screen comes back later.
          if (session.main?.key) setTried(null);
        }
        setError("");
      } catch (e) {
        if (done) return;
        if (e instanceof RemoteError && e.status === 401) return end();
        if (e instanceof RemoteError && e.status === 410) {
          setReady(null);
          setError("Web access is unavailable. Open Catervas on your main computer to continue.");
          return;
        }
        setError(e instanceof RemoteError ? e.message : "Catervas cannot check your account. Check your connection and browser storage.");
      } finally {
        busy = false;
        if (!done) setTried((before) => (before === "now" ? triedWords(new Date()) : before));
      }
    }
    void check();
    const timer = setInterval(() => void check(), 12000);
    const focus = () => void check();
    window.addEventListener("focus", focus);
    return () => {
      done = true;
      channel.close();
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [attempt]);
  if (ready?.session.main?.key && ready.session.main.version === 1)
    return <Workspace key={ready.session.id + ready.session.main.id + ready.session.main.key} {...ready} problem={error} />;
  const main = ready?.session.main;
  const waits = waitWords(main ?? null);
  // The same picture as before the page has its programs (remote.css), so that nothing jumps on a quick start.
  if (!ready && !error && !expired)
    return (
      <main className="desk-wait desk-opens">
        <Cato program="brand" size={64} />
        <p role="status">Opening Catervas…</p>
      </main>
    );
  return (
    <main className="desk-wait">
      <Logo size={24} />
      <section>
        <Cato program="brand" size={68} alive />
        <h1>
          {expired
            ? "Sign in again"
            : error || !ready
              ? "Connection interrupted"
              : (waits?.title ?? "Connect your main computer")}
        </h1>
        <p role="status">
          {error ||
            (ready && (waits?.text ?? (
                  <>
                    Open Catervas on the computer that will run your agents. Sign in as <strong>{ready.session.email}</strong>.
                    {" "}This page will connect automatically.
                  </>
                )))}
        </p>
        {tried && !expired && <p role="status">{tried === "now" ? "Checking…" : tried}</p>}
        {ready && !main && (
          <a className="primary" href="https://docs.catervas.com/guide/getting-started" target="_blank" rel="noopener noreferrer">
            Installation guide <ArrowUpRight size={16} aria-hidden />
          </a>
        )}
        {expired ? <a className="primary" href="/dashboard/login">Sign in</a> : (main || error) && (
          <button
            onClick={() => {
              setTried("now");
              retry((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
        {ready && (
          <button className="quiet" onClick={() => void ready.access.remove(ready.session.id).catch(() => setError("Sign-out failed. Try again."))}>Sign out</button>
        )}
      </section>
    </main>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(<Dashboard />);
window.addEventListener("pagehide", () => root.unmount());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
