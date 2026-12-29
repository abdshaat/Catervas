import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { LEFT, queueOf } from "../../packages/web/src/phoneQueue";
import { phone } from "../src/app";
import { Approval, AskCard, Questions } from "../src/Asked";
import { AgentCato } from "../src/AgentCato";
import { Cato, Icon } from "../src/drawings";
import { useNav } from "../src/nav";
import { usePart, type PhoneThread } from "../src/phone";
import { LOOSE } from "../src/places";
import { Away, Place, useAway } from "../src/screen";
import { useSpaces } from "../src/space";
import { useColours } from "../src/theme";
import { ThreadRow } from "../src/ThreadRow";
import { Calm, Count, Done, Dot, Heading, Row, Tile, Words } from "../src/ui";
import { ago, needsYou, threadsOf, waitingOf, type Tone, type Waiting } from "../src/words";

/** The most threads of the last group that show here. All of them are with their agent. */
const IDLE_SHOWN = 5;

/** What waits on the person in this workspace, with its answers, then the work that goes on. Other workspaces are named below. */
export default function WaitingOnYou() {
  const loaded = usePart(phone, (state) => state.loaded);
  const everybody = usePart(phone, (state) => state.agents);
  const threads = usePart(phone, (state) => state.threads);
  const { space, spaces, waiting: counts } = useSpaces();
  const away = useAway();
  const { push } = useNav();
  // What the person answered shows where the question was, until they leave this place.
  const [said, setSaid] = useState<{ key: string; thread: string; words: string; no: boolean }[]>([]);
  const had = useRef<{ space: string; list: Waiting[] }>({ space: "", list: [] });
  useFocusEffect(
    useCallback(
      () => () => {
        had.current.list = [];
        setSaid([]);
      },
      [],
    ),
  );

  const agents = everybody.filter((agent) => (agent.groupId ?? LOOSE) === space?.id);
  const all = threads[space?.id ?? ""] ?? [];
  const elsewhere = spaces.filter((each) => each.id !== space?.id && (counts[each.id] ?? 0) > 0);
  const waiting = waitingOf(agents).filter((each) => !said.some(({ key }) => key === each.key));
  // Another workspace is another list.
  const cards = queueOf(had.current.space === (space?.id ?? "") ? had.current.list : [], waitingOf(agents));
  had.current = { space: space?.id ?? "", list: cards.map((each) => each.card) };
  // The list of threads follows an answer about a second later, so a thread that was answered is not named meanwhile.
  const others = needsYou(all, waitingOf(agents)).filter((thread) => !said.some((each) => each.thread === thread.sessionId));
  const threadOf = (agentId: string, sessionId: string | null) => all.find((each) => each.agentId === agentId && each.sessionId === sessionId);
  const rows = (list: PhoneThread[]) =>
    list.map((thread, index) => <ThreadRow key={`${thread.agentId}/${thread.sessionId}`} thread={thread} first={index === 0} agent quiet detail={thread.state.settled || thread.state.reason !== "needs-you" || !thread.state.detail ? thread.agentName : thread.state.detail} />);
  const group = (words: string, tone: Tone, list: PhoneThread[]) =>
    list.length > 0 && (
      <View>
        <Heading mark={<Dot tone={tone} />}>{words}</Heading>
        {rows(list)}
      </View>
    );

  if (away) {
    return (
      <Place title="Waiting on you" below={space?.name}>
        <Away {...away} />
      </Place>
    );
  }
  return (
    <Place title="Waiting on you" below={space?.name}>
      {!loaded && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />}
      {cards.map(({ card: each, waits }) => {
        const answer = said.find(({ key }) => key === each.key);
        // One that does not wait any more was answered somewhere else, or the agent took it back.
        if (answer || !waits)
          return (
            <Done key={each.key} no={answer?.no ?? true}>
              {answer?.words ?? LEFT}
            </Done>
          );
        const onSaid = (words: string, no: boolean) => setSaid((have) => [...have, { key: each.key, thread: each.sessionId ?? "", words, no }]);
        const openThread = () => each.sessionId && push(`/thread/${each.agent.id}/${each.sessionId}`);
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
      {elsewhere.length > 0 && (
        <View>
          <Heading>In other workspaces</Heading>
          {elsewhere.map((each, index) => (
            <Row key={each.id} first={index === 0} title={each.name} before={<Tile name={each.name} colour={each.colour} size={30} />} after={<Count>{counts[each.id]!}</Count>} onPress={() => phone.chooseSpace(each.id)} />
          ))}
        </View>
      )}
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
