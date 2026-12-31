import type { PhonePage, PhoneSheet, PhoneWhiteboard } from "@catervas/remote";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { SvgXml } from "react-native-svg";
import { phoneConnections } from "../../../packages/web/src/phonePlaces";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phone } from "../../src/app";
import { Cato, Icon } from "../../src/drawings";
import { Markdown } from "../../src/MarkdownText";
import { pageText } from "../../src/pageText";
import { usePart } from "../../src/phone";
import { Away, Bar, NeedsComputer, Problem, useAway } from "../../src/screen";
import { useSpaces } from "../../src/space";
import { useColours } from "../../src/theme";
import { Calm, Title, Words } from "../../src/ui";

/** One artifact, to read. Agents and the computer change it. */
export default function Artifact() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const away = useAway();
  const { space } = useSpaces();
  const group = usePart(phone, (state) => Object.keys(state.artifacts).find((each) => state.artifacts[each]!.some((one) => one.id === id))) ?? space?.id;
  const known = usePart(phone, (state) => state.artifacts[group ?? ""]?.find((each) => each.id === id));
  const online = usePart(phone, (state) => state.link === "online");
  const [page, setPage] = useState<PhonePage | null>(null);
  const [sheet, setSheet] = useState<PhoneSheet | null>(null);
  const [board, setBoard] = useState<PhoneWhiteboard | null>(null);
  const [missing, setMissing] = useState(false);
  const kind = known?.kind ?? "page";
  // Read again when somebody changed it, so that the person sees an agent write.
  const changed = known?.updatedAt;
  useEffect(() => {
    if (!online || !group || kind === "design_system") return;
    let here = true;
    void phone.artifact(group, id).then((got) => {
      if (!here) return;
      if (got === null) setMissing(true);
      else if ("page" in got) setPage(got.page);
      else if ("whiteboard" in got) setBoard(got.whiteboard);
      else setSheet(got.sheet);
    });
    return () => void (here = false);
  }, [id, group, kind, changed, online]);
  const text = useMemo(() => (page ? pageText(page.content) : ""), [page]);
  const name = page?.name ?? sheet?.name ?? board?.name ?? known?.name ?? "";
  const shows = page !== null || sheet !== null || board !== null;
  return (
    <NeedsComputer>
      <Bar title={name} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 20, paddingBottom: insets.bottom + 40 }}>
        <Problem />
        {away && !shows && <Away {...away} />}
        {kind === "design_system" ? (
          <Calm drawing={<Icon name="palette" size={44} />} title={name} words="A design system. Open it in Catervas on your computer to see its colours and screens." />
        ) : !shows && !missing && !away ? (
          <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />
        ) : missing && !shows && !away ? (
          <Calm drawing={<Cato size={52} asleep />} title="This does not open here" words="It is gone, or too large for a phone. Look at it on your computer." />
        ) : null}
        {board && <Diagram board={board} />}
        {page && (
          <View style={{ paddingHorizontal: 20 }}>
            {page.emoji && <Text style={{ fontSize: 40, lineHeight: 52 }}>{page.emoji}</Text>}
            <View style={{ marginTop: 4, marginBottom: 20 }}>
              <Title>{page.name}</Title>
            </View>
            {text.trim() === "" ? <Words tone="ink3">This page is empty.</Words> : <Markdown text={text} />}
          </View>
        )}
        {sheet && <Grid sheet={sheet} />}
      </ScrollView>
    </NeedsComputer>
  );
}

function Diagram({ board }: { board: PhoneWhiteboard }) {
  const colours = useColours();
  const [at, setAt] = useState<string>();
  const { label, links } = phoneConnections(board, at);
  const row = { minHeight: 48, justifyContent: "center", paddingVertical: 10, borderBottomWidth: 1, borderColor: colours.line } as const;
  if (!board.picture) return <Words style={{ paddingHorizontal: 20 }}>This whiteboard is empty.</Words>;
  return (
    <View style={{ paddingHorizontal: 20 }}>
      <SvgXml xml={board.picture} width="100%" height={240} />
      {links.length > 0 && (
        <Words bold style={{ marginTop: 20 }}>
          {label ?? "Connections"}
        </Words>
      )}
      {label && (
        <Pressable accessibilityRole="button" style={row} onPress={() => setAt(undefined)}>
          <Words>All connections</Words>
        </Pressable>
      )}
      {links.map((link) => (
        <Pressable key={link.id} accessibilityRole="button" style={row} onPress={() => setAt(link.next)}>
          <Words>{link.name}</Words>
        </Pressable>
      ))}
      {!links.length && board.parts.map((n) => <Words key={n.id}>{n.label}</Words>)}
    </View>
  );
}

const WIDTH: Record<string, number> = { number: 110, date: 120, checkbox: 90 };

function Grid({ sheet }: { sheet: PhoneSheet }) {
  const colours = useColours();
  const cell = { minHeight: 42, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 8, borderRightWidth: 1, borderRightColor: colours.line } as const;
  if (sheet.columns.length === 0) return <Words tone="ink3" style={{ paddingHorizontal: 20 }}>This sheet is empty.</Words>;
  return (
    <View style={{ gap: 12 }}>
      <ScrollView horizontal style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: colours.line, flexGrow: 0 }}>
        <View>
          <View style={{ flexDirection: "row", backgroundColor: colours.panel }}>
            {sheet.columns.map((column) => (
              <View key={column.id} style={{ ...cell, width: WIDTH[column.type] ?? 170 }}>
                <Words size={14} bold tone="ink2" lines={1}>
                  {column.name}
                </Words>
              </View>
            ))}
          </View>
          {sheet.rows.map((row) => (
            <View key={row.id} style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: colours.line }}>
              {sheet.columns.map((column) => {
                const value = row.cells[column.id];
                return (
                  <View key={column.id} style={{ ...cell, width: WIDTH[column.type] ?? 170, alignItems: column.type === "number" ? "flex-end" : "flex-start" }}>
                    {column.type === "checkbox" ? value === true && <Icon name="tick" size={18} tone="ink" /> : <Words size={14} lines={3}>{value === null || value === undefined ? "" : String(value)}</Words>}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      <Words size={14} tone="ink3" style={{ paddingHorizontal: 20 }}>
        {sheet.rows.length < sheet.total ? `The first ${sheet.rows.length} of ${sheet.total} rows. The others are on your computer.` : `${sheet.total} ${sheet.total === 1 ? "row" : "rows"}`}
      </Words>
    </View>
  );
}
