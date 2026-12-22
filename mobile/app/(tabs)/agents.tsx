import { useRouter } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import type { PhoneAgent } from "@catervas/remote";
import { AgentCato } from "../../src/AgentCato";
import { phone } from "../../src/app";
import { usePhone } from "../../src/phone";
import { Away, Place, useAway } from "../../src/screen";
import { Heading, Pill, Row, StateMark, Tile, Words } from "../../src/ui";
import { agentState } from "../../src/words";

/** Each workspace with its agents, and what needs a look. */
export default function Agents() {
  const { loaded, groups, agents, threads, link } = usePhone(phone);
  const away = useAway();
  const router = useRouter();
  const chatting = agents.filter((agent) => !agent.jobsOnly);
  const loose = chatting.filter((agent) => !groups.some((group) => group.id === agent.groupId));
  // What an agent did last is not what it does now, so its state shows only while the computer is connected. An agent
  // that is ready has nothing to say.
  const stateOf = (agent: PhoneAgent) => {
    const state = agentState(agent);
    if (link !== "online" || state.tone === "ready") return null;
    return state.tone === "waiting" ? <Pill>{state.words}</Pill> : <StateMark {...state} dot={state.tone !== "quiet"} />;
  };
  const newest = (agent: PhoneAgent) =>
    (threads[agent.groupId ?? ""] ?? []).filter((each) => each.agentId === agent.id).sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0]?.title?.trim() || null;
  const rows = (list: PhoneAgent[]) =>
    list.map((agent, index) => <Row key={agent.id} first={index === 0} title={agent.name} before={<AgentCato id={agent.id} size={34} />} state={stateOf(agent)} detail={newest(agent)} onPress={() => router.push(`/agent/${agent.id}`)} />);
  return (
    <Place title="Agents">
      {away && <Away {...away} />}
      {!loaded && !away && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />}
      {groups.map((group) => {
        const own = chatting.filter((agent) => agent.groupId === group.id);
        return own.length === 0 ? null : (
          <View key={group.id}>
            <Heading mark={<Tile name={group.name} colour={group.colour} />}>{group.name}</Heading>
            {rows(own)}
          </View>
        );
      })}
      {loose.length > 0 && (
        <View>
          <Heading>In no workspace</Heading>
          {rows(loose)}
        </View>
      )}
      {loaded && chatting.length === 0 && (
        <Words tone="ink3" style={{ paddingHorizontal: 20 }}>
          This computer has no agent yet. Make one in Catervas on the computer.
        </Words>
      )}
    </Place>
  );
}
