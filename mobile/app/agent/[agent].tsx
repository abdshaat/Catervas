import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { AgentCato } from "../../src/AgentCato";
import { phone } from "../../src/app";
import { Icon } from "../../src/drawings";
import { usePhone, type PhoneThread } from "../../src/phone";
import { Away, Bar, MessageBox, Problem, useAway, WithBox } from "../../src/screen";
import { Button, Heading, Row, StateMark, Title, Words } from "../../src/ui";
import { ago, agentState, threadState } from "../../src/words";

const SETTLED_SHOWN = 30;

/** One agent: its threads, and a box whose first message starts a new one. */
export default function Agent() {
  const { agent: id } = useLocalSearchParams<{ agent: string }>();
  const { agents, groups, threads, link } = usePhone(phone);
  const away = useAway();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [older, setOlder] = useState(false);
  // A thread that was made for words that then could not be sent. The next try uses it, so that none stays empty.
  const made = useRef<string | null>(null);
  const agent = agents.find((each) => each.id === id);
  if (!agent) {
    return (
      <View style={{ flex: 1 }}>
        <Bar bare />
        {away ? (
          <Away {...away} />
        ) : (
          <Words tone="ink3" style={{ paddingHorizontal: 20 }}>
            This agent is not here.
          </Words>
        )}
      </View>
    );
  }
  const group = groups.find((each) => each.id === agent.groupId);
  const own = (threads[agent.groupId ?? ""] ?? []).filter((each) => each.agentId === agent.id).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  const open = own.filter((each) => !each.state.settled);
  const settled = own.filter((each) => each.state.settled).slice(0, SETTLED_SHOWN);
  const rows = (list: PhoneThread[]) =>
    list.map((each, index) => (
      <Row
        key={each.sessionId}
        first={index === 0}
        title={each.title?.trim() || "New thread"}
        detail={each.state.settled ? undefined : <StateMark {...threadState(each.state)} />}
        after={
          <Words size={14} tone="ink3">
            {ago(each.lastActiveAt, Date.now())}
          </Words>
        }
        onPress={() => router.push(`/thread/${agent.id}/${each.sessionId}`)}
      />
    ));
  const runs = agent.state === "running" || agent.state === "starting";
  const state = agentState(agent);
  const trouble = agent.retired ?? agent.error;
  const send = async () => {
    const words = text.trim();
    if (words === "" || sending) return;
    setSending(true);
    made.current ??= await phone.newThread(agent.id);
    const session = made.current;
    if (session && (await phone.send(agent.id, session, words))) {
      made.current = null;
      setText("");
      router.push(`/thread/${agent.id}/${session}`);
    }
    setSending(false);
  };
  return (
    <WithBox box={agent.retired === null && <MessageBox label="New task" placeholder="Write a new task…" text={text} onText={setText} onSend={send} sending={sending} disabled={link !== "online"} />}>
      <Bar bare />
      <ScrollView style={{ flex: 1 }} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 14 }}>
          <AgentCato id={agent.id} size={46} />
          <View style={{ flex: 1 }}>
            <Title size={22}>{agent.name}</Title>
            <Words size={14} tone="ink3">
              {[group ? `Works in ${group.name}` : "In no workspace", ...(link === "online" && state.tone !== "waiting" ? [state.words] : [])].join(". ")}
            </Words>
          </View>
        </View>
        <Problem />
        {away && <Away {...away} />}
        {trouble && (
          <Words size={15} tone="ink2" style={{ paddingHorizontal: 20, paddingBottom: 6 }}>
            {trouble}
          </Words>
        )}
        {open.length > 0 && <Heading>Threads</Heading>}
        {rows(open)}
        {settled.length > 0 && (
          <Row
            first={open.length === 0}
            title={older ? "Hide the settled threads" : "Settled threads"}
            after={
              <View style={{ transform: [{ rotate: older ? "180deg" : "0deg" }] }}>
                <Icon name="down" size={18} />
              </View>
            }
            onPress={() => setOlder(!older)}
          />
        )}
        {older && rows(settled)}
        {own.length === 0 && !away && (
          <Words tone="ink3" style={{ paddingHorizontal: 20, paddingTop: 12 }}>
            No threads yet. Write the first message below.
          </Words>
        )}
        {agent.retired === null && link === "online" && (
          <Button
            kind="quiet"
            busy={busy}
            style={{ alignSelf: "flex-start", marginLeft: 4, marginTop: 14 }}
            onPress={() => {
              setBusy(true);
              void phone.run(agent.id, runs ? "stop" : "start").finally(() => setBusy(false));
            }}
          >
            {runs ? "Stop this agent" : "Start this agent"}
          </Button>
        )}
      </ScrollView>
    </WithBox>
  );
}
