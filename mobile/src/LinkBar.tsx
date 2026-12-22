import { useRouter } from "expo-router";
import { View } from "react-native";
import { phone } from "./app";
import { usePhone } from "./phone";
import { useColours } from "./theme";
import { Button, Words } from "./ui";
import { linkWords } from "./words";

/** Why nothing on the screen moves, or what did not work. Nothing shows while all is well. */
export function LinkBar() {
  const { link, computers, current, problem } = usePhone(phone);
  const colours = useColours();
  const router = useRouter();
  const computer = computers.find((each) => each.id === current);
  const words = computer ? linkWords(link, computer.name) : null;
  if (!words && !problem) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ borderBottomWidth: 1, borderBottomColor: colours.line }}>
      {words && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colours.sunken }}>
          <View style={{ flex: 1 }}>
            <Words size={14} bold>
              {words.title}
            </Words>
            <Words size={13} tone="ink3">
              {words.detail}
            </Words>
          </View>
          {words.retry && <Button onPress={() => phone.retry()}>Try again</Button>}
          {link === "removed" && <Button onPress={() => router.push("/computers")}>Open</Button>}
        </View>
      )}
      {problem && (
        <View accessibilityRole="alert" style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingVertical: 8, backgroundColor: colours.problemSoft }}>
          <Words size={14} style={{ flex: 1 }}>
            {problem}
          </Words>
          <Button kind="quiet" onPress={() => phone.closeProblem()}>
            Close
          </Button>
        </View>
      )}
    </View>
  );
}
