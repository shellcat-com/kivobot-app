// The UI gallery: every primitive, every avatar, every state, with theme controls.
// Run from the repository root with `bun run gallery`. Port 47132 is T03's gallery port.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const port = Number(process.env.KIVO_GALLERY_PORT ?? 47132);

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  server: { port, strictPort: true, host: "127.0.0.1" },
  preview: { port, strictPort: true, host: "127.0.0.1" },
  build: { outDir: "../../../.kivobot-build/ui-gallery", emptyOutDir: true },
});
