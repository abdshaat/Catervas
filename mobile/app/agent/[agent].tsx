import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, SectionList, View } from "react-native";
import { AgentCato } from "../../src/AgentCato";
import { phone } from "../../src/app";
import { Icon } from "../../src/drawings";
import { useMenu } from "../../src/Menu";
import { useNav } from "../../src/nav";
import { usePart } from "../../src/phone";
import { byDay, threadsOfAgent } from "../../src/places";
import { Away, Bar, Connection, MessageBox, NeedsComputer, Problem, useAway, WithBox } from "../../src/screen";
import { useSlash } from "../../src/Slash";
import { ThreadRow } from "../../src/ThreadRow";
import { Heading, IconButton, Words } from "../../src/ui";
import { agentState, waitingWords } from "../../src/words";

/** All threads of one agent, newest first, and a box whose first message starts a new one. */
export default function Agent() {
  const { agent: id } = useLocalSearchParams<{ agent: string }>();
  const router = useRouter();
  const agent = usePart(phone, (state) => state.agents.find((each) => each.id === id));
  const list = usePart(phone, (state) => state.threads[agent?.groupId ?? ""]);
  const link = usePart(phone, (state) => state.link);
  const loaded = usePart(phone, (state) => state.loaded);
  const away = useAway();
  const { button, openMenu } = useMenu();
  const { apart } = useNav();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // A thread that was made for words that then could not be sent. The next try uses it, so that none stays empty.
  const made = useRef<string | null>(null);
  const days = useMemo(() => byDay(threadsOfAgent(list ?? [], id), Date.now(), (each) => each.lastActiveAt).map(({ label, threads }) => ({ label, data: threads })), [list, id]);

  const send = async (words: string) => {
    if (sending || !agent) return;
    setSending(true);
    made.current ??= await phone.newThread(agent.id);
    const session = made.current;
    if (session && (await apply(session)) && (await phone.send(agent.id, session, words))) {
      made.current = null;
      setText("");
      router.push({ pathname: "/thread/[agent]/[session]", params: { agent: agent.id, session, back: "1" } });
    }
    setSending(false);
  };
  const { submit, onCommands, apply, above } = useSlash({ agent, session: null, text, setText, send });

  if (!agent) {
    return (
      <NeedsComputer>
        <Bar title="Agent" />
        {away ? <Away {...away} /> : loaded ? <Words tone="ink3" style={{ padding: 20 }}>This agent is not here.</Words> : <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />}
      </NeedsComputer>
    );
  }
  const runs = agent.state === "running" || agent.state === "starting";
  const state = agentState(agent);
  const trouble = agent.retired ?? agent.error;
  const waiting = waitingWords(agent);
  return (
    <NeedsComputer>
      <WithBox box={agent.retired === null && <>{above}<MessageBox label="Message for a new thread" placeholder={`Ask ${agent.name}…`} text={text} onText={setText} onSend={submit} onCommands={onCommands} sending={sending} disabled={link !== "online"} /></>}>
        <Bar
          title={agent.name}
          below={
            link !== "online" ? (
              <Connection />
            ) : (
              <Words size={13} tone="ink3" lines={1}>
                {state.words}
              </Words>
            )
          }
        >
          {agent.retired === null && link === "online" && (
            <IconButton
              ref={button}
              icon="dots"
              label={`More for ${agent.name}`}
              onPress={() => openMenu(agent.name, [{ key: "sign-in", title: "Sign in to its model", onPress: () => apart({ pathname: "/sign-in/[agent]", params: { agent: agent.id } }) }, { key: "run", title: runs ? "Stop this agent" : "Start this agent", onPress: () => void phone.run(agent.id, runs ? "stop" : "start") }], { width: 240, end: true })}
            />
          )}
        </Bar>
        <SectionList
          sections={days}
          style={{ flex: 1 }}
          keyExtractor={(thread) => thread.sessionId}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingTop: 16, paddingBottom: 24 }}
          renderSectionHeader={({ section }) => <Heading first={section === days[0]}>{section.label}</Heading>}
          renderItem={({ item, index }) => <ThreadRow thread={item} first={index === 0} />}
          ListHeaderComponent={
            <View>
              <Problem />
              {away && <Away {...away} />}
              {waiting !== null && (
                <Words size={15} tone="ink2" style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
                  {waiting}
                </Words>
              )}
              {trouble && (
                <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingBottom: 16 }}>
                  <Icon name="alert" size={20} tone="problem" />
                  <Words size={15} tone="ink2" style={{ flex: 1 }}>
                    {trouble}
                  </Words>
                </View>
              )}
            </View>
          }
          ListEmptyComponent={
            away ? undefined : list ? (
              <View style={{ alignItems: "center", gap: 14, paddingTop: 80, paddingHorizontal: 32 }}>
                <AgentCato id={agent.id} size={52} />
                <Words tone="ink3" style={{ textAlign: "center" }}>
                  No threads yet. Write the first message below.
                </Words>
              </View>
            ) : agent.groupId ? (
              <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />
            ) : undefined
          }
        />
      </WithBox>
    </NeedsComputer>
  );
}
