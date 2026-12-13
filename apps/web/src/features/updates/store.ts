import type { UpdateRow } from "@kivobot/contracts";
import { create } from "zustand";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { shell } from "../shell/store";

// The Updates dialog's state (M2, T51): the rows from the daemon, each row's live output,
// and the "bots are working" question. An update starts only from `startUpdates`, which only
// the Update and Update all buttons call.

/** The dialog keeps this many lines per row. The full output is in the daemon's log. */
export const OUTPUT_LINES = 2_000;
/** How long a finished row shows its success colour before it reads as plain text. */
export const SUCCESS_MS = 4_000;
export const KIVOBOT_ROW = "kivobot";

export interface WorkingPrompt {
  jobId: string;
  ids: string[];
  bots: string[];
}

export interface UpdatesState {
  /** null until the first answer. */
  rows: UpdateRow[] | null;
  checkedAt: string | null;
  jobId: string | null;
  output: Record<string, string[]>;
  /** Why the last check failed, or null. */
  checkError: string | null;
  loadError: string | null;
  checking: boolean;
  /** Rows the user just clicked, until the daemon's answer. */
  starting: string[];
  startError: string | null;
  working: WorkingPrompt | null;
  /** When each row became done, for the brief success colour. */
  doneAt: Record<string, number>;
  open: boolean;
  /** The row to show first, such as the provider whose Update button was clicked. */
  focusRow: string | null;
  /** The mounted dialog host that draws the dialog. Only one does. */
  host: number | null;
}

const initial: UpdatesState = {
  rows: null,
  checkedAt: null,
  jobId: null,
  output: {},
  checkError: null,
  loadError: null,
  checking: false,
  starting: [],
  startError: null,
  working: null,
  doneAt: {},
  open: false,
  focusRow: null,
  host: null,
};

export const useUpdates = create<UpdatesState>()(() => ({ ...initial }));

/** For tests. */
export function resetUpdates(): void {
  useUpdates.setState({ ...initial });
  hosts.length = 0;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function applyRows(rows: UpdateRow[], jobId: string | null): void {
  useUpdates.setState((s) => {
    const doneAt = { ...s.doneAt };
    for (const row of rows) {
      const before = s.rows?.find((r) => r.id === row.id)?.status;
      if (row.status === "done" && before !== "done") doneAt[row.id] = Date.now();
    }
    const working = s.working && jobId === s.working.jobId ? s.working : null;
    return { rows, jobId, doneAt, working };
  });
}

export async function loadUpdates(): Promise<void> {
  try {
    const res = await call("updates.list", {});
    applyRows(res.rows, res.jobId);
    useUpdates.setState({ checkedAt: res.checkedAt, loadError: null });
  } catch (e) {
    useUpdates.setState({ loadError: message(e) });
  }
}

/** Reads the newest versions again. It never installs anything. */
export async function checkUpdates(): Promise<void> {
  useUpdates.setState({ checking: true, checkError: null });
  try {
    const res = await call("updates.check", {}, { timeoutMs: 60_000 });
    applyRows(res.rows, res.jobId);
    useUpdates.setState({ checkedAt: res.checkedAt, loadError: null });
  } catch (e) {
    useUpdates.setState({ checkError: message(e) });
    void loadUpdates();
  } finally {
    useUpdates.setState({ checking: false });
  }
}

/** The user clicked Update or Update all. */
export async function startUpdates(ids: string[], stopRunning = false): Promise<void> {
  if (ids.length === 0) return;
  useUpdates.setState((s) => ({
    starting: [...new Set([...s.starting, ...ids])],
    startError: null,
    working: stopRunning ? null : s.working,
    // A new run's output starts empty.
    output: stopRunning
      ? s.output
      : { ...s.output, ...Object.fromEntries(ids.map((id) => [id, []])) },
  }));
  try {
    const res = await call("updates.start", { ids, stopRunning });
    useUpdates.setState({
      jobId: res.jobId,
      working:
        !stopRunning && res.waitingForBots.length > 0
          ? { jobId: res.jobId, ids, bots: res.waitingForBots }
          : null,
    });
  } catch (e) {
    useUpdates.setState({ startError: message(e) });
  } finally {
    useUpdates.setState((s) => ({ starting: s.starting.filter((id) => !ids.includes(id)) }));
  }
}

/** "Update when they finish": the job already waits for them. */
export function keepWaiting(): void {
  useUpdates.setState({ working: null });
}

export async function cancelUpdates(): Promise<void> {
  const jobId = useUpdates.getState().jobId;
  useUpdates.setState({ working: null });
  if (!jobId) return;
  try {
    await call("updates.cancel", { jobId });
  } catch (e) {
    useUpdates.setState({ startError: message(e) });
  }
}

let following = false;

/** Applies the live events. Started once, by register.ts. */
export function followUpdates(): () => void {
  if (following) return () => {};
  following = true;
  const off = onLive((event) => {
    if (event.type === "updates.changed") applyRows(event.rows, event.jobId);
    else if (event.type === "updates.output") {
      useUpdates.setState((s) => {
        const lines = [...(s.output[event.rowId] ?? []), event.line];
        if (lines.length > OUTPUT_LINES) lines.splice(0, lines.length - OUTPUT_LINES);
        return { output: { ...s.output, [event.rowId]: lines } };
      });
    }
  });
  return () => {
    following = false;
    off();
  };
}

/** Program rows with a newer version. KivoBot's own row is the Mac app's. */
export function availableRows(rows: UpdateRow[] | null): UpdateRow[] {
  return (rows ?? []).filter((r) => r.id !== KIVOBOT_ROW && r.status === "available");
}

// ---- where the dialog lives ----

const hosts: number[] = [];
let nextHost = 0;

export function newHostId(): number {
  return ++nextHost;
}

/**
 * A dialog host mounted. The first one still mounted draws the dialog. Without any,
 * `openUpdates` opens Settings → Updates, which shows the same rows.
 */
export function hostMounted(id: number): () => void {
  hosts.push(id);
  useUpdates.setState({ host: hosts[0] ?? null });
  return () => {
    const at = hosts.indexOf(id);
    if (at >= 0) hosts.splice(at, 1);
    useUpdates.setState({ host: hosts[0] ?? null });
  };
}

/** Opens the Updates dialog, at one row when given. */
export function openUpdates(rowId: string | null = null): void {
  if (hosts.length > 0) {
    useUpdates.setState({ open: true, focusRow: rowId });
    return;
  }
  useUpdates.setState({ focusRow: rowId });
  shell().openSettings("updates");
}

export function closeUpdates(): void {
  useUpdates.setState({ open: false, focusRow: null });
}

/** The full output of a row's last update, from the daemon's log. */
export async function fullOutput(rowId: string): Promise<string> {
  const res = await fetch(`/updates/log/${encodeURIComponent(rowId)}`, {
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}
