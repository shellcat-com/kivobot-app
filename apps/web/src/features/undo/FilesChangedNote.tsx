import type { Checkpoint, FileChange, NoteItem } from "@kivobot/contracts";
import { Button, cn, Dialog, Skeleton } from "@kivobot/ui";
import { File, FilePen, FileX } from "lucide-react";
import { useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { timeLabel } from "../chat/logic/format";
import type { ItemRendererProps } from "../chat/registry";
import { onPhoneListener } from "../phone/api";

// The run's summary row for files (T39): "Changed 3 files in the workspace." with Undo, and
// after an undo, "Put back 3 files ..." with Redo. The buttons open a preview of the files.

/** One request per bot and moment: every note of a chat shares it. */
const lists = new Map<string, Promise<Checkpoint[]>>();

export function loadCheckpoints(botId: string, stamp: string): Promise<Checkpoint[]> {
  const key = `${botId}|${stamp}`;
  let list = lists.get(key);
  if (!list) {
    list = call("checkpoints.list", { botId }).then((r) => r.checkpoints);
    lists.set(key, list);
    list.catch(() => lists.delete(key));
    if (lists.size > 50) lists.delete(lists.keys().next().value as string);
  }
  return list;
}

function useCheckpoint(item: NoteItem): { checkpoint: Checkpoint | null; loading: boolean } {
  const [state, setState] = useState<{ checkpoint: Checkpoint | null; loading: boolean }>({
    checkpoint: null,
    loading: true,
  });
  const stamp = item.updatedAt;
  useEffect(() => {
    let live = true;
    loadCheckpoints(item.botId, stamp).then(
      (list) => {
        if (live)
          setState({ checkpoint: list.find((c) => c.id === item.ref) ?? null, loading: false });
      },
      () => {
        if (live) setState({ checkpoint: null, loading: false });
      },
    );
    return () => {
      live = false;
    };
  }, [item.botId, item.ref, stamp]);
  return state;
}

/** One preview request per checkpoint and moment, shared by redraws of the same note. */
const previews = new Map<string, Promise<FileChange[]>>();

function loadFiles(id: string, stamp: string): Promise<FileChange[]> {
  const key = `${id}|${stamp}`;
  let files = previews.get(key);
  if (!files) {
    files = call("checkpoints.preview", { id }).then((r) => r.files);
    previews.set(key, files);
    files.catch(() => previews.delete(key));
    if (previews.size > 50) previews.delete(previews.keys().next().value as string);
  }
  return files;
}

/** A long path cut in the middle, so the file name at the end stays whole. */
export function middlePath(path: string, max = 48): string {
  if (path.length <= max) return path;
  const keep = max - 1;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const tail = Math.min(Math.max(name.length, Math.ceil(keep / 2)), keep - 8);
  return `${path.slice(0, keep - tail)}…${path.slice(-tail)}`;
}

/**
 * Whether this page may open the bot's files: only the Mac's own page, on a Mac. The daemon
 * opens them on the Mac's screen with macOS's own `open`, so a phone gets no buttons. A phone
 * is known by its listener, not its browser's name: an iPhone's also says "Mac".
 */
export function opensFilesHere(env: { protocol: string; userAgent: string }): boolean {
  return !onPhoneListener(env) && /Mac/.test(env.userAgent);
}

const OPENS_FILES =
  typeof window !== "undefined" &&
  typeof navigator !== "undefined" &&
  opensFilesHere({ protocol: window.location.protocol, userAgent: navigator.userAgent });

/**
 * The file types with an Open button: text, data, PDFs, and pictures that cannot hold a
 * script. The daemon holds the same list (apps/daemon/src/rpc/workspace.ts) and is the one
 * that enforces it: it shows any other file in Finder and never launches it.
 */
const OPENABLE = new Set([
  "md",
  "markdown",
  "txt",
  "csv",
  "tsv",
  "json",
  "log",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
]);

/** Whether a path ends in a file type that is safe to open. A name with no type is not. */
export function isOpenable(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && OPENABLE.has(name.slice(dot + 1).toLowerCase());
}

/** Rows shown before "Show N more". */
const FIRST_FILES = 10;

function FileRow(props: { botId: string; file: FileChange; onError: (text: string) => void }) {
  const { file } = props;
  const online = useAppStore((s) => s.connection === "open");
  const deleted = file.change === "restore";
  const Icon = deleted ? FileX : File;
  const run = (action: "open" | "reveal") =>
    call("workspace.reveal", { botId: props.botId, path: file.path, action }).catch((e: unknown) =>
      props.onError(
        t("replies.files.failed", {
          path: file.path,
          reason: e instanceof Error ? e.message : String(e),
        }),
      ),
    );
  const reason = online ? undefined : t("replies.files.offline");
  return (
    <li
      data-testid="changed-file"
      data-path={file.path}
      className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1"
    >
      <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
      <code title={file.path} className="min-w-0 flex-1 truncate font-code text-code text-fg">
        <span aria-hidden="true">{middlePath(file.path)}</span>
        <span className="sr-only">{file.path}</span>
      </code>
      {deleted ? (
        <span className="text-caption text-muted">{t("replies.files.deleted")}</span>
      ) : OPENS_FILES ? (
        <span className="flex items-center gap-1">
          {isOpenable(file.path) ? (
            <Button
              variant="text"
              aria-label={t("replies.files.openLabel", { path: file.path })}
              disabled={!online}
              disabledReason={reason}
              onClick={() => void run("open")}
            >
              {t("replies.files.open")}
            </Button>
          ) : null}
          <Button
            variant="text"
            aria-label={t("replies.files.revealLabel", { path: file.path })}
            disabled={!online}
            disabledReason={reason}
            onClick={() => void run("reveal")}
          >
            {t("replies.files.reveal")}
          </Button>
        </span>
      ) : null}
    </li>
  );
}

/**
 * The files a run changed (T49), up to 10 and then "Show N more". Each shows in Finder, and
 * a safe type also opens in its own app. A file the run deleted says so and has no buttons.
 */
function ChangedFiles(props: { botId: string; checkpoint: Checkpoint; stamp: string }) {
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = props.checkpoint.id;
  useEffect(() => {
    let live = true;
    loadFiles(id, props.stamp).then(
      (list) => {
        if (live) setFiles(list);
      },
      () => {
        if (live) setFiles([]);
      },
    );
    return () => {
      live = false;
    };
  }, [id, props.stamp]);
  if (files === null || files.length === 0) return null;
  const shown = all ? files : files.slice(0, FIRST_FILES);
  const more = files.length - shown.length;
  return (
    <div className="flex w-full flex-col gap-1" data-testid="changed-files">
      <ul aria-label={t("replies.files.title")} className="flex flex-col">
        {shown.map((f) => (
          <FileRow key={f.path} botId={props.botId} file={f} onError={setError} />
        ))}
      </ul>
      {more > 0 ? (
        <Button
          variant="text"
          className="self-start"
          data-testid="changed-files-more"
          onClick={() => setAll(true)}
        >
          {t("replies.files.more", { n: more })}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function PreviewDialog(props: {
  checkpoint: Checkpoint;
  redo: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { checkpoint, redo } = props;
  const [preview, setPreview] = useState<{ files: FileChange[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Files changed since the run that the user ticked to change back anyway. */
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!props.open) return;
    setPreview(null);
    setError(null);
    setTicked(new Set());
    call("checkpoints.preview", { id: checkpoint.id }).then(
      (r) => setPreview({ files: r.files, total: r.total }),
      (e: unknown) =>
        setError(
          t("undo.files.previewFailed", { reason: e instanceof Error ? e.message : String(e) }),
        ),
    );
  }, [props.open, checkpoint.id]);
  const empty = preview !== null && preview.total === 0;
  const chosen =
    preview?.files.filter((f) => f.refused === null && (!f.stale || ticked.has(f.path))).length ??
    0;
  const tick = (path: string, on: boolean) =>
    setTicked((all) => {
      const next = new Set(all);
      if (on) next.add(path);
      else next.delete(path);
      return next;
    });
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={redo ? t("undo.files.dialogRedo") : t("undo.files.dialogUndo")}
      description={
        <span className="[overflow-wrap:anywhere]">
          {t(redo ? "undo.files.dialogHelpRedo" : "undo.files.dialogHelp", {
            folder: checkpoint.workspacePath,
          })}
        </span>
      }
      closeLabel={t("undo.files.close")}
      footer={
        <>
          <Button variant="text" onClick={() => props.onOpenChange(false)}>
            {t("undo.files.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={preview === null || empty || chosen === 0}
            data-testid="files-confirm"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await call("checkpoints.restore", { id: checkpoint.id, include: [...ticked] });
                props.onOpenChange(false);
              } catch (e) {
                setError(
                  t("undo.files.failed", { reason: e instanceof Error ? e.message : String(e) }),
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {redo ? t("undo.files.confirmRedo") : t("undo.files.confirmUndo")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2" data-testid="files-preview">
        {preview === null && error === null ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">{t("undo.files.loading")}</span>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : null}
        {empty ? <p className="text-small text-muted">{t("undo.files.nothing")}</p> : null}
        {preview && preview.total > 0 ? (
          <ul className="flex max-h-72 flex-col overflow-y-auto rounded-control bg-surface-2 py-1">
            {preview.files.map((f) => (
              <li
                key={f.path}
                className="flex flex-col gap-1 px-3 py-1.5 text-small"
                data-testid="files-preview-row"
                data-stale={f.stale ? "true" : undefined}
                data-refused={f.refused === null ? undefined : "true"}
              >
                <div className="flex items-baseline justify-between gap-4">
                  <code
                    className={cn(
                      "min-w-0 font-code text-code [overflow-wrap:anywhere]",
                      f.refused !== null || (f.stale && !ticked.has(f.path)) ? "text-muted" : null,
                    )}
                  >
                    {f.path}
                  </code>
                  <span className="shrink-0 text-caption text-muted">
                    {f.refused !== null
                      ? t("undo.files.leftAlone")
                      : f.stale && !ticked.has(f.path)
                        ? t("undo.files.staysAsIs")
                        : t(`undo.files.change.${f.change}`)}
                  </span>
                </div>
                {f.refused !== null ? (
                  <p className="text-caption text-muted" data-testid="files-refused">
                    {f.refused}
                  </p>
                ) : f.stale ? (
                  <label className="flex items-start gap-2 text-caption text-fg">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 accent-(--accent)"
                      checked={ticked.has(f.path)}
                      data-testid="files-stale-tick"
                      onChange={(e) => tick(f.path, e.target.checked)}
                    />
                    <span>{t("undo.files.stale")}</span>
                  </label>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {preview && preview.total > preview.files.length ? (
          <p className="text-small text-muted">
            {t("undo.files.more", { n: preview.total - preview.files.length })}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** The note renderer for `files_changed`. */
export function FilesChangedNote({ item }: ItemRendererProps<"note">) {
  const { checkpoint, loading } = useCheckpoint(item);
  const [open, setOpen] = useState(false);
  const redo = checkpoint?.kind === "before_undo";
  let action: React.ReactNode = null;
  if (loading) action = null;
  else if (!checkpoint)
    action = <span className="text-caption text-muted">{t("undo.files.gone")}</span>;
  else if (checkpoint.restoredAt !== null)
    action = (
      <span className="text-caption text-muted" data-testid="files-state">
        {redo ? t("undo.files.redone") : t("undo.files.undoneRun")}
      </span>
    );
  else
    action = (
      <Button data-testid={redo ? "files-redo" : "files-undo"} onClick={() => setOpen(true)}>
        {redo ? t("undo.files.redo") : t("undo.files.undo")}
      </Button>
    );
  return (
    <div
      data-testid="note"
      data-note="files_changed"
      className="flex max-w-(--reading-width) flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-surface-2 px-3 py-2 text-small text-fg"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <FilePen
          className="mt-0.5 size-4 shrink-0 text-muted"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <span className="sr-only">
            {t("chat.note.label", { time: timeLabel(item.createdAt) })}{" "}
          </span>
          {item.text}
        </div>
      </div>
      {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      {checkpoint && checkpoint.restoredAt === null ? (
        <ChangedFiles botId={item.botId} checkpoint={checkpoint} stamp={item.updatedAt} />
      ) : null}
      {checkpoint && checkpoint.restoredAt === null ? (
        <PreviewDialog checkpoint={checkpoint} redo={redo} open={open} onOpenChange={setOpen} />
      ) : null}
    </div>
  );
}
