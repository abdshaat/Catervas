import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { phone } from "../../src/app";
import { Icon } from "../../src/drawings";
import { signInOffered } from "../../src/browser";
import { usePhone } from "../../src/phone";
import { Place } from "../../src/screen";
import { useSignIn } from "../../src/signIn";
import { Button, Heading, Row, Words } from "../../src/ui";

/** The computer that this phone shows, the others, and the account. */
export default function Computers() {
  const { account, computers, current, link } = usePhone(phone);
  const { signIn, busy, problem } = useSignIn();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const shown = computers.find((each) => each.id === current);
  return (
    <Place title="Computers" connection={false}>
      <View accessibilityRole="radiogroup" accessibilityLabel="The computer on this phone">
        {computers.map((computer, index) => (
          <Row
            key={computer.id}
            first={index === 0}
            title={computer.name}
            before={<Icon name="laptop" />}
            selected={computer.id === current}
            detail={computer.id !== current ? "Press to show its agents" : link === "online" ? "Connected, on the screen now" : link === "connecting" ? "Connecting" : "On the screen, not connected"}
            after={computer.id === current ? <Icon name="tick" /> : undefined}
            onPress={() => {
              if (computer.id === current) return;
              setAsking(false);
              phone.show(computer.id);
            }}
          />
        ))}
      </View>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 8 }}>
        <Button icon="code" onPress={() => router.push("/add")}>
          Add a computer with a code
        </Button>
        {/* A computer of the account leaves with the sign-out on either side. */}
        {shown && shown.phone !== account?.phone && !asking && (
          <Button kind="quiet" onPress={() => setAsking(true)}>
            {`Remove ${shown.name}…`}
          </Button>
        )}
        {shown && asking && (
          <View style={{ gap: 10, paddingTop: 10 }}>
            <Words size={15} style={{ paddingHorizontal: 4 }}>{`Remove ${shown.name} from this phone? To use it again, scan a new code.`}</Words>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                kind="danger"
                style={{ flex: 1 }}
                onPress={() => {
                  setAsking(false);
                  void phone.forget(shown.id);
                }}
              >
                Remove
              </Button>
              <Button style={{ flex: 1 }} onPress={() => setAsking(false)}>
                Cancel
              </Button>
            </View>
          </View>
        )}
      </View>
      {(account || signInOffered) && <Heading>Account</Heading>}
      {account ? (
        <>
          <View style={{ paddingHorizontal: 20, paddingBottom: 6 }}>
            <Words medium>{account.name || account.email}</Words>
            <Words size={14} tone="ink3">
              {`${account.name ? `${account.email}. ` : ""}A computer that signs in to this account shows here by itself.`}
            </Words>
          </View>
          {/* Where the person downloads their data, removes a phone or a computer, and deletes the account. */}
          <Row title="Manage or delete account" after={<Icon name="out" size={18} />} onPress={() => void Linking.openURL(account.accounts)} />
          <Row title="Sign out" onPress={() => void phone.signOut()} />
        </>
      ) : (
        signInOffered && (
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <Words size={15} tone="ink2" style={{ paddingHorizontal: 4 }}>
              Sign in to find each computer of your account by itself.
            </Words>
            {problem && (
              <Words size={15} tone="problem" style={{ paddingHorizontal: 4 }}>
                {problem}
              </Words>
            )}
            <Button kind="primary" busy={busy} onPress={signIn}>
              Sign in
            </Button>
          </View>
        )
      )}
    </Place>
  );
}
