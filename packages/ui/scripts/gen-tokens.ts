// Rewrites the generated scheme block in src/tokens.css from the theme data.
// Usage: bun run --filter @kivobot/ui tokens

import { GENERATED_END, GENERATED_START, renderSchemeCss } from "../src/themes/css.ts";

const path = new URL("../src/tokens.css", import.meta.url);
const source = await Bun.file(path).text();
const start = source.indexOf(GENERATED_START);
const end = source.indexOf(GENERATED_END);
if (start < 0 || end < start) throw new Error("tokens.css has no generated block markers");
const next = source.slice(0, start) + renderSchemeCss() + source.slice(end + GENERATED_END.length);
await Bun.write(path, next);
console.log(next === source ? "tokens.css: already up to date" : "tokens.css: updated");
