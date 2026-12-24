import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { AgentCato } from "../src/AgentCato";
import { phone } from "../src/app";
import { Icon, Logo, PlanMark } from "../src/drawings";
import { useMenu } from "../src/Menu";
import { useNav } from "../src/nav";
import { useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { greeting } from "../src/places";
import { Away, Bar, Connection, MessageBox, Problem, useAway, WithBox } from "../src/screen";
import { useSlash } from "../src/Slash";
import { useAgentsOf, useSpaces } from "../src/space";
import { useColours } from "../src/theme";
import { Button, Dot, Title, Words } from "../src/ui";
import { agentState, planWords } from "../src/words";
import { Welcome } from "../src/Welcome";

export default function Home() {
  const ready = usePart(phone, (state) => state.ready);
  const known = usePart(phone, (state) => state.computers.some((each) => each.id === state.current));
  if (!ready) return null;
  return known ? <NewThread /> : <Welcome />;
}

/** The first screen (owner, 22 December 2026): a new thread in the workspace on the screen. */
function NewThread() {
  const router = useRouter();
  const colours = useColours();
  const { open } = useNav();
  const away = useAway();
  const online = usePart(phone, (state) => state.link === "online");
  const loaded = usePart(phone, (state) => state.loaded);
  const { space, waiting } = useSpaces();
  const { chosen } = useAgentsOf(space);
  const older = useOlder();
  const plan = usePart(phone, (state) => (chosen ? state.plans[chosen.id] : undefined));
  const needsPlan = plan?.needed === true && plan.kind !== null;
  useEffect(() => {
    if (chosen && online && loaded && !older) void phone.readPlan(chosen.id);
  }, [chosen?.id, online, loaded, older]);
  const [text, setText] = useState("");
  // The words on their way. They stand on the page as they will stand in the thread, so that the thread opens unseen.
  const [sent, setSent] = useState<string | null>(null);
  // A thread that was made for words that then could not be sent. The next try uses it, so that none stays empty.
  const made = useRef<{ agent: string; session: string } | null>(null);
  const count = waiting[space?.id ?? ""] ?? 0;

  const send = async (words: string) => {
    if (sent !== null || !chosen) return;
    setSent(words);
    setText("");
    if (made.current?.agent !== chosen.id) {
      const session = await phone.newThread(chosen.id);
      made.current = session ? { agent: chosen.id, session } : null;
    }
    const session = made.current?.session;
    // The model and the effort that were chosen for it hold from its first message.
    if (session && (await apply(session)) && (await phone.send(chosen.id, session, words))) {
      made.current = null;
      router.push({ pathname: "/thread/[agent]/[session]", params: { agent: chosen.id, session } });
      // The thread covers this page a moment later.
      setTimeout(() => setSent(null), 400);
    } else {
      setSent(null);
      // What the person wrote meanwhile is newer than what comes back.
      setText((now) => (now === "" ? words : now));
    }
  };

  const { submit, onCommands, apply, above } = useSlash({ agent: chosen ?? undefined, session: null, text, setText, send });

  return (
    <WithBox
      box={
        chosen ? (
          <>
          {above}
          {needsPlan && plan.kind && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 12, marginBottom: 6, paddingLeft: 12, paddingRight: 6, paddingVertical: 6, borderRadius: 18, borderCurve: "continuous", backgroundColor: colours.panel }}>
              <PlanMark kind={plan.kind} size={30} />
              <Words size={14} tone="ink2" style={{ flex: 1 }}>
                {`${chosen.name} is not signed in to ${planWords(plan.kind).name} yet.`}
              </Words>
              <Button onPress={() => router.push({ pathname: "/sign-in/[agent]", params: { agent: chosen.id } })} style={{ minHeight: 42, paddingVertical: 8, backgroundColor: colours.raised }}>
                Sign in
              </Button>
            </View>
          )}
          <MessageBox tall label="Message for a new thread" placeholder={`Ask ${chosen.name}…`} text={text} onText={setText} onSend={submit} onCommands={onCommands} sending={sent !== null} disabled={!online} below={<AgentChoice />} />
          </>
        ) : (
          loaded && (
            <View style={{ padding: 24, paddingBottom: 40, gap: 16, alignItems: "center" }}>
            <Words tone="ink3" style={{ textAlign: "center" }}>
              {space ? `${space.name} has no agent yet. Make one in Catervas on the computer.` : "This computer has no workspace yet."}
            </Words>
            {!space && !older && (
              <Button kind="primary" icon="plus" onPress={() => router.push("/new-workspace")}>
                New workspace
              </Button>
            )}
            </View>
          )
        )
      }
    >
      <Bar bare below={away ? undefined : <Connection />} />
      <Problem />
      {sent !== null ? (
        <Animated.View entering={FadeInDown.duration(260)} style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 14, gap: 18 }}>
          <View style={{ alignSelf: "flex-end", maxWidth: "84%", marginHorizontal: 16, backgroundColor: colours.bubble, borderRadius: 20, borderBottomRightRadius: 6, borderCurve: "continuous", paddingHorizontal: 15, paddingVertical: 10 }}>
            <Words>{sent}</Words>
          </View>
          <Animated.View entering={FadeIn.delay(350)} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20 }}>
            <Dot tone="working" />
            <Words size={15} tone="ink3">
              {chosen && agentState(chosen).tone === "ready" ? `${chosen.name} reads this` : `${chosen?.name ?? "The agent"} starts`}
            </Words>
          </Animated.View>
        </Animated.View>
      ) : (
        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} contentContainerStyle={{ flexGrow: 1 }}>
          <Pressable accessible={false} onPress={() => Keyboard.dismiss()} style={{ flex: 1, justifyContent: "center", paddingBottom: 24 }}>
            {away ? (
              <Away {...away} />
            ) : (
              <Animated.View key={space?.id ?? "none"} entering={FadeIn.duration(280)} exiting={FadeOut.duration(120)} style={{ alignItems: "center", paddingHorizontal: 32 }}>
                <Logo size={52} />
                <View style={{ marginTop: 22, maxWidth: 330 }}>
                  <Title centre>{greeting(space?.name ?? null)}</Title>
                </View>
                {count > 0 && (
                  <Pressable accessibilityRole="button" onPress={() => open("/waiting")} hitSlop={6} style={({ pressed }) => ({ marginTop: 20, minHeight: 38, flexDirection: "row", alignItems: "center", gap: 9, paddingLeft: 14, paddingRight: 10, borderRadius: 19, backgroundColor: colours.waitingSoft, opacity: pressed ? 0.7 : 1 })}>
                    <Dot tone="waiting" />
                    <Words size={14} medium tone="waitingInk">
                      {count === 1 ? "1 thing waits on you" : `${count} things wait on you`}
                    </Words>
                    <Icon name="next" size={16} tone="waitingInk" />
                  </Pressable>
                )}
              </Animated.View>
            )}
          </Pressable>
        </ScrollView>
      )}
    </WithBox>
  );
}

