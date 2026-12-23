import { WORKSPACE_COLOURS, nextWorkspaceColour, type WorkspaceColour } from "@catervas/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import type { PhoneGroup } from "@catervas/remote";
import { Apart } from "../src/Apart";
import { phone } from "../src/app";
import { Icon, PlanMark } from "../src/drawings";
import { Older, useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { PlanSignIn } from "../src/PlanSignIn";
import { Services } from "../src/Services";
import { FONT, useColours, useWorkspaceColour } from "../src/theme";
import { tick } from "../src/touch";
import { Button, Words } from "../src/ui";
import { planWords } from "../src/words";

const PLANS = { "claude-code": "claude", codex: "chatgpt" } as const;
type Program = keyof typeof PLANS;

/** A new workspace in three steps: its name and agent, the agent's sign-in, and the connectors. */
export default function NewWorkspace() {
  const router = useRouter();
  const older = useOlder();
  const [made, setMade] = useState<PhoneGroup | null>(null);
  const [step, setStep] = useState<"sign-in" | "connectors">("sign-in");
  const agent = made?.members[0];
  const connected = usePart(phone, (state) => (agent ? state.plans[agent]?.connected === true && state.plans[agent].signingIn === null : false));
  const done = () => router.dismissTo("/");
  if (older) {
    return (
      <Apart title="New workspace">
        <Older what="A new workspace" />
      </Apart>
    );
  }
  if (!made) return <Make onMade={setMade} />;
  if (agent && step === "sign-in") {
    return (
      <Apart step="Step 2 of 3" title="Connect its agent" words={connected ? `The agent of ${made.name} is ready to work.` : `${made.name} is ready. Its agent now needs a model to think with.`} foot={connected ? undefined : <Button kind="quiet" onPress={() => setStep("connectors")}>Do this later</Button>}>
        <AgentSignIn id={agent} onNext={() => setStep("connectors")} />
      </Apart>
    );
  }
  return (
    <Apart step="Step 3 of 3" title="Add connectors" words={`The agents of ${made.name} can work with these services. Each opens its own sign-in page. You can add more at any time.`} foot={<Button kind="primary" onPress={done}>{`Start in ${made.name}`}</Button>}>
      <View style={{ marginHorizontal: -20 }}>
        <Services group={made.id} />
      </View>
    </Apart>
  );
}

function AgentSignIn({ id, onNext }: { id: string; onNext: () => void }) {
  const name = usePart(phone, (state) => state.agents.find((each) => each.id === id)?.name ?? "The agent");
  return (
    <PlanSignIn agentId={id} agentName={name}>
      <Button kind="primary" onPress={onNext}>
        Next: add connectors
      </Button>
    </PlanSignIn>
  );
}

function Make({ onMade }: { onMade: (group: PhoneGroup) => void }) {
  const colours = useColours();
  const groups = usePart(phone, (state) => state.groups);
  const programs = usePart(phone, (state) => state.programs);
  const online = usePart(phone, (state) => state.link === "online");
  const [name, setName] = useState("");
  const [colour, setColour] = useState<WorkspaceColour>(() => nextWorkspaceColour(groups.map((group) => group.colour as WorkspaceColour)));
  const [picked, setPicked] = useState<Program | null>(null);
  const [busy, setBusy] = useState(false);
  const offered = (Object.keys(PLANS) as Program[]).map((id) => ({ id, program: programs?.find((each) => each.id === id) }));
  // The first one that is ready is chosen, until the person chooses.
  const chosen = picked ?? offered.find((each) => each.program?.ready)?.id ?? null;
  // The computer names the new workspace before its answer comes, and a second try asks for the same one.
  const [asked, setAsked] = useState<string | null>(null);
  const taken = name.trim() !== asked && groups.some((group) => group.name.trim().toLowerCase() === name.trim().toLowerCase());
  const make = async () => {
    if (chosen === null) return;
    setBusy(true);
    setAsked(name.trim());
    const group = await phone.newWorkspace(name.trim(), colour, chosen);
    setBusy(false);
    if (group) onMade(group);
  };
  return (
    <Apart
      step="Step 1 of 3"
      title="New workspace"
      words="One project, with its own agent, connectors and pages."
      foot={
        <Button kind="primary" busy={busy} disabled={!online || name.trim() === "" || taken || chosen === null} onPress={() => void make()}>
          Make workspace
        </Button>
      }
    >
      <View style={{ gap: 28 }}>
        <View style={{ gap: 8 }}>
          <Words size={14} bold tone="ink3">
            Name
          </Words>
          <TextInput
            accessibilityLabel="Name of the new workspace"
            placeholder="For example Catervas website"
            placeholderTextColor={colours.ink3}
            autoFocus
            maxLength={64}
            value={name}
            onChangeText={setName}
            style={{ minHeight: 52, borderRadius: 14, borderCurve: "continuous", borderWidth: 1, borderColor: taken ? colours.problem : colours.lineStrong, color: colours.ink, fontFamily: FONT.text, fontSize: 17, paddingHorizontal: 16, outlineWidth: 0 }}
          />
          {taken && (
            <Words size={14} tone="problem">
              You have a workspace with this name.
            </Words>
          )}
        </View>
        <View style={{ gap: 10 }}>
          <Words size={14} bold tone="ink3">
            Colour
          </Words>
          <View accessibilityRole="radiogroup" accessibilityLabel="Colour of the new workspace" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginLeft: -3 }}>
            {WORKSPACE_COLOURS.map((each) => (
              <Swatch key={each} colour={each} on={each === colour} onPress={() => setColour(each)} />
            ))}
          </View>
        </View>
        <View style={{ gap: 10 }}>
          <Words size={14} bold tone="ink3">
            Its agent thinks with
          </Words>
          {programs === null ? (
            <ActivityIndicator accessibilityLabel="Loading" style={{ alignSelf: "flex-start", margin: 12 }} />
          ) : (
            <View accessibilityRole="radiogroup" accessibilityLabel="The model of its agent" style={{ gap: 10 }}>
              {offered.map(({ id, program }) => {
                const plan = planWords(PLANS[id]);
                const on = chosen === id;
                const ready = program?.ready === true;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on, disabled: !ready }}
                    accessibilityLabel={plan.name}
                    disabled={!ready}
                    onPress={() => {
                      tick();
                      setPicked(id);
                    }}
                    style={{ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: on ? 13 : 14, paddingVertical: 12, borderRadius: 16, borderCurve: "continuous", borderWidth: on ? 2 : 1, borderColor: on ? colours.ink : colours.lineStrong, opacity: ready ? 1 : 0.55 }}
                  >
                    <PlanMark kind={PLANS[id]} />
                    <View style={{ flex: 1 }}>
                      <Words medium>{plan.name}</Words>
                      <Words size={14} tone="ink3">
                        {ready ? `Your ${plan.plan}, with ${program!.name}` : "Install it in Catervas on the computer first"}
                      </Words>
                    </View>
                    {on && <Icon name="tick" tone="ink" />}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </View>
    </Apart>
  );
}

function Swatch({ colour, on, onPress }: { colour: string; on: boolean; onPress: () => void }) {
  const colours = useColours();
  const paint = useWorkspaceColour(colour);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={colour.charAt(0).toUpperCase() + colour.slice(1)}
      hitSlop={{ top: 8, bottom: 8, left: 3, right: 3 }}
      onPress={() => {
        tick();
        onPress();
      }}
      style={{ width: 38, height: 38, borderRadius: 13, borderCurve: "continuous", borderWidth: 2, borderColor: on ? colours.ink : "transparent", alignItems: "center", justifyContent: "center" }}
    >
      <View style={{ width: 29, height: 29, borderRadius: 9, borderCurve: "continuous", backgroundColor: paint, alignItems: "center", justifyContent: "center" }}>{on && <Icon name="tick" size={18} tone="onColour" heavy />}</View>
    </Pressable>
  );
}
