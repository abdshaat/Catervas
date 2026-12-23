import { useEffect, useRef, type ComponentRef, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Icon, type IconName } from "./drawings";
import { FONT, useColours, useWorkspaceColour, type Colours } from "./theme";
import type { Tone } from "./words";

/**
 * The few parts every screen is made of, as the mockup "Phone app: every screen" of the design system "Catervas
 * dashboard" draws them. A finger needs room, so a button or a row is at least 48 points high.
 */

export function Words({ children, size = 16, tone = "ink", bold, medium, lines, style }: { children: ReactNode; size?: number; tone?: keyof Colours; bold?: boolean; medium?: boolean; lines?: number; style?: StyleProp<TextStyle> }) {
  const colours = useColours();
  return (
    <Text numberOfLines={lines} style={[{ color: colours[tone], fontSize: size, lineHeight: Math.round(size * 1.42), fontFamily: bold ? FONT.bold : medium ? FONT.medium : FONT.text }, style]}>
      {children}
    </Text>
  );
}

/** The large title of a place, or of the first screen. */
export function Title({ children, size = 28, centre }: { children: string; size?: number; centre?: boolean }) {
  return (
    <Text accessibilityRole="header" style={{ color: useColours().ink, fontFamily: FONT.title, fontSize: size, lineHeight: Math.round(size * 1.2), letterSpacing: size * -0.025, textAlign: centre ? "center" : "left" }}>
      {children}
    </Text>
  );
}

/** The heading of a part of a list, with the mark of a state or of a workspace before it. */
export function Heading({ children, mark, first }: { children: string; mark?: ReactNode; /** The first of the page needs no room above it. */ first?: boolean }) {
  return (
    <View style={[styles.heading, first && { marginTop: 0 }]}>
      {mark}
      <Text accessibilityRole="header" style={{ flex: 1, color: useColours().ink3, fontFamily: FONT.bold, fontSize: 14, lineHeight: 20 }}>
        {children}
      </Text>
    </View>
  );
}

export function Button({ children, onPress, kind = "plain", icon, disabled, busy, label, left, style }: { children: string; onPress: () => void; kind?: "primary" | "plain" | "quiet" | "danger"; icon?: IconName; disabled?: boolean; busy?: boolean; label?: string; left?: boolean; style?: StyleProp<ViewStyle> }) {
  const colours = useColours();
  const off = disabled === true && busy !== true;
  const ink = off && kind === "primary" ? "ink3" : kind === "primary" ? "primaryInk" : kind === "danger" ? "problem" : kind === "quiet" ? "ink2" : "ink";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? children}
      accessibilityState={{ disabled: disabled === true, busy: busy === true }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        left && { justifyContent: "flex-start" },
        kind === "primary" ? { backgroundColor: off ? colours.active : colours.primary } : kind === "quiet" ? null : { borderColor: colours.lineStrong, borderWidth: 1 },
        pressed && (kind === "primary" ? { opacity: 0.85 } : { backgroundColor: colours.press }),
        off && kind !== "primary" && { opacity: 0.45 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colours[ink]} />
      ) : (
        <>
          {icon && <Icon name={icon} size={18} tone={ink} />}
          <Words size={left ? 15 : kind === "quiet" ? 15 : 16} medium tone={left ? "ink2" : ink} style={{ flexShrink: 1, textAlign: left ? "left" : "center" }}>
            {children}
          </Words>
        </>
      )}
    </Pressable>
  );
}

/** A button that is only a symbol, with its words for a screen reader. */
export function IconButton({ icon, label, onPress, tone = "ink", size = 22, disabled, children, ref }: { icon: IconName; label: string; onPress: () => void; tone?: keyof Colours; size?: number; disabled?: boolean; children?: ReactNode; ref?: Ref<ComponentRef<typeof View>> }) {
  const colours = useColours();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colours.active : "transparent", opacity: disabled ? 0.4 : 1 })}
    >
      <Icon name={icon} size={size} tone={tone} />
      {children}
    </Pressable>
  );
}

/** How many things wait on the person. */
export function Count({ children }: { children: number }) {
  return (
    <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: useColours().waiting }}>
      <Text allowFontScaling={false} style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 12, lineHeight: 16 }}>
        {children > 99 ? "99+" : children}
      </Text>
    </View>
  );
}

/** A small round mark of a state. It always stands beside its word. */
export function Dot({ tone }: { tone: Tone }) {
  const colours = useColours();
  const colour = { quiet: colours.lineStrong, working: colours.working, waiting: colours.waiting, ready: colours.ready, merge: colours.merge, problem: colours.problem }[tone];
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (tone !== "working") return;
    let going: Animated.CompositeAnimation | null = null;
    let over = false;
    // A person who asked their phone for less movement sees a still mark.
    void AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (still || over) return;
      going = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 1_600, useNativeDriver: true }));
      going.start();
    });
    return () => {
      over = true;
      going?.stop();
      beat.setValue(0);
    };
  }, [tone, beat]);
  return (
    <View style={styles.dot}>
      {tone === "working" && <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 4, backgroundColor: colour, opacity: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.4, 0, 0] }), transform: [{ scale: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 2.5, 2.5] }) }] }]} />}
      <View style={[styles.dot, { backgroundColor: colour }]} />
    </View>
  );
}

