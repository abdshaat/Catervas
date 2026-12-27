import { Bell } from "lucide-react";
import { useState } from "react";
import { inDesktopApp } from "./desktopApp";
import { noticePermission, setNoticeChoice, switchNoticesOn, useNoticeChoice } from "./notices";
import type { NoticeEvent } from "./noticesLogic";
import { Section } from "./Settings";
import { store } from "./store";
import { Switch } from "./ui";

const EVENTS: { id: NoticeEvent; label: string }[] = [
  { id: "asks", label: "An agent asks you something" },
  { id: "failed", label: "Work fails or stops" },
  { id: "done", label: "Work finishes" },
];

/** Why no notice can come here, or null where the person can switch notices on. */
function whyNot(permission: ReturnType<typeof noticePermission>): string | null {
  if (inDesktopApp()) return "The Catervas app does not show notices yet. To get them, open Catervas in your browser.";
  if (permission === "unsupported") return "This browser cannot show notices here.";
  if (permission === "denied") return "Your browser blocks notices from Catervas. To allow them, open the site settings beside the address, allow Notifications, then load the page again.";
  return null;
}

function Row({ label, on, disabled, onChange }: { label: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <span className={`text-[13px] ${disabled ? "text-ink-3" : "text-ink"}`}>{label}</span>
      <Switch label={label} on={on} disabled={disabled} onChange={onChange} />
    </div>
  );
}

/** The part "Notices" of the settings. */
export function NoticesSettings() {
  const choice = useNoticeChoice();
  const [, setAsked] = useState<NotificationPermission | null>(null);
  const permission = noticePermission();
  const blocked = whyNot(permission);
  const on = choice.on && permission === "granted" && !blocked;
  return (
    <Section title="Notices" icon={<Bell size={15} aria-hidden />} hint="Your browser tells you while no Catervas tab is in front.">
      <div className="max-w-md pt-2">
        <Row
          label="Notices in this browser"
          on={on}
          disabled={blocked !== null}
          onChange={(next) => (next ? void switchNoticesOn().then(setAsked) : setNoticeChoice({ on: false }))}
        />
        <div className="border-t border-line pt-1">
          {EVENTS.map((event) => (
            <Row key={event.id} label={event.label} on={choice[event.id]} disabled={!on} onChange={(next) => setNoticeChoice({ [event.id]: next })} />
          ))}
        </div>
      </div>
      {blocked && (
        <p role="status" className="mt-2 text-[12px] text-ink-2">
          {blocked}
        </p>
      )}
      <p className="mt-2 text-[12px] text-ink-3">A notice names the workspace and the thread. It never shows a message or a command.</p>
    </Section>
  );
}

/** One quiet line in Waiting on you, for a person who can switch notices on and did not. */
export function NoticesOffer() {
  const { on } = useNoticeChoice();
  if (on || whyNot(noticePermission()) !== null) return null;
  return (
    <p className="mb-4 text-[12px] text-ink-3">
      Catervas can tell you when you are in another window.{" "}
      <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => store.showGlobalSettings("notices")}>
        Set up notices
      </button>
    </p>
  );
}
