import { useGlobalSearchParams, usePathname } from "expo-router";
import { memo, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PhoneAgent } from "@catervas/remote";
import { AgentCato } from "./AgentCato";
import { phone } from "./app";
import { Icon, type IconName } from "./drawings";
import { useMenu } from "./Menu";
import { useNav } from "./nav";
import { usePart, type PhoneThread } from "./phone";
import { LOOSE, recentThreads, RECENT, threadsOfAgent, type Space } from "./places";
import { useSidebar } from "./Shell";
import { useAgentsOf, useSpaces } from "./space";
import { useColours } from "./theme";
import { Count, Dot, IconButton, Tile, Words } from "./ui";
import { agentState, threadState, type Tone } from "./words";

/**
 * Everything of one workspace: its places, then its agents with their newest threads. The workspace is chosen at the
 * top (owner, 22 December 2026).
 */
export const Sidebar = memo(function Sidebar() {
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const { open } = useNav();
  const path = usePathname();
  const { space, spaces, waiting } = useSpaces();
  const { members } = useAgentsOf(space);
  const loaded = usePart(phone, (state) => state.loaded);
  const threads = usePart(phone, (state) => state.threads[space?.id ?? ""]) ?? [];
  const row = (icon: IconName, words: string, to: string, end?: ReactNode) => <Line icon={icon} words={words} on={path === to} end={end} onPress={() => open(to as never)} />;
  const count = waiting[space?.id ?? ""] ?? 0;
  return (
    <View style={{ flex: 1, paddingTop: insets.top + 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingBottom: 8 }}>
        <SpaceMenu space={space} spaces={spaces} waiting={waiting} />
        <IconButton icon="edit" label="New thread" onPress={() => open("/")} />
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
        {row("clock", "Waiting on you", "/waiting", count > 0 ? <Count>{count}</Count> : undefined)}
        {space?.id !== LOOSE && row("ok", "Settled", "/settled")}
        {space?.id !== LOOSE && row("copies", "Artifacts", "/artifacts")}
        {space?.id !== LOOSE && row("timer", "Schedule", "/schedule")}
        <Words size={13} bold tone="ink3" style={{ marginTop: 22, marginBottom: 4, paddingHorizontal: 12 }}>
          Agents
        </Words>
        {!loaded && <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 20 }} />}
        {members.map((agent) => (
          <Agent key={agent.id} agent={agent} threads={threads} path={path} />
        ))}
        {loaded && members.length === 0 && (
          <Words size={15} tone="ink3" style={{ paddingHorizontal: 12, paddingTop: 6 }}>
            No agents yet
          </Words>
        )}
      </ScrollView>
      <Foot />
      <View style={{ height: Math.max(insets.bottom, 10), backgroundColor: colours.panel }} />
    </View>
  );
});

/** One line of the sidebar. The one that is open is on a darker ground. */
function Line({ icon, words, on, end, onPress }: { icon: IconName; words: string; on: boolean; end?: ReactNode; onPress: () => void }) {
  const colours = useColours();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={({ pressed }) => ({ minHeight: 46, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 12, borderRadius: 12, borderCurve: "continuous", backgroundColor: on || pressed ? colours.active : "transparent" })}>
      <Icon name={icon} tone={on ? "ink" : "ink2"} />
      <Words size={16} medium tone={on ? "ink" : "ink2"} lines={1} style={{ flex: 1 }}>
        {words}
      </Words>
      {end}
    </Pressable>
  );
}

function SpaceMenu({ space, spaces, waiting }: { space: Space | null; spaces: Space[]; waiting: Record<string, number> }) {
  const colours = useColours();
  const { button, openMenu } = useMenu();
  const { open, apart } = useNav();
  const { hide } = useSidebar();
  const elsewhere = Object.entries(waiting).some(([id, count]) => id !== space?.id && count > 0);
  const choose = (id: string) => {
    if (id === space?.id) return hide();
    phone.chooseSpace(id);
    // The page of the workspace before would show another workspace than the one just chosen.
    open("/");
  };
  return (
    <Pressable
      ref={button}
      accessibilityRole="button"
      accessibilityLabel={`Workspace: ${space?.name ?? "none"}. Change it`}
      onPress={() =>
        openMenu(
          "Workspaces",
          [
          ...spaces.map((each) => ({
            key: each.id,
            title: each.name,
            mark: <Tile name={each.name} colour={each.colour} size={26} />,
            chosen: each.id === space?.id,
            end: waiting[each.id] ? <Count>{waiting[each.id]!}</Count> : undefined,
            onPress: () => choose(each.id),
          })),
          { key: "new", title: "New workspace", mark: <Icon name="plus" tone="ink2" />, apart: true, onPress: () => apart("/new-workspace") },
          ...(space && space.id !== LOOSE
            ? [
                { key: "plans", title: "Claude and ChatGPT", detail: "Sign in its agents", mark: <Icon name="person" tone="ink2" />, onPress: () => open("/sign-ins") },
                { key: "connectors", title: "Connectors", detail: `For ${space.name}`, mark: <Icon name="plug" tone="ink2" />, onPress: () => open("/connectors") },
              ]
            : []),
          ],
          { width: 292 },
        )
      }
      style={({ pressed }) => ({ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, borderRadius: 14, borderCurve: "continuous", backgroundColor: pressed ? colours.active : "transparent" })}
    >
      {space && <Tile name={space.name} colour={space.colour} size={28} />}
      <Words bold size={17} lines={1} style={{ flexShrink: 1, letterSpacing: -0.2 }}>
        {space?.name ?? "Catervas"}
      </Words>
      <Icon name="down" size={18} />
      {elsewhere && <Dot tone="waiting" />}
    </Pressable>
  );
}

