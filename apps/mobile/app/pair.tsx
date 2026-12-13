import { CameraView, useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { pairWithDaemon, parsePairingQr, RADII, SPACING } from "../src";
import { useMobile } from "./_layout";

export default function PairScreen() {
  const { palette, saveHost } = useMobile();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("47150");
  const [code, setCode] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [tailscaleHost, setTailscaleHost] = useState("");
  const [deviceName, setDeviceName] = useState("KivoBot Mobile");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleScan = (data: string) => {
    const parsed = parsePairingQr(data);
    if (!parsed) {
      setError("That QR code is not a KivoBot pairing code.");
      setScanning(false);
      return;
    }
    setHost(parsed.host);
    setPort(String(parsed.port));
    setCode(parsed.code);
    setFingerprint(parsed.fingerprint ?? "");
    setError(null);
    setScanning(false);
  };

  const handlePair = async () => {
    setError(null);
    const portNum = Number(port.trim());
    if (!host.trim() || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError("Enter the host address and port shown in KivoBot Settings -> Phone.");
      return;
    }
    if (!code.trim()) {
      setError("Enter the 8-digit pairing code.");
      return;
    }
    setBusy(true);
    try {
      const paired = await pairWithDaemon({
        host: host.trim(),
        port: portNum,
        code: code.trim(),
        deviceName: deviceName.trim() || "KivoBot Mobile",
        expectedFingerprint: fingerprint.trim() || null,
      });
      await saveHost({
        host: host.trim(),
        tailscaleHost: tailscaleHost.trim() || null,
        activeEndpoint: "lan",
        port: portNum,
        fingerprint: paired.fingerprint,
        deviceId: paired.id,
        deviceName: paired.name,
        access: paired.access,
        token: paired.token,
      });
      router.replace("/(tabs)");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not pair with KivoBot.");
    } finally {
      setBusy(false);
    }
  };

  const startScanner = async () => {
    setError(null);
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setError("Camera permission is needed to scan the QR code.");
        return;
      }
    }
    setScanning(true);
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: palette.ink }]}>Pair with your computer</Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>
          Open KivoBot on your computer, go to Settings {"->"} Phone, and turn Phone access on.
        </Text>

        {scanning ? (
          <View style={[styles.cameraBox, { borderColor: palette.border }]}>
            <CameraView
              style={styles.camera}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={(event) => handleScan(event.data)}
            />
            <Pressable
              style={[styles.secondaryBtn, { backgroundColor: palette.surface2 }]}
              onPress={() => setScanning(false)}
            >
              <Text style={[styles.btnText, { color: palette.ink }]}>Close scanner</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            style={[
              styles.secondaryBtn,
              { backgroundColor: palette.surface2, borderColor: palette.border },
            ]}
            onPress={() => void startScanner()}
          >
            <Text style={[styles.btnText, { color: palette.ink }]}>Scan QR code</Text>
          </Pressable>
        )}

        <Field
          label="Computer address (LAN or Tailscale)"
          value={host}
          onChangeText={setHost}
          placeholder="192.168.1.20"
          autoCapitalize="none"
          palette={palette}
        />
        <Field
          label="Port"
          value={port}
          onChangeText={setPort}
          placeholder="47150"
          keyboardType="number-pad"
          palette={palette}
        />
        <Field
          label="8-digit pairing code"
          value={code}
          onChangeText={setCode}
          placeholder="1234 5678"
          keyboardType="number-pad"
          palette={palette}
        />
        <Field
          label="Certificate fingerprint (recommended)"
          value={fingerprint}
          onChangeText={setFingerprint}
          placeholder="AA:BB:CC:..."
          autoCapitalize="characters"
          palette={palette}
        />
        <Field
          label="Tailscale address (optional, for away from home)"
          value={tailscaleHost}
          onChangeText={setTailscaleHost}
          placeholder="100.64.x.y or host.ts.net"
          autoCapitalize="none"
          palette={palette}
        />
        <Field
          label="Device name"
          value={deviceName}
          onChangeText={setDeviceName}
          placeholder="My Phone"
          palette={palette}
        />

        {error ? <Text style={[styles.error, { color: palette.danger }]}>{error}</Text> : null}

        <Pressable
          style={[styles.primaryBtn, { backgroundColor: palette.accent, opacity: busy ? 0.6 : 1 }]}
          disabled={busy}
          onPress={() => void handlePair()}
        >
          <Text style={[styles.primaryText, { color: palette.accentInk }]}>
            {busy ? "Pairing..." : "Pair computer"}
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  keyboardType?: "default" | "number-pad";
  palette: ReturnType<typeof useMobile>["palette"];
}) {
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: props.palette.muted }]}>{props.label}</Text>
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={props.palette.muted}
        autoCapitalize={props.autoCapitalize}
        keyboardType={props.keyboardType}
        autoCorrect={false}
        style={[
          styles.input,
          {
            backgroundColor: props.palette.surface1,
            borderColor: props.palette.border,
            color: props.palette.ink,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: SPACING.lg, gap: SPACING.md },
  title: { fontSize: 22, fontWeight: "600" },
  subtitle: { fontSize: 14, lineHeight: 20 },
  cameraBox: { overflow: "hidden", borderRadius: RADII.md, borderWidth: 1, gap: SPACING.sm },
  camera: { width: "100%", height: 240 },
  field: { gap: SPACING.xs },
  label: { fontSize: 13, fontWeight: "500" },
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    fontSize: 15,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryBtn: {
    borderRadius: RADII.sm,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: SPACING.sm,
  },
  btnText: { fontSize: 15, fontWeight: "500" },
  primaryText: { fontSize: 15, fontWeight: "600" },
  error: { fontSize: 14 },
});
