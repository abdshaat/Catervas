import { ArrowRight, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceColour } from "@catervas/core";
import { newSignInTab, showSignInPage } from "./desktopApp";
import { PersonMark } from "./PersonMark";
import { store, useCatervas } from "./store";
import { Button, onSinglePress, Cato, Logo } from "./ui";

/**
 * The first screen of a new Catervas (owner, 21 December 2026): sign in or make an account, or continue without one.
 * The account is optional, and nothing is asked of catervas.com until the person presses Sign in. The sign-in itself
 * happens on the account pages, in the browser. The same screen suits a phone and a desktop window.
 */
export function AccountStart({ onDone, resume = false }: { resume?: boolean; onDone: (signedIn: boolean) => void }) {
  const { account } = useCatervas();
  const [waiting, setWaiting] = useState(resume);
  const heading = useRef<HTMLHeadingElement>(null);
  const linked = account?.linked === true;
  const step = account?.remote ? "remote" : linked ? "linked" : waiting ? "waiting" : "ask";
  // Each step replaces the last, so its heading is read out and the keyboard starts from there. The first is not one.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step) heading.current?.focus();
    shown.current = step;
  }, [step]);

  async function signIn() {
    setWaiting(await store.signInAccount());
  }

  const words = {
    ask: {
      title: "Welcome to Catervas",
      lead: "Catervas runs AI agents on your computer. Each project gets its own workspace and its own agent, and nothing goes from one project to another.",
    },
    remote: { title: "Open your dashboard", lead: "Your agents run on your main computer. This device opens the conversation in your browser." },
    waiting: {
      title: "Finish in your browser",
      lead: "Enter the code in the new tab. If you already have a main computer, your dashboard opens in that tab. You can close this one.",
    },
    linked: {
      title: account?.name ? `Hello, ${account.name.split(" ")[0]}` : "You are signed in",
      lead: "This computer is linked to your account. Next, set up your first project.",
    },
  }[step];

  return (
    <main className="fade-in h-full overflow-y-auto lg:grid lg:grid-cols-[1fr_1.08fr]">
      <div className="flex flex-col px-5 pt-6 pb-8 md:px-10 lg:min-h-full">
        <Logo size={24} />
        <div className="my-auto w-full max-w-[384px] self-center py-10">
          <h1
            ref={heading}
            tabIndex={-1}
            className="font-display text-[32px] leading-[1.1] font-semibold tracking-[-0.025em] text-balance text-ink !outline-none md:text-[38px]"
          >
            {words.title}
          </h1>
          <p className="mt-3 text-[16px] leading-relaxed text-ink-2">{words.lead}</p>
          {account?.problem && (
            <p role="alert" className="mt-3 text-[14px] text-fail-ink">
              {account.problem}
            </p>
          )}
          <div className="mt-7 flex flex-col gap-2.5 [&_button]:min-h-11 [&_button]:w-full [&_button]:justify-center [&_button]:text-[15px]">
            {step === "ask" && (
              <>
                <Button variant="primary" onClick={onSinglePress(() => void signIn())}>
                  Sign in or create an account
                </Button>
                <Button onClick={() => onDone(false)}>Continue without an account</Button>
              </>
            )}
            {step === "remote" && account?.page && (
              <>
                <Button variant="primary" onClick={() => showSignInPage(newSignInTab(), account.page + "/dashboard")}>
                  Open dashboard
                </Button>
                <Button variant="quiet" onClick={() => onDone(false)}>
                  Use this computer without an account
                </Button>
              </>
            )}
            {step === "waiting" && (
              <>
                <Button onClick={onSinglePress(() => void signIn())}>Open the sign-in page again</Button>
                <Button variant="quiet" onClick={() => onDone(false)}>
                  Continue without an account
                </Button>
              </>
            )}
            {step === "linked" && (
              <Button variant="primary" icon={<ArrowRight size={16} aria-hidden />} onClick={() => onDone(true)}>
                Set up your first project
              </Button>
            )}
          </div>
          {step === "ask" && (
            <p className="mt-4 text-[13px] leading-relaxed text-ink-3">
              An account is optional. With one, you reach your agents from another device, and this computer becomes your main computer. You can also sign in later in Settings.
            </p>
          )}
        </div>
      </div>
      <aside className="account-stage m-3 flex flex-col items-center justify-center gap-10 rounded-[28px] px-5 py-10 lg:my-4 lg:mr-4 lg:ml-0">
        <AccountPicture
          linked={linked}
          name={account?.name ?? account?.email ?? null}
          email={account?.email ?? null}
          computer={account?.remote ? "Main computer" : (account?.computer ?? "This computer")}
        />
        <div className="max-w-[400px] text-center">
          <h2 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-balance text-ink md:text-[25px]">
            Your agents stay on your main computer.
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-balance text-ink-2">
            Keep your main computer awake and Catervas open. Your files and model sign-ins stay there.
          </p>
        </div>
      </aside>
    </main>
  );
}

const PROJECTS: { name: string; colour: WorkspaceColour }[] = [
  { name: "Website", colour: "teal" },
  { name: "Client work", colour: "violet" },
  { name: "Bookkeeping", colour: "ochre" },
];

/** The person, the line and the computer with an agent for each project. The projects are examples. */
function AccountPicture({ linked, name, email, computer }: { linked: boolean; name: string | null; email: string | null; computer: string }) {
  return (
    <div className="flex w-full max-w-[400px] flex-col items-center" role="img" aria-label={`A drawing: your account ${linked ? "is linked" : "is not linked"} to this computer, where each project has its own agent.`}>
      <div className="account-card flex max-w-full items-center gap-3 !rounded-full py-3 pr-5 pl-3">
        {linked && name ? (
          <PersonMark personId={email ?? name} name={name} size={42} />
        ) : (
          <span className="inline-flex size-[42px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-line-strong text-ink-3">
            <UserRound size={19} aria-hidden />
          </span>
        )}
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[15px] font-medium text-ink">{linked && name ? name : "You"}</span>
          <span className="block truncate text-[14px] text-ink-3">{linked && email && email !== name ? email : "Your Catervas account"}</span>
        </span>
      </div>
      <div className="account-line" data-linked={linked ? "yes" : "no"} />
      <div className="account-card w-full overflow-hidden">
        <div className="flex items-center border-b border-line px-4 py-3">
          <span className="flex gap-1.5">
            {[0, 1, 2].map((dot) => (
              <i key={dot} className="size-[9px] rounded-full border border-line-mid bg-sunken" />
            ))}
          </span>
          <span className="mx-auto truncate pr-[39px] text-[13px] font-medium text-ink-2">{computer}</span>
        </div>
        {PROJECTS.map((project) => (
          <div key={project.name} className="flex items-center gap-3.5 border-line px-4 py-3 not-last:border-b">
            <Cato program="brand" workspaceColour={project.colour} size={38} alive />
            <span className="flex-1 text-[15px] font-medium text-ink">{project.name}</span>
            <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2">
              <i className="size-[7px] rounded-full bg-run" />
              Ready
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
