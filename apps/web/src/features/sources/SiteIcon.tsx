import { cn } from "@kivobot/ui";
import { useState } from "react";

// A site's own icon at 16 px, from the daemon's /site-icons/:host (M2, T52); the browser never
// fetches an icon from another site. A letter tile shows until it loads, and stays when it
// cannot (offline, a private host, no icon). Nothing fades: the icon simply replaces the tile.

/** Icons this page has shown or failed to get, so a chip that mounts again does not flash. */
const loaded = new Set<string>();
const failed = new Set<string>();

export function siteIconUrl(host: string): string {
  return `/site-icons/${encodeURIComponent(host)}`;
}

/** `host` null: the run did not fetch from this site, so no icon is asked for (letter tile). */
export function SiteIcon(props: { host: string | null; letter: string }) {
  const src = props.host === null ? null : siteIconUrl(props.host);
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "none">(() =>
    src === null ? "none" : loaded.has(src) ? "ready" : failed.has(src) ? "failed" : "loading",
  );
  return (
    <span
      aria-hidden="true"
      data-testid="site-icon"
      data-icon={status}
      className={cn(
        "relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-control text-caption leading-none font-semibold",
        status === "ready" ? "" : "bg-surface-3 text-muted",
      )}
    >
      {status === "ready" ? null : props.letter}
      {src === null || status === "failed" || status === "none" ? null : (
        <img
          src={src}
          alt=""
          width={16}
          height={16}
          draggable={false}
          decoding="async"
          className={cn(
            "absolute inset-0 size-4 object-contain",
            status === "ready" ? "opacity-100" : "opacity-0",
          )}
          onLoad={() => {
            loaded.add(src);
            setStatus("ready");
          }}
          onError={() => {
            failed.add(src);
            setStatus("failed");
          }}
        />
      )}
    </span>
  );
}
