import { useApprovals, useBots, useConnectionStatus } from "@kivobot/client/hooks";
import type { Bot } from "@kivobot/contracts";
import { router } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { RADII, SPACING } from "../../src";
import { useMobile } from "../_layout";

export default function BotsScreen() {
  const { palette } = useMobile();
  const { bots } = useBots();
  const { pendingApprovals, pendingQuestions } = useApprovals();
  const status = useConnectionStatus();

  const needsYouIds = new Set<string>([
    ...pendingApprovals.map((a) => a.botId),
    ...pendingQuestions.map((q) => q.botId),
  ]);
  const ordered = [
    ...bots.filter((b) => needsYouIds.has(b.id)),
    ...bots.filter((b) => !needsYouIds.has(b.id)),
  ];

  const statusText =
    status === "open"
      ? "Connected"
      : status === "connecting"
        ? "Connecting..."
        : status === "signed_out"
          ? "Device unpaired. Pair again in Settings."
          : "Offline. Reconnecting...";

  const renderBot = ({ item }: { item: Bot }) => {
    const waiting = needsYouIds.has(item.id);
    return (
      <Pressable
        style={[
          styles.row,
          {
            backgroundColor: palette.surface1,
            borderColor: waiting ? palette.warning : palette.border,
          },
        ]}
        onPress={() => router.push({ pathname: "/chat/[botId]", params: { botId: item.id } })}
      >
        <View style={styles.rowHeader}>
          <Text style={[styles.botName, { color: palette.ink }]} numberOfLines={1}>
            {item.name}
          </Text>
          {waiting ? (
            <View style={[styles.badge, { backgroundColor: palette.warning }]}>
              <Text style={[styles.badgeText, { color: "#121214" }]}>Needs you</Text>
            </View>
          ) : item.unreadCount > 0 ? (
            <View style={[styles.badge, { backgroundColor: palette.accent }]}>
              <Text style={[styles.badgeText, { color: palette.accentInk }]}>
                {item.unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.preview, { color: palette.muted }]} numberOfLines={2}>
          {item.lastMessagePreview || item.role || "Ready"}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {status !== "open" ? (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: status === "signed_out" ? palette.danger : palette.surface2,
              borderBottomColor: palette.border,
            },
          ]}
        >
          <Text
            style={[
              styles.bannerText,
              { color: status === "signed_out" ? "#FFFFFF" : palette.ink },
            ]}
          >
            {statusText}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={ordered}
        keyExtractor={(bot) => bot.id}
        renderItem={renderBot}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>No bots yet</Text>
            <Text style={[styles.emptyBody, { color: palette.muted }]}>
              {status === "open"
                ? "Create a bot on your computer and it will appear here."
                : statusText}
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  banner: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
  },
  bannerText: { fontSize: 13, fontWeight: "500" },
  list: { padding: SPACING.md, gap: SPACING.sm },
  row: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  botName: { fontSize: 16, fontWeight: "600", flex: 1 },
  preview: { fontSize: 14, lineHeight: 19 },
  badge: {
    borderRadius: RADII.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { fontSize: 12, fontWeight: "600" },
  empty: { padding: SPACING.xl, alignItems: "center", gap: SPACING.xs },
  emptyTitle: { fontSize: 17, fontWeight: "600" },
  emptyBody: { fontSize: 14, textAlign: "center" },
});
