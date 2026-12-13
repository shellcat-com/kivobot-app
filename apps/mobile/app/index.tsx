import { Redirect } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useMobile } from "./_layout";

export default function IndexGate() {
  const { loaded, host, palette } = useMobile();

  if (!loaded) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <ActivityIndicator color={palette.ink} />
      </View>
    );
  }

  if (!host) {
    return <Redirect href="/pair" />;
  }

  return <Redirect href="/(tabs)" />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
