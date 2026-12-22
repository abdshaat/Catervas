import { useRouter } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phone } from "./app";
import { signInOffered } from "./browser";
import { ComputerAndPhone, NoComputer } from "./drawings";
import { usePhone } from "./phone";
import { Problem } from "./screen";
import { useSignIn } from "./signIn";
import { Steps } from "./Steps";
import { Button, StateMark, Title, Words } from "./ui";

/** Before there is a computer: sign in, or wait for a computer that signs in to the same account. */
export function Welcome() {
  const { account } = usePhone(phone);
  const router = useRouter();
  const { signIn, busy, problem } = useSignIn();
  useEffect(() => {
    if (!account) return;
    const timer = setInterval(() => void phone.findComputers(), 5_000);
    return () => clearInterval(timer);
  }, [account]);
  const wrong = problem && (
    <Words size={15} tone="problem" style={{ marginBottom: 12 }}>
      {problem}
    </Words>
  );
  if (account) {
    return (
      <Frame
        drawing={
          <View style={{ alignItems: "center", gap: 22 }}>
            <NoComputer />
            <StateMark words="Looking for your computer" tone="working" />
          </View>
        }
      >
        <Title>No computer yet</Title>
        <Words tone="ink2" style={{ marginTop: 10, marginBottom: 22 }}>{`You are signed in as ${account.email}.`}</Words>
        <Steps of={["Open Catervas on your computer.", `Sign in there as **${account.email}**.`, "The computer shows here by itself."]} />
        <View style={{ gap: 4, marginTop: 28 }}>
          <Button icon="code" onPress={() => router.push("/add")}>
            Use a code from the computer
          </Button>
          <Button kind="quiet" onPress={() => void phone.signOut()}>
            Sign out
          </Button>
        </View>
      </Frame>
    );
  }
  return (
    <Frame drawing={<ComputerAndPhone />}>
      <Title>Your agents, from your phone</Title>
      <Words tone="ink2" style={{ marginTop: 10, marginBottom: 24 }}>
        {signInOffered
          ? "Sign in with the account that you use in Catervas on your computer. This phone then finds the computer by itself. Your files and threads stay there."
          : "Scan the code that Catervas shows on your computer. The phone then shows its agents. Your files and threads stay there."}
      </Words>
      {wrong}
      {signInOffered ? (
        <View style={{ gap: 4 }}>
          <Button kind="primary" busy={busy} onPress={signIn}>
            Sign in
          </Button>
          <Button kind="quiet" onPress={() => router.push("/add")}>
            Use a code from the computer
          </Button>
        </View>
      ) : (
        <Button kind="primary" icon="code" onPress={() => router.push("/add")}>
          Use a code from the computer
        </Button>
      )}
    </Frame>
  );
}

/** The drawing takes the room that the words leave. On a small phone the screen scrolls. */
function Frame({ drawing, children }: { drawing: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }}>
      <Problem />
      <View style={{ flex: 1, width: "100%", maxWidth: 480, alignSelf: "center", paddingHorizontal: 24 }}>
        <View style={{ flex: 1, minHeight: 230, alignItems: "center", justifyContent: "center" }}>{drawing}</View>
        {children}
      </View>
    </ScrollView>
  );
}
