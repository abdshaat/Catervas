import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { phone } from "../src/app";
import { LinkBar } from "../src/LinkBar";
import { usePhone } from "../src/phone";
import { useSignIn } from "../src/signIn";
import { Button, Card, Words } from "../src/ui";

/** The account of this phone and its computers. One computer is on the screen at a time. */
export default function Computers() {
  const { account, computers, current } = usePhone(phone);
  const { signIn, busy, problem } = useSignIn();
  const router = useRouter();
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <View style={{ flex: 1 }}>
      <LinkBar />
      <ScrollView contentContainerStyle={{ paddingVertical: 16 }}>
        <Card>
          <View>
            <Words bold>{account ? account.name || account.email : "Not signed in"}</Words>
            <Words size={13} tone="ink3">
              {account ? `${account.name ? `${account.email}. ` : ""}Computers that sign in to this account show here by themselves.` : "Sign in to find each computer of your account by itself."}
            </Words>
          </View>
          {problem && (
            <Words size={14} tone="problem">
              {problem}
            </Words>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {account ? (
              <>
                <Button onPress={() => void phone.signOut()}>Sign out</Button>
                {/* Where the person downloads their data, removes a phone or a computer, and deletes the account. */}
                <Button kind="quiet" onPress={() => void Linking.openURL(account.accounts)}>
                  Manage or delete account
                </Button>
              </>
            ) : (
              <Button kind="primary" busy={busy} onPress={signIn}>
                Sign in
              </Button>
            )}
          </View>
        </Card>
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
                {/* A computer of the account leaves with the sign-out on either side. */}
                {computer.phone !== account?.phone && (
                  <Button kind="quiet" label={`Remove ${computer.name}`} onPress={() => setAsking(computer.id)}>
                    Remove…
                  </Button>
                )}
              </View>
            )}
          </Card>
        ))}
        <Button kind="quiet" style={{ marginHorizontal: 16, marginTop: 4 }} onPress={() => router.push("/add")}>
          Use a code from a computer
        </Button>
      </ScrollView>
    </View>
  );
}
