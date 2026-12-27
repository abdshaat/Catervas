import { Power } from "lucide-react";
import { useEffect, useState } from "react";
import type { AutostartView } from "@catervas/daemon";
import { Section } from "./Settings";
import { store } from "./store";
import { Switch } from "./ui";

/** Settings, Start with this computer: after a restart, agents and jobs run again without a start by hand. */
export function StartWithComputer() {
  const [view, setView] = useState<AutostartView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // A service from before this switch knows no such address, and then nothing is shown.
    void store.autostart().then(setView, () => undefined);
  }, []);

  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setView(await store.setAutostart(on));
    } catch (failed) {
      setError((failed as Error).message);
    }
    setBusy(false);
  };

  if (!view) return null;
  const words = view.why ?? view.note;
  return (
    <Section title="Start with this computer" icon={<Power size={15} aria-hidden />}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
        <span className="min-w-0 flex-1 basis-56 text-[13px] text-ink-2">Catervas starts when you sign in to this computer.</span>
        <Switch label="Start with this computer" on={view.on} disabled={busy || !view.can} onChange={(on) => void change(on)} />
      </div>
      {words && <p className="text-[12px] text-ink-3 [overflow-wrap:anywhere]">{words}</p>}
      {error && (
        <p role="alert" className="text-[12px] text-danger">
          {error}
        </p>
      )}
    </Section>
  );
}
