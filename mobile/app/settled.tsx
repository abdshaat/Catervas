import { ActivityIndicator, View } from "react-native";
import { phone } from "../src/app";
import { Cato } from "../src/drawings";
import { usePart } from "../src/phone";
import { byDay, settledAt } from "../src/places";
import { Away, Place, useAway } from "../src/screen";
import { useSpaces } from "../src/space";
import { ThreadRow } from "../src/ThreadRow";
import { Calm, Heading } from "../src/ui";
import { cameTo } from "../src/words";

/** The most settled threads that show. The older ones are on the page of their agent. */
const SHOWN = 100;

/** The finished threads of the workspace, by the day they were settled, each with what came of it. */
export default function Settled() {
  const away = useAway();
  const { space } = useSpaces();
  const threads = usePart(phone, (state) => state.threads[space?.id ?? ""]);
  const days = byDay((threads ?? []).filter((thread) => thread.state.settled).sort((a, b) => settledAt(b) - settledAt(a)).slice(0, SHOWN), Date.now(), settledAt);
  return (
    <Place title="Settled" below={space?.name}>
      {away && <Away {...away} />}
      {!threads && !away && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />}
      {days.map((day, at) => (
        <View key={day.label}>
          <Heading first={at === 0}>{day.label}</Heading>
          {day.threads.map((thread, index) => (
            <ThreadRow key={`${thread.agentId}/${thread.sessionId}`} thread={thread} first={index === 0} agent detail={cameTo(thread.requests) ?? thread.agentName} />
          ))}
        </View>
      ))}
      {threads && days.length === 0 && !away && <Calm drawing={<Cato size={52} />} title="No thread is settled yet" words="When an agent finishes every request of a thread, the thread shows here." />}
    </Place>
  );
}
