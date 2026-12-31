import type { PhoneArtifact } from "@catervas/remote";
import { Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { ago } from "../../packages/web/src/phoneWords";
import { changedWords, coverOf, kindSymbol, kindWord, madeWords, type ArtifactRow } from "../../packages/web/src/phoneArtifacts";
import { phone } from "./app";
import { Icon } from "./drawings";
import { useNav } from "./nav";
import { usePart } from "./phone";
import { useColours } from "./theme";
import { Words } from "./ui";

/** The parts of the artifacts. The browser dashboard for phones has the same ones (packages/web/src/dashboard/artifacts.tsx). */

/** Opens an artifact. It names the workspace, because another one can be on the screen. */
export function useOpenArtifact(): (id: string, group: string) => void {
  const { push } = useNav();
  return (id, group) => push(`/artifact/${id}`, { group });
}

/** The sign of an artifact: its emoji, or the symbol of its kind. */
export function Sign({ kind, emoji, size }: { kind: string; emoji: string | null; size: number }) {
  return emoji ? (
    <Text allowFontScaling={false} style={{ fontSize: size, lineHeight: Math.round(size * 1.3) }}>
      {emoji}
    </Text>
  ) : (
    <Icon name={kindSymbol(kind)} size={size} />
  );
}

/** A small sheet of paper with the sign on it, so that an artifact looks like something to open. */
function Cover({ kind, emoji, small }: { kind: string; emoji: string | null; small?: boolean }) {
  const colours = useColours();
  const width = small ? 52 : 72;
  return (
    <View aria-hidden style={{ alignItems: "center", overflow: "hidden", backgroundColor: colours.sunken, ...(small ? { alignSelf: "stretch", width: 76 } : { height: 82 }) }}>
      <View style={{ position: "absolute", top: small ? 14 : 16, width, height: 100, padding: small ? 8 : 10, borderRadius: 8, borderCurve: "continuous", backgroundColor: colours.raised, boxShadow: `0 0 0 1px ${colours.line}, 0 4px 14px ${colours.boxShade}` }}>
        <View style={{ height: 24, marginBottom: 6, alignItems: "flex-start" }}>
          <Sign kind={kind} emoji={emoji} size={small ? 18 : 20} />
        </View>
        <Svg width={small ? 36 : 52} height={small ? 28 : 40} viewBox="0 0 52 40" fill="none" stroke={colours.lineStrong} strokeWidth={kind === "page" ? 4 : 2} strokeLinecap="round" strokeLinejoin="round">
          <Path d={coverOf(kind)} />
        </Svg>
      </View>
    </View>
  );
}

/** The artifacts that changed last, two beside each other. */
export function Recent({ artifacts, group }: { artifacts: readonly PhoneArtifact[]; group: string }) {
  const colours = useColours();
  const openArtifact = useOpenArtifact();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, paddingHorizontal: 16, paddingTop: 4 }}>
      {artifacts.map((artifact) => (
        <Pressable
          key={artifact.id}
          accessibilityRole="button"
          accessibilityLabel={`${artifact.name}, changed last`}
          onPress={() => openArtifact(artifact.id, group)}
          style={({ pressed }) => ({ flexGrow: 1, flexBasis: "45%", overflow: "hidden", borderRadius: 16, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line, backgroundColor: pressed ? colours.active : colours.raised })}
        >
          <Cover kind={artifact.kind} emoji={artifact.emoji} />
          <View style={{ flex: 1, justifyContent: "space-between", gap: 4, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12 }}>
            <Words size={15} medium lines={2} style={{ lineHeight: 20 }}>
              {artifact.name}
            </Words>
            <Words size={14} tone="ink3" lines={1}>
              {`${kindWord(artifact.kind)} · ${ago(artifact.updatedAt, Date.now())}`}
            </Words>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** One artifact in a list. What sits inside it opens under it, with a button of its own. */
export function ArtifactLine({ row: { artifact, depth, inside, within }, group, opened, onOpened }: { row: ArtifactRow; group: string; opened?: boolean; onOpened?: () => void }) {
  const colours = useColours();
  const openArtifact = useOpenArtifact();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 20 + Math.min(depth, 3) * 24, paddingRight: 12 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={artifact.name} onPress={() => openArtifact(artifact.id, group)} style={({ pressed }) => ({ flex: 1, minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingRight: 8, borderRadius: 12, backgroundColor: pressed ? colours.press : "transparent" })}>
        <View style={{ width: 40, height: 40, borderRadius: 11, borderCurve: "continuous", alignItems: "center", justifyContent: "center", backgroundColor: colours.bubble }}>
          <Sign kind={artifact.kind} emoji={artifact.emoji} size={20} />
        </View>
        <View style={{ flex: 1 }}>
          <Words medium lines={2} style={{ lineHeight: 21 }}>
            {artifact.name}
          </Words>
          <Words size={14} tone="ink3" lines={1}>
            {`${kindWord(artifact.kind)} · ${within === null ? changedWords(artifact.updatedAt) : `in ${within}`}`}
          </Words>
        </View>
      </Pressable>
      {onOpened && inside > 0 && (
        <Pressable accessibilityRole="button" accessibilityLabel={`${opened ? "Hide" : "Show"} the ${inside} inside ${artifact.name}`} accessibilityState={{ expanded: opened === true }} onPress={onOpened} style={{ minWidth: 56, height: 48, alignItems: "center", justifyContent: "center" }}>
          <View style={{ height: 30, flexDirection: "row", alignItems: "center", gap: 3, paddingLeft: 10, paddingRight: 7, borderRadius: 15, backgroundColor: colours.bubble }}>
            <Words size={14} tone="ink2">
              {String(inside)}
            </Words>
            <View style={{ transform: [{ rotate: opened ? "180deg" : "0deg" }] }}>
              <Icon name="down" size={16} tone="ink2" />
            </View>
          </View>
        </Pressable>
      )}
    </View>
  );
}

/** The card of an artifact in a thread. All of it is one button that opens the artifact. */
export function ArtifactCard({ item }: { item: { groupId: string; itemId: string; name: string; itemKind: string; made: boolean; shown?: boolean } }) {
  const colours = useColours();
  const openArtifact = useOpenArtifact();
  const now = usePart(phone, (state) => state.artifacts[item.groupId]?.find((each) => each.id === item.itemId));
  const name = now?.name ?? item.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}, ${madeWords(item)}`}
      onPress={() => openArtifact(item.itemId, item.groupId)}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 84, marginHorizontal: 16, paddingRight: 14, overflow: "hidden", borderRadius: 16, borderCurve: "continuous", borderWidth: 1, borderColor: colours.lineStrong, backgroundColor: pressed ? colours.active : colours.raised })}
    >
      <Cover kind={item.itemKind} emoji={now?.emoji ?? null} small />
      <View style={{ flex: 1, paddingVertical: 12 }}>
        <Words bold lines={3} style={{ lineHeight: 21 }}>
          {name}
        </Words>
        <Words size={14} tone="ink3" style={{ marginTop: 2 }}>
          {madeWords(item)}
        </Words>
      </View>
      <View style={{ height: 34, flexDirection: "row", alignItems: "center", gap: 2, paddingLeft: 13, paddingRight: 8, borderRadius: 17, backgroundColor: colours.primary }}>
        <Words size={15} medium tone="primaryInk">
          Open
        </Words>
        <Icon name="next" size={16} tone="primaryInk" />
      </View>
    </Pressable>
  );
}
