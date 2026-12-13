import type { AppInfo } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import {
  CalendarDays,
  Check,
  Contact,
  Laptop,
  ListChecks,
  type LucideIcon,
  Mail,
  MessageSquare,
  Plug,
  StickyNote,
} from "lucide-react";
import { useState } from "react";
import { type TileColor, tileColor } from "./catalog";

// DESIGN.md, App tiles: the app's real logo, served by the daemon at /app-icons/<id> (a
// brand glyph tile, a site's icon, or the Mac app's own icon). Until it loads, and when it
// cannot (offline, no icon), a letter on a coloured tile for an online app, a plain icon for
// a Mac app, and a plug for a custom connector.

const COLORS: Record<TileColor, string> = {
  ember: "bg-(--bot-ember) text-(--bot-ember-ink)",
  amber: "bg-(--bot-amber) text-(--bot-amber-ink)",
  lime: "bg-(--bot-lime) text-(--bot-lime-ink)",
  mint: "bg-(--bot-mint) text-(--bot-mint-ink)",
  teal: "bg-(--bot-teal) text-(--bot-teal-ink)",
  sky: "bg-(--bot-sky) text-(--bot-sky-ink)",
  indigo: "bg-(--bot-indigo) text-(--bot-indigo-ink)",
  violet: "bg-(--bot-violet) text-(--bot-violet-ink)",
  rose: "bg-(--bot-rose) text-(--bot-rose-ink)",
  slate: "bg-(--bot-slate) text-(--bot-slate-ink)",
};

const MAC_ICONS: Record<string, LucideIcon> = {
  notes: StickyNote,
  reminders: ListChecks,
  calendar: CalendarDays,
  contacts: Contact,
  mail: Mail,
  messages: MessageSquare,
};

const SIZES = {
  24: { box: "size-6 rounded-control text-caption", icon: "size-4", badge: "size-2.5" },
  40: { box: "size-10 rounded-card text-section", icon: "size-5", badge: "size-4" },
  48: { box: "size-12 rounded-card text-title", icon: "size-6", badge: "size-4.5" },
} as const;

/** How long a logo that failed is left alone before a new tile asks again. */
const RETRY_MS = 60_000;
/** The daemon draws a glyph tile and a Mac icon at this size, and a site's icon smaller. */
const FULL_LOGO_PX = 128;
/**
 * Logos this page has shown, so a tile that mounts again shows its logo at once. The value
 * is true for a logo that sits inside the tile with a margin.
 */
const loaded = new Map<string, boolean>();
const failedAt = new Map<string, number>();

type TileApp = Pick<AppInfo, "id" | "name" | "kind"> & { host?: string | null };
type TileProps = { app: TileApp; size?: 24 | 40 | 48; connected?: boolean };

/** The address of an app's logo, or null when there is none to ask for. */
export function logoUrl(app: TileApp): string | null {
  if (app.kind === "custom" && !app.host) return null;
  return `/app-icons/${encodeURIComponent(app.id)}`;
}

/**
 * True for a logo smaller than a full tile: a site's own icon, which the daemon sends at
 * 96 px with no border. The tile shows it at three quarters of its size, centred.
 */
export function logoIsInset(width: number, height: number): boolean {
  const longest = Math.max(width, height);
  return longest > 0 && longest < FULL_LOGO_PX;
}

export function AppTile(props: TileProps) {
  // Keyed by the logo's address, so a tile given another app starts over with that logo.
  return <Tile key={logoUrl(props.app) ?? ""} {...props} />;
}

function Tile(props: TileProps) {
  const { app } = props;
  const size = SIZES[props.size ?? 40];
  const src = logoUrl(app);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(() => {
    if (!src) return "failed";
    if (loaded.has(src)) return "ready";
    const failed = failedAt.get(src);
    return failed !== undefined && Date.now() - failed < RETRY_MS ? "failed" : "loading";
  });
  const [inset, setInset] = useState(() => (src ? loaded.get(src) === true : false));
  const ready = status === "ready";
  // A Mac app's icon has its own shape and margin, so it sits on no tile.
  const bare = ready && app.kind === "mac";

  return (
    <span
      aria-hidden="true"
      data-testid={`app-tile-${app.id}`}
      data-logo={status}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center font-semibold",
        size.box,
        bare
          ? ""
          : ready
            ? // A hairline on top of the logo keeps a dark brand tile apart from a dark page.
              "bg-surface-2 after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--border)]"
            : fallbackClass(app),
      )}
    >
      {ready ? null : <Fallback app={app} iconClass={size.icon} />}
      {src && status !== "failed" ? (
        <img
          src={src}
          alt=""
          draggable={false}
          decoding="async"
          className={cn(
            "absolute inset-0 m-auto object-contain",
            // A site's icon keeps a margin on the quiet tile. The rest fill the tile.
            inset ? "size-3/4" : "size-full",
            bare || inset ? "" : "rounded-[inherit]",
            ready ? "opacity-100" : "opacity-0",
          )}
          onLoad={(event) => {
            const small = logoIsInset(
              event.currentTarget.naturalWidth,
              event.currentTarget.naturalHeight,
            );
            loaded.set(src, small);
            failedAt.delete(src);
            setInset(small);
            setStatus("ready");
          }}
          onError={() => {
            failedAt.set(src, Date.now());
            setStatus("failed");
          }}
        />
      ) : null}
      {props.connected ? (
        <span
          className={cn(
            // The ring is the colour behind the tile. A row names its own in --tile-backdrop,
            // so the ring also matches a hovered row.
            "absolute -right-1 -bottom-1 inline-flex items-center justify-center rounded-full bg-success text-ink-on-fill shadow-[0_0_0_2px_var(--tile-backdrop,var(--surface-1))]",
            size.badge,
          )}
          data-testid={`app-tile-connected-${app.id}`}
        >
          <Check className="size-[70%]" strokeWidth={3} />
        </span>
      ) : null}
    </span>
  );
}

function fallbackClass(app: TileApp): string {
  return app.kind === "online" ? COLORS[tileColor(app.id)] : "bg-surface-3 text-fg";
}

function Fallback(props: { app: TileApp; iconClass: string }) {
  const { app } = props;
  if (app.kind === "online") return <>{app.name.trim().charAt(0).toUpperCase()}</>;
  const Icon = app.kind === "custom" ? Plug : (MAC_ICONS[app.id] ?? Laptop);
  return <Icon className={props.iconClass} strokeWidth={1.5} />;
}
