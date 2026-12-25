import { Redirect } from "expo-router";
import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { channelKeyOf, keyCode } from "@catervas/remote";
import { phone } from "./app";
import { Cato, Icon } from "./drawings";
import { useNav } from "./nav";
import { usePart, usePhone } from "./phone";
import { useSidebar } from "./Shell";
import { useSpaces } from "./space";
import { FONT, useColours } from "./theme";
import { thump } from "./touch";
import { Button, Calm, Dot, IconButton, Note, Words } from "./ui";
import { linkWords } from "./words";

/** What the app itself could not do, until the person closes it. */
export function Problem() {
  const problem = usePart(phone, (state) => state.problem);
  if (!problem) return null;
  return (
    <Note bad words={problem}>
      <Button kind="quiet" onPress={() => phone.closeProblem()}>
        Close
      </Button>
    </Note>
  );
}

/** Opens the sidebar. Its pink dot says that something waits on the person, in any workspace. */
function MenuButton() {
  const { show } = useSidebar();
  const colours = useColours();
  const { waiting } = useSpaces();
  const count = Object.values(waiting).reduce((sum, each) => sum + each, 0);
  return (
    <IconButton icon="menu" size={24} label={count > 0 ? `Open the sidebar, ${count} ${count === 1 ? "thing waits" : "things wait"} on you` : "Open the sidebar"} onPress={show}>
      {count > 0 && <View style={{ position: "absolute", top: 8, right: 7, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: colours.canvas, backgroundColor: colours.waiting }} />}
    </IconButton>
  );
}

/** The bar at the top of every screen: the sidebar or Back at its left, and what the screen can do at its right. */
export function Bar({ title, below, children, bare }: { title?: string; below?: ReactNode; children?: ReactNode; bare?: boolean }) {
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const { back } = useNav();
  return (
    <View style={{ paddingTop: insets.top, borderBottomWidth: bare ? 0 : 1, borderBottomColor: colours.line, backgroundColor: colours.canvas }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 52, paddingHorizontal: 8, paddingBottom: 4 }}>
        {back ? <IconButton icon="back" label="Back" onPress={back} /> : <MenuButton />}
        <View style={{ flex: 1, minWidth: 0 }}>
          {title !== undefined && (
            <Words bold size={17} lines={1} style={{ lineHeight: 22, letterSpacing: -0.2 }}>
              {title}
            </Words>
          )}
          {below}
        </View>
        {children}
      </View>
    </View>
  );
}

/** While the phone is not connected, one quiet line says so. */
export function Connection() {
  const link = usePart(phone, (state) => state.link);
  const name = usePart(phone, (state) => state.computers.find((each) => each.id === state.current)?.name ?? "");
  if (link === "online") return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Dot tone={link === "connecting" ? "working" : "quiet"} />
      <Words size={14} tone="ink3" lines={1} style={{ flexShrink: 1 }}>
        {link === "connecting" ? `Connecting to ${name}` : "Not connected"}
      </Words>
    </View>
  );
}

/** Without a computer there is only the way in, which is the first screen. */
export function NeedsComputer({ children }: { children: ReactNode }) {
  const known = usePart(phone, (state) => state.computers.some((each) => each.id === state.current));
  return known ? children : <Redirect href="/" />;
}

/** A place of the sidebar: its bar, and what it holds in one column. */
export function Place({ title, below, actions, children }: { title: string; below?: string | undefined; actions?: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const link = usePart(phone, (state) => state.link);
  return (
    <NeedsComputer>
      <Bar
        title={title}
        below={
          link !== "online" ? (
            <Connection />
          ) : below ? (
            <Words size={13} tone="ink3" lines={1}>
              {below}
            </Words>
          ) : undefined
        }
      >
        {actions}
      </Bar>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 16, paddingBottom: insets.bottom + 28 }}>
        <Problem />
        {children}
      </ScrollView>
    </NeedsComputer>
  );
}

