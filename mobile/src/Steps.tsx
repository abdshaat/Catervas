import { Text, View } from "react-native";
import { FONT, useColours } from "./theme";
import { Words } from "./ui";

/** Steps in their order. Words between two pairs of stars are what the person looks for or presses. */
export function Steps({ of }: { of: string[] }) {
  const colours = useColours();
  return (
    <View style={{ gap: 14 }}>
      {of.map((step, index) => (
        <View key={step} style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: colours.lineStrong, alignItems: "center", justifyContent: "center" }}>
            <Text allowFontScaling={false} style={{ color: colours.ink, fontFamily: FONT.bold, fontSize: 13, lineHeight: 17 }}>
              {index + 1}
            </Text>
          </View>
          <Words tone="ink2" style={{ flex: 1 }}>
            {step.split("**").map((part, at) =>
              at % 2 === 1 ? (
                <Text key={at} style={{ color: colours.ink, fontFamily: FONT.bold }}>
                  {part}
                </Text>
              ) : (
                part
              ),
            )}
          </Words>
        </View>
      ))}
    </View>
  );
}
