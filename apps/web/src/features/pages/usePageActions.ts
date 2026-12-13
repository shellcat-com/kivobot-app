import type { Bot, PageItem } from "@kivobot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { onPhoneListener } from "../phone/api";
import { fetchPageBlob, fetchPageText, inDesktopApp, openPage } from "./api";
import { printsHere } from "./logic";

// Open in browser, Show in Finder, Copy, and Print for a page (M2, T50), shared by the card
// and the reader. Copy copies the Markdown or CSV text, an image's file, or for HTML and PDF
// the file's path. Print prints Markdown and CSV from the reader; the rest, and everything in
// the Mac app (where `window.print()` does nothing), open in the browser to print.

const FLASH_MS = 1500;

/** An image on the clipboard as PNG, the one type every browser takes. */
async function asPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

export function usePageActions(page: PageItem, bot: Bot | null, version: number) {
  const { connection } = useConnectionStatus();
  const online = connection === "open";
  const [busy, setBusy] = useState<"browser" | "finder" | "copy" | "print" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const say = useCallback((text: string) => {
    setFlash(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }, []);

  const run = async (what: NonNullable<typeof busy>, fn: () => Promise<unknown>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(t("pages.openFailed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };

  const filePath = bot ? `${bot.workspacePath.replace(/\/$/, "")}/${page.path}` : page.path;

  return {
    online,
    /** False on a phone: Open in browser and Show in Finder act on the Mac's screen. */
    opensHere: typeof window === "undefined" || !onPhoneListener(),
    busy,
    flash,
    error,
    browser: () => run("browser", () => openPage(page.pageId, "browser", version)),
    finder: () => run("finder", () => openPage(page.pageId, "finder", version)),
    /** `text`: the page's text when the caller already has it. */
    copy: (text?: string) =>
      run("copy", async () => {
        try {
          if (page.pageKind === "markdown" || page.pageKind === "csv") {
            await navigator.clipboard.writeText(text ?? (await fetchPageText(page, version)));
          } else if (page.pageKind === "image") {
            const png = await asPng(await fetchPageBlob(page, version));
            await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
          } else {
            await navigator.clipboard.writeText(filePath);
          }
          say(t("pages.card.copied"));
        } catch {
          say(t("pages.card.copyFailed"));
        }
      }),
    print: () => {
      if (printsHere(page.pageKind) && !inDesktopApp()) {
        window.print();
        return;
      }
      void run("print", () => openPage(page.pageId, "browser", version));
    },
  };
}