/** A state always has its word beside its colour, for those who cannot tell the colours apart. */
export function StateMark({ words, tone, dot = true }: { words: string; tone: Tone; dot?: boolean }) {
  return (
    <View style={styles.state}>
      {dot && <Dot tone={tone} />}
      <Words size={14} medium={tone === "waiting"} tone={tone === "waiting" ? "waitingInk" : tone === "problem" ? "problem" : "ink3"} lines={1}>
        {words}
      </Words>
    </View>
  );
}

/** What needs the person stands out from the other states. */
export function Pill({ children }: { children: string }) {
  return (
    <View style={{ backgroundColor: useColours().waitingSoft, borderRadius: 13, minHeight: 26, paddingHorizontal: 10, justifyContent: "center" }}>
      <Words size={13} medium tone="waitingInk">
        {children}
      </Words>
    </View>
  );
}

export function Tile({ name, colour, size = 22 }: { name: string; colour: string | undefined; size?: number }) {
  return (
    <View aria-hidden style={{ width: size, height: size, borderRadius: size * 0.27, borderCurve: "continuous", alignItems: "center", justifyContent: "center", backgroundColor: useWorkspaceColour(colour) }}>
      <Text allowFontScaling={false} style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: size * 0.55, lineHeight: size * 0.73 }}>
        {name.trim().charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

/** A row that opens something. A long title takes a second line. `lines` ends one that has no end of its own. */
export function Row({ title, lines, before, state, detail, after, first, selected, onPress }: { title: string; lines?: number; before?: ReactNode; state?: ReactNode; detail?: ReactNode; after?: ReactNode; first?: boolean; selected?: boolean; onPress: () => void }) {
  const colours = useColours();
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "radio"}
      accessibilityState={selected === undefined ? undefined : { checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colours.press }]}
    >
      {!first && <View style={{ position: "absolute", top: 0, left: 20, right: 20, height: 1, backgroundColor: colours.line }} />}
      {before}
      <View style={styles.grow}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Words medium {...(lines !== undefined && { lines })} style={{ flex: 1, lineHeight: 22 }}>
            {title}
          </Words>
          {state}
        </View>
        {typeof detail === "string" ? (
          <Words size={14} tone="ink3" lines={1}>
            {detail}
          </Words>
        ) : (
          detail
        )}
      </View>
      {after}
    </Pressable>
  );
}

/** What the person answered, in the place where the question was. */
export function Done({ children, no }: { children: string; no?: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" style={[styles.done, { backgroundColor: useColours().bubble }]}>
      <Icon name={no ? "no" : "ok"} tone={no ? "ink3" : "ready"} />
      <Words size={15} tone="ink2" style={{ flex: 1 }}>
        {children}
      </Words>
    </View>
  );
}

/** A quiet panel for a screen with nothing to do. */
export function Calm({ drawing, title, words, children }: { drawing: ReactNode; title: string; words: string; children?: ReactNode }) {
  return (
    <View style={{ alignItems: "center", marginHorizontal: 16, paddingHorizontal: 24, paddingTop: 34, paddingBottom: 30, borderRadius: 12, backgroundColor: useColours().panel }}>
      {drawing}
      <Words size={17} bold style={{ marginTop: 14, textAlign: "center" }}>
        {title}
      </Words>
      <Words size={15} tone="ink3" style={{ marginTop: 4, textAlign: "center" }}>
        {words}
      </Words>
      {children && <View style={{ marginTop: 18 }}>{children}</View>}
    </View>
  );
}

/** Something the person must know, in its place on the page. */
export function Note({ title, words, bad, children }: { title?: string; words: string; bad?: boolean; children?: ReactNode }) {
  const colours = useColours();
  return (
    <View accessibilityRole={bad ? "alert" : undefined} accessibilityLiveRegion={bad ? "assertive" : "polite"} style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 16, marginBottom: 14, paddingLeft: 14, paddingRight: children ? 4 : 14, paddingVertical: 10, borderRadius: 12, backgroundColor: bad ? colours.problemSoft : colours.bubble }}>
      <View style={{ alignSelf: "flex-start", paddingTop: 1 }}>
        <Icon name={bad ? "alert" : "laptop"} tone={bad ? "problem" : "ink3"} />
      </View>
      <View style={{ flex: 1 }}>
        {title && (
          <Words size={15} bold>
            {title}
          </Words>
        )}
        <Words size={14} tone="ink2">
          {words}
        </Words>
      </View>
      {children}
    </View>
  );
}

export const styles = StyleSheet.create({
  heading: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 26, marginBottom: 6, paddingHorizontal: 20 },
  button: { minHeight: 48, maxWidth: "100%", flexDirection: "row", gap: 8, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 11, alignItems: "center", justifyContent: "center" },
  state: { flexDirection: "row", alignItems: "center", gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 20, paddingVertical: 10 },
  done: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12 },
  grow: { flex: 1, minWidth: 0 },
});
