import { useEffect } from "react";
import { View } from "react-native";
import { phone } from "./app";
import { usePart } from "./phone";
import type { ServicePageProps } from "./ServicePage";
import { Button, Words } from "./ui";

/** For the test in a browser only, which runs on the computer itself: there the way back opens. */
export function ServicePage({ title, page, onSeen, onCancel, group, name }: ServicePageProps) {
  const connected = usePart(phone, (state) => state.services[group]?.find((each) => each.name === name)?.state === "connected");
  useEffect(() => {
    window.open(page, "_blank");
    const look = setInterval(() => void phone.readServices(group), 500);
    return () => clearInterval(look);
  }, [page, group]);
  useEffect(() => {
    if (connected) onSeen();
  }, [connected]);
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Words>{`Sign in to ${title} in the other window.`}</Words>
      <Button onPress={onCancel}>Cancel the sign-in</Button>
    </View>
  );
}
