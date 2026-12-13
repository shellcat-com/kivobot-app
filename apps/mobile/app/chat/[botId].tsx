import { useApprovals, useBot, useChat, useRun } from "@kivobot/client/hooks";
import type { ApprovalCard, Item, QuestionCard } from "@kivobot/contracts";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { RADII, SPACING } from "../../src";
import { useMobile } from "../_layout";

export default function ChatScreen() {
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { palette, host } = useMobile();
  const bot = useBot(botId ?? null);
  const chat = useChat(botId ?? null);
  const activeRun = useRun(bot?.activeRunId ?? null);
  const { pendingApprovals, pendingQuestions, respond, answer } = useApprovals(botId);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cardsOnly = host?.access === "cards";
  const isRunning =
    activeRun.run?.status === "starting" ||
    activeRun.run?.status === "running" ||
    activeRun.run?.status === "queued";

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending || cardsOnly) return;
    setSending(true);
    setError(null);
    try {
      await chat.send(text);
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setSending(false);
    }
  };

  const renderItem = ({ item }: { item: Item }) => {
    if (item.kind === "user_message") {
      return (
        <View style={[styles.userBubble, { backgroundColor: palette.surface3 }]}>
          <Text style={[styles.msgText, { color: palette.ink }]}>{item.text}</Text>
        </View>
      );
    }
    if (item.kind === "bot_message") {
      return (
        <View
          style={[
            styles.botBubble,
            { backgroundColor: palette.surface1, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.msgText, { color: palette.ink }]}>
            {item.text || (item.streaming ? "..." : "")}
          </Text>
        </View>
      );
    }
    if (item.kind === "tool_call") {
      return (
        <View style={[styles.metaRow, { backgroundColor: palette.surface2 }]}>
          <Text style={[styles.metaText, { color: palette.muted }]}>
            {item.title} ({item.status})
          </Text>
        </View>
      );
    }
    if (item.kind === "note") {
      return (
        <View style={[styles.metaRow, { backgroundColor: palette.surface2 }]}>
          <Text style={[styles.metaText, { color: palette.muted }]}>{item.text}</Text>
        </View>
      );
    }
    return null;
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      <Stack.Screen options={{ title: bot?.name ?? "Chat" }} />

      <FlatList
        data={chat.items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          chat.hasMore ? (
            <Pressable
              style={[styles.loadMore, { backgroundColor: palette.surface2 }]}
              onPress={() => void chat.loadOlder()}
            >
              <Text style={[styles.metaText, { color: palette.ink }]}>Load earlier messages</Text>
            </Pressable>
          ) : null
        }
      />

      {pendingApprovals.map((card) => (
        <ApprovalBox
          key={card.id}
          card={card}
          palette={palette}
          onDecide={(decision, scope) =>
            void respond(card.id, decision, scope ? { scope } : {}).catch((err: unknown) =>
              setError(err instanceof Error ? err.message : "Could not answer approval."),
            )
          }
        />
      ))}

      {pendingQuestions.map((card) => (
        <QuestionBox
          key={card.id}
          card={card}
          palette={palette}
          onSubmit={(answers) =>
            void answer(card.id, answers).catch((err: unknown) =>
              setError(err instanceof Error ? err.message : "Could not send answer."),
            )
          }
        />
      ))}

      {error ? <Text style={[styles.errorBanner, { color: palette.danger }]}>{error}</Text> : null}

      {cardsOnly ? (
        <View
          style={[
            styles.composer,
            { backgroundColor: palette.surface1, borderTopColor: palette.border },
          ]}
        >
          <Text style={[styles.metaText, { color: palette.muted }]}>
            Cards-only access: you can approve actions and answer questions here.
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.composer,
            { backgroundColor: palette.surface1, borderTopColor: palette.border },
          ]}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={`Message ${bot?.name ?? "bot"}...`}
            placeholderTextColor={palette.muted}
            multiline
            style={[
              styles.input,
              {
                backgroundColor: palette.surface2,
                color: palette.ink,
                borderColor: palette.border,
              },
            ]}
          />
          {isRunning ? (
            <Pressable
              style={[styles.actionBtn, { backgroundColor: palette.danger }]}
              onPress={() => void activeRun.stop()}
            >
              <Text style={[styles.actionText, { color: "#FFFFFF" }]}>Stop</Text>
            </Pressable>
          ) : (
            <Pressable
              style={[
                styles.actionBtn,
                { backgroundColor: palette.accent, opacity: !draft.trim() || sending ? 0.5 : 1 },
              ]}
              disabled={!draft.trim() || sending}
              onPress={() => void handleSend()}
            >
              <Text style={[styles.actionText, { color: palette.accentInk }]}>Send</Text>
            </Pressable>
          )}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function ApprovalBox(props: {
  card: ApprovalCard;
  palette: ReturnType<typeof useMobile>["palette"];
  onDecide: (decision: "allow_once" | "always_allow" | "deny", scope?: "bot") => void;
}) {
  const { card, palette } = props;
  return (
    <View
      style={[styles.card, { backgroundColor: palette.surface2, borderColor: palette.warning }]}
    >
      <Text style={[styles.cardTitle, { color: palette.ink }]}>{card.title}</Text>
      {card.command ? (
        <Text style={[styles.mono, { color: palette.ink, backgroundColor: palette.surface1 }]}>
          {card.command}
        </Text>
      ) : null}
      <View style={styles.cardActions}>
        <Pressable
          style={[styles.cardBtn, { backgroundColor: palette.accent }]}
          onPress={() => props.onDecide("allow_once")}
        >
          <Text style={[styles.cardBtnText, { color: palette.accentInk }]}>Allow once</Text>
        </Pressable>
        {card.canAlwaysAllow ? (
          <Pressable
            style={[styles.cardBtn, { backgroundColor: palette.surface3 }]}
            onPress={() => props.onDecide("always_allow", "bot")}
          >
            <Text style={[styles.cardBtnText, { color: palette.ink }]}>Always allow</Text>
          </Pressable>
        ) : null}
        <Pressable
          style={[styles.cardBtn, { backgroundColor: palette.surface3 }]}
          onPress={() => props.onDecide("deny")}
        >
          <Text style={[styles.cardBtnText, { color: palette.danger }]}>Deny</Text>
        </Pressable>
      </View>
    </View>
  );
}

function QuestionBox(props: {
  card: QuestionCard;
  palette: ReturnType<typeof useMobile>["palette"];
  onSubmit: (answers: Record<string, string[]>) => void;
}) {
  const { card, palette } = props;
  const first = card.questions[0];
  const [freeText, setFreeText] = useState("");
  if (!first) return null;

  return (
    <View style={[styles.card, { backgroundColor: palette.surface2, borderColor: palette.accent }]}>
      <Text style={[styles.cardTitle, { color: palette.ink }]}>{first.prompt}</Text>
      {first.options.map((opt) => (
        <Pressable
          key={opt.label}
          style={[
            styles.optionBtn,
            { backgroundColor: palette.surface1, borderColor: palette.border },
          ]}
          onPress={() => props.onSubmit({ [first.id]: [opt.label] })}
        >
          <Text style={[styles.cardBtnText, { color: palette.ink }]}>{opt.label}</Text>
          {opt.description ? (
            <Text style={[styles.metaText, { color: palette.muted }]}>{opt.description}</Text>
          ) : null}
        </Pressable>
      ))}
      <View style={styles.cardActions}>
        <TextInput
          value={freeText}
          onChangeText={setFreeText}
          placeholder="Or type another answer..."
          placeholderTextColor={palette.muted}
          style={[
            styles.input,
            { backgroundColor: palette.surface1, color: palette.ink, borderColor: palette.border },
          ]}
        />
        <Pressable
          style={[styles.cardBtn, { backgroundColor: palette.accent }]}
          disabled={!freeText.trim()}
          onPress={() => props.onSubmit({ [first.id]: [freeText.trim()] })}
        >
          <Text style={[styles.cardBtnText, { color: palette.accentInk }]}>Send answer</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { padding: SPACING.md, gap: SPACING.sm },
  loadMore: {
    alignSelf: "center",
    borderRadius: RADII.pill,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    marginBottom: SPACING.sm,
  },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    borderRadius: RADII.md,
    padding: SPACING.md,
  },
  botBubble: {
    alignSelf: "flex-start",
    maxWidth: "92%",
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
  },
  msgText: { fontSize: 15, lineHeight: 22 },
  metaRow: {
    alignSelf: "flex-start",
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  metaText: { fontSize: 13 },
  card: {
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.sm,
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  cardTitle: { fontSize: 15, fontWeight: "600" },
  mono: { fontSize: 12, fontFamily: "monospace", padding: SPACING.sm, borderRadius: RADII.sm },
  cardActions: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, alignItems: "center" },
  cardBtn: { borderRadius: RADII.sm, paddingHorizontal: 12, paddingVertical: 8 },
  cardBtnText: { fontSize: 14, fontWeight: "600" },
  optionBtn: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    padding: SPACING.sm,
    gap: 2,
  },
  errorBanner: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xs, fontSize: 13 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: SPACING.sm,
    padding: SPACING.md,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    maxHeight: 120,
    fontSize: 15,
  },
  actionBtn: { borderRadius: RADII.sm, paddingHorizontal: 14, paddingVertical: 10 },
  actionText: { fontSize: 14, fontWeight: "600" },
});
