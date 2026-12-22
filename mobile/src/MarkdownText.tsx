import { memo } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { readMarkdown, type Inline } from "./markdown";
import { FONT, useColours } from "./theme";


function Line({ inline, size = 16, bold }: { inline: Inline[]; size?: number; bold?: boolean }) {
  const colours = useColours();
  return (
    <Text selectable style={{ color: colours.ink, fontSize: size, lineHeight: Math.round(size * 1.5), fontFamily: bold ? FONT.bold : FONT.text }}>
      {inline.map((part, index) => {
        switch (part.kind) {
          case "text":
            return part.text;
          case "bold":
            return (
              <Text key={index} style={{ fontFamily: FONT.bold }}>
                {part.text}
              </Text>
            );
          case "code":
            return (
              <Text key={index} style={{ fontFamily: FONT.mono, fontSize: size - 2, backgroundColor: colours.sunken }}>
                {part.text}
              </Text>
            );
          case "link":
            return (
              <Text key={index} accessibilityRole="link" onPress={() => void Linking.openURL(part.url)} style={{ color: colours.link, textDecorationLine: "underline" }}>
                {part.text}
              </Text>
            );
        }
      })}
    </Text>
  );
}

/** What an agent wrote. Read again only when its text changed, because a long thread holds many. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const colours = useColours();
  return (
    <View style={{ gap: 10 }}>
      {readMarkdown(text).map((block, index) => {
        switch (block.kind) {
          case "heading":
            return <Line key={index} inline={block.inline} size={17} bold />;
          case "paragraph":
            return <Line key={index} inline={block.inline} />;
          case "quote":
            return (
              <View key={index} style={{ borderLeftWidth: 3, borderLeftColor: colours.lineStrong, paddingLeft: 12 }}>
                <Line inline={block.inline} />
              </View>
            );
          case "item":
            return (
              <View key={index} style={{ flexDirection: "row", gap: 8, paddingLeft: block.depth * 16, marginTop: -4 }}>
                <Text style={{ color: colours.ink3, fontFamily: FONT.text, fontSize: 16, lineHeight: 24 }}>{block.mark}</Text>
                <View style={{ flex: 1 }}>
                  <Line inline={block.inline} />
                </View>
              </View>
            );
          case "code":
            return (
              <ScrollView key={index} horizontal style={{ backgroundColor: colours.sunken, borderRadius: 10 }} contentContainerStyle={{ padding: 12 }}>
                <Text selectable style={{ color: colours.ink, fontFamily: FONT.mono, fontSize: 13, lineHeight: 19 }}>
                  {block.text}
                </Text>
              </ScrollView>
            );
          case "rule":
            return <View key={index} style={{ height: 1, backgroundColor: colours.line }} />;
        }
      })}
    </View>
  );
});
