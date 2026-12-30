import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from "react-native";
import { artifactRows, kindsIn, MANY_ARTIFACTS, recentArtifacts } from "../../packages/web/src/phoneArtifacts";
import { phone } from "../src/app";
import { ArtifactLine, Recent } from "../src/Artifacts";
import { Cato, Icon } from "../src/drawings";
import { Older, useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { Away, Place, useAway } from "../src/screen";
import { useSpaces } from "../src/space";
import { FONT, useColours } from "../src/theme";
import { Calm, Heading, Words } from "../src/ui";

/** Everything that people and agents made in the workspace. */
export default function Artifacts() {
  const colours = useColours();
  const away = useAway();
  const older = useOlder();
  const { space } = useSpaces();
  const group = space?.id ?? "";
  const artifacts = usePart(phone, (state) => state.artifacts[group]);
  const [words, setWords] = useState("");
  const [chosen, setKind] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (group && !older) void phone.readArtifacts(group);
  }, [group, older]);
  const kinds = useMemo(() => kindsIn(artifacts ?? []), [artifacts]);
  // The last one of a kind can go while the list shows only that kind.
  const kind = kinds.some((each) => each.kind === chosen) ? chosen : null;
  const rows = useMemo(() => artifactRows(artifacts ?? [], { words, kind, opened }), [artifacts, words, kind, opened]);
  const recent = useMemo(() => recentArtifacts(artifacts ?? []), [artifacts]);
  const whole = words.trim() === "" && kind === null;
  const turn = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    setOpened(next);
  };
  return (
    <Place title="Artifacts" below={space?.name}>
      {away ? <Away {...away} /> : older ? <Older what="Artifacts" /> : !artifacts ? <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} /> : null}
      {!away && artifacts && artifacts.length >= MANY_ARTIFACTS && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, marginHorizontal: 16, marginBottom: 14, paddingHorizontal: 14, borderRadius: 14, borderCurve: "continuous", backgroundColor: colours.sunken }}>
          <Icon name="search" size={19} />
          <TextInput accessibilityLabel="Search the artifacts" placeholder="Search" placeholderTextColor={colours.ink3} autoCorrect={false} value={words} onChangeText={setWords} style={{ flex: 1, minHeight: 44, color: colours.ink, fontFamily: FONT.text, fontSize: 16, outlineWidth: 0 }} />
        </View>
      )}
      {!away && kinds.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginBottom: 16 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {[{ kind: null, words: "All" }, ...kinds].map((each) => {
            const on = kind === each.kind;
            return (
              <Pressable key={each.words} accessibilityRole="button" accessibilityLabel={each.words} accessibilityState={{ selected: on }} hitSlop={{ top: 5, bottom: 5 }} onPress={() => setKind(each.kind)} style={{ height: 38, justifyContent: "center", paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, borderColor: on ? colours.primary : colours.lineStrong, backgroundColor: on ? colours.primary : "transparent" }}>
                <Words size={15} medium={on} tone={on ? "primaryInk" : "ink2"}>
                  {each.words}
                </Words>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      {!away && whole && recent.length > 0 && (
        <>
          <Heading first>Changed last</Heading>
          <Recent artifacts={recent} group={group} />
          <Heading>All artifacts</Heading>
        </>
      )}
      {!away && rows.map((row) => <ArtifactLine key={row.artifact.id} row={row} group={group} opened={opened.has(row.artifact.id)} {...(whole && { onOpened: () => turn(row.artifact.id) })} />)}
      {!away && artifacts?.length === 0 && <Calm drawing={<Cato size={52} />} title="No artifacts yet" words="Ask an agent for a document, a plan or a sheet. It then shows here." />}
      {!away && artifacts && artifacts.length > 0 && rows.length === 0 && (
        <Words tone="ink3" style={{ paddingHorizontal: 20 }}>
          Nothing has this name.
        </Words>
      )}
    </Place>
  );
}
