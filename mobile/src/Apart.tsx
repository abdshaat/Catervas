import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NeedsComputer, Problem } from "./screen";
import { IconButton, Title, Words } from "./ui";

/** A screen with one thing to do, over the others. It closes with its own button, or with a swipe down on an iPhone. */
export function Apart({ title, words, step, foot, children }: { title: string; words?: string | undefined; /** Such as "Step 1 of 3". */ step?: string; /** Stays in sight at the bottom, above the keyboard. */ foot?: ReactNode; children: ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // On an iPhone the screen is a sheet, which begins below the top of the phone.
  const top = Platform.OS === "ios" ? 10 : insets.top + 6;
  return (
    <NeedsComputer>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 10 : 0} style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingTop: top, paddingLeft: 20, paddingRight: 10 }}>
          <Words size={14} medium tone="ink3" style={{ flex: 1 }}>
            {step ?? ""}
          </Words>
          <IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
        </View>
        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 520, alignSelf: "center", paddingHorizontal: 20, paddingBottom: insets.bottom + 28 }}>
          <Title size={26}>{title}</Title>
          {words && (
            <Words tone="ink2" style={{ marginTop: 8 }}>
              {words}
            </Words>
          )}
          <View style={{ height: 24 }} />
          <View style={{ marginHorizontal: -20 }}>
            <Problem />
          </View>
          {children}
        </ScrollView>
        {foot && <View style={{ width: "100%", maxWidth: 520, alignSelf: "center", paddingHorizontal: 20, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 16) }}>{foot}</View>}
      </KeyboardAvoidingView>
    </NeedsComputer>
  );
}
