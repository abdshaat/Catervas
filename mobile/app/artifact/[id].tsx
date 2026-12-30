import type { PhonePage, PhoneSheet, PhoneWhiteboard } from "@catervas/remote";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { SvgXml } from "react-native-svg";
import { aroundArtifact, changedWords, kindWord } from "../../../packages/web/src/phoneArtifacts";
import { phoneConnections } from "../../../packages/web/src/phonePlaces";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { phone } from "../../src/app";
import { ArtifactLine, Sign, useOpenArtifact } from "../../src/Artifacts";
import { Cato, Icon } from "../../src/drawings";
import { Markdown } from "../../src/MarkdownText";
import { pageText } from "../../src/pageText";
import { usePart } from "../../src/phone";
import { Away, Bar, NeedsComputer, Problem, useAway } from "../../src/screen";
import { useSpaces } from "../../src/space";
import { useColours } from "../../src/theme";
import { Calm, Heading, Title, Words } from "../../src/ui";

/** One artifact, to read. Agents and the computer change it. */
export default function Artifact() {
  const { id, group: from } = useLocalSearchParams<{ id: string; group?: string }>();
  const openArtifact = useOpenArtifact();
  const insets = useSafeAreaInsets();
  const colours = useColours();
  const away = useAway();
  const { space } = useSpaces();
  const found = usePart(phone, (state) => Object.keys(state.artifacts).find((each) => state.artifacts[each]!.some((one) => one.id === id))) ?? null;
  const group = from ?? found ?? space?.id;
  const list = usePart(phone, (state) => state.artifacts[group ?? ""]);
  const known = list?.find((each) => each.id === id);
  const online = usePart(phone, (state) => state.link === "online");
  const [page, setPage] = useState<PhonePage | null>(null);
  const [sheet, setSheet] = useState<PhoneSheet | null>(null);
  const [board, setBoard] = useState<PhoneWhiteboard | null>(null);
  const [missing, setMissing] = useState(false);
  const kind = known?.kind ?? "page";
  // The list says when it changed and what stands around it. A thread opens an artifact without the list.
  const listed = list !== undefined;
  useEffect(() => {
    if (online && group && !listed) void phone.readArtifacts(group);
  }, [online, group, listed]);
  // Read again when somebody changed it, so that the person sees an agent write.
  const changed = known?.updatedAt;
  /** When the page on the screen changed, so that the list does not make it load a second time. */
  const has = useRef<number | null>(null);
  useEffect(() => {
    if (!online || !group || kind === "design_system" || (changed !== undefined && has.current === changed)) return;
    let here = true;
    void phone.artifact(group, id).then((got) => {
      if (!here) return;
      if (got === null) setMissing(true);
      else if ("page" in got) {
        has.current = got.page.updatedAt;
        setPage(got.page);
      } else if ("whiteboard" in got) setBoard(got.whiteboard);
      else setSheet(got.sheet);
    });
    return () => void (here = false);
  }, [id, group, kind, changed, online]);
  const text = useMemo(() => (page ? pageText(page.content) : ""), [page]);
  const name = page?.name ?? sheet?.name ?? board?.name ?? known?.name ?? "";
  const { parent, inside } = useMemo(() => aroundArtifact(list ?? [], id), [list, id]);
  const emoji = page?.emoji ?? known?.emoji ?? null;
  const at = page?.updatedAt ?? changed;
  const shown = page ? "page" : sheet ? "sheet" : board ? "whiteboard" : kind;
  // The name stands large on the page. The bar says it after that one went out of sight.
  const [nameEnds, setNameEnds] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const shows = page !== null || sheet !== null || board !== null;
  return (
    <NeedsComputer>
      <Bar title={shows && !scrolled ? kindWord(shown) : name} />
      <ScrollView onScroll={({ nativeEvent }) => setScrolled(nameEnds > 0 && nativeEvent.contentOffset.y > nameEnds)} scrollEventThrottle={50} style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 20, paddingBottom: insets.bottom + 40 }}>
        <Problem />
        {away && !shows && <Away {...away} />}
        {kind === "design_system" ? (
          <Calm drawing={<Icon name="palette" size={44} />} title={name} words="A design system. Open it in Catervas on your computer to see its colours and screens." />
        ) : !shows && !missing && !away ? (
          <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />
        ) : missing && !shows && !away ? (
          <Calm drawing={<Cato size={52} asleep />} title="This does not open here" words="It is gone, or too large for a phone. Look at it on your computer." />
        ) : null}
        {shows && (
          <View onLayout={({ nativeEvent }) => setNameEnds(nativeEvent.layout.y + nativeEvent.layout.height - 30)} style={{ paddingHorizontal: 20, paddingBottom: 22 }}>
            {parent && (
              <Pressable accessibilityRole="button" accessibilityLabel={`In ${parent.name}`} onPress={() => openArtifact(parent.id, group ?? "")} style={({ pressed }) => ({ minHeight: 44, marginTop: -14, flexDirection: "row", alignItems: "center", gap: 6, opacity: pressed ? 0.6 : 1 })}>
                <Sign kind={parent.kind} emoji={parent.emoji} size={16} />
                <Words size={14} tone="ink3" lines={1} style={{ flexShrink: 1 }}>
                  {parent.name}
                </Words>
                <Icon name="next" size={16} />
              </Pressable>
            )}
            {emoji && <Text style={{ fontSize: 40, lineHeight: 52 }}>{emoji}</Text>}
            <View style={{ marginTop: 4 }}>
              <Title>{name}</Title>
            </View>
            {at !== undefined && (
              <Words size={14} tone="ink3" style={{ marginTop: 8 }}>
                {`Changed ${changedWords(at)}`}
              </Words>
            )}
          </View>
        )}
        {board && <Diagram board={board} />}
        {page && <View style={{ paddingHorizontal: 20 }}>{text.trim() === "" ? <Words tone="ink3">This page is empty.</Words> : <Markdown text={text} />}</View>}
        {sheet && <Grid sheet={sheet} />}
        {(shows || kind === "design_system") && inside.length > 0 && (
          <View style={{ marginTop: 32, borderTopWidth: 1, borderTopColor: colours.line }}>
            <Heading>{`Inside this ${kindWord(shown).toLowerCase()}`}</Heading>
            {inside.map((artifact) => (
              <ArtifactLine key={artifact.id} row={{ artifact, depth: 0, inside: 0, within: null }} group={group ?? ""} />
            ))}
          </View>
        )}
      </ScrollView>
    </NeedsComputer>
  );
}

