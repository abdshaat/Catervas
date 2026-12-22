import { Smartphone } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { onThisComputer } from "./catervasAccount";
import { phoneSeen, phonesLine, qrPath, timeLeft } from "./phones";
import { Section } from "./Settings";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

/**
 * Settings, Phones (owner, 21 December 2026): a person reaches the agents of this computer from their phone. It is off
 * until they switch it on. A phone is added with a code shown here, on the computer's own screen, and in no other way.
 */
export function PhonesSection() {
  const { phones, account } = useCatervas();
  const [code, setCode] = useState<{ text: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const showing = code !== null;

  // The daemon tells nobody of a change here, so the section looks: often while a code waits, else now and then.
  useEffect(() => {
    void store.loadPhones();
    const timer = setInterval(
      () => {
        setNow(Date.now());
        void store.loadPhones();
      },
      showing ? 1_500 : 10_000,
    );
    return () => clearInterval(timer);
  }, [showing, account?.linked]);

  // The code is gone when a phone used it, when its time ended, or when phones were switched off.
  const ended = code !== null && phones !== null && phones.pairingUntil !== code.until;
  useEffect(() => {
    if (ended) setCode(null);
  }, [ended]);

  // A code left on the screen when the person goes elsewhere still opens this computer to whoever saw it.
  useEffect(() => () => void (showing && store.endPhonePairing()), [showing]);

  if (!phones?.offered) return null;
  const here = onThisComputer();
  return (
    <Section
      title="Phones"
      icon={<Smartphone size={15} aria-hidden />}
      hint="Talk to your agents from your phone. They stay on this computer."
      info="Your phone reaches this computer through catervas.com. The messages between them are encrypted, so catervas.com cannot read them, and it keeps none. A phone can read your threads, send messages, answer questions, approve actions, and start or stop an agent. It cannot reach your keys, your connections or your settings. This computer must be on, awake and online."
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
        <span className="min-w-0 flex-1 basis-56 text-[13px] text-ink-2">{phonesLine(phones)}</span>
        <Switch label="Let phones reach this computer" on={phones.on && phones.linked} disabled={!phones.linked} onChange={(on) => void store.switchPhones(on)} />
      </div>

      {phones.phones.length > 0 && (
        <ul className="mt-1 divide-y divide-line" aria-label="Phones of this computer">
          {phones.phones.map((phone) => (
            <li key={phone.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate text-[13px] font-medium">{phone.name}</span>
                <span className="block text-[12px] text-ink-3">{phoneSeen(phone, now)}</span>
              </span>
              <ConfirmButton
                dense
                aria-label={`Remove ${phone.name}`}
                confirmLabel="Remove"
                question="This phone can no longer reach this computer."
                onConfirm={() => void store.removePhone(phone.id)}
              >
                Remove…
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}

      {phones.on && phones.linked && !code && phones.phones.length < phones.limit && here && (
        <Button
          dense
          className="mt-2"
          onClick={() =>
            void store.beginPhonePairing().then((begun) => {
              setNow(Date.now());
              if (begun) setCode(begun);
            })
          }
        >
          Add a phone
        </Button>
      )}
      {phones.on && phones.linked && phones.phones.length >= phones.limit && (
        <p className="mt-2 text-[12px] text-ink-3">This computer has {phones.limit} phones, which is the most. Remove one to add another.</p>
      )}
      {code && !ended && <PairingCode code={code} now={now} onCancel={() => setCode(null)} />}
    </Section>
  );
}

function PairingCode({ code, now, onCancel }: { code: { text: string; until: number }; now: number; onCancel: () => void }) {
  const drawn = useMemo(() => qrPath(code.text), [code.text]);
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3 flex flex-wrap items-start gap-5 rounded-lg border border-line p-4">
      {/* Always dark on white, in the dark look too: many cameras cannot read a light code on a dark ground. */}
      <svg role="img" aria-label="Code to scan with the Catervas app" viewBox={`0 0 ${drawn.size} ${drawn.size}`} className="size-60 shrink-0 rounded-md bg-white" shapeRendering="crispEdges">
        <path d={drawn.path} fill="#000" />
      </svg>
      <div className="min-w-0 flex-1 basis-56 text-[13px]">
        <ol className="list-decimal space-y-1.5 pl-4 text-ink-2">
          <li>Open the Catervas app on your phone.</li>
          <li>Select Add a computer.</li>
          <li>Point the camera at this code.</li>
        </ol>
        <p className="mt-3 text-[12px] text-ink-3" role="timer">
          The code works once, for {timeLeft(code.until, now)} more.
        </p>
        <p className="mt-1 max-w-prose text-[12px] text-ink-3">Do not share it. Whoever scans it can control your agents.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button dense onClick={onCancel}>
            Cancel
          </Button>
          <Button
            dense
            variant="quiet"
            onClick={() =>
              void navigator.clipboard
                .writeText(code.text)
                .then(() => setCopied(true))
                .catch(() => undefined)
            }
          >
            {copied ? "Copied" : "Copy as text"}
          </Button>
        </div>
      </div>
    </div>
  );
}
