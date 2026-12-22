import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useColours, type Colours } from "./theme";
import type { Tone } from "./words";

/** The few parts every screen is made of. A finger needs 44 points, so nothing to press is smaller. */

export function Words({ children, size = 15, tone = "ink", bold, lines, style }: { children: ReactNode; size?: number; tone?: keyof Colours; bold?: boolean; lines?: number; style?: StyleProp<TextStyle> }) {
  const colours = useColours();
  return (
    <Text numberOfLines={lines} style={[{ color: colours[tone], fontSize: size, lineHeight: Math.round(size * 1.4), fontWeight: bold ? "600" : "400" }, style]}>
      {children}
    </Text>
  );
}

export function Heading({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: useColours().ink3 }]}>
      {children}
    </Text>
  );
}

export function Button({ children, onPress, kind = "plain", disabled, busy, label, style }: { children: string; onPress: () => void; kind?: "primary" | "plain" | "quiet" | "danger"; disabled?: boolean; busy?: boolean; label?: string; style?: StyleProp<ViewStyle> }) {
  const colours = useColours();
  const ink = kind === "primary" ? colours.primaryInk : kind === "danger" ? colours.problem : kind === "quiet" ? colours.ink3 : colours.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? children}
      accessibilityState={{ disabled: disabled === true, busy: busy === true }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        kind === "primary" ? { backgroundColor: colours.primary } : kind === "quiet" ? null : { borderColor: colours.lineStrong, borderWidth: 1 },
        { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={ink} /> : <Text style={{ color: ink, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{children}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const colours = useColours();
  return <View style={[styles.card, { backgroundColor: colours.raised, borderColor: colours.line }, style]}>{children}</View>;
}

/** A state always has its word beside its colour, for those who cannot tell the colours apart. */
export function StateMark({ words, tone }: { words: string; tone: Tone }) {
  const colours = useColours();
  const colour = { quiet: colours.ink3, working: colours.working, waiting: colours.waiting, ready: colours.ready, problem: colours.problem }[tone];
  return (
    <View style={styles.state}>
      <View style={[styles.dot, { backgroundColor: colour }]} />
      <Words size={13} tone="ink3">
        {words}
      </Words>
    </View>
  );
}

export function Row({ title, detail, state, inCard, onPress }: { title: string; detail?: string | null; state?: { words: string; tone: Tone } | undefined; inCard?: boolean; onPress: () => void }) {
  const colours = useColours();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, state?.words, detail].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: colours.line, backgroundColor: pressed ? colours.sunken : "transparent" }, inCard && styles.inCard]}
    >
      <View style={styles.grow}>
        <Words bold lines={2}>
          {title}
        </Words>
        {detail ? (
          <Words size={13} tone="ink3" lines={1}>
            {detail}
          </Words>
        ) : null}
      </View>
      {state && <StateMark {...state} />}
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  heading: { fontSize: 13, fontWeight: "600", marginTop: 28, marginBottom: 8, paddingHorizontal: 20 },
  button: { minHeight: 44, maxWidth: "100%", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8, alignItems: "center", justifyContent: "center" },
  card: { borderRadius: 14, borderWidth: 1, padding: 16, marginHorizontal: 16, marginBottom: 12, gap: 12 },
  state: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  inCard: { paddingHorizontal: 0, paddingVertical: 0, minHeight: 44, borderBottomWidth: 0 },
  grow: { flex: 1, minWidth: 0 },
});
