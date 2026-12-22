import { ExternalLink, LoaderCircle } from "lucide-react";
import { useState } from "react";
import type { HarnessView } from "@catervas/daemon";
import { LOGOS } from "./logos";
import { store, useCatervas } from "./store";
import { Button } from "./ui";

/**
 * A harness's mark on a small neutral tile, in the interface's own ink, only to
 * say which program it is. A harness Catervas has no mark for shows its first letter.
 */
export function HarnessLogo({ harness, size = 36 }: { harness: Pick<HarnessView, "id" | "name">; size?: number }) {
  const outline = LOGOS[harness.id];
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line-mid bg-raised text-ink"
      style={{ width: size, height: size }}
    >
      {outline ? (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
          <path d={outline} />
        </svg>
      ) : (
        <span className="font-display font-semibold text-ink-2" style={{ fontSize: size * 0.42 }}>
          {harness.name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

/**
 * A harness that is not on this machine. Catervas offers to install it with the
 * fixed command its makers publish, after showing that command and asking;
 * then it looks again, and the harness moves up to the installed list.
 */
export function MissingHarness({ harness }: { harness: HarnessView }) {
  const [step, setStep] = useState<"idle" | "confirm" | "installing">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const canInstall = harness.install !== null && harness.supported;
  async function install() {
    setStep("installing");
    setProblem(null);
    const failed = await store.installHarness(harness.id);
    setStep("idle");
    setProblem(failed);
  }
  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-3">
        <HarnessLogo harness={harness} />
        <div className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold">{harness.name}</span>
          <p className="text-[12px] text-ink-2">{harness.supported ? "Not found on this machine." : harness.reason}</p>
        </div>
        {harness.install && (
          <a
            href={harness.install.docs}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-hover hover:text-ink max-sm:hidden"
          >
            How to install
            <ExternalLink size={12} aria-hidden />
          </a>
        )}
        {canInstall && step === "idle" && <Button onClick={() => setStep("confirm")}>Install</Button>}
        {step === "installing" && (
          <span role="status" className="inline-flex items-center gap-2 text-[13px] text-ink-2">
            <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
            Installing…
          </span>
        )}
      </div>
      {step === "confirm" && harness.install && (
        <div className="pop-in border-t border-line bg-sunken px-4 py-3">
          <p className="text-[13px] font-medium">Install {harness.name} on this computer?</p>
          <p className="mt-0.5 text-[13px] text-pretty text-ink-2">
            Catervas runs this command for you. It downloads {harness.name} from its makers on the internet and can take a few
            minutes.
          </p>
          <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-ink">
            {harness.install.command}
          </pre>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => setStep("idle")}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void install()}>
              Install {harness.name}
            </Button>
          </div>
        </div>
      )}
      {step === "installing" && (
        <p className="border-t border-line bg-sunken px-4 py-2.5 text-[12px] text-ink-2">
          This can take a few minutes. You can keep using Catervas.
        </p>
      )}
      {problem && (
        <div role="alert" className="border-t border-line bg-fail-soft px-4 py-2.5 text-[12px] text-pretty text-fail-ink">
          {problem}{" "}
          {harness.install && (
            <a href={harness.install.docs} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              Read {harness.name}&rsquo;s instructions
            </a>
          )}
        </div>
      )}
    </li>
  );
}

/** Said where an agent is to be made and no agent program is on this computer. */
export const NO_PROGRAM_WORDS = "An agent needs an agent program, and none is on this computer yet. Install one here:";

/**
 * The agent programs that Catervas can install here, each with its Install button, for a place where an agent is to be
 * made and no program is on this computer. Once one is installed, the place offers it by itself.
 */
export function InstallPrograms({ className = "" }: { className?: string }) {
  const { harnesses } = useCatervas();
  const missing = harnesses.filter((harness) => !harness.installed && harness.supported);
  return (
    <div className={className}>
      <p className="text-[13px] text-pretty text-ink-2">{NO_PROGRAM_WORDS}</p>
      <ul className="panel mt-2 divide-y divide-line overflow-hidden">
        {missing.map((harness) => (
          <MissingHarness key={harness.id} harness={harness} />
        ))}
      </ul>
    </div>
  );
}
