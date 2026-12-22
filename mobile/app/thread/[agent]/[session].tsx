import { useLocalSearchParams } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, View } from "react-native";
import { buildTranscript, type ChatItem } from "../../../../packages/web/src/chatLogic";
import { AgentCato } from "../../../src/AgentCato";
import { phone } from "../../../src/app";
import { Approval, AskCard, Questions } from "../../../src/Asked";
import { Icon, type IconName } from "../../../src/drawings";
import { Markdown } from "../../../src/MarkdownText";
import { usePhone } from "../../../src/phone";
import { Bar, MessageBox, Problem, useAway, WithBox } from "../../../src/screen";
import { FONT, useColours } from "../../../src/theme";
import { Button, Done, Dot, Note, Words } from "../../../src/ui";
import { answeredWords, saidWords, stepsWords, stepWords, withSteps, type Shown } from "../../../src/words";

/** One thread, as it happens. The newest is at the bottom, near the thumb, where the person answers and writes. */
export default function Thread() {
  const { agent: agentId, session } = useLocalSearchParams<{ agent: string; session: string }>();
  const { chats, agents, threads, link } = usePhone(phone);
  const away = useAway();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [settling, setSettling] = useState(false);
  const chat = chats[`${agentId}/${session}`];
  const agent = agents.find((each) => each.id === agentId);
  const thread = Object.values(threads)
    .flat()
    .find((each) => each.agentId === agentId && each.sessionId === session);

  useEffect(() => {
    void phone.openChat(agentId, session);
    return () => phone.closeChat(agentId, session);
  }, [agentId, session]);

  const events = chat?.events;
  const { items, busy } = useMemo(() => buildTranscript(events ?? [], session), [events, session]);
  // The list is drawn from the bottom, so that it opens at the newest and stays there while a reply grows.
  const shown = useMemo(() => withSteps(items.filter(visible)).reverse(), [items]);
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];

  /** The plan that an approval is about, from the thread itself. */
  const planOf = (id: string) => items.flatMap((item) => (item.kind === "permission" && item.id === id ? [item.detail ?? null] : []))[0] ?? null;

  const send = async () => {
    const words = text.trim();
    if (words === "" || sending) return;
    setSending(true);
    // The words leave the box only when the computer has them.
    if (await phone.send(agentId, session, words)) setText("");
    setSending(false);
  };
  const settle = async () => {
    setSettling(true);
    await phone.settle(agentId, session);
    setSettling(false);
  };

  return (
    <WithBox
      box={<MessageBox label="Message" placeholder="Write a reply…" text={text} onText={setText} onSend={send} sending={sending} disabled={link !== "online"} onStop={busy ? () => void phone.stopReply(agentId, session) : undefined} />}
    >
      <Bar
        title={thread?.title?.trim() || "New thread"}
        below={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <AgentCato id={agentId} size={16} />
            <Words size={13} tone="ink3" lines={1}>
              {agent?.name ?? ""}
            </Words>
          </View>
        }
        action={
          thread?.state.settled ? (
            <Words size={15} tone="ink3" style={{ paddingHorizontal: 12 }}>
              Settled
            </Words>
          ) : thread && !busy && permissions.length + questions.length === 0 && link === "online" ? (
            <Button kind="quiet" busy={settling} onPress={() => void settle()} style={{ paddingHorizontal: 12 }}>
              Settle
            </Button>
          ) : undefined
        }
      />
      <View style={{ paddingTop: 12 }}>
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
      <FlatList
        inverted
        data={shown}
        style={{ flex: 1 }}
        keyExtractor={(item) => `${item.kind}${item.key}`}
        renderItem={({ item }) => <Item item={item} />}
        onEndReached={() => phone.older(agentId, session)}
        keyboardDismissMode="interactive"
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
            {busy && permissions.length + questions.length === 0 && (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20 }}>
                <Dot tone="working" />
                <Words size={15} tone="ink3">
                  {`${agent?.name ?? "The agent"} is working`}
                </Words>
              </View>
            )}
          </View>
        }
        ListFooterComponent={chat?.loading ? <ActivityIndicator accessibilityLabel="Loading" style={{ margin: 24 }} /> : undefined}
      />
    </WithBox>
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

/** The steps between two messages as one line, which opens in its place. */
function StepLine({ tools }: { tools: Extract<Shown, { kind: "steps" }>["tools"] }) {
  const colours = useColours();
  const [open, setOpen] = useState(false);
  const failed = tools.filter((tool) => tool.status === "failed").length;
  const words = `${stepsWords(tools)}${failed > 0 ? `, ${failed} did not work` : ""}`;
  return (
    <View style={{ paddingHorizontal: 16, gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={words}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        hitSlop={6}
        style={({ pressed }) => ({ alignSelf: "flex-start", maxWidth: "100%", minHeight: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18, borderWidth: 1, borderColor: colours.line, backgroundColor: pressed ? colours.press : "transparent" })}
      >
        <Icon name="list" size={18} />
        <Words size={14} tone="ink3" style={{ flexShrink: 1 }}>
          {words}
        </Words>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="down" size={18} />
        </View>
      </Pressable>
      {open && (
        <View style={{ gap: 8, marginLeft: 18, paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: colours.line }}>
          {tools.map((tool) => {
            // What ran is told exactly, because "Ran a command" alone says too little to the person who opens it.
            const exact = tool.toolKind === "execute" || tool.toolKind === "read" || tool.toolKind === "edit";
            return (
              <Words key={tool.key} size={14} tone={tool.status === "failed" ? "problem" : "ink2"} lines={4} style={exact ? { fontFamily: FONT.mono, fontSize: 13 } : undefined}>
                {`${exact ? tool.name : stepWords(tool)}${tool.status === "failed" ? " (did not work)" : ""}`}
              </Words>
            );
          })}
        </View>
      )}
    </View>
  );
}

const Item = memo(function Item({ item }: { item: Shown }) {
  const colours = useColours();
  switch (item.kind) {
    case "user":
      if (item.fromCatervas || item.automatic) return <Line>Catervas sent a message.</Line>;
      return (
        <View style={{ alignSelf: "flex-end", maxWidth: "84%", marginHorizontal: 16, backgroundColor: colours.bubble, borderRadius: 18, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Words>{item.text}</Words>
          {item.files?.map((file) => (
            <Words key={file.name} size={14} tone="ink3">
              {file.name}
            </Words>
          ))}
        </View>
      );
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
      return (
        <View style={{ marginBottom: -12 }}>
          <Done no={!option || option.kind.startsWith("reject")}>{`${option ? saidWords(option.kind) : "Nobody answered"}: ${item.tool}`}</Done>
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
      return <Line>{item.text}</Line>;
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
