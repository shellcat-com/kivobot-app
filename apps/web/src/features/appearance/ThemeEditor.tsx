import type { CustomTheme } from "@kivobot/contracts";
import {
  BASE_TOKENS,
  type BaseToken,
  Button,
  type ContrastPair,
  cn,
  IconButton,
  Input,
  normalizeHex,
  type Scheme,
  Switch,
  Textarea,
} from "@kivobot/ui";
import { ChevronRight, CircleAlert, CircleCheck, Pipette, RotateCcw, Wand2, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { type CopyKey, t } from "../../copy/en";
import { cleanThemeCss, failingWithCss } from "./cssAllow";
import {
  draftColors,
  type EditorDraft,
  failing,
  fixDraft,
  importedCssOn,
  nearestToken,
  parseCssColor,
  resetToken,
  setScheme,
  setToken,
  toSave,
  withImportedCss,
} from "./editorModel";
import { SwatchArt } from "./Swatch";
import { endPreview, showPreview } from "./themes";

// Create, edit, or add a theme (T27 point 4). It sits beside the grid on a wide pane and as
// a sheet at the bottom on a narrow one, so the grid stays in view. The whole app shows the
// draft while it is open. Cancel, Esc, or closing Settings puts the saved look back.

const TITLE: Record<EditorDraft["mode"], CopyKey> = {
  create: "appearance.editor.createTitle",
  edit: "appearance.editor.editTitle",
  add: "appearance.add.title",
};

/** A readable name for a token in a contrast pair. */
export function tokenName(name: string): string {
  const bot = /^bot-([a-z]+)(-soft|-ink)?$/.exec(name);
  if (bot) {
    const color = (bot[1] ?? "").replace(/^./, (c) => c.toUpperCase());
    if (bot[2] === "-soft") return t("appearance.token.botTint", { color });
    if (bot[2] === "-ink") return t("appearance.token.botInk", { color });
    return t("appearance.token.botBody", { color });
  }
  const key = `appearance.token.${name}` as CopyKey;
  const text = t(key);
  return text === key ? name : text;
}

function pairLabel(p: ContrastPair): string {
  return t("appearance.editor.pair", { fg: tokenName(p.fg), bg: tokenName(p.bg) });
}

/** A colour well and a hex field for one token. */
function ColorField(props: {
  token: BaseToken;
  value: string;
  onChange: (value: string) => void;
  changed?: boolean;
  onReset?: () => void;
  flash?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void;
}) {
  const id = useId();
  const [text, setText] = useState(props.value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(props.value);
  }, [props.value, focused]);
  const valid = normalizeHex(text) !== null && /^#?[0-9a-fA-F]{6}$/.test(text.trim());
  const name = tokenName(props.token);
  return (
    <div
      data-token-row={props.token}
      className={cn(
        "flex flex-col gap-1 rounded-control px-1 py-1",
        props.flash ? "bg-surface-3 ring-1 ring-accent" : "",
      )}
    >
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 truncate text-small text-fg">
          {name}
        </label>
        {props.changed && props.onReset ? (
          <IconButton
            label={t("appearance.editor.derived")}
            onClick={props.onReset}
            className="text-muted"
          >
            <RotateCcw className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        ) : null}
        <span className="relative size-7 shrink-0 overflow-hidden rounded-full border border-border-control">
          <input
            type="color"
            aria-label={t("appearance.editor.wellLabel", { token: name })}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            className="absolute -inset-2 size-[calc(100%+1rem)] cursor-pointer border-0 bg-transparent p-0"
          />
        </span>
        <Input
          id={id}
          ref={props.inputRef}
          value={text}
          spellCheck={false}
          autoComplete="off"
          invalid={!valid}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(props.value);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            const hex = normalizeHex(next.startsWith("#") ? next : `#${next}`);
            if (hex && /^#?[0-9a-fA-F]{6}$/.test(next.trim())) props.onChange(hex);
          }}
          className="w-[6.5rem]! shrink-0 font-code text-code"
        />
      </div>
      {!valid && focused ? (
        <p className="text-caption text-danger">{t("appearance.editor.hexInvalid")}</p>
      ) : null}
    </div>
  );
}

