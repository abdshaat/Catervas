import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState } from "react-native";
import { phone } from "../src/app";
import { useColours } from "../src/theme";

export default function Layout() {
  const colours = useColours();
  useEffect(() => {
    void phone.begin();
    // "inactive" is a moment, such as a call that comes in or the list of apps. Only the background ends the connection.
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") phone.wakeful(true);
      else if (state === "background") phone.wakeful(false);
    });
    return () => watch.remove();
  }, []);
  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colours.canvas },
          headerTintColor: colours.ink,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: colours.canvas },
        }}
      >
        <Stack.Screen name="index" options={{ title: "Catervas" }} />
        <Stack.Screen name="add" options={{ title: "Add a computer" }} />
        <Stack.Screen name="computers" options={{ title: "Computers" }} />
        <Stack.Screen name="agent/[agent]" options={{ title: "" }} />
        <Stack.Screen name="thread/[agent]/[session]" options={{ title: "" }} />
      </Stack>
    </>
  );
}
