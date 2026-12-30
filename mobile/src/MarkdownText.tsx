import * as Clipboard from "expo-clipboard";
import { memo, useEffect, useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { listNumbers, parseBlocks, type Block, type Inline } from "../../packages/web/src/markdownLogic";
import { codeParts, columnLetters, isCommands, languageName } from "../../packages/web/src/phoneText";
import { Icon } from "./drawings";
import { FONT, useColours } from "./theme";

function Parts({ content, size, bold }: { content: Inline[]; size: number; bold?: boolean | undefined }): ReactNode {
  const colours = useColours();
  return content.map((part, index) => {
    switch (part.kind) {
      case "text":
        return part.text;
      case "bold":
        return (
          <Text key={index} style={{ fontFamily: FONT.bold }}>
            <Parts content={part.children} size={size} bold />
          </Text>
        );
      case "italic":
        return (
          <Text key={index} style={{ fontStyle: "italic" }}>
            <Parts content={part.children} size={size} bold={bold} />
          </Text>
        );
      case "code":
        return (
          <Text key={index} style={{ fontFamily: FONT.mono, fontSize: size - 2, backgroundColor: colours.sunken }}>
            {part.text}
          </Text>
        );
      case "link":
        // A link to a place of the dashboard leads nowhere on a phone, so it stays as words.
        return part.inside ? (
          <Parts key={index} content={part.children} size={size} bold={bold} />
        ) : (
          <Text key={index} accessibilityRole="link" onPress={() => void Linking.openURL(part.href)} style={{ color: colours.link, textDecorationLine: "underline" }}>
            <Parts content={part.children} size={size} bold={bold} />
          </Text>
        );
    }
  });
}

function Line({ content, size = 16, bold, quiet, align }: { content: Inline[]; size?: number; bold?: boolean; quiet?: boolean; align?: "left" | "center" | "right" | undefined }) {
  const colours = useColours();
  return (
    <Text selectable style={{ color: quiet ? colours.ink2 : colours.ink, fontSize: size, lineHeight: Math.round(size * (size > 18 ? 1.3 : 1.5)), fontFamily: bold ? FONT.bold : FONT.text, textAlign: align }}>
      <Parts content={content} size={size} bold={bold} />
    </Text>
  );
}

const HEADING_SIZE = [22, 19, 17] as const;

/** What an agent wrote. Read again only when its text changed, because a long thread holds many. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <View style={{ gap: 11 }}>
      {parseBlocks(text).map((block, index) => (
        <Part key={index} block={block} first={index === 0} />
      ))}
    </View>
  );
});

function Part({ block, first }: { block: Block; first: boolean }) {
  const colours = useColours();
  switch (block.kind) {
    case "heading":
      return (
        <View accessibilityRole="header" style={{ marginTop: first ? 0 : 8 }}>
          <Line content={block.content} size={HEADING_SIZE[block.level - 1] ?? 16} bold />
        </View>
      );
    case "paragraph":
      return <Line content={block.content} />;
    case "quote":
      return (
        <View style={{ borderLeftWidth: 3, borderLeftColor: colours.lineStrong, paddingLeft: 12 }}>
          <Line content={block.content} quiet />
        </View>
      );
    case "list": {
      const numbers = listNumbers(block.items);
      return (
        <View style={{ gap: 6 }}>
          {block.items.map((item, index) => {
            const start = item.content[0];
            const box = start?.kind === "text" ? /^\[([ xX])\]\s+/.exec(start.text) : null;
            const content = box && start?.kind === "text" ? [{ ...start, text: start.text.slice(box[0].length) }, ...item.content.slice(1)] : item.content;
            const done = box !== null && box[1] !== " ";
            return (
              <View key={index} style={{ flexDirection: "row", gap: 8, paddingLeft: item.depth * 18 }}>
                {box ? (
                  <View accessibilityLabel={done ? "Done" : "Not done"} style={{ width: 18, height: 18, marginTop: 3, borderRadius: 5, borderWidth: done ? 0 : 1.5, borderColor: colours.lineStrong, backgroundColor: done ? colours.ink : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {done && <Icon name="tick" size={14} tone="canvas" heavy />}
                  </View>
                ) : (
                  <Text style={{ minWidth: 14, color: colours.ink3, fontFamily: FONT.text, fontSize: 16, lineHeight: 24, fontVariant: ["tabular-nums"] }}>{item.ordered ? `${numbers[index]}.` : "•"}</Text>
                )}
                <View style={{ flex: 1 }}>
                  <Line content={content} quiet={done} />
                </View>
              </View>
            );
          })}
        </View>
      );
    }
    case "code":
      return <Code text={block.text} language={block.language} />;
    case "table":
      return <Table block={block} />;
    case "rule":
      return <View style={{ height: 1, marginVertical: 4, backgroundColor: colours.line }} />;
  }
}

/** A block of code with its language and a button that copies it. Commands show whole, and other code moves sideways. */
function Code({ text, language }: { text: string; language: string }) {
  const colours = useColours();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  const tones = { plain: colours.ink, comment: colours.ink3, string: colours.codeString, word: colours.codeWord };
  const words = (
    <Text selectable style={{ color: colours.ink, fontFamily: FONT.mono, fontSize: 13, lineHeight: 21 }}>
      {codeParts(text, language).map((part, index) => (
        <Text key={index} style={{ color: tones[part.kind] }}>
          {part.text}
        </Text>
      ))}
    </Text>
  );
  return (
    <View style={{ borderRadius: 14, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line, backgroundColor: colours.panel, overflow: "hidden" }}>
      <View style={{ height: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 14 }}>
        <Text style={{ color: colours.ink3, fontFamily: FONT.text, fontSize: 13 }}>{languageName(language)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy the code"} hitSlop={4} onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true), () => undefined)} style={{ width: 44, height: 40, alignItems: "center", justifyContent: "center" }}>
          <Icon name={copied ? "tick" : "copies"} size={17} />
        </Pressable>
      </View>
      {isCommands(language) ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 2, paddingBottom: 14 }}>{words}</View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 2, paddingBottom: 14 }}>
          {words}
        </ScrollView>
      )}
    </View>
  );
}

/** A table keeps its columns, and moves sideways where it is wider than the phone. No column is narrower than its longest word. */
function Table({ block }: { block: Extract<Block, { kind: "table" }> }) {
  const colours = useColours();
  const widths = columnLetters(block).map((letters) => Math.max(52, 26 + 8.4 * letters));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, borderRadius: 14, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line }}>
      <View>
        {[block.header, ...block.rows].map((row, index) => (
          <View key={index} style={{ flexDirection: "row", borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colours.line }}>
            {widths.map((width, at) => (
              <View key={at} style={{ width, paddingHorizontal: 12, paddingVertical: 10 }}>
                <Line content={row[at] ?? []} size={14} bold={index === 0} align={block.align[at] ?? undefined} />
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
