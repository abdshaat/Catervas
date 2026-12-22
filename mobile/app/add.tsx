import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, TextInput, View } from "react-native";
import { RemoteError, readPairing } from "@catervas/remote";
import { phone, thisPhone } from "../src/app";
import { useColours } from "../src/theme";
import { Button, Words } from "../src/ui";

/** Add a computer with the code on its screen. The code can also be pasted, for a phone with no working camera. */
export default function Add() {
  const colours = useColours();
  const router = useRouter();
  const [permission, ask] = useCameraPermissions();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The camera reads the same code many times a second, and a code works once.
  const tried = useRef<string | null>(null);

  const pair = async (code: string) => {
    if (busy || tried.current === code) return;
    tried.current = code;
    if (!readPairing(code)) {
      setProblem("This is not a code from Catervas. On the computer, open Settings, Accounts, Phones, and select Add a phone with a code.");
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await phone.pair(code, thisPhone());
      router.dismissTo("/");
    } catch (error) {
      setProblem(error instanceof RemoteError ? error.message : "That did not work. Show a new code on the computer, then try again.");
      setBusy(false);
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 16 }}>
      <View style={{ gap: 6 }}>
        <Words tone="ink2">1. On your computer, open Settings, Accounts, Phones.</Words>
        <Words tone="ink2">2. Select Add a phone with a code.</Words>
        <Words tone="ink2">3. Point the camera at the code.</Words>
      </View>
      {busy ? (
        <View style={{ alignItems: "center", gap: 12, paddingVertical: 48 }}>
          <ActivityIndicator accessibilityLabel="Adding the computer" />
          <Words tone="ink3">Adding the computer</Words>
        </View>
      ) : writing ? (
        <View style={{ gap: 12 }}>
          <TextInput
            accessibilityLabel="The code as text"
            placeholder="catervas-pair:1:…"
            placeholderTextColor={colours.ink3}
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            value={text}
            onChangeText={setText}
            style={{ minHeight: 120, borderRadius: 12, borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontSize: 16, padding: 14, textAlignVertical: "top" }}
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
        </View>
      ) : permission?.granted ? (
        <View style={{ aspectRatio: 1, borderRadius: 16, overflow: "hidden", backgroundColor: "#000" }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => void pair(data)} />
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <Words>The camera reads the code. Catervas takes no picture.</Words>
          <Button kind="primary" onPress={() => void (permission && !permission.canAskAgain ? Linking.openSettings() : ask())}>
            {permission && !permission.canAskAgain ? "Allow the camera in Settings" : "Use the camera"}
          </Button>
        </View>
      )}
      {problem && (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ backgroundColor: colours.problemSoft, borderRadius: 12, padding: 14 }}>
          <Words>{problem}</Words>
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
    </ScrollView>
  );
}