function Diagram({ board }: { board: PhoneWhiteboard }) {
  const colours = useColours();
  const [at, setAt] = useState<string>();
  /** The whole drawing fits the screen, and a large one has words that are too small there. */
  const [large, setLarge] = useState(false);
  const { label, links } = phoneConnections(board, at);
  const row = { minHeight: 48, justifyContent: "center", paddingVertical: 10, borderBottomWidth: 1, borderColor: colours.line } as const;
  if (!board.picture) return <Words style={{ paddingHorizontal: 20 }}>This whiteboard is empty.</Words>;
  return (
    <View style={{ paddingHorizontal: 20 }}>
      <View style={{ borderWidth: 1, borderColor: colours.line, borderRadius: 14, borderCurve: "continuous", overflow: "hidden" }}>
        {large ? (
          <ScrollView horizontal style={{ maxHeight: 420 }}>
            <SvgXml xml={board.picture} />
          </ScrollView>
        ) : (
          <SvgXml xml={board.picture} width="100%" height={240} />
        )}
        <Pressable accessibilityRole="button" onPress={() => setLarge(!large)} style={{ minHeight: 48, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderColor: colours.line }}>
          <Words size={15} medium>
            {large ? "Show whole drawing" : "Show larger"}
          </Words>
        </Pressable>
      </View>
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
