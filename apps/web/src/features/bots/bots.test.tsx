import { beforeEach, describe, expect, test } from "bun:test";
import {
  AVATAR_COLORS,
  AVATAR_SHAPES,
  type Bot,
  type Connection,
  LIMITS,
  type Run,
} from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { AvatarPicker } from "./AvatarPicker";
import { surpriseAvatar, unusedAvatar } from "./avatar";
import { BotHeaderPill, engineModelLabel } from "./BotHeaderPill";
import { botIssue } from "./health";
import { checkNewBot } from "./validate";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const ready: Connection = { ...examples.connection, id: "claude", state: "connected" };
const signedOut: Connection = {
  ...examples.connection,
  id: "codex",
  label: "Codex",
  kind: "codex",
  state: "needs_sign_in",
};

beforeEach(() => {
  useAppStore.setState({
    ...emptyState(),
    connection: "open",
    ready: true,
    connections: { claude: ready, codex: signedOut },
  });
});

describe("create-bot validation (master plan 5.2, Create bot dialog row)", () => {
  const base = {
    name: "Scout",
    connectionId: "claude",
    connections: [ready, signedOut],
    online: true,
  };

  test("a name and a ready provider: Create is enabled", () => {
    expect(checkNewBot(base)).toEqual({ ok: true, nameError: null, blocked: null });
  });
  test("an empty or blank name disables Create, with no error shown yet", () => {
    for (const name of ["", "   "]) {
      const r = checkNewBot({ ...base, name });
      expect(r.ok).toBe(false);
      expect(r.nameError).toBeNull();
      expect(r.blocked).toBe("Give the bot a name first.");
    }
  });
  test("a name that is too long shows an error under the field", () => {
    const r = checkNewBot({ ...base, name: "x".repeat(LIMITS.botName + 1) });
    expect(r.ok).toBe(false);
    expect(r.nameError).toBe(`Use ${LIMITS.botName} characters or fewer.`);
  });
  test("a provider that is not ready, or none, disables Create", () => {
    expect(checkNewBot({ ...base, connectionId: "codex" }).blocked).toBe(
      "Pick a provider that is ready.",
    );
    expect(checkNewBot({ ...base, connectionId: null }).blocked).toBe(
      "Pick a provider that is ready.",
    );
    expect(checkNewBot({ ...base, connections: [{ ...ready, enabled: false }] }).ok).toBe(false);
  });
  test("the daemon unreachable disables Create", () => {
    expect(checkNewBot({ ...base, online: false }).blocked).toBe(
      "Waiting for KivoBot to reconnect.",
    );
  });
});

describe("avatars", () => {
  test("a new bot gets a pair no bot uses (8.4)", () => {
    const used = [{ avatar: { shape: AVATAR_SHAPES[0], color: AVATAR_COLORS[0] } }];
    expect(unusedAvatar(used)).toEqual({ shape: AVATAR_SHAPES[1], color: AVATAR_COLORS[0] });
  });
  test("Surprise me picks an unused pair and never the current one", () => {
    const current = { shape: "fox", color: "amber" } as const;
    for (let i = 0; i < 20; i++) {
      const next = surpriseAvatar(
        [{ avatar: { shape: "crane", color: "teal" } }],
        current,
        () => i / 20,
      );
      expect(next).not.toEqual(current);
      expect(next).not.toEqual({ shape: "crane", color: "teal" });
    }
  });
  test("the picker is two radio groups with a name for every choice", () => {
    const out = html(<AvatarPicker value={{ shape: "kite", color: "sky" }} onChange={() => {}} />);
    expect(out.match(/type="radio"/g)?.length).toBe(AVATAR_SHAPES.length + AVATAR_COLORS.length);
    expect(out).toContain("<legend");
    expect(out).toContain("Kite");
    expect(out).toContain("Sky");
    expect(out).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });
});

describe("the bot header", () => {
  const bot: Bot = { ...examples.bot, connectionId: "claude", model: "claude-opus-5-5" };
  test("the pill shows the name and a faint engine, model label", () => {
    expect(engineModelLabel(bot, "Claude Code")).toBe("Claude Code, claude-opus-5-5");
    expect(engineModelLabel({ ...bot, model: null }, "Claude Code")).toBe("Claude Code");
    const out = html(<BotHeaderPill bot={bot} onOpenPanel={() => {}} />);
    expect(out).toContain(bot.name);
    // A static render reads the store's first state, so the provider shows as unknown here.
    expect(out).toContain(", claude-opus-5-5</span>");
    expect(out).toContain("Open details");
    expect(html(<BotHeaderPill bot={bot} />)).not.toContain("<button");
  });

  test("it explains why the bot cannot work", () => {
    expect(botIssue(bot, ready, null)).toBeNull();
    expect(botIssue(bot, null, null)?.providers).toBe(true);
    expect(botIssue(bot, { ...ready, enabled: false }, null)?.text).toContain(
      "switched off in Providers",
    );
    expect(botIssue(bot, signedOut, null)?.text).toBe("Codex: Not signed in");
    const failed = (code: string): Run => ({
      ...examples.run,
      botId: bot.id,
      status: "failed",
      error: { code, message: "x" },
    });
    expect(botIssue(bot, ready, failed("foreign_mcp"))?.text).toContain("closed the session");
    expect(botIssue(bot, ready, failed("foreign_mcp"))?.providers).toBe(false);
    expect(botIssue(bot, ready, failed("needs_sign_in"))?.providers).toBe(true);
    expect(botIssue(bot, ready, failed("start_timeout"))?.text).toContain("did not start in time");
    expect(botIssue(bot, ready, failed("rate_limited"))).toBeNull();
  });
});
