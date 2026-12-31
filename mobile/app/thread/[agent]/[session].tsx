import { useLocalSearchParams } from "expo-router";
import { sentLine } from "../../../../packages/web/src/phoneWords";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { isCommandText } from "@catervas/core";
import { afterFailedSend, buildTranscript, type ChatItem } from "../../../../packages/web/src/chatLogic";
import { nowLine, stepLine } from "../../../../packages/web/src/phoneSteps";
import { AgentCato } from "../../../src/AgentCato";
import { phone } from "../../../src/app";
import { Approval, AskCard, Questions } from "../../../src/Asked";
import { Icon, type IconName } from "../../../src/drawings";
import { Markdown } from "../../../src/MarkdownText";
import { useMenu, type MenuItem } from "../../../src/Menu";
import { useNav } from "../../../src/nav";
import { usePart } from "../../../src/phone";
import { Bar, MessageBox, NeedsComputer, Problem, useAway, WithBox } from "../../../src/screen";
import { useSlash } from "../../../src/Slash";
import { FONT, useColours } from "../../../src/theme";
import { tick } from "../../../src/touch";
import { Button, Done, Dot, IconButton, Note, Words } from "../../../src/ui";
import { answeredWords, askedSteps, didNotWork, saidWords, stepsWords, waitsFor, withSteps, type Shown } from "../../../src/words";

/** One thread, as it happens. The newest is at the bottom, near the thumb, where the person answers and writes. */
export default function Thread() {
  const { agent: agentId, session } = useLocalSearchParams<{ agent: string; session: string }>();
  const key = `${agentId}/${session}`;
  const chat = usePart(phone, (state) => state.chats[key]);
  const sent = usePart(phone, (state) => (state.sending?.key === key ? state.sending.text : null));
  const agent = usePart(phone, (state) => state.agents.find((each) => each.id === agentId));
  const list = usePart(phone, (state) => state.threads[agent?.groupId ?? ""]);
  const link = usePart(phone, (state) => state.link);
  const { open } = useNav();
  const { button, openMenu } = useMenu();
  const away = useAway();
  const colours = useColours();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [readsOlder, setReadsOlder] = useState(false);
  const page = useRef<FlatList<Shown>>(null);
  const thread = list?.find((each) => each.agentId === agentId && each.sessionId === session);

  useEffect(() => {
    void phone.openChat(agentId, session);
    return () => phone.closeChat(agentId, session);
  }, [agentId, session]);

  const events = chat?.events;
  const { items, busy } = useMemo(() => buildTranscript(events ?? [], session), [events, session]);
  // The list is drawn from the bottom, so that it opens at the newest and stays there while a reply grows.
  const shown = useMemo(() => withSteps(items.filter(visible), askedSteps(events ?? [])).reverse(), [items, events]);
  const works = busy || sent !== null;
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];

  const waiting = agent?.waitingMessages?.filter((each) => each.sessionId === session) ?? [];
  const takeBack = async (id: string) => {
    const words = await phone.takeBackWaiting(agentId, session, id);
    if (words !== null) setText((now) => afterFailedSend(words, now));
  };

  /** The plan that an approval is about, from the thread itself. */
  const planOf = (id: string) => items.flatMap((item) => (item.kind === "permission" && item.id === id ? [item.detail ?? null] : []))[0] ?? null;

  const send = async (words: string) => {
    if (sending) return;
    setSending(true);
    setText("");
    page.current?.scrollToOffset({ offset: 0, animated: true });
    // The words are in the thread at once. When the computer did not take them, they come back to the box.
    if (!(await phone.send(agentId, session, words))) setText((now) => (now === "" ? words : now));
    setSending(false);
  };
  const { submit, onCommands, above } = useSlash({ agent, session, text, setText, items, title: thread?.title?.trim() || "New thread", send });
  const more = (): MenuItem[] => [
    ...(thread && !thread.state.settled && !works && permissions.length + questions.length === 0 && link === "online" ? [{ key: "settle", title: "Settle this thread", mark: <Icon name="ok" tone="ink2" />, onPress: () => void phone.settle(agentId, session) }] : []),
    { key: "all", title: `All threads of ${agent?.name ?? "this agent"}`, mark: <Icon name="list" tone="ink2" />, onPress: () => open({ pathname: "/agent/[agent]", params: { agent: agentId } }) },
  ];

  return (
    <NeedsComputer>
    <WithBox
      box={<>{above}<MessageBox label="Message" placeholder={`Reply to ${agent?.name ?? "the agent"}…`} text={text} onText={setText} onSend={submit} onCommands={onCommands} sending={sending} disabled={link !== "online"} onStop={busy ? () => void phone.stopReply(agentId, session) : undefined} /></>}
    >
      <Bar
        title={thread?.title?.trim() || "New thread"}
        below={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <AgentCato id={agentId} size={15} />
            <Words size={13} tone="ink3" lines={1} style={{ flexShrink: 1 }}>
              {[agent?.name ?? "", ...(thread?.state.settled ? ["settled"] : [])].join(", ")}
            </Words>
          </View>
        }
      >
        <IconButton icon="edit" size={21} label="New thread" onPress={() => open("/")} />
        <IconButton ref={button} icon="dots" label="More for this thread" onPress={() => openMenu("This thread", more(), { width: 270, end: true })} />
      </Bar>
      <View style={{ paddingTop: away ? 12 : 0 }}>
        <Problem />
        {away && (
          <Note title={away.title} words={away.detail}>
            {away.retry && (
              <Button kind="quiet" onPress={() => phone.retry()} style={{ paddingHorizontal: 10 }}>
                Try again
              </Button>
            )}
          </Note>
        )}
      </View>
      <View style={{ flex: 1 }}>
      <FlatList
        ref={page}
        inverted
        data={shown}
        style={{ flex: 1 }}
        keyExtractor={(item) => `${item.kind}${item.key}`}
        renderItem={({ item }) => <Item item={item} />}
        onEndReached={() => phone.older(agentId, session)}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onScroll={({ nativeEvent }) => setReadsOlder(nativeEvent.contentOffset.y > 400)}
        scrollEventThrottle={100}
        contentContainerStyle={{ paddingVertical: 14, gap: 18 }}
        ListHeaderComponent={
          <View>
            {permissions.map((permission) => (
              <AskCard key={permission.id}>
                <Approval agentId={agentId} permission={permission} plan={planOf(permission.id)} />
              </AskCard>
            ))}
            {questions.map((each) => (
              <AskCard key={each.id}>
                <Questions agentId={agentId} sessionId={session} id={each.id} questions={each.questions} />
              </AskCard>
            ))}
            {sent !== null && (
              <View style={{ marginBottom: 18 }}>
                <Mine text={sent} />
              </View>
            )}
            {works && permissions.length + questions.length === 0 && (
              <Works agentId={agentId} items={items} />
            )}
            {agent && waiting.map((message) => (
              <View key={message.id} accessibilityLabel="Message waiting to be sent" style={{ marginTop: 18 }}>
                <View style={{ opacity: 0.65 }}>
                  <Mine text={[message.text, ...message.files.map((file) => file.name)].filter(Boolean).join("\n")} />
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12, marginHorizontal: 16 }}>
                  <Words size={14} tone="ink3" style={{ flexShrink: 1, textAlign: "right" }}>
                    {message.sending ? "Sending…" : (message.problem ?? waitsFor(agent, session))}
                  </Words>
                  {!message.sending && (
                    <Button kind="quiet" disabled={link !== "online"} onPress={() => void takeBack(message.id)} style={{ paddingHorizontal: 0 }}>
                      Take back
                    </Button>
                  )}
                </View>
              </View>
            ))}
          </View>
        }
        ListFooterComponent={chat?.loading && (shown.length === 0 ? sent === null : chat.read) ? <ActivityIndicator accessibilityLabel="Loading" style={{ margin: 24 }} /> : undefined}
      />
      {readsOlder && (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={{ position: "absolute", bottom: 10, alignSelf: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to the newest message"
            hitSlop={8}
            onPress={() => {
              tick();
              page.current?.scrollToOffset({ offset: 0, animated: true });
            }}
            style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colours.raised, boxShadow: `0 0 0 1px ${colours.line}, 0 4px 16px ${colours.shade}` }}
          >
            <Icon name="down" tone="ink" />
          </Pressable>
        </Animated.View>
      )}
      </View>
    </WithBox>
    </NeedsComputer>
  );
}

