import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

/** A short tap that the hand feels, where something snaps into its place. A phone without it does nothing. */
export function tick(): void {
  if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => undefined);
}
export function thump(): void {
  if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}
