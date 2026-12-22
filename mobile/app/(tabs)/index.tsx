import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { phone } from "../../src/app";
import { Approval, AskCard, Questions } from "../../src/Asked";
import { AgentCato } from "../../src/AgentCato";
import { Cato, Icon } from "../../src/drawings";
import { usePhone, type PhoneThread } from "../../src/phone";
import { Away, Place, useAway } from "../../src/screen";
import { useColours } from "../../src/theme";
import { Calm, Done, Dot, Heading, Row, Words } from "../../src/ui";
import { ago, needsYou, threadsOf, waitingOf, type Tone } from "../../src/words";

/** The most threads of the last group that show here. All of them are with their agent. */
const IDLE_SHOWN = 5;

/** The first place: what waits on the person, from every workspace, with its answers. Then the work that goes on. */
export default function WaitingOnYou() {
  const { loaded, agents, threads } = usePhone(phone);
  const away = useAway();
  const router = useRouter();
  // What the person answered shows where the question was, until they leave this place.
  const [said, setSaid] = useState<{ key: string; thread: string; words: string; no: boolean }[]>([]);
  useFocusEffect(useCallback(() => () => setSaid([]), []));

  const all = Object.values(threads).flat();
  const waiting = waitingOf(agents).filter((each) => !said.some(({ key }) => key === each.key));
  // The list of threads follows an answer about a second later, so a thread that was answered is not named meanwhile.
  const others = needsYou(all, waitingOf(agents)).filter((thread) => !said.some((each) => each.thread === thread.sessionId));
  const threadOf = (agentId: string, sessionId: string | null) => all.find((each) => each.agentId === agentId && each.sessionId === sessionId);
  const rows = (list: PhoneThread[]) =>
    list.map((thread, index) => (
      <Row
        key={`${thread.agentId}/${thread.sessionId}`}
        first={index === 0}
        title={thread.title?.trim() || "New thread"}
        detail={thread.state.settled || !thread.state.detail || thread.state.reason !== "needs-you" ? `${thread.agentName}, ${ago(thread.lastActiveAt, Date.now())}` : thread.state.detail}
        before={<AgentCato id={thread.agentId} />}
        after={<Icon name="next" size={18} />}
        onPress={() => router.push(`/thread/${thread.agentId}/${thread.sessionId}`)}
      />
    ));
  const group = (words: string, tone: Tone, list: PhoneThread[]) =>
    list.length > 0 && (
      <View>
        <Heading mark={<Dot tone={tone} />}>{words}</Heading>
        {rows(list)}
      </View>
    );

  if (away) {
    return (
      <Place title="Waiting on you">
        <Away {...away} />
      </Place>
    );
  }
  return (
    <Place title="Waiting on you">
      {!loaded && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />}
      {said.map((each) => (
        <Done key={each.key} no={each.no}>
          {each.words}
        </Done>
      ))}
      {waiting.map((each) => {
        const onSaid = (words: string, no: boolean) => setSaid((have) => [...have, { key: each.key, thread: each.sessionId ?? "", words, no }]);
        const openThread = () => each.sessionId && router.push(`/thread/${each.agent.id}/${each.sessionId}`);
        const title = threadOf(each.agent.id, each.sessionId)?.title?.trim() || "New thread";
        return (
          <AskCard key={each.key} head={<Head title={title} detail={`${each.agent.name}, ${ago(each.askedAt, Date.now())}`} agentId={each.agent.id} onPress={openThread} />}>
            {each.permission && <Approval agentId={each.agent.id} permission={each.permission} onOpen={openThread} onSaid={onSaid} />}
            {each.question && each.sessionId && <Questions agentId={each.agent.id} sessionId={each.sessionId} id={each.question.id} questions={each.question.questions} onSaid={onSaid} />}
          </AskCard>
        );
      })}
      {rows(others)}
      {loaded && waiting.length === 0 && others.length === 0 && <Calm drawing={<Cato size={52} />} title="Nothing waits on you" words="Your agents go on with their work." />}
      {group("Working", "working", threadsOf(all, "working"))}
      {group("Waiting for merge", "merge", threadsOf(all, "merge"))}
      {group("Idle", "quiet", threadsOf(all, "idle").slice(0, IDLE_SHOWN))}
    </Place>
  );
}

/** The thread that a card belongs to. It opens the thread. */
function Head({ title, detail, agentId, onPress }: { title: string; detail: string; agentId: string; onPress: () => void }) {
  const colours = useColours();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`} onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, marginHorizontal: 8, marginBottom: 8, padding: 8, borderRadius: 8, backgroundColor: pressed ? colours.press : "transparent" })}>
      <AgentCato id={agentId} />
      <View style={{ flex: 1 }}>
        <Words medium style={{ lineHeight: 22 }}>
          {title}
        </Words>
        <Words size={14} tone="ink3" lines={1}>
          {detail}
        </Words>
      </View>
      <Icon name="next" size={18} />
    </Pressable>
  );
}
