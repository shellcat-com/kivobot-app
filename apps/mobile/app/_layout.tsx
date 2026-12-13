import type { KivoSocket } from "@kivobot/client/client";
import { Stack } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { StatusBar } from "expo-status-bar";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useColorScheme } from "react-native";
import {
  connectMobileDaemon,
  HostStore,
  type MobilePalette,
  type MobileThemeMode,
  PALETTES,
  type SavedHost,
  unpairFromDaemon,
} from "../src";

interface MobileContextValue {
  loaded: boolean;
  host: SavedHost | null;
  mode: MobileThemeMode;
  palette: MobilePalette;
  setMode: (mode: MobileThemeMode) => void;
  saveHost: (next: SavedHost) => Promise<void>;
  unpair: () => Promise<void>;
}

const MobileContext = createContext<MobileContextValue | null>(null);

export function useMobile(): MobileContextValue {
  const ctx = useContext(MobileContext);
  if (!ctx) throw new Error("useMobile must be used inside MobileProvider.");
  return ctx;
}

const secureHostStore = new HostStore({
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
});

function MobileProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<MobileThemeMode>(systemScheme === "light" ? "light" : "dark");
  const [loaded, setLoaded] = useState(false);
  const [host, setHost] = useState<SavedHost | null>(null);
  const socketRef = useRef<KivoSocket | null>(null);

  useEffect(() => {
    let active = true;
    void secureHostStore.load().then((saved) => {
      if (!active) return;
      setHost(saved);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    socketRef.current?.close();
    socketRef.current = null;
    if (!host) return;
    socketRef.current = connectMobileDaemon({ host });
    return () => {
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [host]);

  const saveHost = useCallback(async (next: SavedHost) => {
    await secureHostStore.save(next);
    setHost(next);
  }, []);

  const unpair = useCallback(async () => {
    const current = host;
    socketRef.current?.close();
    socketRef.current = null;
    await secureHostStore.clear();
    setHost(null);
    if (current) {
      await unpairFromDaemon({
        host: current.host,
        port: current.port,
        token: current.token,
      });
    }
  }, [host]);

  const value = useMemo<MobileContextValue>(
    () => ({
      loaded,
      host,
      mode,
      palette: PALETTES[mode],
      setMode,
      saveHost,
      unpair,
    }),
    [loaded, host, mode, saveHost, unpair],
  );

  return (
    <MobileContext.Provider value={value}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      {children}
    </MobileContext.Provider>
  );
}

export default function RootLayout() {
  return (
    <MobileProvider>
      <RootStack />
    </MobileProvider>
  );
}

function RootStack() {
  const { palette } = useMobile();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: palette.surface1 },
        headerTintColor: palette.ink,
        contentStyle: { backgroundColor: palette.bg },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="pair" options={{ title: "Pair computer" }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="chat/[botId]" options={{ title: "Chat" }} />
    </Stack>
  );
}
