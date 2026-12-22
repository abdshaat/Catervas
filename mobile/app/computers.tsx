import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { phone } from "../src/app";
import { usePhone } from "../src/phone";
import { Button, Card, Words } from "../src/ui";

/** The computers of this phone. One is on the screen at a time. */
export default function Computers() {
  const { computers, current } = usePhone(phone);
  const router = useRouter();
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <ScrollView contentContainerStyle={{ paddingVertical: 16 }}>
      {computers.map((computer) => (
        <Card key={computer.id}>
          <View>
            <Words bold>{computer.name}</Words>
            <Words size={13} tone="ink3">
              {computer.id === current ? "On the screen now" : "Not on the screen"}
            </Words>
          </View>
          {asking === computer.id ? (
            <View style={{ gap: 10 }}>
              <Words size={14}>Remove {computer.name} from this phone? To use it again, scan a new code.</Words>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  kind="danger"
                  onPress={() => {
                    setAsking(null);
                    void phone.forget(computer.id);
                  }}
                >
                  Remove
                </Button>
                <Button onPress={() => setAsking(null)}>Cancel</Button>
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: "row", gap: 8 }}>
              {computer.id !== current && (
                <Button
                  onPress={() => {
                    phone.show(computer.id);
                    router.dismissTo("/");
                  }}
                >
                  Show
                </Button>
              )}
              <Button kind="quiet" label={`Remove ${computer.name}`} onPress={() => setAsking(computer.id)}>
                Remove…
              </Button>
            </View>
          )}
        </Card>
      ))}
      <Button kind="primary" style={{ marginHorizontal: 16, marginTop: 4 }} onPress={() => router.push("/add")}>
        Add a computer
      </Button>
    </ScrollView>
  );
}
