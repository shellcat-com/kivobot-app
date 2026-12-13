import type { CommunityTheme, CustomThemeDraft } from "@kivobot/contracts";
import { Button, cn, Dialog, Input, parseThemeText, Skeleton, Textarea } from "@kivobot/ui";
import { ArrowLeft, FileUp, Search, WifiOff } from "lucide-react";
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { SwatchArt } from "./Swatch";

// Add theme (T27 point 5): three ways in. Community themes on Open VSX (searched and read
// by the daemon), a file (KivoBot or VS Code), or pasted JSON. Each gives a draft that opens
// in the editor, with the readability check, before anything is saved.

export const SUGGESTIONS = ["Dracula", "Nord", "Catppuccin", "Tokyo Night", "Solarized"];
const SEARCH_DELAY_MS = 350;
const FILE_MAX = 2 * 1024 * 1024;

type SearchState =
  | { state: "idle" }
  | { state: "loading"; query: string }
  | { state: "done"; query: string; results: CommunityTheme[] }
  | { state: "error"; query: string; message: string };

type Inside =
  | { state: "loading"; hit: CommunityTheme }
  | { state: "done"; hit: CommunityTheme; drafts: CustomThemeDraft[] }
  | { state: "error"; hit: CommunityTheme; message: string };

/** Each draft with a key that stays unique when two themes share a name. */
function withKeys<T extends { name: string; scheme: string }>(items: T[]) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = `${item.name}/${item.scheme}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}#${n}`, item };
  });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

/** Nothing for the first 200 ms, then rows in the shape of the results (DESIGN.md). */
function LoadingRows(props: { label: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" aria-label={props.label} className="flex flex-col gap-2 py-1">
      <span className="sr-only">{props.label}</span>
      {shown
        ? [0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-2 py-1.5" aria-hidden="true">
              <Skeleton className="size-9 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-2.5 w-2/3" />
              </div>
            </div>
          ))
        : null}
    </div>
  );
}

function PreviewDisc(props: { colors: string[] }) {
  const [bg, surface, , accent] = props.colors;
  if (!bg || !surface || !accent) {
    return (
      <span
        aria-hidden="true"
        className="size-9 shrink-0 rounded-full border border-dashed border-border-control bg-surface-2"
      />
    );
  }
  return <SwatchArt colors={{ bg, surface, accent }} className="size-9 shrink-0 text-fg" />;
}

function ResultRow(props: { hit: CommunityTheme; onChoose: () => void }) {
  const { hit } = props;
  return (
    <li>
      <button
        type="button"
        onClick={props.onChoose}
        data-testid={`community-${hit.extensionId}`}
        className="flex w-full items-center gap-3 rounded-control px-2 py-1.5 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent"
      >
        <PreviewDisc colors={hit.colors} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-body font-medium">{hit.name}</span>
            <span className="truncate text-caption text-muted">
              {t("appearance.add.by", { publisher: hit.publisher })}
            </span>
          </span>
          <span className="truncate text-small text-muted">{hit.description}</span>
        </span>
        <span className="shrink-0 text-caption text-faint tabular-nums">
          {t("appearance.add.downloads", { count: hit.downloads.toLocaleString("en-US") })}
        </span>
      </button>
    </li>
  );
}

export interface AddThemeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A theme to open in the editor. */
  onDraft: (draft: CustomThemeDraft) => void;
}

