import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { Pressable, Text, View } from "react-native";
import { phone } from "../../src/app";
import { Icon, type IconName } from "../../src/drawings";
import { usePhone } from "../../src/phone";
import { FONT, useColours } from "../../src/theme";
import { needsYou, waitingOf } from "../../src/words";
import { Welcome } from "../../src/Welcome";

const PLACES: Record<string, { words: string; icon: IconName }> = {
  index: { words: "Waiting on you", icon: "clock" },
  agents: { words: "Agents", icon: "agent" },
  computers: { words: "Computers", icon: "laptop" },
};

/** The three places of the app, always at the bottom. Before there is a computer, only the way in shows. */
export default function Places() {
  const { ready, computers, current } = usePhone(phone);
  const colours = useColours();
  if (!ready) return null;
  if (!computers.some((each) => each.id === current)) return <Welcome />;
  return (
    <Tabs tabBar={(props) => <PlaceBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colours.canvas } }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="agents" />
      <Tabs.Screen name="computers" />
    </Tabs>
  );
}

function PlaceBar({ state, navigateToTab, insets }: BottomTabBarProps) {
  const colours = useColours();
  const { agents, threads, link } = usePhone(phone);
  const waiting = waitingOf(agents);
  const count = link === "online" ? waiting.length + needsYou(Object.values(threads).flat(), waiting).length : 0;
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", paddingTop: 6, paddingHorizontal: 8, paddingBottom: Math.max(insets.bottom, 8), borderTopWidth: 1, borderTopColor: colours.line, backgroundColor: colours.canvas }}>
      {state.routes.map((route, index) => {
        const place = PLACES[route.name];
        if (!place) return null;
        const on = state.index === index;
        const number = route.name === "index" ? count : 0;
        return (
          <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={number > 0 ? `${place.words}, ${number}` : place.words} accessibilityState={{ selected: on }} onPress={() => navigateToTab(route.key)} style={{ flex: 1, minHeight: 50, alignItems: "center", justifyContent: "center", gap: 3 }}>
            <View>
              <Icon name={place.icon} tone={on ? "ink" : "ink3"} heavy={on} />
              {number > 0 && (
                <View style={{ position: "absolute", top: -5, left: 15, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: colours.waiting }}>
                  <Text allowFontScaling={false} style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 11, lineHeight: 15 }}>
                    {number > 99 ? "99+" : number}
                  </Text>
                </View>
              )}
            </View>
            <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={{ color: on ? colours.ink : colours.ink3, fontFamily: on ? FONT.bold : FONT.medium, fontSize: 12, lineHeight: 16 }}>
              {place.words}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
