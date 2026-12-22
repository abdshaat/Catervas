import { useRouter } from "expo-router";
import { useRef, type ComponentRef, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { channelKeyOf, keyCode } from "@catervas/remote";
import { phone } from "./app";
import { Cato, Icon } from "./drawings";
import { usePhone } from "./phone";
import { FONT, useColours } from "./theme";
import { Button, Calm, Dot, Note, Title, Words } from "./ui";
import { linkWords } from "./words";

/** What the app itself could not do, until the person closes it. */
export function Problem() {
  const { problem } = usePhone(phone);
  if (!problem) return null;
  return (
    <Note bad words={problem}>
      <Button kind="quiet" onPress={() => phone.closeProblem()}>
        Close
      </Button>
    </Note>
  );
}

/** A place of the app: its large title, whether the computer is connected, and what the place holds. */
export function Place({ title, connection = true, children }: { title: string; connection?: boolean; children: ReactNode }) {
  const { link, computers, current } = usePhone(phone);
  const insets = useSafeAreaInsets();
  const name = computers.find((each) => each.id === current)?.name ?? "";
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 28 }}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 18 }}>
        <Title>{title}</Title>
        {connection && (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
            <Dot tone={link === "online" ? "ready" : link === "connecting" ? "working" : "quiet"} />
            <Words size={14} tone="ink3" style={{ flex: 1 }}>
              {link === "online" ? `Connected to ${name}` : link === "connecting" ? `Connecting to ${name}` : "Not connected"}
            </Words>
          </View>
        )}
      </View>
      <Problem />
      {children}
    </ScrollView>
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

/** The bar at the top of a screen that was opened from another one. */
export function Bar({ title, below, action, bare }: { title?: string; below?: ReactNode; action?: ReactNode; bare?: boolean }) {
  const colours = useColours();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, borderBottomWidth: bare ? 0 : 1, borderBottomColor: colours.line, backgroundColor: colours.canvas }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 56, paddingLeft: 4, paddingRight: 8, paddingTop: 2, paddingBottom: 6 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}>
          <Icon name="back" tone="ink" />
        </Pressable>
        <View style={{ flex: 1 }}>
          {title && (
            <Words bold lines={2} style={{ lineHeight: 21 }}>
              {title}
            </Words>
          )}
          {below}
        </View>
        {action}
      </View>
    </View>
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

/** The message box. While the agent works and the box is empty, Stop takes the place of Send. */
export function MessageBox({ label, placeholder, text, onText, onSend, sending, disabled, onStop }: { label: string; placeholder: string; text: string; onText: (text: string) => void; onSend: () => Promise<void>; sending: boolean; disabled: boolean; onStop?: (() => void) | undefined }) {
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  const empty = text.trim() === "";
  const off = disabled || sending || empty;
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colours.canvas }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6, padding: 4, paddingLeft: 16, borderRadius: 26, borderWidth: 1, borderColor: colours.lineStrong, backgroundColor: colours.raised }}>
        <TextInput
          ref={box}
          accessibilityLabel={label}
          placeholder={placeholder}
          placeholderTextColor={colours.ink3}
          multiline
          rows={1}
          value={text}
          onChangeText={onText}
          style={{ flex: 1, minHeight: 42, maxHeight: 160, color: colours.ink, fontFamily: FONT.text, fontSize: 16, lineHeight: 22, paddingTop: 10, paddingBottom: 10, paddingHorizontal: 0 }}
        />
        {onStop && empty ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Stop the reply" onPress={onStop} style={({ pressed }) => ({ height: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 15, borderRadius: 22, borderWidth: 1, borderColor: colours.lineStrong, backgroundColor: pressed ? colours.press : "transparent" })}>
            <View style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: colours.ink }} />
            <Words size={15} medium>
              Stop
            </Words>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: off, busy: sending }}
            disabled={off}
            onPress={() => void onSend().then(() => box.current?.focus())}
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: off ? colours.active : colours.primary, opacity: pressed ? 0.85 : 1 })}
          >
            <Icon name="up" tone={off ? "ink3" : "primaryInk"} heavy />
          </Pressable>
        )}
      </View>
    </View>
  );
}