/** Why the computer cannot be used now, or null while it can or while the phone connects. */
export function useAway(): { title: string; detail: string; retry: boolean } | null {
  const { link, computers, current } = usePhone(phone);
  const computer = computers.find((each) => each.id === current);
  return computer && link !== "connecting" ? linkWords(link, computer.name, keyCode(channelKeyOf(computer))) : null;
}

/** A place while its computer cannot be used. */
export function Away({ title, detail, retry }: { title: string; detail: string; retry: boolean }) {
  return (
    <Calm drawing={<Cato size={52} asleep />} title={title} words={detail}>
      {retry && (
        <Button onPress={() => phone.retry()} style={{ paddingHorizontal: 24 }}>
          Try again
        </Button>
      )}
    </Calm>
  );
}

/** A screen with a message box at its foot, which stays above the keyboard. */
export function WithBox({ children, box }: { children: ReactNode; box: ReactNode }) {
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      {children}
      {box}
    </KeyboardAvoidingView>
  );
}

/**
 * The message box. While the agent works and the box is empty, Stop takes the place of Send. `below` stands under the
 * box, such as the choice of the agent.
 */
export function MessageBox({ label, placeholder, text, onText, onSend, sending, disabled, onStop, onCommands, below, tall }: { label: string; placeholder: string; text: string; onText: (text: string) => void; onSend: () => Promise<void>; sending: boolean; disabled: boolean; onStop?: (() => void) | undefined; /** Opens the "/" menu. */ onCommands: () => void; below?: ReactNode; /** Two lines high while it is empty, on the first screen. */ tall?: boolean }) {
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const empty = text.trim() === "";
  const off = disabled || sending || empty;
  const button = { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" } as const;
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colours.canvas }}>
      <Pressable
        accessible={false}
        onPress={() => box.current?.focus()}
        style={{ flexDirection: "row", alignItems: "flex-end", gap: 4, padding: 6, borderRadius: 26, borderCurve: "continuous", backgroundColor: colours.raised, boxShadow: `0 0 0 1px ${focused ? colours.lineStrong : colours.line}, 0 4px 20px ${colours.boxShade}` }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Commands"
          accessibilityState={{ disabled: disabled || !(empty || text === "/") }}
          disabled={disabled || !(empty || text === "/")}
          hitSlop={6}
          onPress={() => {
            // Pressed again, it closes the menu.
            if (text === "/") onText("");
            else onCommands();
            box.current?.focus();
          }}
          style={({ pressed }) => ({ ...button, backgroundColor: pressed || text === "/" ? colours.active : "transparent" })}
        >
          <Words size={18} tone="ink3" style={{ fontFamily: FONT.mono, opacity: disabled || !(empty || text === "/") ? 0.4 : 1 }}>
            /
          </Words>
        </Pressable>
        <TextInput
          ref={box}
          accessibilityLabel={label}
          placeholder={placeholder}
          placeholderTextColor={colours.ink3}
          multiline
          rows={1}
          value={text}
          onChangeText={onText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{ flex: 1, minHeight: tall ? 72 : 40, maxHeight: 180, color: colours.ink, fontFamily: FONT.text, fontSize: 17, lineHeight: 23, paddingTop: tall ? 12 : 8, paddingBottom: 8, paddingHorizontal: 0, textAlignVertical: "top", outlineWidth: 0 }}
        />
        {onStop && empty ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop the reply"
            hitSlop={6}
            onPress={() => {
              thump();
              onStop();
            }}
            style={({ pressed }) => ({ ...button, backgroundColor: colours.primary, opacity: pressed ? 0.8 : 1 })}
          >
            <View style={{ width: 13, height: 13, borderRadius: 3.5, backgroundColor: colours.primaryInk }} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: off, busy: sending }}
            disabled={off}
            hitSlop={6}
            onPress={() => {
              thump();
              void onSend();
            }}
            style={({ pressed }) => ({ ...button, backgroundColor: off ? colours.active : colours.primary, opacity: pressed ? 0.8 : 1 })}
          >
            <Icon name="up" size={20} tone={off ? "ink3" : "primaryInk"} heavy />
          </Pressable>
        )}
      </Pressable>
      {below}
    </View>
  );
}
