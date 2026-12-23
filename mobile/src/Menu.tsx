import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode, type RefObject } from "react";
import { BackHandler, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { Icon } from "./drawings";
import { useColours } from "./theme";
import { tick } from "./touch";
import { Words } from "./ui";

/**
 * A menu that opens from the button that was pressed. It is drawn over the whole app, and it leaves the keyboard where
 * it is, so that a person who writes can change the agent and go on.
 */
export interface MenuItem {
  key: string;
  title: string;
  detail?: string;
  mark?: ReactNode;
  /** Something at the end of the row, such as a count. */
  end?: ReactNode;
  /** Left out for a row that does something. True or false for one of several to choose from. */
  chosen?: boolean;
  danger?: boolean;
  /** A line above this row. */
  apart?: boolean;
  onPress: () => void;
}
interface Open {
  /** Each opening is a menu of its own, also when the one before it still fades. */
  number: number;
  label: string;
  items: MenuItem[];
  /** Where the button is on the screen. */
  at: { x: number; y: number; width: number; height: number };
  width: number;
  end: boolean;
}

let open: Open | null = null;
let opened = 0;
const listeners = new Set<() => void>();
const set = (next: Open | null) => {
  open = next;
  for (const listener of listeners) listener();
};
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** A ref for the button, and a function that opens a menu from it. */
export function useMenu(): { button: RefObject<ComponentRef<typeof View> | null>; openMenu: (label: string, items: MenuItem[], options?: { width?: number; end?: boolean }) => void } {
  const button = useRef<ComponentRef<typeof View>>(null);
  return {
    button,
    openMenu: (label, items, { width = 280, end = false } = {}) => button.current?.measureInWindow((x, y, w, height) => set({ number: ++opened, label, items, at: { x, y, width: w, height }, width, end })),
  };
}

export function MenuHost() {
  const menu = useSyncExternalStore(listen, () => open, () => open);
  return menu ? <Menu key={menu.number} menu={menu} onGone={() => open === menu && set(null)} /> : null;
}

const GAP = 6;
const EDGE = 12;

function Menu({ menu, onGone }: { menu: Open; onGone: () => void }) {
  const colours = useColours();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { at, width } = menu;
  // It opens to the side with more room, and grows out of the button.
  const above = at.y + at.height / 2 > screen.height / 2;
  const room = above ? at.y - insets.top - GAP - EDGE : screen.height - at.y - at.height - insets.bottom - GAP - EDGE;
  const left = Math.min(Math.max(menu.end ? at.x + at.width - width : at.x, EDGE), screen.width - width - EDGE);
  const shown = useSharedValue(0);
  const [gone, setGone] = useState(false);
  /** While it fades, the menu takes no touch, so that the next one reaches what is under it. */
  const leave = () => {
    if (gone) return;
    setGone(true);
    shown.value = withTiming(0, { duration: 120 }, () => {
      "worklet";
      scheduleOnRN(onGone);
    });
  };
  useEffect(() => {
    shown.value = withTiming(1, { duration: 190, easing: Easing.bezier(0.2, 0.9, 0.3, 1) });
    const back = BackHandler.addEventListener("hardwareBackPress", () => (leave(), true));
    return () => back.remove();
  }, []);
  const grow = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: (1 - shown.value) * (above ? 8 : -8) }, { scale: 0.94 + shown.value * 0.06 }] }));
  return (
    <View pointerEvents={gone ? "none" : "auto"} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close the menu" onPress={leave} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
      <Animated.View
        accessibilityViewIsModal
        accessibilityLabel={menu.label}
        role="menu"
        style={[
          { position: "absolute", left, width, borderRadius: 18, borderCurve: "continuous", backgroundColor: colours.raised, boxShadow: `0 0 0 1px ${colours.line}, 0 12px 40px ${colours.menuShade}`, transformOrigin: `${menu.end ? "right" : "left"} ${above ? "bottom" : "top"}` },
          above ? { bottom: screen.height - at.y + GAP } : { top: at.y + at.height + GAP },
          grow,
        ]}
      >
        <ScrollView style={{ maxHeight: Math.min(room, 440), borderRadius: 18 }} contentContainerStyle={{ padding: 6 }} keyboardShouldPersistTaps="always" bounces={false}>
          {menu.items.map((item) => (
            <View key={item.key}>
              {item.apart && <View style={{ height: 1, marginVertical: 6, marginHorizontal: 10, backgroundColor: colours.line }} />}
              <Pressable
                accessibilityRole={item.chosen === undefined ? "menuitem" : "radio"}
                accessibilityState={item.chosen === undefined ? undefined : { checked: item.chosen }}
                accessibilityLabel={item.detail ? `${item.title}, ${item.detail}` : item.title}
                onPress={() => {
                  if (gone) return;
                  tick();
                  leave();
                  item.onPress();
                }}
                style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, borderCurve: "continuous", backgroundColor: pressed ? colours.active : "transparent" })}
              >
                {item.mark && <View style={{ width: 26, alignItems: "center" }}>{item.mark}</View>}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Words size={16} medium={item.chosen === true} tone={item.danger ? "problem" : "ink"} lines={2} style={{ lineHeight: 21 }}>
                    {item.title}
                  </Words>
                  {item.detail && (
                    <Words size={13} tone="ink3" lines={1}>
                      {item.detail}
                    </Words>
                  )}
                </View>
                {item.end}
                {item.chosen && <Icon name="tick" size={20} tone="ink" />}
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
}
