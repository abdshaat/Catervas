import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phone } from "../../src/app";
import { LinkBar } from "../../src/LinkBar";
import { usePhone } from "../../src/phone";
import { Button, Heading, Row, StateMark, Words } from "../../src/ui";
import { agentState, ago, threadState } from "../../src/words";

/** One agent: its state, and its threads with the unsettled ones first. */
export default function Agent() {
  const { agent: id } = useLocalSearchParams<{ agent: string }>();
  const { agents, threads, link } = usePhone(phone);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const agent = agents.find((each) => each.id === id);
  if (!agent) {
    return (
      <View style={{ flex: 1 }}>
        <LinkBar />
        <Words tone="ink3" style={{ padding: 20 }}>
          This agent is not here.
        </Words>
      </View>
    );
  }
  const own = (threads[agent.groupId ?? ""] ?? []).filter((each) => each.agentId === agent.id).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  const open = own.filter((each) => !each.state.settled);
  const settled = own.filter((each) => each.state.settled).slice(0, 30);
  const rows = (list: typeof own) =>
    list.map((each) => <Row key={each.sessionId} title={each.title?.trim() || "New thread"} detail={ago(each.lastActiveAt, Date.now())} state={threadState(each.state)} onPress={() => router.push(`/thread/${agent.id}/${each.sessionId}`)} />);
  const during = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  const runs = agent.state === "running" || agent.state === "starting";
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: agent.name }} />
      <LinkBar />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 16, gap: 14 }}>
          {link === "online" && <StateMark {...agentState(agent)} />}
          {(agent.retired ?? agent.error) && <Words size={14}>{agent.retired ?? agent.error}</Words>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              kind="primary"
              disabled={agent.retired !== null || busy}
              onPress={() =>
                void during(async () => {
                  const session = await phone.newThread(agent.id);
                  if (session) router.push(`/thread/${agent.id}/${session}`);
                })
              }
            >
              New thread
            </Button>
            {agent.retired === null && (
              <Button disabled={busy} onPress={() => void during(() => phone.run(agent.id, runs ? "stop" : "start"))}>
                {runs ? "Stop agent" : "Start agent"}
              </Button>
            )}
          </View>
        </View>
        {open.length > 0 && <Heading>Threads</Heading>}
        {rows(open)}
        {settled.length > 0 && <Heading>Settled</Heading>}
        {rows(settled)}
        {own.length === 0 && (
          <Words tone="ink3" style={{ paddingHorizontal: 20, paddingTop: 28 }}>
            No threads yet.
          </Words>
        )}
      </ScrollView>
    </View>
  );
}
