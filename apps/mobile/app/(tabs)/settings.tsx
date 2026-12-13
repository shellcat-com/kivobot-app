import { useConnectionStatus } from "@kivobot/client/hooks";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { activeHostOf, isAllowedCompanionHost, RADII, SPACING } from "../../src";
import { useMobile } from "../_layout";

export default function SettingsScreen() {
  const { host, mode, palette, setMode, saveHost, unpair } = useMobile();
  const status = useConnectionStatus();
  const [tailscaleInput, setTailscaleInput] = useState(host?.tailscaleHost ?? "");
  const [message, setMessage] = useState<string | null>(null);

  if (!host) {
    return (
      <View style={[styles.container, { backgroundColor: palette.bg, padding: SPACING.lg }]}>
        <Text style={[styles.title, { color: palette.ink }]}>Not paired</Text>
        <Pressable
          style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
          onPress={() => router.replace("/pair")}
        >
          <Text style={[styles.primaryText, { color: palette.accentInk }]}>Pair computer</Text>
        </Pressable>
      </View>
    );
  }

  const switchEndpoint = async (endpoint: "lan" | "tailscale") => {
    setMessage(null);
    if (endpoint === "tailscale") {
      const cleaned = tailscaleInput.trim();
      if (!cleaned || !isAllowedCompanionHost(cleaned)) {
        setMessage("Enter a valid Tailscale IP (100.64.x.y) or .ts.net host first.");
        return;
      }
      await saveHost({ ...host, tailscaleHost: cleaned, activeEndpoint: "tailscale" });
      setMessage("Switched to Tailscale endpoint.");
      return;
    }
    await saveHost({
      ...host,
      tailscaleHost: tailscaleInput.trim() || null,
      activeEndpoint: "lan",
    });
    setMessage("Switched to local Wi-Fi endpoint.");
  };

  const confirmUnpair = () => {
    Alert.alert(
      "Unpair this device?",
      "KivoBot will revoke this phone's token and stop connecting to your computer.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unpair device",
          style: "destructive",
          onPress: () => {
            void unpair().then(() => router.replace("/pair"));
          },
        },
      ],
    );
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[styles.card, { backgroundColor: palette.surface1, borderColor: palette.border }]}
      >
        <Text style={[styles.sectionTitle, { color: palette.ink }]}>Paired computer</Text>
        <InfoRow label="Status" value={status} palette={palette} />
        <InfoRow
          label="Active address"
          value={`${activeHostOf(host)}:${host.port}`}
          palette={palette}
        />
        <InfoRow label="Device name" value={host.deviceName} palette={palette} />
        <InfoRow
          label="Access level"
          value={host.access === "cards" ? "Cards only" : "Full access"}
          palette={palette}
        />
        {host.fingerprint ? (
          <View style={styles.fpBox}>
            <Text style={[styles.label, { color: palette.muted }]}>
              TLS certificate fingerprint
            </Text>
            <Text style={[styles.mono, { color: palette.ink }]} selectable>
              {host.fingerprint}
            </Text>
          </View>
        ) : null}
      </View>

      <View
        style={[styles.card, { backgroundColor: palette.surface1, borderColor: palette.border }]}
      >
        <Text style={[styles.sectionTitle, { color: palette.ink }]}>
          Away from home (Tailscale)
        </Text>
        <Text style={[styles.help, { color: palette.muted }]}>
          Save your computer's Tailscale IP or MagicDNS name to switch between local Wi-Fi and VPN.
        </Text>
        <TextInput
          value={tailscaleInput}
          onChangeText={setTailscaleInput}
          placeholder="100.64.x.y or linux.tailnet.ts.net"
          placeholderTextColor={palette.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[
            styles.input,
            { backgroundColor: palette.surface2, borderColor: palette.border, color: palette.ink },
          ]}
        />
        <View style={styles.rowBtns}>
          <Pressable
            style={[
              styles.segBtn,
              {
                backgroundColor: host.activeEndpoint === "lan" ? palette.accent : palette.surface2,
              },
            ]}
            onPress={() => void switchEndpoint("lan")}
          >
            <Text
              style={{
                color: host.activeEndpoint === "lan" ? palette.accentInk : palette.ink,
                fontWeight: "600",
              }}
            >
              Local Wi-Fi
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.segBtn,
              {
                backgroundColor:
                  host.activeEndpoint === "tailscale" ? palette.accent : palette.surface2,
              },
            ]}
            onPress={() => void switchEndpoint("tailscale")}
          >
            <Text
              style={{
                color: host.activeEndpoint === "tailscale" ? palette.accentInk : palette.ink,
                fontWeight: "600",
              }}
            >
              Tailscale
            </Text>
          </Pressable>
        </View>
        {message ? <Text style={[styles.help, { color: palette.muted }]}>{message}</Text> : null}
      </View>

      <View
        style={[styles.card, { backgroundColor: palette.surface1, borderColor: palette.border }]}
      >
        <Text style={[styles.sectionTitle, { color: palette.ink }]}>Appearance</Text>
        <View style={styles.rowBtns}>
          {(["dark", "light"] as const).map((next) => (
            <Pressable
              key={next}
              style={[
                styles.segBtn,
                { backgroundColor: mode === next ? palette.accent : palette.surface2 },
              ]}
              onPress={() => setMode(next)}
            >
              <Text
                style={{
                  color: mode === next ? palette.accentInk : palette.ink,
                  fontWeight: "600",
                }}
              >
                {next === "dark" ? "Dark" : "Light"}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Pressable
        style={[styles.dangerBtn, { borderColor: palette.danger }]}
        onPress={confirmUnpair}
      >
        <Text style={[styles.dangerText, { color: palette.danger }]}>Unpair device</Text>
      </Pressable>
    </ScrollView>
  );
}

function InfoRow(props: {
  label: string;
  value: string;
  palette: ReturnType<typeof useMobile>["palette"];
}) {
  return (
    <View style={styles.infoRow}>
      <Text style={[styles.label, { color: props.palette.muted }]}>{props.label}</Text>
      <Text style={[styles.value, { color: props.palette.ink }]}>{props.value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: SPACING.md, gap: SPACING.md },
  card: { borderWidth: 1, borderRadius: RADII.md, padding: SPACING.md, gap: SPACING.sm },
  title: { fontSize: 20, fontWeight: "600", marginBottom: SPACING.md },
  sectionTitle: { fontSize: 16, fontWeight: "600" },
  help: { fontSize: 13, lineHeight: 18 },
  infoRow: { flexDirection: "row", justifyContent: "space-between", gap: SPACING.md },
  label: { fontSize: 13 },
  value: { fontSize: 13, fontWeight: "500" },
  fpBox: { gap: SPACING.xs, marginTop: SPACING.xs },
  mono: { fontSize: 11, fontFamily: "monospace" },
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  rowBtns: { flexDirection: "row", gap: SPACING.sm },
  segBtn: { flex: 1, borderRadius: RADII.sm, paddingVertical: 10, alignItems: "center" },
  primaryBtn: { borderRadius: RADII.sm, paddingVertical: 12, alignItems: "center" },
  primaryText: { fontSize: 15, fontWeight: "600" },
  dangerBtn: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingVertical: 12,
    alignItems: "center",
  },
  dangerText: { fontSize: 15, fontWeight: "600" },
});