/** Thoughts stay on the computer's screen, and what waits for an answer has its card at the bottom. */
function visible(item: ChatItem): boolean {
  if (item.kind === "thought" || item.kind === "asked-card") return false;
  if (item.kind === "permission") return item.choice !== undefined && item.options.length > 0;
  if (item.kind === "questions") return item.answers !== undefined;
  return true;
}

function Line({ children, icon, bad }: { children: ReactNode; icon?: IconName; bad?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 20 }}>
      {icon && <Icon name={icon} size={18} tone={bad ? "problem" : "ink3"} />}
      <Words size={15} tone={bad ? "problem" : "ink3"} style={{ flex: 1 }}>
        {children}
      </Words>
    </View>
  );
}

/** Something the agent made or changed. The phone names it, and the computer opens it. */
function Made({ title, detail }: { title: string; detail: string }) {
  const colours = useColours();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, marginHorizontal: 16, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: colours.line }}>
      <Icon name="file" />
      <View style={{ flex: 1 }}>
        <Words medium style={{ lineHeight: 22 }}>
          {title}
        </Words>
        <Words size={14} tone="ink3">
          {detail}
        </Words>
      </View>
    </View>
  );
}

/** The steps between two messages as one quiet line, which opens in its place. */
function StepLine({ tools }: { tools: Extract<Shown, { kind: "steps" }>["tools"] }) {
  const colours = useColours();
  const [open, setOpen] = useState(false);
  const words = stepsWords(tools);
  return (
    <View style={{ paddingHorizontal: 20, gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={words} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} hitSlop={8} style={({ pressed }) => ({ alignSelf: "flex-start", maxWidth: "100%", minHeight: 28, flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.6 : 1 })}>
        <Words tone="ink3" style={{ flexShrink: 1 }}>
          {words}
        </Words>
        <Icon name={open ? "down" : "next"} size={18} />
      </Pressable>
      {open && (
        <View style={{ marginHorizontal: -4, paddingVertical: 4, borderRadius: 14, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line }}>
          {tools.map((tool) => {
            // What ran is told exactly, because "Ran a command" alone says too little to the person who opens it.
            const line = stepLine(tool);
            const bad = didNotWork(tool);
            const state = tool.asked === "waits" ? "Waits for your answer" : tool.asked ? "Not run" : bad ? "Failed" : null;
            return (
              <View key={tool.key} style={{ flexDirection: "row", gap: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
                <View style={{ paddingTop: 1 }}>
                  <Icon name={line.icon} size={18} tone={bad ? "problem" : "ink3"} />
                </View>
                <View style={{ flex: 1 }}>
                  <Words size={15} tone="ink2" lines={3}>
                    {line.exact !== null && line.words === "Ran" ? "" : `${line.words} `}
                    {line.exact !== null && <Text style={{ fontFamily: FONT.mono, fontSize: 13 }}>{line.exact}</Text>}
                  </Words>
                  {state !== null && (
                    <Words size={13} tone={bad ? "problem" : "ink3"}>
                      {state}
                    </Words>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** What the agent does now, beside its Cato: its last step while that runs. */
function Works({ agentId, items }: { agentId: string; items: readonly ChatItem[] }) {
  const last = items.at(-1);
  const line = last?.kind === "tool" && (last.status === "running" || last.status === "waiting") ? nowLine(last) : null;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20 }}>
      <AgentCato id={agentId} size={28} />
      <View style={{ flex: 1 }}>
        <Words tone="ink3">{line?.words ?? "Thinking"}</Words>
        {line?.exact && (
          <Words size={13} tone="ink3" lines={1} style={{ fontFamily: FONT.mono }}>
            {line.exact}
          </Words>
        )}
      </View>
    </View>
  );
}

/** The person's own message. A command shows as one, in the letters of code. */
function Mine({ text }: { text: string }) {
  return (
    <View style={{ alignSelf: "flex-end", maxWidth: "84%", marginHorizontal: 16, backgroundColor: useColours().bubble, borderRadius: 20, borderBottomRightRadius: 6, borderCurve: "continuous", paddingHorizontal: 15, paddingVertical: 10 }}>
      <Words style={isCommandText(text) ? { fontFamily: FONT.mono, fontSize: 15 } : undefined}>{text}</Words>
    </View>
  );
}

const Item = memo(function Item({ item }: { item: Shown }) {
  switch (item.kind) {
    case "user":
      if (item.fromCatervas || item.automatic) return <Line>{sentLine(item.fromCatervas)}</Line>;
      return <Mine text={`${item.text}${item.files?.map((file) => `\n${file.name}`).join("") ?? ""}`} />;
    case "assistant":
      return (
        <View style={{ paddingHorizontal: 20 }}>
          <Markdown text={item.text} />
        </View>
      );
    case "steps":
      return <StepLine tools={item.tools} />;
    case "permission": {
      const option = item.options.find((each) => each.id === item.choice);
      const no = !option || option.kind.startsWith("reject");
      const { words, exact } = stepLine({ name: item.tool, toolKind: item.toolKind ?? "execute" });
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20 }}>
          <Icon name={no ? "no" : "ok"} size={20} tone={no ? "ink3" : "ready"} />
          <View style={{ flex: 1 }}>
            <Words tone="ink3">{option ? saidWords(option.kind) : "Nobody answered"}</Words>
            <Words size={13} tone="ink3" lines={1} style={exact === null ? undefined : { fontFamily: FONT.mono }}>
              {exact ?? words}
            </Words>
          </View>
        </View>
      );
    }
    case "questions":
      return (
        <View style={{ marginBottom: -12 }}>
          <Done>{answeredWords(item.answers ?? [])}</Done>
        </View>
      );
    case "plan":
      return (
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {item.steps.map((step, index) => (
            <View key={index} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <View style={{ width: 18, height: 22, alignItems: "center", justifyContent: "center" }}>{step.status === "done" ? <Icon name="ok" size={18} tone="ready" /> : <Dot tone={step.status === "in_progress" ? "working" : "quiet"} />}</View>
              <Words size={15} tone={step.status === "in_progress" ? "ink" : "ink3"} style={{ flex: 1 }}>
                {step.text}
              </Words>
            </View>
          ))}
        </View>
      );
    case "error":
      return item.resolved ? null : (
        <Line icon="alert" bad>
          {item.message}
        </Line>
      );
    case "notice":
      return item.warn ? <Line icon="alert">{item.text}</Line> : <Line>{item.text}</Line>;
    case "file":
      return <Made title={item.name} detail="A file. Open it on your computer." />;
    case "item":
      return <Made title={item.name} detail={`${item.made ? "Made" : "Changed"} in the workspace`} />;
    case "outside":
      return <Made title={item.link.title || item.link.url} detail="Changed outside Catervas" />;
    default:
      return null;
  }
});