/** Under the message box: the agent it writes to, from the agents of this workspace only. */
function AgentChoice() {
  const colours = useColours();
  const { space } = useSpaces();
  const { members, chosen } = useAgentsOf(space);
  const { button, openMenu } = useMenu();
  if (!space || !chosen) return null;
  const only = members.length === 1;
  return (
    <View style={{ flexDirection: "row", paddingTop: 8, paddingLeft: 4 }}>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={only ? `Agent: ${chosen.name}` : `Agent: ${chosen.name}. Change it`}
        disabled={only}
        hitSlop={4}
        onPress={() =>
          openMenu(
            `Agents of ${space.name}`,
            members.map((agent) => {
              const state = agentState(agent);
              return { key: agent.id, title: agent.name, detail: state.words, mark: <AgentCato id={agent.id} size={28} />, chosen: agent.id === chosen.id, onPress: () => phone.chooseAgent(space.id, agent.id) };
            }),
          )
        }
        style={({ pressed }) => ({ maxWidth: "100%", minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 7, paddingRight: only ? 14 : 9, borderRadius: 20, backgroundColor: pressed ? colours.active : "transparent" })}
      >
        <AgentCato id={chosen.id} size={24} />
        <Words size={15} medium tone="ink2" lines={1} style={{ flexShrink: 1 }}>
          {chosen.name}
        </Words>
        {!only && <Icon name="down" size={17} />}
      </Pressable>
    </View>
  );
}
