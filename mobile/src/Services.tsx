import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, TextInput, View } from "react-native";
import { phone } from "./app";
import { Icon, ServiceMark } from "./drawings";
import { usePart } from "./phone";
import { servicesFor } from "./places";
import { FONT, useColours } from "./theme";
import { Button, Heading, Row, StateMark, Words } from "./ui";

/** The services that the agents of a workspace can use, and the way to sign in to each. */
export function Services({ group }: { group: string }) {
  const colours = useColours();
  const router = useRouter();
  const services = usePart(phone, (state) => state.services[group]);
  const [words, setWords] = useState("");
  useEffect(() => {
    void phone.readServices(group);
  }, [group]);
  const parts = useMemo(() => servicesFor(services ?? [], words), [services, words]);
  if (!services) return <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} />;
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, marginHorizontal: 16, marginBottom: 20, paddingHorizontal: 14, borderRadius: 14, borderCurve: "continuous", backgroundColor: colours.sunken }}>
        <Icon name="search" size={19} />
        <TextInput accessibilityLabel="Search the connectors" placeholder={`Search ${services.length} connectors`} placeholderTextColor={colours.ink3} autoCapitalize="none" autoCorrect={false} value={words} onChangeText={setWords} style={{ flex: 1, minHeight: 44, color: colours.ink, fontFamily: FONT.text, fontSize: 16, outlineWidth: 0 }} />
      </View>
      {parts.map((part, at) => (
        <View key={part.title}>
          <Heading first={at === 0}>{part.title}</Heading>
          {part.services.map((service, index) => (
            <Row
              key={service.name}
              first={index === 0}
              title={service.title}
              lines={1}
              before={<ServiceMark name={service.name} title={service.title} />}
              detail={service.state === "connected" ? <StateMark words="Connected" tone="ready" /> : service.state === "sign-in" ? <StateMark words="Needs a sign-in" tone="waiting" /> : service.description}
              after={service.state === "connected" ? undefined : <Icon name={service.state === "offered" ? "plus" : "next"} size={20} />}
              onPress={() => router.push({ pathname: "/service/[name]", params: { name: service.name, title: service.title, group } })}
            />
          ))}
        </View>
      ))}
      {parts.length === 0 && (
        <Words tone="ink3" style={{ paddingHorizontal: 20 }}>
          No connector has this name. Add your own connector in Catervas on the computer.
        </Words>
      )}
      {words !== "" && (
        <Button kind="quiet" onPress={() => setWords("")}>
          Show all
        </Button>
      )}
    </View>
  );
}
