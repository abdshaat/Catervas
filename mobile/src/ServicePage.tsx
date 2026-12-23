import { useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { isSecurePage, readBack, type SignBack } from "./signBack";
import { useColours } from "./theme";
import { Button, IconButton, Words } from "./ui";

export interface ServicePageProps {
  title: string;
  page: string;
  onBack: (back: SignBack | "refused") => void;
  /** For the test in a browser only: the sign-in ended without the app. */
  onSeen: () => void;
  group: string;
  name: string;
  onCancel: () => void;
  onBrowser: () => void;
}

/** A service's sign-in page inside the app. Nothing of it stays on the phone, and its way back never opens. */
export function ServicePage({ title, page, onBack, onCancel, onBrowser }: ServicePageProps) {
  const colours = useColours();
  const insets = useSafeAreaInsets();
  const [host, setHost] = useState(() => new URL(page).hostname);
  const [loading, setLoading] = useState(true);
  return (
    <View style={{ flex: 1, backgroundColor: colours.canvas }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingTop: Platform.OS === "ios" ? 8 : insets.top, paddingBottom: 6, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colours.line }}>
        <IconButton icon="close" label="Cancel the sign-in" onPress={onCancel} />
        <View style={{ flex: 1 }}>
          <Words bold size={16} lines={1}>
            {title}
          </Words>
          {/* The person sees whose page this is before they type anything. */}
          <Words size={13} tone="ink3" lines={1}>
            {host}
          </Words>
        </View>
        {loading && <ActivityIndicator style={{ marginRight: 8 }} />}
      </View>
      <WebView
        source={{ uri: page }}
        incognito
        originWhitelist={["https://*", "http://127.0.0.1*", "http://localhost*", "about:*"]}
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          // A frame inside the page, such as a check that the person is no robot, is the service's own matter.
          if (isTopFrame === false) return readBack(url) === null;
          const back = readBack(url);
          if (back) onBack(back);
          return back === null && (isSecurePage(url) || url.startsWith("about:"));
        }}
        onNavigationStateChange={({ url }) => {
          const back = readBack(url);
          if (back) onBack(back);
          else if (isSecurePage(url)) setHost(new URL(url).hostname);
        }}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        style={{ flex: 1, backgroundColor: colours.canvas }}
      />
      <View style={{ borderTopWidth: 1, borderTopColor: colours.line, paddingBottom: Math.max(insets.bottom, 8) }}>
        <Button kind="quiet" onPress={onBrowser}>
          The page does not work here
        </Button>
      </View>
    </View>
  );
}
