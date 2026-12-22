import { Stack, useLocalSearchParams } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { buildTranscript, type ChatItem } from "../../../../packages/web/src/chat";
import { phone } from "../../../src/app";
import { Approval, Questions } from "../../../src/Asked";
import { LinkBar } from "../../../src/LinkBar";
import { Markdown } from "../../../src/MarkdownText";
import { usePhone } from "../../../src/phone";
import { useColours } from "../../../src/theme";
import { Button, Card, Words } from "../../../src/ui";

/** One thread, as it happens. The newest is at the bottom, where the person writes. */
export default function Thread() {
  const { agent: agentId, session } = useLocalSearchParams<{ agent: string; session: string }>();
  const { chats, agents, threads, link } = usePhone(phone);
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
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
  const shown = useMemo(() => items.filter(visible).reverse(), [items]);
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];

  const box = useRef<ComponentRef<typeof TextInput>>(null);
  const send = async () => {
    const words = text.trim();
    if (words === "" || sending) return;
    setSending(true);
    // The words leave the box only when the computer has them.
    if (await phone.send(agentId, session, words)) setText("");
    setSending(false);
    box.current?.focus();
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={insets.top + 44} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: thread?.title?.trim() || "New thread" }} />
      <LinkBar />
      <FlatList
        inverted
        data={shown}
        keyExtractor={(item) => `${item.kind}${item.key}`}
        renderItem={({ item }) => <Item item={item} />}
        onEndReached={() => phone.older(agentId, session)}
        contentContainerStyle={{ paddingVertical: 16, gap: 16 }}
        ListHeaderComponent={
          <View>
            {permissions.map((permission) => (
              <Card key={permission.id}>
                <Approval agentId={agentId} permission={permission} />
              </Card>
            ))}
            {questions.map((each) => (
              <Card key={each.id}>
                <Questions agentId={agentId} sessionId={session} id={each.id} questions={each.questions} />
              </Card>
            ))}
            {busy && permissions.length === 0 && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20 }}>
                <ActivityIndicator size="small" color={colours.working} />
                <Words size={14} tone="ink3">
                  {`${agent?.name ?? "The agent"} is working`}
                </Words>
              </View>
            )}
          </View>
        }
        ListFooterComponent={chat?.loading ? <ActivityIndicator accessibilityLabel="Loading" style={{ margin: 24 }} /> : undefined}
      />
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 12), borderTopWidth: 1, borderTopColor: colours.line }}>
        <TextInput
          ref={box}
          accessibilityLabel="Message"
          placeholder={`Ask ${agent?.name ?? "the agent"} to do something…`}
          placeholderTextColor={colours.ink3}
          multiline
          rows={1}
          value={text}
          onChangeText={setText}
          style={{ flex: 1, minHeight: 44, maxHeight: 160, borderRadius: 16, borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontSize: 16, lineHeight: 22, paddingHorizontal: 14, paddingVertical: 10 }}
        />
        {busy && text.trim() === "" ? (
          <Button label="Stop the reply" onPress={() => void phone.stopReply(agentId, session)}>
            Stop
          </Button>
        ) : (
          <Button kind="primary" busy={sending} disabled={text.trim() === "" || link !== "online"} onPress={() => void send()}>
            Send
          </Button>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

/** Thoughts stay on the computer's screen, and what waits for an answer has its card at the bottom. */
function visible(item: ChatItem): boolean {
  if (item.kind === "thought" || item.kind === "asked-card") return false;
  if (item.kind === "permission") return item.choice !== undefined;
  if (item.kind === "questions") return item.answers !== undefined;
  return true;
}

const Item = memo(function Item({ item }: { item: ChatItem }) {
  const colours = useColours();
  const line = (words: string, tone: "ink3" | "problem" = "ink3") => (
    <Words size={14} tone={tone} lines={3} style={{ paddingHorizontal: 20 }}>
      {words}
    </Words>
  );
  switch (item.kind) {
    case "user":
      if (item.fromCatervas || item.automatic) return line("Catervas sent a message.");
      return (
        <View style={{ alignSelf: "flex-end", maxWidth: "86%", marginHorizontal: 16, backgroundColor: colours.sunken, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Words size={16}>{item.text}</Words>
          {item.files?.map((file) => (
            <Words key={file.name} size={13} tone="ink3">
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
    case "tool":
      return line(`${item.status === "failed" ? "✕" : item.status === "ok" ? "✓" : "·"} ${item.name}`, item.status === "failed" ? "problem" : "ink3");
    case "permission":
      return line(`${item.choice === null ? "Withdrawn" : (item.options.find((option) => option.id === item.choice)?.label ?? "Answered")}: ${item.tool}`);
    case "plan":
      return (
        <View style={{ paddingHorizontal: 20, gap: 4 }}>
          {item.steps.map((step, index) => (
            <Words key={index} size={14} tone={step.status === "in_progress" ? "ink" : "ink3"}>
              {`${step.status === "done" ? "✓" : step.status === "in_progress" ? "→" : "○"} ${step.text}`}
            </Words>
          ))}
        </View>
      );
    case "error":
      return item.resolved ? null : line(item.message, "problem");
    case "notice":
      return line(item.text);
    case "file":
      return line(`File: ${item.name}. Open it on your computer.`);
    case "item":
      return line(`${item.made ? "Made" : "Changed"}: ${item.name}`);
    case "outside":
      return line(`Changed: ${item.link.title || item.link.url}`);
    case "questions":
      return (
        <View style={{ paddingHorizontal: 20, gap: 4 }}>
          {item.questions.map((question, index) => (
            <Words key={index} size={14} tone="ink3">
              {`${question.question} ${[...(item.answers?.[index]?.picked ?? []), item.answers?.[index]?.own ?? ""].filter(Boolean).join(", ")}`}
            </Words>
          ))}
        </View>
      );
    default:
      return null;
  }
});
