import { useLocalSearchParams, useRouter } from "expo-router";
import { Apart } from "../../src/Apart";
import { phone } from "../../src/app";
import { Older, useOlder } from "../../src/Older";
import { usePart } from "../../src/phone";
import { PlanSignIn } from "../../src/PlanSignIn";
import { Button } from "../../src/ui";

/** The sign-in of one agent to the person's plan. */
export default function SignIn() {
  const { agent: id } = useLocalSearchParams<{ agent: string }>();
  const router = useRouter();
  const older = useOlder();
  const name = usePart(phone, (state) => state.agents.find((each) => each.id === id)?.name ?? "The agent");
  return (
    <Apart title={`Sign in ${name}`}>
      {older ? (
        <Older what="A sign-in" />
      ) : (
        <PlanSignIn agentId={id} agentName={name}>
          <Button kind="primary" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
            Done
          </Button>
        </PlanSignIn>
      )}
    </Apart>
  );
}
