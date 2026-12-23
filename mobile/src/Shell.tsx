import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BackHandler, Keyboard, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useColours } from "./theme";
import { thump } from "./touch";

interface SidebarControl {
  shown: boolean;
  show: () => void;
  hide: () => void;
}
const Control = createContext<SidebarControl>({ shown: false, show: () => undefined, hide: () => undefined });
export const useSidebar = (): SidebarControl => useContext(Control);

const hideKeyboard = () => Keyboard.dismiss();

/** How far a finger goes before the page follows it, and how fast it must be to finish the way by itself. */
const FOLLOWS_AT = 12;
const FLICK = 450;
const SETTLE = { duration: 280, dampingRatio: 1, overshootClamping: true } as const;

/** The width of the sidebar. A strip of the page always stays in sight, which closes the sidebar when pressed. */
export const sidebarWidth = (screen: number): number => Math.min(Math.round(screen * 0.84), 360);

/**
 * The page with the sidebar behind its left edge. The page follows the finger from left to right, from anywhere on it,
 * and shows the sidebar. The movement runs apart from the app's own work, so that a thread that is written meanwhile
 * does not slow it down.
 */
export function Shell({ locked, sidebar, children }: { /** The sidebar cannot be opened, such as before there is a computer. */ locked: boolean; sidebar: ReactNode; children: ReactNode }) {
  const colours = useColours();
  const screen = useWindowDimensions();
  const width = sidebarWidth(screen.width);
  const [shown, setShown] = useState(false);
  const x = useSharedValue(0);
  const from = useSharedValue(0);

  const settle = useCallback(
    (open: boolean) => {
      if (open) Keyboard.dismiss();
      setShown(open);
      x.value = withSpring(open ? width : 0, SETTLE);
    },
    [width, x],
  );
  const show = useCallback(() => settle(true), [settle]);
  const hide = useCallback(() => settle(false), [settle]);
  /** The finger let go: the page is on its way already, and the rest of the app learns of it. */
  const letGo = useCallback((open: boolean) => {
    setShown((before) => {
      if (before !== open) thump();
      return open;
    });
  }, []);

  useEffect(() => {
    if (locked) {
      x.value = 0;
      setShown(false);
    }
  }, [locked, x]);
  // The phone was turned while the sidebar was open.
  useEffect(() => {
    if (shown) x.value = width;
  }, [width]);
  useEffect(() => {
    if (!shown) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => (hide(), true));
    return () => back.remove();
  }, [shown, hide]);

  const pan = usePanGesture({
    enabled: !locked,
    maxPointers: 1,
    activeOffsetX: shown ? -FOLLOWS_AT : FOLLOWS_AT,
    failOffsetY: [-14, 14],
    onActivate: (event) => {
      "worklet";
      // From where the finger is now, so that the page does not jump when it begins to follow.
      from.value = x.value - event.translationX;
      scheduleOnRN(hideKeyboard);
    },
    onUpdate: (event) => {
      "worklet";
      x.value = Math.min(Math.max(from.value + event.translationX, 0), width);
    },
    onDeactivate: (event) => {
      "worklet";
      const fast = Math.abs(event.velocityX) > FLICK;
      const open = fast ? event.velocityX > 0 : x.value > width / 2;
      x.value = withSpring(open ? width : 0, { ...SETTLE, velocity: event.velocityX });
      scheduleOnRN(letGo, open);
    },
  });

  const page = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], borderRadius: interpolate(x.value, [0, 32], [0, 32], "clamp") }));
  const cut = useAnimatedStyle(() => ({ borderRadius: interpolate(x.value, [0, 32], [0, 32], "clamp") }));
  const veil = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, width], [0, 1]) }));
  const behind = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(x.value, [0, width], [-width * 0.22, 0]) }],
    opacity: interpolate(x.value, [0, width * 0.6], [0.4, 1], "clamp"),
  }));

  const control = useMemo(() => ({ shown, show, hide }), [shown, show, hide]);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colours.panel }}>
      <Control.Provider value={control}>
        <GestureDetector gesture={pan}>
          <View style={{ flex: 1, overflow: "hidden" }}>
            <Animated.View {...hidden(!shown)} style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width }, behind]}>
              {sidebar}
            </Animated.View>
            <Animated.View style={[styles.page, { backgroundColor: colours.canvas, boxShadow: `0 0 0 1px ${colours.line}, 0 0 32px ${colours.shade}` }, page]}>
              {/* The shade at the edge belongs to the outer part, because the inner one cuts everything at its corners. */}
              <Animated.View style={[styles.page, { overflow: "hidden", backgroundColor: colours.canvas }, cut]}>
                <View {...hidden(shown)} style={{ flex: 1 }}>
                  {children}
                </View>
                <Animated.View pointerEvents={shown ? "auto" : "none"} style={[StyleSheet.absoluteFill, { backgroundColor: colours.veil }, veil]}>
                  {shown && <Pressable accessibilityRole="button" accessibilityLabel="Close the sidebar" onPress={hide} style={{ flex: 1 }} />}
                </Animated.View>
              </Animated.View>
            </Animated.View>
          </View>
        </GestureDetector>
      </Control.Provider>
    </GestureHandlerRootView>
  );
}

/** What is out of sight is also out of reach for a screen reader and a keyboard. */
function hidden(yes: boolean): object {
  if (Platform.OS === "web") return { "aria-hidden": yes, inert: yes };
  return { accessibilityElementsHidden: yes, importantForAccessibility: yes ? "no-hide-descendants" : "auto" };
}

const styles = StyleSheet.create({
  page: { flex: 1, borderCurve: "continuous" },
});