/** A section that opens and closes, with its body below. */
function Disclosure(props: {
  title: string;
  help: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={props.open}
        aria-controls={id}
        onClick={() => props.onOpenChange(!props.open)}
        className="flex items-center gap-1.5 rounded-control py-1 text-left text-body font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <ChevronRight
          className={cn(
            "size-4 text-muted transition-transform duration-(--duration-press) motion-reduce:transition-none",
            props.open ? "rotate-90" : "",
          )}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {props.title}
      </button>
      {props.open ? (
        <div id={id} className="flex flex-col gap-2 pl-5.5">
          <p className="text-small text-muted">{props.help}</p>
          {props.children}
        </div>
      ) : null}
    </section>
  );
}

/** Easy to read, or which pairs fail, with Fix. */
function Readability(props: { pairs: ContrastPair[]; fromCss?: boolean; onFix: () => void }) {
  const { pairs } = props;
  if (pairs.length === 0) {
    return (
      <div
        data-testid="readability"
        data-state="ok"
        className="flex items-start gap-2 rounded-card bg-surface-2 px-3 py-2.5"
      >
        <CircleCheck
          className="mt-0.5 size-4 shrink-0 text-success"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <div className="flex flex-col">
          <span className="text-small font-medium">{t("appearance.editor.readable")}</span>
          <span className="text-caption text-muted">{t("appearance.editor.readableHelp")}</span>
        </div>
      </div>
    );
  }
  const shown = pairs.slice(0, 3);
  return (
    <div
      data-testid="readability"
      data-state="fail"
      className="flex flex-col gap-2 rounded-card border border-warning/40 bg-surface-2 px-3 py-2.5"
    >
      <div className="flex items-start gap-2">
        <CircleAlert
          className="mt-0.5 size-4 shrink-0 text-warning"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="flex-1 text-small font-medium">
          {pairs.length === 1
            ? t("appearance.editor.notReadableOne")
            : t("appearance.editor.notReadable", { count: pairs.length })}
        </span>
        {props.fromCss ? null : (
          <Button
            variant="secondary"
            icon={<Wand2 className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={props.onFix}
            data-testid="readability-fix"
            title={t("appearance.editor.fixHelp")}
          >
            {t("appearance.editor.fix")}
          </Button>
        )}
      </div>
      {props.fromCss ? (
        <p data-testid="readability-css" className="pl-6 text-caption text-muted">
          {t("appearance.editor.notReadableCss")}
        </p>
      ) : null}
      <ul className="flex flex-col gap-1 pl-6">
        {shown.map((p) => (
          <li key={`${p.fg}/${p.bg}`} className="flex flex-wrap gap-x-2 text-caption">
            <span className="text-fg">{pairLabel(p)}</span>
            <span className="text-muted tabular-nums">
              {t("appearance.editor.ratio", { ratio: p.ratio.toFixed(2), min: p.min })}
            </span>
          </li>
        ))}
        {pairs.length > shown.length ? (
          <li className="text-caption text-muted">
            {t("appearance.editor.more", { count: pairs.length - shown.length })}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** The token that colours a clicked element: its text, its background, or its line. */
function tokenAt(el: Element, colors: ReturnType<typeof draftColors>): BaseToken | null {
  const style = getComputedStyle(el);
  const hasText = [...el.childNodes].some(
    (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
  );
  const tries: string[] = [];
  if (hasText || el instanceof SVGElement) tries.push(style.color);
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (parseCssColor(bg)) {
      tries.push(bg);
      break;
    }
  }
  if (Number.parseFloat(style.borderTopWidth) > 0) tries.push(style.borderTopColor);
  if (!hasText) tries.push(style.color);
  for (const value of tries) {
    const rgb = parseCssColor(value);
    const token = rgb ? nearestToken(colors, rgb) : null;
    if (token) return token;
  }
  return null;
}

const CSS_LIMIT_KB = 20;

/** Lines with keys that stay unique when two lines are the same. */
function keyed(lines: string[]): Array<{ key: string; line: string }> {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const n = (seen.get(line) ?? 0) + 1;
    seen.set(line, n);
    return { key: `${line}#${n}`, line };
  });
}

/** The docked editor's width. SettingsDialog pads its content by the same amount. */
export const EDITOR_WIDTH = "22rem";

export interface ThemeEditorProps {
  initial: EditorDraft;
  /** Beside the grid on the right edge of Settings, or a sheet at its bottom. */
  placement: "docked" | "sheet";
  onClose: () => void;
  /** Saves the theme. Resolves with it, or rejects with a message. */
  onSave: (draft: EditorDraft) => Promise<CustomTheme>;
}

export function ThemeEditor({ initial, placement, onClose, onSave }: ThemeEditorProps) {
  const [draft, setDraft] = useState(initial);
  const [advanced, setAdvanced] = useState(initial.mode !== "create");
  const [cssOpen, setCssOpen] = useState(initial.css !== "");
  const [picking, setPicking] = useState(false);
  const [flash, setFlash] = useState<BaseToken | null>(null);
  const [said, setSaid] = useState("");
  const [nameError, setNameError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const tokenInputs = useRef<Partial<Record<BaseToken, HTMLInputElement | null>>>({});
  const titleId = useId();
  const nameId = useId();

  const colors = useMemo(() => draftColors(draft), [draft]);
  const pairs = useMemo(() => failing(draft), [draft]);
  const css = useMemo(
    () => cleanThemeCss(draft.css, { colors, scheme: draft.scheme }),
    [draft.css, colors, draft.scheme],
  );
  // The theme's own colours pass, but the colours its CSS sets may not.
  const cssPairs = useMemo(
    () => (pairs.length > 0 ? [] : failingWithCss({ colors, scheme: draft.scheme }, css.tokens)),
    [pairs, colors, draft.scheme, css.tokens],
  );

  // The whole app shows the draft. Leaving puts the saved look back.
  useEffect(() => {
    showPreview({ name: draft.name, scheme: draft.scheme, colors, css: draft.css });
  }, [draft.name, draft.scheme, colors, draft.css]);
  useEffect(() => () => endPreview(), []);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const cancel = () => {
    endPreview();
    onClose();
  };

  // Esc cancels the editor (and stops picking) before the Settings dialog sees it.
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const inside = panel.current?.contains(document.activeElement);
      if (!inside && !picking) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (picking) setPicking(false);
      else cancelRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picking]);

  // Pick from the screen: the next click outside the editor finds the token that colours it.
  useEffect(() => {
    if (!picking) return;
    const root = document.documentElement;
    root.setAttribute("data-kivo-picking", "");
    const style = document.createElement("style");
    style.textContent = "html[data-kivo-picking] * { cursor: crosshair !important; }";
    document.head.appendChild(style);
    const block = (e: Event) => {
      const target = e.target as Element | null;
      if (!target || panel.current?.contains(target)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target || panel.current?.contains(target)) return;
      e.preventDefault();
      e.stopPropagation();
      const token = tokenAt(target, colors);
      setPicking(false);
      if (!token) {
        setSaid(t("appearance.editor.pickedNone"));
        return;
      }
      setAdvanced(true);
      setFlash(token);
      setSaid(t("appearance.editor.picked", { token: tokenName(token) }));
    };
    window.addEventListener("pointerdown", block, true);
    window.addEventListener("mousedown", block, true);
    window.addEventListener("click", onClick, true);
    return () => {
      root.removeAttribute("data-kivo-picking");
      style.remove();
      window.removeEventListener("pointerdown", block, true);
      window.removeEventListener("mousedown", block, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [picking, colors]);

  // After a pick: bring the token's row into view and put focus in its hex field.
  useEffect(() => {
    if (!flash) return;
    const input = tokenInputs.current[flash];
    input?.scrollIntoView({ block: "nearest" });
    input?.focus();
    const done = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(done);
  }, [flash]);

  const update = (next: EditorDraft) => {
    setSaveError(null);
    setDraft(next);
  };

  const save = async () => {
    const check = toSave(draft);
    if (!check.ok) {
      if (check.error === "name") {
        setNameError(true);
        nameRef.current?.focus();
      } else {
        setCssOpen(true);
        setSaveError(check.message ?? null);
      }
      return;
    }
    setSaving(true);
    try {
      await onSave(draft);
    } catch (e) {
      setSaveError(
        t("appearance.editor.saveFailed", { error: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setSaving(false);
    }
  };

  const onPanelKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void save();
    }
  };

  const source =
    draft.source.kind === "openvsx" ? `${draft.source.extensionId} ${draft.source.version}` : null;

  return (
    <aside
      ref={panel}
      aria-labelledby={titleId}
      data-testid="theme-editor"
      onKeyDown={onPanelKey}
      data-placement={placement}
      className={cn(
        "absolute z-30 flex flex-col overflow-hidden bg-(--sheet-ground) text-fg",
        placement === "docked"
          ? // Wide: the right edge of the Settings sheet, full height, beside the grid.
            "kv-fade inset-y-0 right-0 w-[22rem] shadow-[-1px_0_0_0_var(--border),-12px_0_32px_-16px_var(--shadow-color)]"
          : // Narrow: a sheet over the bottom of Settings.
            "kv-rise inset-x-0 bottom-0 max-h-[72%] rounded-t-sheet shadow-2",
      )}
    >
      <header className="flex items-center gap-2 border-b border-border py-2 pr-2 pl-4">
        <span className="size-7 shrink-0" aria-hidden="true">
          <SwatchArt
            colors={{ bg: colors.bg, surface: colors["surface-2"], accent: colors.accent }}
            className="size-7"
          />
        </span>
        <h4 id={titleId} className="min-w-0 flex-1 truncate text-body font-semibold">
          {t(TITLE[draft.mode])}
        </h4>
        <IconButton
          label={picking ? t("appearance.editor.pickStop") : t("appearance.editor.pick")}
          aria-pressed={picking}
          data-testid="theme-pick"
          onClick={() => setPicking((p) => !p)}
          className={picking ? "bg-surface-3 text-accent" : ""}
        >
          <Pipette className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
        <IconButton label={t("appearance.editor.close")} noTooltip onClick={cancel}>
          <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </header>

      <p role="status" aria-live="polite" className="sr-only">
        {picking ? t("appearance.editor.picking") : said}
      </p>
      {picking ? (
        <p className="border-b border-border bg-surface-2 px-4 py-2 text-small text-muted">
          {t("appearance.editor.picking")}
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        {source ? (
          <p className="text-caption text-muted">{t("appearance.editor.from", { source })}</p>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-small font-medium">
            {t("appearance.editor.name")}
          </label>
          <Input
            id={nameId}
            ref={nameRef}
            value={draft.name}
            maxLength={60}
            placeholder={t("appearance.editor.namePlaceholder")}
            invalid={nameError}
            aria-describedby={nameError ? `${nameId}-error` : undefined}
            onChange={(e) => {
              setNameError(false);
              update({ ...draft, name: e.target.value });
            }}
          />
          {nameError ? (
            <p id={`${nameId}-error`} className="text-caption text-danger">
              {t("appearance.editor.nameRequired")}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <span id={`${nameId}-look`} className="text-small font-medium">
            {t("appearance.editor.look")}
          </span>
          <div
            role="radiogroup"
            aria-labelledby={`${nameId}-look`}
            className="grid grid-cols-2 gap-1 rounded-control bg-surface-2 p-1"
          >
            {(["light", "dark"] as Scheme[]).map((scheme) => (
              <label
                key={scheme}
                className={cn(
                  "flex h-7 cursor-pointer items-center justify-center rounded-[calc(var(--radius-control)-2px)] text-small font-medium has-focus-visible:ring-2 has-focus-visible:ring-accent",
                  draft.scheme === scheme
                    ? "bg-surface-1 text-fg shadow-1"
                    : "text-muted hover:text-fg",
                )}
              >
                <input
                  type="radio"
                  name={`${nameId}-scheme`}
                  value={scheme}
                  checked={draft.scheme === scheme}
                  onChange={() => update(setScheme(draft, scheme))}
                  className="sr-only"
                />
                {t(scheme === "light" ? "appearance.editor.light" : "appearance.editor.dark")}
              </label>
            ))}
          </div>
        </div>

        <section className="flex flex-col gap-1">
          <h5 className="text-small font-medium">{t("appearance.editor.colors")}</h5>
          <p className="text-caption text-muted">{t("appearance.editor.colorsHelp")}</p>
          {(["bg", "accent"] as const).map((token) => (
            <ColorField
              key={token}
              token={token}
              value={colors[token]}
              onChange={(v) => update(setToken(draft, token, v))}
              flash={flash === token && !advanced}
              inputRef={(el) => {
                if (!advanced) tokenInputs.current[token] = el;
              }}
            />
          ))}
        </section>

        <Readability
          pairs={pairs.length > 0 ? pairs : cssPairs}
          fromCss={pairs.length === 0 && cssPairs.length > 0}
          onFix={() => update(fixDraft(draft))}
        />

        <Disclosure
          title={t("appearance.editor.advanced")}
          help={t("appearance.editor.advancedHelp")}
          open={advanced}
          onOpenChange={setAdvanced}
        >
          <div className="flex flex-col" data-testid="theme-advanced">
            {BASE_TOKENS.map((token) => (
              <ColorField
                key={token}
                token={token}
                value={colors[token]}
                changed={draft.overrides[token] !== undefined}
                onReset={() => update(resetToken(draft, token))}
                onChange={(v) => update(setToken(draft, token, v))}
                flash={flash === token}
                inputRef={(el) => {
                  tokenInputs.current[token] = el;
                }}
              />
            ))}
          </div>
        </Disclosure>

        {draft.importedCss ? (
          <section
            data-testid="imported-css"
            className="flex flex-col gap-2 rounded-card border border-warning/40 bg-(--card) p-3"
          >
            <div className="flex items-start gap-2">
              <CircleAlert
                className="mt-0.5 size-4 shrink-0 text-warning"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-small font-medium">
                  {t("appearance.editor.cssImportedTitle")}
                </span>
                <span className="text-caption text-muted">
                  {t("appearance.editor.cssImportedHelp")}
                </span>
              </div>
            </div>
            <Textarea
              readOnly
              rows={5}
              aria-label={t("appearance.editor.cssImportedTitle")}
              value={draft.importedCss}
              className="max-h-40 font-code text-code"
            />
            <div className="flex items-center justify-between gap-3 text-small">
              <span id={`${titleId}-use-css`}>{t("appearance.editor.cssImportedUse")}</span>
              <Switch
                aria-labelledby={`${titleId}-use-css`}
                checked={importedCssOn(draft)}
                data-testid="imported-css-switch"
                onCheckedChange={(on) => {
                  update(withImportedCss(draft, on));
                  if (on) setCssOpen(true);
                }}
              />
            </div>
          </section>
        ) : null}

        <Disclosure
          title={t("appearance.editor.css")}
          help={t("appearance.editor.cssHelp")}
          open={cssOpen}
          onOpenChange={setCssOpen}
        >
          <Textarea
            aria-label={t("appearance.editor.cssLabel")}
            value={draft.css}
            rows={6}
            spellCheck={false}
            maxLength={CSS_LIMIT_KB * 1024}
            invalid={css.error !== null}
            onChange={(e) => update({ ...draft, css: e.target.value })}
            className="font-code text-code"
          />
          <p className="text-caption text-muted tabular-nums">
            {t("appearance.editor.cssSize", {
              size: `${(new TextEncoder().encode(draft.css).length / 1024).toFixed(1)} KB`,
            })}
          </p>
          {css.error ? <p className="text-caption text-danger">{css.error}</p> : null}
          {css.dropped.length > 0 ? (
            <div data-testid="css-dropped" className="flex flex-col gap-1 text-caption">
              <p className="text-warning">{t("appearance.editor.cssDropped")}</p>
              <ul className="flex flex-col gap-0.5 pl-3 font-code text-muted">
                {keyed(css.dropped.slice(0, 12)).map(({ key, line }) => (
                  <li key={key} className="break-all">
                    {line}
                  </li>
                ))}
                {css.dropped.length > 12 ? (
                  <li>{t("appearance.editor.more", { count: css.dropped.length - 12 })}</li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </Disclosure>
      </div>

      <footer className="flex flex-col gap-2 border-t border-border px-4 py-3">
        {saveError ? (
          <p role="alert" className="text-caption text-danger">
            {saveError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="text" onClick={cancel}>
            {t("appearance.editor.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={saving}
            onClick={() => void save()}
            data-testid="theme-save"
          >
            {t("appearance.editor.save")}
          </Button>
        </div>
      </footer>
    </aside>
  );
}
