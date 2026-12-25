import { PLAN_WARNINGS, type PlanWarning } from "@catervas/core";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, TextInput, View } from "react-native";
import { phone } from "./app";
import { Icon, PlanMark } from "./drawings";
import { usePart } from "./phone";
import { FONT, useColours } from "./theme";
import { thump } from "./touch";
import { Button, Words } from "./ui";
import { planWords } from "./words";

/** How often a sign-in that waits is looked at, for a change that the live connection did not bring. */
const LOOK_MS = 4_000;

/**
 * An agent's sign-in to the person's Claude or ChatGPT plan. The program on the computer runs it, and the maker's page
 * opens on the phone. Claude's page shows a code to bring back. ChatGPT's page asks for a code that shows here.
 */
export function PlanSignIn({ agentId, agentName, children }: { agentId: string; agentName: string; /** What follows once the agent is signed in. */ children?: ReactNode }) {
  const plan = usePart(phone, (state) => state.plans[agentId]);
  const online = usePart(phone, (state) => state.link === "online");
  const [busy, setBusy] = useState<"start" | "code" | "stop" | null>(null);
  const waits = plan?.signingIn != null;
  useEffect(() => {
    void phone.readPlan(agentId);
  }, [agentId]);
  useEffect(() => {
    if (!waits) return;
    const look = setInterval(() => void phone.readPlan(agentId), LOOK_MS);
    return () => clearInterval(look);
  }, [agentId, waits]);
  const during = async (what: "start" | "code" | "stop", action: () => Promise<boolean>) => {
    setBusy(what);
    const done = await action();
    setBusy(null);
    return done;
  };

  if (!plan) return online ? <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 40 }} /> : null;
  if (plan.kind === null) return <Words tone="ink2">{`${agentName} signs in on your computer.`}</Words>;
  const name = planWords(plan.kind);

  if (plan.signingIn === null && plan.connected) {
    return (
      <View style={{ gap: 22 }}>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <PlanMark kind={plan.kind} size={44} />
          <View style={{ flex: 1 }}>
            <Words bold size={17}>
              {`${agentName} uses your ${name.plan}`}
            </Words>
            {plan.account && (
              <Words size={14} tone="ink3" lines={1}>
                {plan.account}
              </Words>
            )}
          </View>
          <Icon name="ok" size={26} tone="ready" />
        </View>
        {children}
      </View>
    );
  }
  if (plan.signingIn === null) {
    return (
      <View style={{ gap: 18 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <PlanMark kind={plan.kind} size={44} />
          <Words tone="ink2" style={{ flex: 1 }}>
            {`${agentName} thinks with your own ${name.plan}. You approve on ${name.maker}'s page. Catervas never sees your password.`}
          </Words>
        </View>
        {plan.problem && (
          <Words size={15} tone="problem">
            {plan.problem}
          </Words>
        )}
        {plan.kind === "chatgpt" && <Risk warning={PLAN_WARNINGS.chatgptSignIn} />}
        <Button kind="primary" busy={busy === "start"} disabled={!online} onPress={() => void during("start", () => phone.signInPlan(agentId))}>
          {`Sign in to ${name.name}`}
        </Button>
      </View>
    );
  }
  return (
    <View style={{ gap: 18 }}>
      {plan.signingIn.page === null ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60 }}>
          <ActivityIndicator />
          <Words tone="ink2" style={{ flex: 1 }}>{`Your computer gets the page of ${name.name}.`}</Words>
        </View>
      ) : plan.signingIn.asksCode ? (
        <BringCode page={plan.signingIn.page} name={name.name} busy={busy === "code"} onCode={(code) => during("code", () => phone.sendPlanCode(agentId, code))} />
      ) : (
        <TypeCode page={plan.signingIn.page} code={plan.signingIn.code} name={name.name} />
      )}
      <Button kind="quiet" busy={busy === "stop"} onPress={() => void during("stop", () => phone.stopPlan(agentId))}>
        Cancel the sign-in
      </Button>
    </View>
  );
}

