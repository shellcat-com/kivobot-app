// Vite's own additions to `import.meta`, written here so the Bun types stay in charge
// of the rest. `__KIVOBOT_VITE__` is true in a Vite build and absent under `bun test`.

interface ImportMeta {
  glob<T = unknown>(
    pattern: string | string[],
    options: { eager: true; import?: string },
  ): Record<string, T>;
}

declare const __KIVOBOT_VITE__: boolean | undefined;

declare module "*.css";
