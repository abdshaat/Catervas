import { Smartphone } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { onThisComputer } from "./catervasAccountLogic";
import { browsersLine, deviceLine, phonesLine, qrPath, timeLeft } from "./phonesLogic";
import { Section } from "./Settings";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

/**
 * Settings, Phones and browsers (owner, 21, 22 and 24 December 2026): a person reaches the agents of this computer from
 * their phone, or from a browser at catervas.com. A device that signs in to the same account finds this computer by
 * itself, so both are on for a computer that is signed in. A phone that is not signed in is added with a code shown here.
 * Each device stands in the list, and the person can switch either way off, ask first, or remove a device.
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

  if (!phones) return null;
  // A daemon from before browsers were listed says nothing of them.
  const browsers = phones.browsers?.offered ? phones.browsers : null;
  if (!phones.offered && !browsers) return null;
  const devices = [...(phones.offered ? phones.phones : []), ...(browsers?.known ?? [])];
  const here = onThisComputer();
  return (
    <Section
      title="Phones and browsers"
      icon={<Smartphone size={15} aria-hidden />}
      hint="Talk to your agents from another device. They stay on this computer."
      info="Each phone or browser that signs in to your Catervas account can control the agents on this computer, and agents can run commands here. So keep your account and your email safe. Such a device can read your threads, send messages, answer questions, approve actions and start an agent. It cannot reach your keys, your connections or your settings. The messages are encrypted, so the relay at catervas.com that carries them cannot read them, and it keeps none. But catervas.com says which devices belong to your account, and it sends the page that a browser shows, so you trust catervas.com with both. To say yes to each new device yourself, switch on Ask here before a new device connects. Devices that are in the list already stay. You get an email for each new device. This computer must be on, awake and online."
    >
      {phones.offered && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
          <span className="min-w-0 flex-1 basis-56 text-[13px] text-ink-2">{phonesLine(phones)}</span>
          <Switch label="Let phones reach this computer" on={phones.on && phones.linked} disabled={!phones.linked} onChange={(on) => void store.choosePhones({ on })} />
        </div>
      )}
      {browsers && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
          <span className="min-w-0 flex-1 basis-56 text-[13px] text-ink-2">{browsersLine(browsers)}</span>
          <Switch label="Let browsers reach this computer" on={browsers.on} onChange={(on) => void store.choosePhones({ browsers: on })} />
        </div>
      )}
      {((phones.offered && phones.on && phones.linked) || browsers?.on) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
          <span className="min-w-0 flex-1 basis-56 text-[13px] text-ink-2">Ask here before a new device connects</span>
          <Switch label="Ask here before a new device connects" on={phones.askFirst} onChange={(askFirst) => void store.choosePhones({ askFirst })} />
        </div>
      )}

      {devices.length > 0 && (
        <ul className="mt-1 divide-y divide-line" aria-label="Phones and browsers of this computer">
          {devices.map((phone) => (
            <li key={phone.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate text-[13px] font-medium">{phone.name}</span>
                <span className="block text-[12px] text-ink-3">{deviceLine(phone, now)}</span>
              </span>
              {!phone.allowed && (
                <Button dense variant="primary" aria-label={`Allow ${phone.name}`} onClick={() => void store.allowPhone(phone.id)}>
                  Allow
                </Button>
              )}
              <ConfirmButton
                dense
                aria-label={`Remove ${phone.name}`}
                confirmLabel="Remove"
                question={
                  phone.way === "browser"
                    ? "This browser can no longer reach this computer, and Catervas asks catervas.com to sign it out of your account. A person who can read your email can still sign in again from a browser."
                    : phone.way === "account"
                      ? "This signs the phone out of your account. It can no longer reach any of your computers."
                      : "This phone can no longer reach this computer."
                }
                onConfirm={() => void store.removePhone(phone.id)}
              >
                Remove…
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}

      {phones.removalWaits && (
        <p role="alert" className="mt-2 max-w-prose text-[13px] text-ink-2">
          catervas.com did not answer, so a phone or browser that you removed is still signed in to your account. It cannot reach this computer, but it can possibly reach your other computers. Catervas tries again by itself. You can also remove it on your account page.
        </p>
      )}
      {phones.offered && phones.on && phones.linked && !code && phones.phones.length < phones.limit && here && (
        <Button
          dense
          variant="quiet"
          className="mt-2"
          onClick={() =>
            void store.beginPhonePairing().then((begun) => {
              setNow(Date.now());
              if (begun) setCode(begun);
            })
          }
        >
          Add a phone with a code
        </Button>
      )}
      {phones.offered && phones.on && phones.linked && phones.phones.length >= phones.limit && (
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
          <li>Select Use a code from the computer.</li>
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
