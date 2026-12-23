import { useRouter } from "expo-router";
import { useEffect } from "react";
import { phone } from "../src/app";
import { AgentCato } from "../src/AgentCato";
import { Icon } from "../src/drawings";
import { Older, useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { Away, Place, useAway } from "../src/screen";
import { useAgentsOf, useSpaces } from "../src/space";
import { Row, StateMark, Words } from "../src/ui";
import { planWords } from "../src/words";

/** Each agent of the workspace, and whose Claude or ChatGPT plan it thinks with. */
export default function SignIns() {
  const away = useAway();
  const older = useOlder();
  const router = useRouter();
  const { space } = useSpaces();
  const { members } = useAgentsOf(space);
  const plans = usePart(phone, (state) => state.plans);
  const ids = members.map((each) => each.id).join(" ");
  useEffect(() => {
    if (!older) for (const id of ids.split(" ").filter(Boolean)) void phone.readPlan(id);
  }, [ids, older]);
  return (
    <Place title="Claude and ChatGPT" below={space?.name}>
      {away ? <Away {...away} /> : older ? <Older what="A sign-in" /> : null}
      {!away && !older && (
        <Words size={15} tone="ink3" style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
          Each agent thinks with its own sign-in. Other workspaces do not get it.
        </Words>
      )}
      {!away &&
        !older &&
        members.map((agent, index) => {
          const plan = plans[agent.id];
          const name = plan?.kind ? planWords(plan.kind).name : null;
          return (
            <Row
              key={agent.id}
              first={index === 0}
              title={agent.name}
              before={<AgentCato id={agent.id} size={34} />}
              detail={!plan ? "…" : name === null ? "Signs in on your computer" : plan.connected ? <StateMark words={[name, plan.account].filter(Boolean).join(", ")} tone="ready" /> : <StateMark words={`Not signed in to ${name}`} tone={plan.needed ? "waiting" : "quiet"} />}
              after={name && <Icon name="next" size={18} />}
              onPress={() => name && router.push({ pathname: "/sign-in/[agent]", params: { agent: agent.id } })}
            />
          );
        })}
    </Place>
  );
}
