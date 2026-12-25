import { CircleUserRound } from "lucide-react";
import { useEffect } from "react";
import { accountWords, onThisComputer } from "./catervasAccountLogic";
import { PersonMark } from "./PersonMark";
import { Section } from "./Settings";
import { store, useCatervas } from "./store";
import { Button, onSinglePress, ConfirmButton } from "./ui";

/**
 * Settings, Catervas account (owner, 21 December 2026). The account is optional: this section offers it and says
 * what it is for, and nothing else in Catervas asks for it. Where no account is offered, nothing is shown.
 */
export function CatervasAccountSection() {
  const { account } = useCatervas();
  const words = accountWords(account, onThisComputer());

  useEffect(() => {
    void store.loadAccount();
    // The person confirms the link in another tab. When they come back to this one, read the account again.
    const read = () => {
      if (document.visibilityState === "visible") void store.loadAccount();
    };
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);

  if (!words.shown) return null;
  return (
    <Section
      title="Catervas account"
      icon={<CircleUserRound size={15} aria-hidden />}
      hint={account?.dashboard ? "This is your main computer. Your agents run here." : account?.linked ? "This computer uses your Catervas account." : "Optional. An account puts your computers in one place."}
      info="A Catervas account is optional. Your agents, files and chats stay on this computer either way. Each phone or browser that signs in to your account can control the agents on this computer, unless you switch that off under Phones and browsers. With an account, you connect Outlook, and later Gmail, with one press, with Catervas's own app and limits for each account. Without an account, you use an app of your own, by numbered steps. Catervas keeps your email address and the name of this computer at catervas.com, and no email."
    >
      {words.problem && (
        <p role="alert" className="mb-2 max-w-prose text-[13px] text-ink-2">
          {words.problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
        {account?.linked && <PersonMark personId={account.email ?? "you"} name={account.name ?? account.email ?? "You"} size={32} />}
        <span className="min-w-0 flex-1 basis-56">
          <span className="block truncate text-[13px] font-medium">{words.line}</span>
          <span className="block text-[12px] text-ink-3 [overflow-wrap:anywhere]">{words.detail}</span>
        </span>
        {words.page && (
          <a className="text-[13px] underline" href={words.page} target="_blank" rel="noreferrer">
            Account page
          </a>
        )}
        {words.action === null ? null : words.action === "sign-in" ? (
          <Button dense onClick={onSinglePress(() => void store.signInAccount())}>
            Sign in
          </Button>
        ) : (
          <ConfirmButton
            dense
            aria-label="Sign out of your Catervas account"
            confirmLabel="Sign out"
            question="Sign out on this computer? Email connections that use Catervas's app stop, and your phones and browsers can no longer reach this computer."
            onConfirm={() => void store.signOutAccount()}
          >
            Sign out…
          </ConfirmButton>
        )}
      </div>
      {onThisComputer() && !account?.dashboard && (
        <Button variant="quiet" dense onClick={onSinglePress(() => void store.signInAccount(true))}>
          Use this as my main computer…
        </Button>
      )}
    </Section>
  );
}
