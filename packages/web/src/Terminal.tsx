import { terminalNote } from "./agentWords";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import { liveProtocols } from "./pageKey";
import { Button } from "./ui";

/** A colour from the dashboard's own palette, as the terminal library wants it. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * A command line inside the agent's own environment. It is for the things that
 * only work in a terminal, such as a harness's own sign-in, and is never needed
 * for ordinary use.
 *
 * Given a way of signing in, it runs the harness's own setup in place of a
 * command line, and is drawn small enough to sit inside the agent's settings.
 */
export function Terminal({
  agent,
  signIn,
  onEnded,
}: {
  agent: AgentView;
  /** The harness's own setup to run, by the id of that way of signing in. */
  signIn?: string;
  /** Called once when the program in the terminal has ended by itself. */
  onEnded?: () => void;
}) {
  const ending = useRef(onEnded);
  ending.current = onEnded;
  const holder = useRef<HTMLDivElement>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    setEnded(null);
    const terminal = new Xterm({
      fontFamily: '"Geist Mono Variable", ui-monospace, monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: {
        background: token("--color-sunken"),
        foreground: token("--color-ink"),
        cursor: token("--color-ink"),
        selectionBackground: token("--color-line-strong"),
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    fit.fit();

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(
      `${protocol}://${window.location.host}/api/agents/${agent.id}/terminal?cols=${terminal.cols}&rows=${terminal.rows}${
        signIn ? `&signIn=${encodeURIComponent(signIn)}` : ""
      }`,
      liveProtocols(),
    );
    const send = (message: unknown) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data as string);
      if (message.type === "output") {
        terminal.write(message.data);
      }
      else if (message.type === "exit") {
        setEnded(signIn ? "The setup has ended." : "This terminal has ended.");
        ending.current?.();
      }
      else if (message.type === "error") {
        setEnded(message.error);
      }
    };
    socket.onclose = () => {
      setEnded((reason) => reason ?? "This terminal has ended.");
    };
    const typed = terminal.onData((data) => send({ type: "input", data }));
    const resized = terminal.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);
    terminal.focus();

    return () => {
      observer.disconnect();
      typed.dispose();
      resized.dispose();
      socket.onclose = null;
      socket.close();
      terminal.dispose();
    };
  }, [agent.id, attempt, signIn]);

  return (
    <div className={signIn ? "flex h-96 flex-col" : "flex min-h-0 flex-1 flex-col px-4 pb-4 md:px-6"}>
      <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <p className="border-b border-line px-4 py-2 text-[12px] text-ink-2">
          {signIn ? `The agent program's own setup, for ${agent.name} only. Answer its questions here with the keyboard.` : terminalNote(agent)}
        </p>
        <div ref={holder} className="min-h-0 flex-1 bg-sunken px-3 py-2" />
        {ended && (
          <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[13px]">
            <span className="flex-1 text-ink-2">{ended}</span>
            <Button variant="plain" dense onClick={() => setAttempt(attempt + 1)}>
              {signIn ? "Run it again" : "Open a new one"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

