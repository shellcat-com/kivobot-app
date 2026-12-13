import { existsSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

// Serves the built web app (master plan 6.5). A path without a file extension gets
// index.html, so the app's own routes work after a reload.

const NOT_BUILT = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>KivoBot</title></head>
<body><p>The web app is not built yet. Run <code>bun run build</code>, or use <code>bun run dev</code>.</p></body></html>`;

export function staticResponse(webDir: string | null, pathname: string): Response | null {
  if (webDir === null || !existsSync(join(webDir, "index.html"))) {
    if (pathname === "/" || extname(pathname) === "") {
      return new Response(NOT_BUILT, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return null;
  }
  const root = resolve(webDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const target = resolve(root, `.${decoded}`);
  if (target !== root && !target.startsWith(`${root}/`)) return null;
  if (existsSync(target) && statSync(target).isFile()) {
    const immutable = decoded.startsWith("/assets/");
    return new Response(Bun.file(target), {
      headers: { "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" },
    });
  }
  if (extname(decoded) === "") {
    return new Response(Bun.file(join(root, "index.html")), {
      headers: { "cache-control": "no-cache" },
    });
  }
  return null;
}
