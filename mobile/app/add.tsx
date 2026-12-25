import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { RemoteError, readPairing } from "@catervas/remote";
import { phone, thisPhone } from "../src/app";
import { Bar } from "../src/screen";
import { Steps } from "../src/Steps";
import { FONT, useColours } from "../src/theme";
import { Button, Note, Words } from "../src/ui";

/** Add a computer with the code on its screen. The code can also be pasted, for a phone with no working camera. */
export default function Add() {
  const colours = useColours();
  const router = useRouter();
  const [permission, ask] = useCameraPermissions();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; words: string } | null>(null);
  const insets = useSafeAreaInsets();
  // The camera reads the same code many times a second, and a code works once.
  const tried = useRef<string | null>(null);

  const pair = async (code: string) => {
    if (busy || tried.current === code) return;
    tried.current = code;
    if (!readPairing(code)) {
      setProblem({ title: "This is not a code from Catervas", words: "On the computer, open Settings, Accounts, Phones and browsers, and select Add a phone with a code." });
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await phone.pair(code, thisPhone());
      router.dismissTo("/");
    } catch (error) {
      setProblem({ title: "The computer was not added", words: error instanceof RemoteError ? error.message : "Show a new code on the computer, then try again." });
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Bar title="Add a computer" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 480, alignSelf: "center", paddingTop: 20, paddingBottom: insets.bottom + 24 }}>
        {problem && <Note bad title={problem.title} words={problem.words} />}
        <View style={{ paddingHorizontal: 16, gap: 14 }}>
          {busy ? (
            <View style={{ alignItems: "center", gap: 12, paddingVertical: 72 }}>
              <ActivityIndicator accessibilityLabel="Adding the computer" />
              <Words tone="ink3">Adding the computer</Words>
            </View>
          ) : writing ? (
            <>
              <TextInput
                accessibilityLabel="The code as text"
                placeholder="catervas-pair:1:…"
                placeholderTextColor={colours.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                value={text}
                onChangeText={setText}
                style={{ minHeight: 112, borderRadius: 12, borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontFamily: FONT.mono, fontSize: 16, padding: 14, textAlignVertical: "top" }}
              />
              <Button
                kind="primary"
                disabled={text.trim() === ""}
                onPress={() => {
                  tried.current = null;
                  void pair(text.trim());
                }}
              >
                Add this computer
              </Button>
            </>
          ) : permission?.granted ? (
            <View style={{ height: 300, borderRadius: 16, overflow: "hidden", backgroundColor: "#2A2D33" }}>
              <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => void pair(data)} />
              <View pointerEvents="none" style={{ position: "absolute", top: 55, alignSelf: "center" }}>
                <Svg width={190} height={190} viewBox="0 0 190 190" fill="none" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round">
                  <Path d="M2 44V24A22 22 0 0 1 24 2h20M146 2h20a22 22 0 0 1 22 22v20M188 146v20a22 22 0 0 1-22 22h-20M44 188H24a22 22 0 0 1-22-22v-20" />
                </Svg>
              </View>
            </View>
          ) : (
            <View style={{ gap: 14, padding: 20, borderRadius: 12, backgroundColor: colours.panel }}>
              <Words size={15} tone="ink2">
                The camera reads the code. Catervas takes no picture.
              </Words>
              <Button kind="primary" onPress={() => void (permission && !permission.canAskAgain ? Linking.openSettings() : ask())}>
                {permission && !permission.canAskAgain ? "Allow the camera in Settings" : "Use the camera"}
              </Button>
            </View>
          )}
          {!busy && !writing && (
            <View style={{ paddingHorizontal: 4, paddingTop: 8 }}>
              <Steps of={["On your computer, open **Settings, Accounts, Phones and browsers**.", "Select **Add a phone with a code**.", "Point the camera at the code."]} />
            </View>
          )}
          {!busy && (
            <Button
              kind="quiet"
              onPress={() => {
                setWriting(!writing);
                setProblem(null);
              }}
            >
              {writing ? "Use the camera instead" : "Paste the code as text"}
            </Button>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
