import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, TextInput, View } from "react-native";
import { Apart } from "../../src/Apart";
import { phone } from "../../src/app";
import { Icon, ServiceMark } from "../../src/drawings";
import { usePart } from "../../src/phone";
import { ServicePage } from "../../src/ServicePage";
import { isSecurePage, readBack, type SignBack } from "../../src/signBack";
import { FONT, useColours } from "../../src/theme";
import { Button, Words } from "../../src/ui";

/**
 * The sign-in to one service. Its page opens inside the app, because it ends at an address of the computer, which the
 * app reads. A service that wants the phone's own browser, as Google does, is opened there, and the person brings the address back.
 */
export default function Service() {
  const { name, title, group } = useLocalSearchParams<{ name: string; title: string; group: string }>();
  const colours = useColours();
  const router = useRouter();
  const service = usePart(phone, (state) => state.services[group]?.find((each) => each.name === name));
  const [page, setPage] = useState<string | null>(null);
  const [step, setStep] = useState<"start" | "page" | "browser" | "ending" | "again" | "done">("start");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const ended = useRef(false);
  const online = usePart(phone, (state) => state.link === "online");
  // What the service sent, while the computer did not get it yet.
  const [back, setBack] = useState<SignBack | null>(null);
  const label = title || service?.title || name;
  useEffect(() => {
    void phone.readServices(group);
  }, [group]);

  const begin = async (where: "page" | "browser") => {
    setBusy(true);
    setProblem(null);
    ended.current = false;
    setAddress("");
    const url = await phone.signInService(group, name);
    setBusy(false);
    if (url === null) return;
    // The app in a browser is for the tests only, whose stand-in service has no secure address.
    if (!isSecurePage(url) && Platform.OS !== "web") return setProblem("This sign-in page is not a secure web address, so Catervas did not open it.");
    setPage(url);
    setStep(where);
    if (where === "browser") void Linking.openURL(url);
  };
  const finish = async (back: SignBack | "refused") => {
    // The page can lead to the address more than one time. What the service sent works once.
    if (ended.current) return;
    ended.current = true;
    if (back === "refused") {
      setProblem(`${label} did not complete the sign-in.`);
      return setStep("start");
    }
    setBack(back);
    await tell(back);
  };
  const tell = async (sent: SignBack) => {
    setStep("ending");
    const said = await phone.signedInService(group, sent);
    if (typeof said === "string") return setStep(said);
    setProblem(said.problem);
    setStep("start");
  };
  const close = () => (router.canGoBack() ? router.back() : router.replace("/connectors"));

  if (step === "page" && page) {
    return (
      <ServicePage
        title={label}
        page={page}
        onBack={(back) => void finish(back)}
        onSeen={() => {
          // The browser of a test completes the sign-in by itself.
          ended.current = true;
          setStep("done");
        }}
        group={group}
        name={name}
        onCancel={() => setStep("start")}
        onBrowser={() => {
          setStep("browser");
          void Linking.openURL(page);
        }}
      />
    );
  }
  const given = readBack(address);
  const connected = service?.state === "connected";
  return (
    <Apart title={label} words={service?.description}>
      <View style={{ gap: 18 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <ServiceMark name={name} title={label} size={48} />
          <Words tone="ink2" style={{ flex: 1 }}>
            {step === "done" || connected ? "Connected. The agents of this workspace can use it." : `You sign in on ${label}'s own page. Only this workspace gets the connection.`}
          </Words>
          {(step === "done" || connected) && <Icon name="ok" size={26} tone="ready" />}
        </View>
        {problem && (
          <Words size={15} tone="problem">
            {problem}
          </Words>
        )}
        {step === "ending" ? (
          <ActivityIndicator accessibilityLabel="Completing the sign-in" style={{ margin: 16 }} />
        ) : step === "again" ? (
          <View style={{ gap: 12 }}>
            <Words>{`${label} said yes. Your computer does not know it yet, because the phone is not connected.`}</Words>
            <Button kind="primary" disabled={!online || !back} onPress={() => back && void tell(back)}>
              {online ? "Try again" : "Waiting for your computer"}
            </Button>
          </View>
        ) : step === "done" ? (
          <Button kind="primary" onPress={close}>
            Done
          </Button>
        ) : step === "browser" ? (
          <View style={{ gap: 14 }}>
            <Words>{`Approve in the browser. It then shows a page that does not open. Copy the address of that page and paste it here.`}</Words>
            <TextInput
              accessibilityLabel="The address of the page"
              placeholder="http://127.0.0.1…"
              placeholderTextColor={colours.ink3}
              autoCapitalize="none"
              autoCorrect={false}
              value={address}
              onChangeText={setAddress}
              style={{ minHeight: 48, borderRadius: 12, borderCurve: "continuous", borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontFamily: FONT.mono, fontSize: 14, paddingHorizontal: 14, outlineWidth: 0 }}
            />
            <Button kind="primary" disabled={given === null || !online} onPress={() => given && void finish(given)}>
              {online ? "Complete the sign-in" : "Connecting to your computer"}
            </Button>
            <Button kind="quiet" onPress={() => page && void Linking.openURL(page)}>
              Open the page again
            </Button>
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            <Button kind={connected ? "plain" : "primary"} busy={busy} onPress={() => void begin("page")}>
              {connected ? `Sign in to ${label} again` : `Sign in to ${label}`}
            </Button>
            <Button kind="quiet" disabled={busy} onPress={() => void begin("browser")}>
              Use the phone's browser instead
            </Button>
          </View>
        )}
      </View>
    </Apart>
  );
}
