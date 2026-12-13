import { type CopyModule, collectCopy, fill } from "../i18n/collect";

// All UI copy (master plan 8.5). Each feature has one file here, `copy/<feature>.ts`, that
// exports its strings as default and adds its key to `CopyBook`:
//
//   const chat = { send: "Send", placeholder: "Message {name}" };
//   export default chat;
//   declare module "./en" {
//     interface CopyBook {
//       chat: typeof chat;
//     }
//   }
//
// This file collects every copy file by itself. Nothing here changes when a feature adds one.

// biome-ignore lint/suspicious/noEmptyInterface: each copy file adds its key by declaration merging.
export interface CopyBook {}

type Paths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${P}${K}`
    : T[K] extends Record<string, unknown>
      ? Paths<T[K], `${P}${K}.`>
      : never;
}[keyof T & string];

/** Every copy key, such as "chat.send". */
export type CopyKey = Paths<CopyBook>;

function loadModules(): Record<string, CopyModule> {
  if (typeof __KIVOBOT_VITE__ !== "undefined") {
    return import.meta.glob<CopyModule>(["./*.ts", "!./en.ts", "!./_*.ts", "!./*.test.ts"], {
      eager: true,
    });
  }
  // Under `bun test` there is no Vite. Read the same files with Bun.
  const out: Record<string, CopyModule> = {};
  const bun = (globalThis as { Bun?: typeof Bun }).Bun;
  if (!bun) return out;
  for (const file of new bun.Glob("*.ts").scanSync(import.meta.dir)) {
    if (file === "en.ts" || file.startsWith("_") || file.endsWith(".test.ts")) continue;
    out[`./${file}`] = require(`${import.meta.dir}/${file}`) as CopyModule;
  }
  return out;
}

/** The whole copy book, by feature key. */
export const copy = collectCopy(loadModules()) as unknown as CopyBook;

/** The text for a key, with `{name}` slots filled from `vars`. */
export function t(key: CopyKey, vars?: Record<string, string | number>): string {
  let node: unknown = copy;
  for (const part of (key as string).split(".")) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return typeof node === "string" ? fill(node, vars) : (key as string);
}
