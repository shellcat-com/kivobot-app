import { Tabs } from "expo-router";
import { useMobile } from "../_layout";

export default function TabsLayout() {
  const { palette } = useMobile();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: palette.surface1 },
        headerTintColor: palette.ink,
        tabBarStyle: {
          backgroundColor: palette.surface1,
          borderTopColor: palette.border,
        },
        tabBarActiveTintColor: palette.ink,
        tabBarInactiveTintColor: palette.muted,
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Bots" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
    </Tabs>
  );
}
