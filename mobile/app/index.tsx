import { Stack, useRouter } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phone } from "../src/app";
import { Approval, Questions } from "../src/Asked";
import { LinkBar } from "../src/LinkBar";
import { usePhone } from "../src/phone";
import { useSignIn } from "../src/signIn";
import { Button, Card, Heading, Row, Words } from "../src/ui";
import { agentState, waitingOf } from "../src/words";

/** The first screen: what waits on the person, then each workspace with its agents. */
export default function Home() {
  const { ready, computers, current, link, loaded, groups, agents, threads } = usePhone(phone);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  if (!ready) return null;
  const computer = computers.find((each) => each.id === current);
  if (!computer) return <Welcome />;

  const waiting = waitingOf(agents);
  const titleOf = (agentId: string, sessionId: string | null) =>
    Object.values(threads)
      .flat()
      .find((each) => each.agentId === agentId && each.sessionId === sessionId)?.title ?? "New thread";
  const chatting = agents.filter((agent) => !agent.jobsOnly);
  const loose = chatting.filter((agent) => !groups.some((group) => group.id === agent.groupId));
  // What an agent did last is not what it does now, so its state shows only while the computer is connected.
  const rows = (list: typeof agents) => list.map((agent) => <Row key={agent.id} title={agent.name} state={link === "online" ? agentState(agent) : undefined} onPress={() => router.push(`/agent/${agent.id}`)} />);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: computer.name,
          headerRight: () => (
            <Button kind="quiet" onPress={() => router.push("/computers")}>
              Computers
            </Button>
          ),
        }}
      />
      <LinkBar />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        {!loaded && (link === "connecting" || link === "online") && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 48 }} />}
        {waiting.length > 0 && <Heading>{`Waiting on you · ${waiting.length}`}</Heading>}
        {waiting.map((each) => (
          <Card key={each.key}>
            <Row inCard title={titleOf(each.agent.id, each.sessionId)} detail={each.agent.name} onPress={() => each.sessionId && router.push(`/thread/${each.agent.id}/${each.sessionId}`)} />
            {each.permission && <Approval agentId={each.agent.id} permission={each.permission} />}
            {each.question && each.sessionId && <Questions agentId={each.agent.id} sessionId={each.sessionId} id={each.question.id} questions={each.question.questions} />}
          </Card>
        ))}
        {loaded && waiting.length === 0 && (
          <Words tone="ink3" style={{ paddingHorizontal: 20, paddingTop: 24 }}>
            Nothing waits on you.
          </Words>
        )}
        {groups.map((group) => {
          const own = chatting.filter((agent) => agent.groupId === group.id);
          return own.length === 0 ? null : (
            <View key={group.id}>
              <Heading>{group.name}</Heading>
              {rows(own)}
            </View>
          );
        })}
        {loose.length > 0 && (
          <View>
            <Heading>In no workspace</Heading>
            {rows(loose)}
          </View>
        )}
        {loaded && chatting.length === 0 && (
          <Words tone="ink3" style={{ paddingHorizontal: 20, paddingTop: 12 }}>
            This computer has no agent yet. Make one in Catervas on the computer.
          </Words>
        )}
      </ScrollView>
    </View>
  );
}

/** Before there is a computer: sign in, or wait for a computer that signs in to the same account. */
function Welcome() {
  const { account } = usePhone(phone);
  const router = useRouter();
  const { signIn, busy, problem } = useSignIn();
  useEffect(() => {
    if (!account) return;
    const timer = setInterval(() => void phone.findComputers(), 5_000);
    return () => clearInterval(timer);
  }, [account]);
  return (
    <View style={{ flex: 1 }}>
      <LinkBar />
      <View style={{ flex: 1, justifyContent: "center", padding: 28, gap: 16, maxWidth: 480, alignSelf: "center" }}>
        <Words size={28} bold>
          {account ? "No computer yet" : "Your agents, from your phone"}
        </Words>
        {account ? (
          <>
            <Words size={16} tone="ink2">
              {`You are signed in as ${account.email}. On your computer, open Catervas and sign in to the same account. The computer then shows here by itself.`}
            </Words>
            <Button onPress={() => router.push("/computers")}>Account and computers</Button>
          </>
        ) : (
          <>
            <Words size={16} tone="ink2">
              Catervas runs on your computer. Sign in with the same account as there, and this phone finds it. Your files and threads stay on the computer.
            </Words>
            <Button kind="primary" busy={busy} onPress={signIn}>
              Sign in
            </Button>
          </>
        )}
        {problem && (
          <Words size={14} tone="problem">
            {problem}
          </Words>
        )}
        <Button kind="quiet" onPress={() => router.push("/add")}>
          Use a code from the computer
        </Button>
      </View>
    </View>
  );
}
