import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular";
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium";
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono/400Regular";
import { SchibstedGrotesk_600SemiBold } from "@expo-google-fonts/schibsted-grotesk/600SemiBold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState } from "react-native";
import { phone } from "../src/app";
import { useColours } from "../src/theme";

export default function Layout() {
  const colours = useColours();
  // Without its typefaces the app shows the phone's own. It never waits for ever for them.
  const [loaded, failed] = useFonts({ Geist_400Regular, Geist_500Medium, Geist_600SemiBold, GeistMono_400Regular, SchibstedGrotesk_600SemiBold });
  useEffect(() => {
    void phone.begin();
    // "inactive" is a moment, such as a call that comes in or the list of apps. Only the background ends the connection.
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") phone.wakeful(true);
      else if (state === "background") phone.wakeful(false);
    });
    return () => watch.remove();
  }, []);
  if (!loaded && !failed) return null;
  return (
    <>
      <StatusBar style="auto" />
      {/* Each screen draws its own bar, so that a long title can take two lines. */}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colours.canvas } }} />
    </>
  );
}