/** An agent and its newest threads. Its name and View more lead to all of them. */
function Agent({ agent, threads, path }: { agent: PhoneAgent; threads: PhoneThread[]; path: string }) {
  const { open } = useNav();
  const colours = useColours();
  const online = usePart(phone, (state) => state.link === "online");
  const page = `/agent/${agent.id}`;
  const state = agentState(agent);
  const recent = recentThreads(threads, agent.id);
  const more = threadsOfAgent(threads, agent.id).length > RECENT;
  return (
    <View style={{ marginBottom: 10 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${agent.name}, all threads`} accessibilityState={{ selected: path === page }} onPress={() => open(page as never)} style={({ pressed }) => ({ minHeight: 46, flexDirection: "row", alignItems: "center", gap: 11, paddingLeft: 9, paddingRight: 12, borderRadius: 12, borderCurve: "continuous", backgroundColor: path === page || pressed ? colours.active : "transparent" })}>
        <AgentCato id={agent.id} size={27} />
        <Words size={16} medium lines={1} style={{ flex: 1 }}>
          {agent.name}
        </Words>
        {online && state.tone === "problem" && (
          <Words size={13} tone="problem">
            {state.words}
          </Words>
        )}
      </Pressable>
      {recent.map((thread) => (
        <ThreadLine key={thread.sessionId} thread={thread} path={path} />
      ))}
      {more && (
        <Pressable accessibilityRole="button" accessibilityLabel={`View more threads of ${agent.name}`} onPress={() => open(page as never)} style={({ pressed }) => ({ minHeight: 40, justifyContent: "center", paddingLeft: 47, borderRadius: 12, borderCurve: "continuous", backgroundColor: pressed ? colours.active : "transparent" })}>
          <Words size={14} medium tone="ink3">
            View more
          </Words>
        </Pressable>
      )}
    </View>
  );
}

const LOUD: Tone[] = ["waiting", "working", "merge"];

function ThreadLine({ thread, path }: { thread: PhoneThread; path: string }) {
  const { open } = useNav();
  const colours = useColours();
  const { session } = useGlobalSearchParams<{ session?: string }>();
  const on = path.startsWith("/thread/") && session === thread.sessionId;
  const state = threadState(thread.state);
  const title = thread.title?.trim() || "New thread";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={LOUD.includes(state.tone) ? `${title}, ${state.words}` : title}
      accessibilityState={{ selected: on }}
      onPress={() => open({ pathname: "/thread/[agent]/[session]", params: { agent: thread.agentId, session: thread.sessionId } })}
      style={({ pressed }) => ({ minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 47, paddingRight: 12, borderRadius: 12, borderCurve: "continuous", backgroundColor: on || pressed ? colours.active : "transparent" })}
    >
      <Words size={15} tone={on ? "ink" : "ink2"} lines={1} style={{ flex: 1 }}>
        {title}
      </Words>
      {LOUD.includes(state.tone) && <Dot tone={state.tone} />}
    </Pressable>
  );
}

/** The computer that the phone shows, which leads to the other computers and the account. */
function Foot() {
  const colours = useColours();
  const { open } = useNav();
  const path = usePathname();
  const link = usePart(phone, (state) => state.link);
  const name = usePart(phone, (state) => state.computers.find((each) => each.id === state.current)?.name ?? "");
  const words = link === "online" ? "Connected" : link === "connecting" ? "Connecting" : "Not connected";
  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 6, borderTopWidth: 1, borderTopColor: colours.line }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${words}. Computers and account`} onPress={() => open("/computers")} style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 12, borderRadius: 12, borderCurve: "continuous", backgroundColor: path === "/computers" || pressed ? colours.active : "transparent" })}>
        <Icon name="laptop" tone="ink2" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Words size={15} medium lines={1}>
            {name}
          </Words>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Dot tone={link === "online" ? "ready" : link === "connecting" ? "working" : "quiet"} />
            <Words size={13} tone="ink3">
              {words}
            </Words>
          </View>
        </View>
      </Pressable>
    </View>
  );
}
