import type { AgentView } from "@catervas/daemon";
import { Check, ChevronDown, CircleAlert, ExternalLink, Info, Plus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { ServiceLogo } from "./Catalog";
import { listWords } from "./claudeConnectorsLogic";
import { claudeLogo } from "./claudeLogo";
import { Button } from "./ui";

/*
 * The parts that the tabs Claude Connectors and ChatGPT Connectors share: the connectors of an account that the person
 * has with the maker of the agent's program (owner, 22 December 2026).
 */

/** How many popular connectors show before "Show all". */
const FIRST_ROWS = 12;

/** A connector that people use often, whatever the account. */
export interface WellKnownConnector {
  id: string;
  name: string;
  /** The key of its logo in claudeLogo.ts. */
  logo: string;
  about: string;
}

export function AccountMark({ src, size = 40, children }: { src?: string; size?: number; children?: ReactNode }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-lg border border-line bg-canvas" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" width={size * 0.56} height={size * 0.56} /> : children}
    </span>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-[13px] text-pretty text-fail-ink">
      <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2">
      <Info size={13} aria-hidden className="mt-[3px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** The logos of the first popular connectors, before the sign-in. */
export function SomeLogos({ connectors, last }: { connectors: readonly WellKnownConnector[]; /** They close the panel. */ last?: boolean }) {
  // Outlook, Teams and SharePoint share one logo.
  const some = connectors.filter((each, at) => connectors.findIndex((one) => one.logo === each.logo) === at).slice(0, FIRST_ROWS);
  return (
    <ul aria-label="Some of the connectors" className={`flex flex-wrap gap-2 border-line px-5 py-4 ${last ? "justify-center border-t" : "border-b"}`}>
      {some.map((each) => (
        <li key={each.id} title={each.name}>
          <span className="sr-only">{each.name}</span>
          <ServiceLogo name={each.name} src={claudeLogo(each.logo)} size={36} />
        </li>
      ))}
    </ul>
  );
}

export function Steps({ steps }: { steps: [title: string, text: string][] }) {
  return (
    <ol className="grid gap-x-6 gap-y-4 px-5 py-5 @2xl:grid-cols-3">
      {steps.map(([title, text], at) => (
        <li key={title} className="flex gap-3">
          <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-line-mid text-[12px] font-medium text-ink-2">
            {at + 1}
          </span>
          <span className="min-w-0">
            <span className="block text-[13px] leading-6 font-medium [overflow-wrap:anywhere]">{title}</span>
            <span className="block text-[12px] text-pretty text-ink-3">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What the person's last visit to the maker's site switched on. */
export function JustAdded({ names, agent, onSwitchOff }: { names: string[]; agent: AgentView; onSwitchOff: () => void }) {
  if (names.length === 0) return null;
  return (
    <div role="status" className="pop-in flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[13px]">
      <Check size={15} aria-hidden className="shrink-0 text-run-ink" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {listWords(names)} {names.length === 1 ? "is" : "are"} on for {agent.name}.
      </span>
      <Button dense variant="quiet" onClick={onSwitchOff}>
        Switch off
      </Button>
    </div>
  );
}

/** The connectors that people use most and this account does not have, and the way to all the others. */
export function PopularConnectors<Each extends WellKnownConnector>({ agent, maker, site, mark, connectors, onChoose, onAll }: {
  agent: AgentView;
  /** Whose account it is, such as "Claude". */
  maker: string;
  /** Where the person connects them, such as "claude.ai". */
  site: string;
  mark: ReactNode;
  connectors: readonly Each[];
  onChoose: (each: Each) => void;
  onAll: () => void;
}) {
  const [all, setAll] = useState(false);
  const headingId = useId();
  const shown = all ? connectors : connectors.slice(0, FIRST_ROWS);
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div>
        <h2 id={headingId} className="text-[15px] font-semibold">
          Popular with {maker}
        </h2>
        <p className="text-[12px] text-pretty text-ink-3">Press one to connect it at {site}. When you come back, it is on for {agent.name}.</p>
      </div>
      {shown.length > 0 && (
        <ul className="grid gap-2 @lg:grid-cols-2">
          {shown.map((each) => (
            <li key={each.id}>
              <button
                type="button"
                onClick={() => onChoose(each)}
                aria-label={`Connect ${each.name} at ${site}`}
                className="press group flex w-full items-center gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5 text-left hover:border-line-strong hover:bg-hover"
              >
                <ServiceLogo name={each.name} src={claudeLogo(each.logo)} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] leading-5 font-medium">{each.name}</span>
                  <span className="block truncate text-[12px] leading-5 text-ink-3" title={each.about}>
                    {each.about}
                  </span>
                </span>
                <Plus size={16} aria-hidden className="shrink-0 text-ink-3 group-hover:text-ink" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!all && connectors.length > FIRST_ROWS && (
        <Button variant="quiet" icon={<ChevronDown size={14} aria-hidden />} onClick={() => setAll(true)}>
          Show all {connectors.length}
        </Button>
      )}
      <button
        type="button"
        onClick={onAll}
        className="press flex w-full items-center gap-3 rounded-lg border border-dashed border-line-strong px-4 py-3.5 text-left hover:border-ink hover:bg-hover"
      >
        {mark}
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] leading-5 font-medium">Add more connectors from {maker}</span>
          <span className="block text-[12px] leading-5 text-pretty text-ink-3">Open the whole directory at {site}, and connect any service there.</span>
        </span>
        <ExternalLink size={16} aria-hidden className="shrink-0 text-ink-2" />
      </button>
    </section>
  );
}
