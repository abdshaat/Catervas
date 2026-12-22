import { useEffect, useState } from "react";
import { Check, Mail, X } from "lucide-react";
import type { AgentView } from "@catervas/daemon";
import type { ChatItem } from "./chat";
import { loadMailAccounts, mailPath, type Provider } from "./PersonalMail";
import { Button } from "./ui";
import { call } from "./store";

/*
 * The question about one email action, as a card in the chat where the agent asks (owner, 22 December 2026: one
 * question, in the chat, with nothing that opens over the page). It takes no focus, so the person can go on writing.
 */

export type MailReview = {
  idOfReview: string;
  address: string;
  action: "search" | "read" | "send";
  query?: string;
  id?: string;
  /** What Google itself asks, when it wants its own yes for the same action. */
  google?: string;
  /** What the email is known by, from the search that found it. */
  about?: { subject: string; from?: string };
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body?: string;
  replyTo?: string;
};
export type MailAnswer = { allow: boolean; always?: boolean };

const NAMES = { gmail: "Gmail", outlook: "Outlook" };

/** What the agent wants to do, after its name. */
function wish(review: MailReview, service: Provider): string {
  if (review.google) return `needs one more yes, because ${service === "gmail" ? "Google" : "Microsoft"} asks too`;
  if (review.action === "send") return review.replyTo ? "wants to send this reply" : "wants to send this email";
  return review.action === "read" ? `wants to read an email in ${NAMES[service]}` : `wants to search your ${NAMES[service]} email`;
}

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-14 shrink-0 text-ink-3">{name}</dt>
      <dd className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function MailCard({
  agentName,
  service,
  review,
  busy,
  error,
  answer,
}: {
  agentName: string;
  service: Provider;
  review: MailReview;
  busy: boolean;
  error: string;
  answer: (answer: MailAnswer) => void;
}) {
  const send = review.action === "send";
  return (
    <div role="group" aria-label={`Question from ${agentName} about your email`} className="panel pop-in px-4 py-3.5">
      <p className="flex items-start gap-2.5 text-[14px] text-ink">
        <Mail size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{agentName}</span> {wish(review, service)}
        </span>
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-wait" />
      </p>
      <div className="mt-3 rounded-lg bg-sunken px-3 py-2.5 text-[13px]">
        <dl className="space-y-1">
          <Line name={send ? "From" : "Mailbox"}>{review.address}</Line>
          {review.action === "search" && <Line name="For">{review.query}</Line>}
          {review.action === "read" && review.about && (
            <>
              <Line name="Subject">{review.about.subject}</Line>
              {review.about.from && <Line name="From">{review.about.from}</Line>}
            </>
          )}
          {send && (
            <>
              <Line name="To">{review.to?.join(", ")}</Line>
              {review.cc && review.cc.length > 0 && <Line name="Cc">{review.cc.join(", ")}</Line>}
              {review.bcc && review.bcc.length > 0 && <Line name="Bcc">{review.bcc.join(", ")}</Line>}
              {review.replyTo && review.about && <Line name="Reply to">{review.about.subject}</Line>}
              <Line name="Subject">
                <span className="font-medium">{review.subject}</span>
              </Line>
            </>
          )}
        </dl>
        {send && (
          <p className="mt-2.5 max-h-72 overflow-y-auto border-t border-line-mid pt-2.5 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]" tabIndex={0} aria-label="The text of the email">
            {review.body}
          </p>
        )}
        {review.google && <p className="mt-2.5 border-t border-line pt-2.5 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{review.google}</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => answer({ allow: true })}>
          {send && !review.google ? "Send" : "Allow"}
        </Button>
        {!send && !review.google && (
          <Button disabled={busy} onClick={() => answer({ allow: true, always: true })}>
            Allow reading in this chat
          </Button>
        )}
        <Button disabled={busy} onClick={() => answer({ allow: false })}>
          {send ? "Don't send" : "Don't allow"}
        </Button>
      </div>
      <p className="mt-2.5 text-[12px] text-ink-3">
        {error ? <span role="alert" className="text-fail-ink">{error}</span> : send ? `To change it, choose Don't send and tell ${agentName} what to change.` : `What ${agentName} reads goes to its AI model.`}
      </p>
    </div>
  );
}

/** An email question in its place in the chat: the card while it waits, and one quiet line afterwards. */
export function MailApproval({ item, agent, sessionId }: { item: Extract<ChatItem, { kind: "permission" }>; agent: AgentView; sessionId: string | null }) {
  const waits = item.choice === undefined;
  const [found, setFound] = useState<{ service: Provider; review: MailReview } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!waits || !sessionId) return;
    let active = true;
    loadMailAccounts(agent, sessionId).then(
      (accounts) => {
        if (!active) return;
        const service = (["gmail", "outlook"] as const).find((each) => accounts[each].review && item.id.endsWith(accounts[each].review.idOfReview));
        setFound(service ? { service, review: accounts[service].review! } : null);
        setError(service ? "" : "Catervas cannot show this email now.");
      },
      (problem: Error) => active && setError(problem.message),
    );
    return () => {
      active = false;
    };
  }, [agent.id, sessionId, item.id, waits, attempt]);
  if (!waits) {
    const allowed = item.choice === "allow";
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {allowed ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {allowed ? `You let ${agent.name} ${item.tool}.` : item.choice === null ? `Nobody answered, so ${agent.name} did not ${item.tool}.` : `You did not let ${agent.name} ${item.tool}.`}
        </span>
      </p>
    );
  }
  if (!found) {
    return (
      <div className="panel px-4 py-3.5 text-[14px]" role="group" aria-label={`Question from ${agent.name} about your email`}>
        <p>
          <span className="font-medium">{agent.name}</span> wants to {item.tool}
        </p>
        {error && (
          <p className="mt-2 flex flex-wrap items-center gap-2" role="alert">
            {error}
            <Button dense onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </p>
        )}
      </div>
    );
  }
  async function answer({ allow, always }: MailAnswer) {
    if (!found || busy) return;
    setBusy(true);
    setError("");
    try {
      await call("POST", mailPath(agent), { action: "answer", provider: found.service, thread: sessionId, id: found.review.idOfReview, allow, ...(always && { always }) });
      // The card stays, with its buttons off, until the chat says that the question is answered.
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }
  return <MailCard agentName={agent.name} service={found.service} review={found.review} busy={busy} error={error} answer={(given) => void answer(given)} />;
}
