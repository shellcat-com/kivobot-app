import { type TauriInternals, tauriInternals } from "./index";

// Updates and start at login (T57), through the Mac app's commands
// (apps/desktop/src-tauri/src/commands.rs). In a browser tab there is no bridge, and the
// Settings rows that use these do not show.

export type UpdateState =
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "ready"
  | "failed";

export interface UpdateStatus {
  version: string;
  /** True when the app has an update address. */
  address: boolean;
  automatic: boolean;
  state: UpdateState;
  available: string | null;
  received: number;
  total: number | null;
  error: string | null;
  checkedAt: number | null;
  blocked: "translocated" | null;
}

export interface LoginStatus {
  enabled: boolean;
  available: boolean;
  reason: "translocated" | "noBundle" | "path" | null;
}

export interface AppControls {
  updates(): Promise<UpdateStatus>;
  check(): Promise<UpdateStatus>;
  install(): Promise<UpdateStatus>;
  restart(): Promise<void>;
  setAutomatic(on: boolean): Promise<UpdateStatus>;
  login(): Promise<LoginStatus>;
  setLogin(on: boolean): Promise<LoginStatus>;
}

export function appControls(tauri: TauriInternals): AppControls {
  const call = <T>(cmd: string, args?: Record<string, unknown>) =>
    tauri.invoke(cmd, args) as Promise<T>;
  return {
    updates: () => call("desktop_updates_status"),
    check: () => call("desktop_updates_check"),
    install: () => call("desktop_updates_install"),
    restart: () => call("desktop_updates_restart"),
    setAutomatic: (on) => call("desktop_updates_set_automatic", { on }),
    login: () => call("desktop_login_status"),
    setLogin: (on) => call("desktop_login_set", { on }),
  };
}

let override: AppControls | null | undefined;

/** The app's controls, or null in a browser tab. */
export function desktopControls(): AppControls | null {
  if (override !== undefined) return override;
  const tauri = tauriInternals();
  return tauri ? appControls(tauri) : null;
}

/** Tests only: pretend to be inside the app (or not, with null). undefined undoes it. */
export function setDesktopControlsForTest(controls: AppControls | null | undefined): void {
  override = controls;
}

/** "45%" while the size is known, else null. */
export function percent(received: number, total: number | null): string | null {
  if (!total || total <= 0) return null;
  return `${Math.min(100, Math.floor((received / total) * 100))}%`;
}
