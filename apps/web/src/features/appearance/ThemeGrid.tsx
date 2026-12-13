import type { Appearance, CustomTheme, CustomThemeDraft } from "@kivobot/contracts";
import {
  Button,
  customRef,
  Dialog,
  exportFileName,
  resolveLook,
  resolveScheme,
  type Scheme,
  THEME_IDS,
  THEMES,
  type TokenSet,
  toKivoThemeFile,
} from "@kivobot/ui";
import { Paintbrush, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { AddThemeDialog } from "./AddThemeDialog";
import { draftFrom, type EditorDraft, newDraft, toSave } from "./editorModel";
import type { Look } from "./live";
import { PickerSection } from "./PickerSection";
import { ThemeCard, type ThemeEntry } from "./ThemeCard";
import { EDITOR_WIDTH, ThemeEditor } from "./ThemeEditor";
import { downloadText, endPreview, slotsUsing } from "./themes";

/** How long Undo stays after a delete (T27 point 3). */
export const UNDO_MS = 8000;

type Slot = "lightThemeId" | "darkThemeId";
const slotOf = (scheme: Scheme): Slot => (scheme === "light" ? "lightThemeId" : "darkThemeId");

/** The built-in themes, then the user's own, oldest first. */
export function themeEntries(customs: Record<string, CustomTheme>): ThemeEntry[] {
  const builtIn: ThemeEntry[] = THEME_IDS.map((id) => ({
    ref: id,
    name: THEMES[id].name,
    looks: { light: THEMES[id].light, dark: THEMES[id].dark },
  }));
  const mine: ThemeEntry[] = Object.values(customs)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((theme) => ({
      ref: customRef(theme.id),
      name: theme.name,
      looks: { [theme.scheme]: theme.colors },
      custom: theme,
    }));
  return [...builtIn, ...mine];
}

/** At 1000 px and wider the editor docks on the right of Settings; below, it is a sheet. */
const DOCK_QUERY = "(min-width: 1000px)";

function dockQuery(): MediaQueryList | null {
  return typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(DOCK_QUERY) : null;
}

function useDocked(): boolean {
  const query = dockQuery;
  const [docked, setDocked] = useState(() => query()?.matches ?? true);
  useEffect(() => {
    const q = dockQuery();
    if (!q) return;
    const on = () => setDocked(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return docked;
}

/**
 * The Settings sheet the pane sits in, for the editor to dock into. While the editor is
 * docked the sheet's content is narrowed by its width (`--settings-dock`, read by
 * SettingsDialog), so the grid stays visible and usable beside it.
 */
function useSheet(
  inside: { current: HTMLElement | null },
  open: boolean,
  docked: boolean,
): HTMLElement | null {
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSheet(inside.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body);
  }, [inside]);
  useEffect(() => {
    if (!sheet || !open || !docked) return;
    sheet.style.setProperty("--settings-dock", EDITOR_WIDTH);
    return () => {
      sheet.style.removeProperty("--settings-dock");
    };
  }, [sheet, open, docked]);
  return sheet;
}

interface Notice {
  id: number;
  text: string;
  undo?: () => void;
}

/** A short line under the grid with an optional Undo. Leaves after UNDO_MS. */
function UndoNotice(props: { notice: Notice; onDone: () => void }) {
  const { notice, onDone } = props;
  // A new notice starts its own 8 seconds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: notice.id restarts the timer on purpose.
  useEffect(() => {
    const timer = setTimeout(onDone, UNDO_MS);
    return () => clearTimeout(timer);
  }, [notice.id, onDone]);
  return (
    <div
      role="status"
      data-testid="theme-notice"
      className="kv-rise sticky bottom-2 z-20 mt-3 flex items-center gap-3 rounded-card bg-surface-1 py-1.5 pr-1.5 pl-4 text-body shadow-2"
    >
      <span className="min-w-0 flex-1 truncate">{notice.text}</span>
      {notice.undo ? (
        <Button
          variant="text"
          onClick={() => {
            notice.undo?.();
            onDone();
          }}
        >
          {t("appearance.themes.undo")}
        </Button>
      ) : null}
      <Button variant="text" onClick={onDone}>
        {t("appearance.themes.dismiss")}
      </Button>
    </div>
  );
}

function errorText(e: unknown): string {
  return t("appearance.themes.failed", { error: e instanceof Error ? e.message : String(e) });
}

/** The draft a theme's fields make, for themes.save. */
function asDraft(theme: CustomTheme): CustomThemeDraft {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = theme;
  return rest;
}

/**
 * Themes (T27): the grid of swatches, Create theme and Add theme above it, the editor
 * beside it, and Delete with Undo.
 */
export function ThemesSection(props: { look: Look; labelId: string }) {
  const { look } = props;
  const a: Appearance = look.appearance;
  const customs = useAppStore((s) => s.customThemes);
  const entries = useMemo(() => themeEntries(customs), [customs]);
  const [editor, setEditor] = useState<{ key: number; draft: EditorDraft } | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<CustomTheme | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const scheme = resolveScheme(a.colorScheme);

  const say = (text: string, undo?: () => void) => setNotice({ id: Date.now(), text, undo });
  const clearNotice = useCallback(() => setNotice(null), []);
  const docked = useDocked();
  const section = useRef<HTMLDivElement>(null);
  const sheet = useSheet(section, editor !== null, docked);
  // The control that opened the editor gets focus back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const open = (draft: EditorDraft) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !active.closest("[data-testid='theme-editor']")) {
      opener.current = active;
    }
    setEditor({ key: Date.now(), draft });
  };
  const closeEditor = () => {
    setEditor(null);
    const back = opener.current;
    requestAnimationFrame(() => {
      if (back?.isConnected) back.focus();
      else section.current?.querySelector<HTMLElement>("button")?.focus();
    });
  };

  const pick = (s: Scheme, ref: string) => look.set(slotOf(s), ref);

  const applyBoth = (entry: ThemeEntry) => {
    const patch: Partial<Appearance> = {};
    if (entry.looks.light) patch.lightThemeId = entry.ref;
    if (entry.looks.dark) patch.darkThemeId = entry.ref;
    look.change({ appearance: patch });
  };

  const copy = (entry: ThemeEntry) => {
    const s: Scheme = entry.looks[scheme] ? scheme : entry.looks.light ? "light" : "dark";
    open(
      draftFrom(
        {
          name: t("appearance.themes.copyName", { name: entry.name }),
          scheme: s,
          colors: entry.looks[s] as TokenSet,
          css: entry.custom?.css ?? "",
          source: { kind: "created" },
        },
        { id: null, mode: "create" },
      ),
    );
  };

  const create = () => {
    const ref = scheme === "light" ? a.lightThemeId : a.darkThemeId;
    open(newDraft(scheme, resolveLook(ref, scheme).tokens as unknown as TokenSet));
  };

  const save = async (draft: EditorDraft): Promise<CustomTheme> => {
    const check = toSave(draft);
    if (!check.ok) throw new Error(check.message ?? t("appearance.editor.nameRequired"));
    const before = draft.id ? customs[draft.id] : undefined;
    const saved = await call("themes.save", check.draft);
    useAppStore.setState((s) => ({ customThemes: { ...s.customThemes, [saved.id]: saved } }));
    endPreview({ repaint: false });
    // A saved theme becomes the look for its scheme. If its look changed, the other look
    // stops using it: a dark theme cannot be the light look.
    const patch: Partial<Appearance> = { [slotOf(saved.scheme)]: customRef(saved.id) };
    if (before && before.scheme !== saved.scheme) {
      const old = slotOf(before.scheme);
      if (a[old] === customRef(saved.id)) patch[old] = "kivo";
    }
    look.change({ appearance: patch });
    closeEditor();
    return saved;
  };

  const remove = async (theme: CustomTheme) => {
    setDeleting(null);
    const slots = slotsUsing(a, theme.id);
    try {
      await call("themes.remove", { id: theme.id });
    } catch (e) {
      say(errorText(e));
      return;
    }
    useAppStore.setState((s) => {
      const { [theme.id]: _gone, ...rest } = s.customThemes;
      return { customThemes: rest };
    });
    if (slots.length > 0) {
      look.change({ appearance: Object.fromEntries(slots.map((slot) => [slot, "kivo"])) });
    }
    if (editor?.draft.id === theme.id) closeEditor();
    say(t("appearance.themes.deleted", { name: theme.name }), () => {
      call("themes.save", { ...asDraft(theme), id: theme.id })
        .then((back) => {
          useAppStore.setState((s) => ({ customThemes: { ...s.customThemes, [back.id]: back } }));
          if (slots.length > 0) {
            look.change({
              appearance: Object.fromEntries(slots.map((slot) => [slot, customRef(back.id)])),
            });
          }
          say(t("appearance.themes.undone", { name: back.name }));
        })
        .catch((e) => say(errorText(e)));
    });
  };

  return (
    <PickerSection
      title={t("appearance.themes.title")}
      help={t("appearance.themes.help")}
      labelId={props.labelId}
      actions={
        <>
          <Button
            icon={<Paintbrush className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={create}
            data-testid="theme-create"
          >
            {t("appearance.themes.create")}
          </Button>
          <Button
            icon={<Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={() => setAdding(true)}
            data-testid="theme-add"
          >
            {t("appearance.themes.add")}
          </Button>
        </>
      }
    >
      <div ref={section}>
        <fieldset
          aria-labelledby={props.labelId}
          data-testid="theme-grid"
          className="m-0 grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12.5rem),1fr))] gap-3 border-0 p-0"
        >
          {entries.map((entry) => (
            <ThemeCard
              key={entry.ref}
              entry={entry}
              lightRef={a.lightThemeId}
              darkRef={a.darkThemeId}
              onPick={pick}
              onUseAll={applyBoth}
              onCopy={copy}
              onEdit={(theme) => open(draftFrom(theme, { id: theme.id, mode: "edit" }))}
              onExport={(theme) => downloadText(exportFileName(theme.name), toKivoThemeFile(theme))}
              onDelete={setDeleting}
            />
          ))}
        </fieldset>
        {/* As a sheet the editor covers the bottom of Settings; this lets the grid scroll above it. */}
        {editor && !docked ? <div aria-hidden="true" className="h-[70dvh]" /> : null}
        {notice ? <UndoNotice notice={notice} onDone={clearNotice} /> : null}
      </div>
      {editor && sheet
        ? createPortal(
            <ThemeEditor
              key={editor.key}
              initial={editor.draft}
              placement={docked ? "docked" : "sheet"}
              onClose={closeEditor}
              onSave={save}
            />,
            sheet,
          )
        : null}

      <AddThemeDialog
        open={adding}
        onOpenChange={setAdding}
        onDraft={(draft) => {
          setAdding(false);
          open(draftFrom(draft, { id: null, mode: "add" }));
        }}
      />

      <Dialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title={t("appearance.themes.deleteTitle", { name: deleting?.name ?? "" })}
        closeLabel={t("appearance.add.close")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              {t("appearance.themes.deleteCancel")}
            </Button>
            <Button
              variant="danger"
              data-testid="theme-delete-confirm"
              onClick={() => {
                if (deleting) void remove(deleting);
              }}
            >
              {t("appearance.themes.deleteConfirm")}
            </Button>
          </>
        }
      >
        <p className="text-body">{t("appearance.themes.deleteBody")}</p>
      </Dialog>
    </PickerSection>
  );
}
