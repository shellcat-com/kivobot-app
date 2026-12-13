import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The web app's build. In dev, scripts/dev.ts sets the two ports, and the dev server
// passes /auth, /ws, /healthz, /mcp, /app-icons, /site-icons, /attachments, /pages, and /phone to the daemon, so the page
// and the daemon look like one origin to the browser. The daemon accepts the dev server's origin only when
// KIVOBOT_DEV=1 (master plan 7.1).

const vitePort = Number(process.env.KIVOBOT_VITE_PORT ?? 47101);
const daemon = `127.0.0.1:${process.env.KIVOBOT_DAEMON_PORT ?? 47100}`;

/**
 * The daemon serves the built app with a policy that names the pages origin: `frame-src 'self'
 * http://localhost:<pages port>` (T50, ADR 0023). The pages port is picked when the daemon
 * starts, so the dev server asks the daemon for the policy each time it serves the app's
 * document and sends the same header. `'self'` is then the dev server's origin. With no daemon
 * running the document goes out without the header, and the page cannot sign in anyway.
 */
function appFramePolicy(): Plugin {
  return {
    name: "kivobot-app-frame-policy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.headers.accept?.includes("text/html")) {
          try {
            const answer = await fetch(`http://${daemon}/healthz`, {
              signal: AbortSignal.timeout(2000),
            });
            const policy = answer.headers.get("content-security-policy");
            if (policy) res.setHeader("content-security-policy", policy);
          } catch {
            // No daemon yet.
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss(), appFramePolicy()],
  define: {
    __KIVOBOT_VITE__: "true",
  },
  server: {
    host: "127.0.0.1",
    port: vitePort,
    strictPort: true,
    proxy: {
      "/auth": { target: `http://${daemon}`, changeOrigin: true },
      "/healthz": { target: `http://${daemon}`, changeOrigin: true },
      "/mcp": { target: `http://${daemon}`, changeOrigin: true },
      "/app-icons": { target: `http://${daemon}`, changeOrigin: true },
      "/site-icons": { target: `http://${daemon}`, changeOrigin: true },
      "/attachments": { target: `http://${daemon}`, changeOrigin: true },
      "/pages": { target: `http://${daemon}`, changeOrigin: true },
      "/phone": { target: `http://${daemon}`, changeOrigin: true },
      "/updates/log": { target: `http://${daemon}`, changeOrigin: true },
      "/ws": { target: `ws://${daemon}`, ws: true, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
