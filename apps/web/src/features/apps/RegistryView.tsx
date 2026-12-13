import type { RegistryPackage, RegistryServer } from "@kivobot/contracts";
import { Button, cn, Input, ScrollArea, Skeleton } from "@kivobot/ui";
import { Check, ChevronLeft, Copy, Globe, Laptop, Search } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useWidthClass } from "../shell";
import { AppTile } from "./AppTile";
import { errorText } from "./data/source";
import { appsUi, useAppsUi } from "./ui";
import { searchRegistry, useOnline } from "./useApps";

// Find more apps (M2, T45): the official MCP registry, searched through the daemon. A server
// that connects over the web is added through the custom connector form, which runs the
// usual address checks. A server that runs on this Mac shows its install command to copy;
// KivoBot never installs anything.

type Load =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; reason: string }
  | { status: "ready"; servers: RegistryServer[]; nextCursor: string | null; query: string };

/** Typing waits this long before it searches. */
const TYPE_WAIT_MS = 400;
/** A loading state shows only after this long (DESIGN.md, Interaction states). */
const QUIET_MS = 200;

export function RegistryView() {
  const searchId = useId();
  const online = useOnline();
  const [query, setQuery] = useState(() => useAppsUi.getState().query);
  const [load, setLoad] = useState<Load>({ status: "idle" });
  const [more, setMore] = useState<"idle" | "loading" | string>("idle");
  const [quiet, setQuiet] = useState(true);
  const latest = useRef(0);

  const run = useCallback(async (text: string) => {
    const ticket = ++latest.current;
    setLoad({ status: "loading" });
    setMore("idle");
    setQuiet(true);
    const timer = setTimeout(() => setQuiet(false), QUIET_MS);
    try {
      const found = await searchRegistry(text.trim());
      if (ticket !== latest.current) return;
      setLoad({
        status: "ready",
        servers: found.servers,
        nextCursor: found.nextCursor,
        query: text.trim(),
      });
    } catch (e) {
      if (ticket !== latest.current) return;
      setLoad({ status: "error", reason: errorText(e) });
    } finally {
      clearTimeout(timer);
    }
  }, []);

  // The first search runs at once with what the Apps search held; typing waits a moment.
  const first = useRef(true);
  useEffect(() => {
    if (!online) return;
    const wait = first.current ? 0 : TYPE_WAIT_MS;
    first.current = false;
    const timer = setTimeout(() => void run(query), wait);
    return () => clearTimeout(timer);
  }, [query, online, run]);

  async function showMore() {
    if (load.status !== "ready" || !load.nextCursor) return;
    const ticket = latest.current;
    setMore("loading");
    try {
      const found = await searchRegistry(load.query, load.nextCursor);
      if (ticket !== latest.current) return;
      const seen = new Set(load.servers.map((s) => s.name));
      setLoad({
        ...load,
        servers: [...load.servers, ...found.servers.filter((s) => !seen.has(s.name))],
        nextCursor: found.nextCursor,
      });
      setMore("idle");
    } catch (e) {
      if (ticket === latest.current) setMore(errorText(e));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="registry-view">
      <div>
        <Button
          variant="text"
          className="-ml-3"
          icon={<ChevronLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={() => appsUi().setView({ kind: "list" })}
          data-testid="apps-back"
        >
          {t("apps.back")}
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="text-section font-semibold">{t("appsDepth.registry.title")}</h3>
        <p className="text-small text-muted">{t("appsDepth.registry.intro")}</p>
      </div>
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          void run(query);
        }}
      >
        <label htmlFor={searchId} className="sr-only">
          {t("appsDepth.registry.searchLabel")}
        </label>
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <Input
          id={searchId}
          type="search"
          value={query}
          autoFocus
          maxLength={100}
          placeholder={t("appsDepth.registry.searchPlaceholder")}
          className="w-full pl-9"
          onChange={(e) => setQuery(e.target.value)}
          data-testid="registry-search"
        />
      </form>
      {!online ? (
        <p role="status" className="text-small text-muted">
          {t("apps.readOnly")}
        </p>
      ) : null}
      {/* A hairline marks where the results scroll under the search. */}
      <ScrollArea
        className="-mx-1 min-h-0 flex-1 border-border border-t px-1 pt-1"
        label={t("appsDepth.registry.resultsLabel")}
      >
        <div className="flex flex-col gap-3 pr-1 pb-3">
          {load.status === "loading" ? (
            quiet ? null : (
              <div role="status" className="flex flex-col gap-3" data-testid="registry-loading">
                <p className="text-small text-muted">{t("appsDepth.registry.searching")}</p>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-start gap-3 p-2">
                    <Skeleton className="size-10 shrink-0 rounded-card" />
                    <div className="flex flex-1 flex-col gap-2">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : load.status === "error" ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-2"
              data-testid="registry-error"
            >
              <p className="text-small text-danger">
                {t("appsDepth.registry.failed", { reason: load.reason })}
              </p>
              <Button variant="secondary" onClick={() => void run(query)}>
                {t("appsDepth.registry.retry")}
              </Button>
            </div>
          ) : load.status === "ready" && load.servers.length === 0 ? (
            <p role="status" className="text-small text-muted" data-testid="registry-empty">
              {t("appsDepth.registry.none", { query: load.query })}
            </p>
          ) : load.status === "ready" ? (
            <>
              <ul className="flex flex-col gap-1" data-testid="registry-results">
                {load.servers.map((server) => (
                  <ServerRow key={server.name} server={server} online={online} />
                ))}
              </ul>
              {load.nextCursor ? (
                <div className="flex flex-col items-center gap-2">
                  <Button
                    variant="secondary"
                    busy={more === "loading"}
                    onClick={() => void showMore()}
                    data-testid="registry-more"
                  >
                    {more === "loading"
                      ? t("appsDepth.registry.loadingMore")
                      : t("appsDepth.registry.more")}
                  </Button>
                  {more !== "idle" && more !== "loading" ? (
                    <p role="alert" className="text-small text-danger">
                      {t("appsDepth.registry.failed", { reason: more })}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}

/** The name a connector gets from a server: its title. */
function nameOf(server: RegistryServer): string {
  return (server.title || server.name).slice(0, 60);
}

function ServerRow(props: { server: RegistryServer; online: boolean }) {
  const { server } = props;
  const name = nameOf(server);
  const [open, setOpen] = useState(false);
  const installId = useId();
  const remote = server.remote;
  const canAdd = remote !== null && remote.problem === null;
  // At the narrow width the button sits under the text, so the text keeps the row's width.
  const stacked = useWidthClass() === "narrow";
  const tile = {
    id: server.logoId ?? "registry",
    name,
    kind: "custom" as const,
    // The tile asks the daemon for a logo only when the registry named one.
    host: server.logoId ? "registry" : null,
  };

  return (
    <li
      className="flex flex-col gap-2 rounded-card p-2 hover:bg-surface-2"
      data-testid={`registry-row-${server.name}`}
    >
      <div className="flex items-start gap-3">
        <AppTile app={tile} size={40} />
        <div
          className={cn(
            "flex min-w-0 flex-1 gap-x-3 gap-y-2",
            stacked ? "flex-col" : "items-start",
          )}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="truncate font-medium">{name}</p>
            <p className="truncate text-caption text-muted">
              {t("appsDepth.registry.by", { publisher: server.publisher })}
              {server.version
                ? ` · ${t("appsDepth.registry.version", { version: server.version })}`
                : ""}
            </p>
            {server.description ? (
              <p className="line-clamp-2 text-small">{server.description}</p>
            ) : null}
            <p className="flex items-center gap-1 text-caption text-muted">
              {remote ? (
                <Globe className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Laptop className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              )}
              {remote ? t("appsDepth.registry.remote") : t("appsDepth.registry.local")}
            </p>
            {remote?.problem ? (
              <p className="text-caption text-muted" data-testid="registry-problem">
                {remote.problem}
              </p>
            ) : null}
          </div>
          <div className={cn("shrink-0", stacked && "-ml-3")}>
            {server.addedAppId ? (
              <Button
                variant="text"
                icon={<Check className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                aria-label={t("appsDepth.registry.addedLabel", { name })}
                onClick={() =>
                  appsUi().setView({ kind: "detail", appId: server.addedAppId as string })
                }
                data-testid="registry-added"
              >
                {t("appsDepth.registry.added")}
              </Button>
            ) : canAdd && remote ? (
              <Button
                variant="secondary"
                aria-label={t("appsDepth.registry.addLabel", { name })}
                disabled={!props.online}
                {...(!props.online ? { disabledReason: t("apps.readOnly") } : {})}
                onClick={() =>
                  appsUi().setView({
                    kind: "custom",
                    prefill: {
                      name,
                      url: remote.url,
                      registryName: server.name,
                      needsToken: remote.needsToken,
                    },
                  })
                }
                data-testid="registry-add"
              >
                {t("appsDepth.registry.add")}
              </Button>
            ) : !remote && server.packages.length > 0 ? (
              <Button
                variant="text"
                aria-expanded={open}
                aria-controls={installId}
                onClick={() => setOpen((v) => !v)}
                data-testid="registry-install"
              >
                {open ? t("appsDepth.registry.hideInstall") : t("appsDepth.registry.howToInstall")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {open ? <InstallSteps id={installId} name={name} packages={server.packages} /> : null}
    </li>
  );
}

function InstallSteps(props: { id: string; name: string; packages: RegistryPackage[] }) {
  return (
    <div
      id={props.id}
      className="flex flex-col gap-2 rounded-card bg-surface-2 p-3 text-small sm:ml-13"
      data-testid="registry-install-steps"
    >
      <p>{t("appsDepth.registry.installIntro")}</p>
      {props.packages.map((pkg) => (
        <div key={`${pkg.registryType}:${pkg.identifier}`} className="flex flex-col gap-1">
          {pkg.command ? (
            <div className="flex items-center gap-2">
              <code
                className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-control bg-surface-1 px-2 py-1 font-code text-code"
                data-testid="registry-command"
              >
                {pkg.command}
              </code>
              <CopyButton
                text={pkg.command}
                label={t("appsDepth.registry.copyLabel", { name: props.name })}
              />
            </div>
          ) : (
            <p className="text-muted">
              {t("appsDepth.registry.noCommand", { kind: pkg.registryType })}
            </p>
          )}
          {pkg.envNames.length > 0 ? (
            <p className="text-muted">
              {t("appsDepth.registry.needsSettings", { names: pkg.envNames.join(", ") })}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Copies a command, and says so for a moment. */
export function CopyButton(props: {
  text: string;
  label: string;
  /** The visible words. Default: Copy. */
  children?: string;
  testId?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <Button
      variant="secondary"
      aria-label={props.label}
      icon={
        copied ? (
          <Check className="size-4 text-success" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
        )
      }
      className={cn("shrink-0")}
      onClick={() => {
        void navigator.clipboard?.writeText(props.text).then(() => {
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1500);
        });
      }}
      data-testid={props.testId ?? "copy-command"}
    >
      {copied ? t("appsDepth.registry.copied") : (props.children ?? t("appsDepth.registry.copy"))}
    </Button>
  );
}