/** The risk of the sign-in under it, in the words of the dashboard. It never stops the person. */
function Risk({ warning }: { warning: PlanWarning }) {
  const colours = useColours();
  return (
    <View style={{ gap: 4, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colours.waiting, backgroundColor: colours.waitingSoft }}>
      <Words size={15} bold tone="waitingInk">
        {warning.title}
      </Words>
      <Words size={15} tone="waitingInk">
        {warning.text}
      </Words>
    </View>
  );
}

/** One step with its number, and what the person presses for it. */
function Step({ number, words, children }: { number: number; words: string; children: ReactNode }) {
  const colours = useColours();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: colours.active }}>
        <Words size={14} bold>
          {String(number)}
        </Words>
      </View>
      <View style={{ flex: 1, gap: 12, paddingTop: 1 }}>
        <Words>{words}</Words>
        {children}
      </View>
    </View>
  );
}

/** Claude: approve on the page, copy the code that it shows, and bring it back. */
function BringCode({ page, name, busy, onCode }: { page: string; name: string; busy: boolean; onCode: (code: string) => Promise<boolean> }) {
  const colours = useColours();
  const [code, setCode] = useState("");
  const [opened, setOpened] = useState(false);
  const send = async (words: string) => {
    const given = words.trim();
    setCode(given);
    if (given.length >= 4) await onCode(given);
  };
  return (
    <View style={{ gap: 22 }}>
      <Step number={1} words={`Approve on ${name}'s page. Then copy the code that it shows.`}>
        <Button
          kind={opened ? "plain" : "primary"}
          icon="out"
          onPress={() => {
            setOpened(true);
            void WebBrowser.openBrowserAsync(page);
          }}
        >
          {opened ? `Open ${name}'s page again` : `Open ${name}'s page`}
        </Button>
      </Step>
      <Step number={2} words="Come back here and paste the code.">
        <Button
          kind={opened ? "primary" : "plain"}
          icon="paste"
          busy={busy}
          onPress={() => {
            thump();
            void Clipboard.getStringAsync().then(send, () => undefined);
          }}
        >
          Paste the code
        </Button>
        <TextInput
          accessibilityLabel="The code from the page"
          placeholder="Or type the code here"
          placeholderTextColor={colours.ink3}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          value={code}
          onChangeText={setCode}
          onSubmitEditing={() => void send(code)}
          style={{ minHeight: 48, borderRadius: 12, borderCurve: "continuous", borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontFamily: FONT.mono, fontSize: 15, paddingHorizontal: 14, outlineWidth: 0 }}
        />
      </Step>
    </View>
  );
}

/** ChatGPT: the page asks for a code, and this screen goes on by itself. */
function TypeCode({ page, code, name }: { page: string; code: string | null; name: string }) {
  const colours = useColours();
  const [opened, setOpened] = useState(false);
  return (
    <View style={{ gap: 18 }}>
      <Words>{`${name}'s page asks for this code. Catervas copies it for you.`}</Words>
      <View accessibilityLabel={`The code: ${code ?? ""}`} style={{ alignItems: "center", paddingVertical: 20, borderRadius: 16, borderCurve: "continuous", backgroundColor: colours.sunken }}>
        <Words size={30} style={{ fontFamily: FONT.mono, letterSpacing: 3 }}>
          {code ?? "…"}
        </Words>
      </View>
      <Button
        kind="primary"
        icon="out"
        disabled={code === null}
        onPress={() => {
          setOpened(true);
          void Clipboard.setStringAsync(code ?? "").finally(() => void WebBrowser.openBrowserAsync(page));
        }}
      >
        {opened ? "Copy the code and open the page again" : "Copy the code and open the page"}
      </Button>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
        <ActivityIndicator size="small" />
        <Words size={14} tone="ink3">
          This screen goes on by itself after you approve.
        </Words>
      </View>
    </View>
  );
}
