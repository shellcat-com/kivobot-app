import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BotAvatar } from "./BotAvatar.tsx";
import { FOLDS } from "./folds.ts";
import { postureFor } from "./posture.ts";
import { AVATAR_COLORS, AVATAR_SHAPES, AVATAR_SIZES, BOT_STATES, type BotState } from "./types.ts";

// The names must match master plan 6.1 exactly.
test("shape, colour, and state names match master plan 6.1", () => {
  expect([...AVATAR_SHAPES]).toEqual([
    "crane",
    "fox",
    "boat",
    "kite",
    "fan",
    "leaf",
    "shell",
    "whale",
    "swan",
    "peak",
    "gem",
    "star",
  ]);
  expect([...AVATAR_COLORS]).toEqual([
    "ember",
    "amber",
    "lime",
    "mint",
    "teal",
    "sky",
    "indigo",
    "violet",
    "rose",
    "slate",
  ]);
  expect([...BOT_STATES]).toEqual([
    "idle",
    "thinking",
    "working",
    "waiting_approval",
    "waiting_user",
    "blocked",
    "done",
    "error",
    "offline",
  ]);
});

describe("fold data", () => {
  for (const shape of AVATAR_SHAPES) {
    const fold = FOLDS[shape];
    test(`${shape}: two to four facets in two tones, one flap`, () => {
      for (const drawing of [fold.full, fold.small]) {
        const facets = [...drawing.body, ...drawing.flap.facets];
        expect(facets.length).toBeGreaterThanOrEqual(2);
        expect(facets.length).toBeLessThanOrEqual(4);
        expect(new Set(facets.map((f) => f.tone))).toEqual(new Set(["hi", "lo"]));
        expect(drawing.flap.facets.length).toBe(1);
      }
    });

    test(`${shape}: the 24 px drawing sits on whole pixels inside the box`, () => {
      const small = fold.small;
      expect(small.grid).toBe(24);
      expect(small.turn).toBeUndefined();
      const points = [...small.body, ...small.flap.facets].flatMap((f) =>
        f.points.split(" ").flatMap((pair) => pair.split(",").map(Number)),
      );
      for (const n of points) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(24);
      }
    });
  }
});

describe("BotAvatar renders every shape and colour at every size", () => {
  for (const size of AVATAR_SIZES) {
    test(`${size} px: all 120 combinations`, () => {
      for (const shape of AVATAR_SHAPES) {
        for (const color of AVATAR_COLORS) {
          const html = renderToStaticMarkup(<BotAvatar shape={shape} color={color} size={size} />);
          expect(html).toContain(`data-shape="${shape}"`);
          expect(html).toContain(`viewBox="0 0 ${size < 28 ? 24 : 96} ${size < 28 ? 24 : 96}"`);
          expect(html).toContain(`var(--bot-${color}-hi)`);
          expect(html).toContain(`var(--bot-${color}-lo)`);
          expect(html).toContain(`width="${size}"`);
          // No faces: nothing but polygons in the figure.
          expect(html).not.toMatch(/<(circle|ellipse|path)[^>]*class="kv-av-facet/);
        }
      }
    });
  }
});

describe("BotAvatar states", () => {
  const expectedBadge: Record<BotState, string | null> = {
    idle: null,
    thinking: "dots",
    working: "turning",
    waiting_approval: "question",
    waiting_user: "question",
    blocked: "pause",
    done: "check",
    error: "alert",
    offline: null,
  };

  for (const state of BOT_STATES) {
    test(`${state}: renders its badge and accessible name`, () => {
      const html = renderToStaticMarkup(
        <BotAvatar shape="fox" color="ember" state={state} size={64} label="Scout" />,
      );
      expect(html).toContain(`data-state="${state}"`);
      expect(html).toContain('role="img"');
      expect(html).toMatch(/aria-label="Scout, [a-z ]+"/);
      expect(html.includes("kv-av-badge")).toBe(expectedBadge[state] !== null);
    });
  }

  test("each of the eight looks in section 9 differs with motion off", () => {
    for (const shape of AVATAR_SHAPES) {
      for (const drawing of [FOLDS[shape].full, FOLDS[shape].small]) {
        const looks = BOT_STATES.filter((s) => s !== "waiting_user").map((s) =>
          JSON.stringify(postureFor(s, drawing)),
        );
        expect(new Set(looks).size).toBe(8);
        // The badge alone tells every state with a badge apart.
        const badges = BOT_STATES.map((s) => postureFor(s, drawing).badge).filter(
          (b) => b !== "none",
        );
        expect(new Set(badges).size).toBe(6);
      }
    }
  });

  test("idle and offline, which have no badge, differ by posture and opacity", () => {
    const d = FOLDS.crane.full;
    expect(postureFor("offline", d).opacity).toBe(0.5);
    expect(postureFor("offline", d).squash).toBeLessThan(1);
    expect(postureFor("idle", d).opacity).toBe(1);
  });

  test("animate={false} marks the avatar still; posture stays", () => {
    const html = renderToStaticMarkup(
      <BotAvatar shape="kite" color="sky" state="working" animate={false} />,
    );
    expect(html).toContain('data-animate="false"');
    expect(html).toContain("--av-flap:-28deg");
    expect(html).toContain("kv-av-badge");
  });

  test("every fold raises and droops its flap in opposite directions", () => {
    // Working (raised) and blocked (droop) must look different apart from the badge.
    for (const shape of AVATAR_SHAPES) {
      for (const drawing of [FOLDS[shape].full, FOLDS[shape].small]) {
        const { half, raised, droop } = drawing.flap.postures;
        expect(Math.sign(raised)).toBe(Math.sign(half));
        expect(Math.sign(raised)).toBe(-Math.sign(droop));
      }
    }
  });

  test("the settle and hop play on a change of state, not when an avatar mounts", async () => {
    const html = renderToStaticMarkup(<BotAvatar shape="fox" color="ember" state="done" />);
    expect(html).not.toContain("data-changed");
    const css = await Bun.file(new URL("./avatar.css", import.meta.url)).text();
    for (const state of ["idle", "done"]) {
      expect(css).toContain(`[data-animate="true"][data-changed="true"][data-state="${state}"]`);
      expect(css).not.toContain(`[data-animate="true"][data-state="${state}"]`);
    }
  });

  test("the primary bot carries a spark; without a label the avatar is decorative", () => {
    const html = renderToStaticMarkup(<BotAvatar shape="crane" color="teal" isPrimary />);
    expect(html).toContain("kv-av-spark");
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="img"');
  });
});
