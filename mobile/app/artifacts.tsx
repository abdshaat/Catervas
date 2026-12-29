import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { phone } from "../src/app";
import { Cato, Icon } from "../src/drawings";
import { useNav } from "../src/nav";
import { Older, useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { artifactTree } from "../src/places";
import { Away, Place, useAway } from "../src/screen";
import { useSpaces } from "../src/space";
import { FONT, useColours } from "../src/theme";
import { Calm, Words } from "../src/ui";
import { ago } from "../src/words";

/** From this many artifacts on, a field finds one by its name. */
const SEARCH_FROM = 9;

/** Everything that people and agents made in the workspace, each under the one it sits inside. */
export default function Artifacts() {
  const colours = useColours();
  const away = useAway();
  const older = useOlder();
  const { push } = useNav();
  const { space } = useSpaces();
  const group = space?.id ?? "";
  const artifacts = usePart(phone, (state) => state.artifacts[group]);
  const [words, setWords] = useState("");
  useEffect(() => {
    if (group && !older) void phone.readArtifacts(group);
  }, [group, older]);
  const rows = useMemo(() => artifactTree(artifacts ?? [], words), [artifacts, words]);
  return (
    <Place title="Artifacts" below={space?.name}>
      {away ? <Away {...away} /> : older ? <Older what="Artifacts" /> : !artifacts ? <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} /> : null}
      {!away && artifacts && artifacts.length >= SEARCH_FROM && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, marginHorizontal: 16, marginBottom: 14, paddingHorizontal: 14, borderRadius: 14, borderCurve: "continuous", backgroundColor: colours.sunken }}>
          <Icon name="search" size={19} />
          <TextInput accessibilityLabel="Search the artifacts" placeholder="Search" placeholderTextColor={colours.ink3} autoCorrect={false} value={words} onChangeText={setWords} style={{ flex: 1, minHeight: 44, color: colours.ink, fontFamily: FONT.text, fontSize: 16, outlineWidth: 0 }} />
        </View>
      )}
      {!away &&
        rows.map(({ artifact, depth }) => (
          <Pressable key={artifact.id} accessibilityRole="button" accessibilityLabel={artifact.name} onPress={() => push(`/artifact/${artifact.id}`)} style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 20 + Math.min(depth, 4) * 22, paddingRight: 20, paddingVertical: 8, backgroundColor: pressed ? colours.press : "transparent" })}>
            <View style={{ width: 26, alignItems: "center" }}>
              {artifact.emoji ? <Text style={{ fontSize: 20, lineHeight: 26 }}>{artifact.emoji}</Text> : <Icon name={artifact.kind === "whiteboard" ? "whiteboard" : artifact.kind === "sheet" ? "grid" : artifact.kind === "design_system" ? "palette" : "file"} size={21} />}
            </View>
            <Words medium lines={2} style={{ flex: 1, lineHeight: 21 }}>
              {artifact.name}
            </Words>
            <Words size={13} tone="ink3">
              {ago(artifact.updatedAt, Date.now())}
            </Words>
          </Pressable>
        ))}
      {!away && artifacts?.length === 0 && <Calm drawing={<Cato size={52} />} title="No artifacts yet" words="Ask an agent for a document, a plan or a sheet. It then shows here." />}
      {!away && artifacts && artifacts.length > 0 && rows.length === 0 && (
        <Words tone="ink3" style={{ paddingHorizontal: 20 }}>
          Nothing has this name.
        </Words>
      )}
    </Place>
  );
}
