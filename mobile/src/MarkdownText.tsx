import { memo, type ReactNode } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { listNumbers, parseBlocks, type Block, type Inline } from "../../packages/web/src/markdownLogic";
import { Icon } from "./drawings";
import { FONT, useColours } from "./theme";

/** The words of a line without their marks, such as for the width of a column. */
const plain = (content: Inline[]): string => content.map((part) => ("text" in part ? part.text : plain(part.children))).join("");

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

function Line({ content, size = 16, bold, quiet }: { content: Inline[]; size?: number; bold?: boolean; quiet?: boolean }) {
  const colours = useColours();
  return (
    <Text selectable style={{ color: quiet ? colours.ink2 : colours.ink, fontSize: size, lineHeight: Math.round(size * (size > 18 ? 1.3 : 1.5)), fontFamily: bold ? FONT.bold : FONT.text }}>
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
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ backgroundColor: colours.sunken, borderRadius: 12, borderCurve: "continuous", flexGrow: 0 }} contentContainerStyle={{ padding: 13 }}>
          <Text selectable style={{ color: colours.ink, fontFamily: FONT.mono, fontSize: 13, lineHeight: 20 }}>
            {block.text}
          </Text>
        </ScrollView>
      );
    case "table":
      return <Table rows={[block.header, ...block.rows]} />;
    case "rule":
      return <View style={{ height: 1, marginVertical: 4, backgroundColor: colours.line }} />;
  }
}

/** A table keeps its columns, and moves sideways where it is wider than the phone. */
function Table({ rows }: { rows: Inline[][][] }) {
  const colours = useColours();
  const columns = Math.max(...rows.map((row) => row.length));
  const widths = Array.from({ length: columns }, (_, at) => Math.min(230, Math.max(76, 28 + 7.6 * Math.max(...rows.map((row) => plain(row[at] ?? []).length)))));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, borderRadius: 12, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line }}>
      <View>
        {rows.map((row, index) => (
          <View key={index} style={{ flexDirection: "row", backgroundColor: index === 0 ? colours.panel : "transparent", borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colours.line }}>
            {widths.map((width, at) => (
              <View key={at} style={{ width, paddingHorizontal: 12, paddingVertical: 9 }}>
                <Line content={row[at] ?? []} size={14} bold={index === 0} />
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
