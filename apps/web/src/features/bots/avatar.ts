import { AVATAR_COLORS, AVATAR_SHAPES, type Avatar, type Bot } from "@kivobot/contracts";

/** The first shape and colour pair no bot uses yet (master plan 8.4). */
export function unusedAvatar(bots: Pick<Bot, "avatar">[]): Avatar {
  const used = new Set(bots.map((b) => `${b.avatar.shape}:${b.avatar.color}`));
  for (const color of AVATAR_COLORS) {
    for (const shape of AVATAR_SHAPES) {
      if (!used.has(`${shape}:${color}`)) return { shape, color };
    }
  }
  return { shape: AVATAR_SHAPES[0], color: AVATAR_COLORS[0] };
}

/** "Surprise me": a random pair no bot uses, unless every pair is taken. Never the current one. */
export function surpriseAvatar(
  bots: Pick<Bot, "avatar">[],
  current: Avatar,
  random: () => number = Math.random,
): Avatar {
  const used = new Set(bots.map((b) => `${b.avatar.shape}:${b.avatar.color}`));
  used.add(`${current.shape}:${current.color}`);
  const free: Avatar[] = [];
  for (const color of AVATAR_COLORS) {
    for (const shape of AVATAR_SHAPES) {
      if (!used.has(`${shape}:${color}`)) free.push({ shape, color });
    }
  }
  const pool =
    free.length > 0
      ? free
      : AVATAR_COLORS.flatMap((color) => AVATAR_SHAPES.map((shape) => ({ shape, color })));
  return pool[Math.floor(random() * pool.length)] ?? current;
}