export function AddThemeDialog(props: AddThemeDialogProps) {
  const online = useOnline();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ state: "idle" });
  const [inside, setInside] = useState<Inside | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const latest = useRef(0);
  const chosen = useRef(0);
  const openRef = useRef(props.open);
  openRef.current = props.open;
  const searchId = useId();
  const pasteId = useId();

  const run = (q: string) => {
    const ticket = ++latest.current;
    if (q.trim() === "") {
      setSearch({ state: "idle" });
      return;
    }
    setSearch({ state: "loading", query: q });
    call("themes.searchCommunity", { query: q.trim() })
      .then(({ results }) => {
        if (ticket === latest.current) setSearch({ state: "done", query: q, results });
      })
      .catch((e) => {
        if (ticket === latest.current) setSearch({ state: "error", query: q, message: message(e) });
      });
  };

  // Each time it opens, it starts at the search, not inside the last extension.
  useEffect(() => {
    if (!props.open) chosen.current++;
    if (props.open) {
      setInside(null);
      setFileError(null);
      setPasteError(null);
    }
  }, [props.open]);

  // Typing searches after a short pause. Enter searches at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run reads the latest state itself.
  useEffect(() => {
    if (!props.open) return;
    const timer = setTimeout(() => run(query), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, props.open]);

  // Each choice gets a ticket (`chosen`). A slow answer for an earlier choice, or one that
  // comes after the dialog closed or the user went back, is ignored, so it can never open the
  // wrong theme.
  const choose = (hit: CommunityTheme) => {
    const ticket = ++chosen.current;
    const current = () => ticket === chosen.current && openRef.current;
    setInside({ state: "loading", hit });
    call("themes.importCommunity", { extensionId: hit.extensionId, version: hit.version })
      .then(({ drafts }) => {
        if (!current()) return;
        if (drafts.length === 1 && drafts[0]) props.onDraft(drafts[0]);
        else setInside({ state: "done", hit, drafts });
      })
      .catch((e) => {
        if (current()) setInside({ state: "error", hit, message: message(e) });
      });
  };
  const back = () => {
    chosen.current++;
    setInside(null);
  };

  const readText = (text: string, fallbackName: string): CustomThemeDraft => {
    const parsed = parseThemeText(text, fallbackName);
    return {
      name: parsed.name,
      scheme: parsed.scheme,
      colors: parsed.colors,
      css: parsed.css,
      source: { kind: "imported" },
    };
  };

  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError(null);
    if (file.size > FILE_MAX) {
      setFileError(
        t("appearance.add.notTheme", { file: file.name, error: "This file is too large." }),
      );
      return;
    }
    const base = file.name.replace(/\.kivotheme\.json$|\.jsonc?$/i, "") || "Imported theme";
    try {
      props.onDraft(readText(await file.text(), base));
    } catch (e) {
      setFileError(t("appearance.add.notTheme", { file: file.name, error: message(e) }));
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void takeFile(e.dataTransfer.files[0]);
  };

  const body = () => {
    if (inside) {
      return (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Button
              variant="text"
              icon={<ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={back}
            >
              {t("appearance.add.back")}
            </Button>
          </div>
          {inside.state === "loading" ? (
            <LoadingRows label={t("appearance.add.reading", { name: inside.hit.name })} />
          ) : inside.state === "error" ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-2 rounded-card bg-surface-2 p-3"
            >
              <p className="text-small">{inside.message}</p>
              <Button onClick={() => choose(inside.hit)}>{t("appearance.add.retry")}</Button>
            </div>
          ) : (
            <section className="flex flex-col gap-1">
              <h4 className="px-2 text-small font-medium text-muted">
                {t("appearance.add.inside", { name: inside.hit.name })}
              </h4>
              <ul className="flex flex-col">
                {withKeys(inside.drafts).map(({ key, item: d }) => (
                  <li key={key}>
                    <button
                      type="button"
                      aria-label={t("appearance.add.open", { name: d.name })}
                      onClick={() => props.onDraft(d)}
                      className="flex w-full items-center gap-3 rounded-control px-2 py-1.5 text-left outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <SwatchArt
                        colors={{
                          bg: d.colors.bg,
                          surface: d.colors["surface-2"],
                          accent: d.colors.accent,
                        }}
                        className="size-9 shrink-0 text-fg"
                      />
                      <span className="flex-1 truncate text-body font-medium">{d.name}</span>
                      <span className="text-caption text-muted">
                        {t(
                          d.scheme === "light"
                            ? "appearance.editor.light"
                            : "appearance.editor.dark",
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      );
    }
    return (
      <>
        <section className="flex flex-col gap-2" aria-labelledby={`${searchId}-title`}>
          <div className="flex flex-col gap-0.5">
            <h4 id={`${searchId}-title`} className="text-section font-semibold">
              {t("appearance.add.searchTitle")}
            </h4>
            <p className="text-small text-muted">{t("appearance.add.searchHelp")}</p>
          </div>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              aria-label={t("appearance.add.searchLabel")}
              placeholder={t("appearance.add.searchPlaceholder")}
              data-testid="community-search"
              maxLength={100}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  run(query);
                }
              }}
              className="pl-8"
            />
          </div>
          {!online ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-card bg-surface-2 px-3 py-2 text-small text-muted"
            >
              <WifiOff className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              {t("appearance.add.offline")}
            </p>
          ) : search.state === "idle" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-muted">{t("appearance.add.suggestions")}</span>
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setQuery(s);
                    run(s);
                  }}
                  className="rounded-full border border-border px-2.5 py-0.5 text-small hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent outline-none"
                >
                  {s}
                </button>
              ))}
            </div>
          ) : search.state === "loading" ? (
            <LoadingRows label={t("appearance.add.loading")} />
          ) : search.state === "error" ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-2 rounded-card bg-surface-2 p-3"
            >
              <p className="text-small">{search.message}</p>
              <Button onClick={() => run(search.query)}>{t("appearance.add.retry")}</Button>
            </div>
          ) : search.results.length === 0 ? (
            <div className="flex flex-col items-start gap-2 rounded-card bg-surface-2 p-3">
              <p className="text-small">{t("appearance.add.empty", { query: search.query })}</p>
              <Button
                variant="text"
                onClick={() => {
                  setQuery("");
                  setSearch({ state: "idle" });
                }}
              >
                {t("appearance.add.clear")}
              </Button>
            </div>
          ) : (
            <ul
              aria-label={t("appearance.add.results", { count: search.results.length })}
              className="-mx-2 flex max-h-72 flex-col overflow-y-auto"
            >
              {search.results.map((hit) => (
                <ResultRow key={hit.extensionId} hit={hit} onChoose={() => choose(hit)} />
              ))}
            </ul>
          )}
        </section>

        <div className="flex items-center gap-3 text-caption text-faint" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          {t("appearance.add.or")}
          <span className="h-px flex-1 bg-border" />
        </div>

        <section
          aria-label={t("appearance.add.fileTitle")}
          data-testid="theme-drop"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex flex-wrap items-center gap-3 rounded-card border border-dashed p-3",
            dragging ? "border-accent bg-surface-2" : "border-border-control",
          )}
        >
          <FileUp className="size-5 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
          <div className="flex min-w-0 flex-1 basis-48 flex-col">
            <span className="text-body font-medium">
              {dragging ? t("appearance.add.drop") : t("appearance.add.fileTitle")}
            </span>
            <span className="text-small text-muted">{t("appearance.add.fileHelp")}</span>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".json,.jsonc,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="theme-file"
            onChange={(e) => {
              void takeFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button onClick={() => fileInput.current?.click()}>{t("appearance.add.choose")}</Button>
          {fileError ? (
            <p role="alert" className="basis-full text-small text-danger">
              {fileError}
            </p>
          ) : null}
        </section>

        <section className="flex flex-col gap-1.5">
          <label htmlFor={pasteId} className="text-body font-medium">
            {t("appearance.add.pasteTitle")}
          </label>
          <Textarea
            id={pasteId}
            value={paste}
            rows={4}
            spellCheck={false}
            placeholder={t("appearance.add.pastePlaceholder")}
            invalid={pasteError !== null}
            onChange={(e) => {
              setPaste(e.target.value);
              setPasteError(null);
            }}
            className="font-code text-code"
          />
          {pasteError ? (
            <p role="alert" className="text-small text-danger">
              {pasteError}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button
              disabled={paste.trim() === ""}
              onClick={() => {
                try {
                  props.onDraft(readText(paste, "Pasted theme"));
                } catch (e) {
                  setPasteError(message(e));
                }
              }}
            >
              {t("appearance.add.pasteOpen")}
            </Button>
          </div>
        </section>
      </>
    );
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setInside(null);
        props.onOpenChange(open);
      }}
      title={t("appearance.add.title")}
      closeLabel={t("appearance.add.close")}
      className="[--dialog-width:min(40rem,calc(100vw-var(--space-8)))]"
    >
      <div data-testid="add-theme-dialog" className="flex flex-col gap-5">
        {body()}
      </div>
    </Dialog>
  );
}
