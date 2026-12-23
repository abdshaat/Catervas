import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular";
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium";
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono/400Regular";
import { SchibstedGrotesk_600SemiBold } from "@expo-google-fonts/schibsted-grotesk/600SemiBold";
import { useFonts } from "expo-font";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState } from "react-native";
import { phone } from "../src/app";
import { MenuHost } from "../src/Menu";
import { usePart } from "../src/phone";
import { Shell } from "../src/Shell";
import { Sidebar } from "../src/Sidebar";
import { useColours } from "../src/theme";

/** Screens with one thing to do, which close by their own button. The sidebar does not open over them. */
const APART = [/^\/add$/, /^\/new-workspace$/, /^\/sign-in\//, /^\/service\//];
const SHEETS = ["add", "new-workspace", "sign-in/[agent]", "service/[name]"];

export default function Layout() {
  const colours = useColours();
  const path = usePathname();
  // Without its typefaces the app shows the phone's own. It never waits for ever for them.
  const [loaded, failed] = useFonts({ Geist_400Regular, Geist_500Medium, Geist_600SemiBold, GeistMono_400Regular, SchibstedGrotesk_600SemiBold });
  const known = usePart(phone, (state) => state.computers.some((each) => each.id === state.current));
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
      <Shell locked={!known || APART.some((each) => each.test(path))} sidebar={<Sidebar />}>
        {/* A swipe from left to right belongs to the sidebar on every screen, so it is not also a way back. */}
        <Stack
          screenOptions={({ route }) => ({
            headerShown: false,
            gestureEnabled: false,
            animation: (route.params as { back?: string } | undefined)?.back === "1" ? "ios_from_right" : "none",
            contentStyle: { backgroundColor: colours.canvas },
          })}
        >
          {SHEETS.map((name) => (
            <Stack.Screen key={name} name={name} options={{ presentation: "modal", animation: "slide_from_bottom", gestureEnabled: true }} />
          ))}
        </Stack>
      </Shell>
      <MenuHost />
    </>
  );
}
