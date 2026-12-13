// This Mac apps (master plan 4.17): Notes, Reminders, Calendar, Contacts, Mail, and
// Messages, each an AppProvider for the apps gateway. Each tool runs one script file with
// osascript. Register them with `gateway.registerProvider`.

import type { AppProvider } from "@kivobot/app-gateway";
import { MAC_APPS } from "./apps";
import {
  EVENTKIT_ENTITIES,
  EventKitAppProvider,
  type EventKitOptions,
  type EventKitProviderOptions,
  eventKitHelper,
} from "./eventkit";
import { MacAppProvider, type MacProviderOptions } from "./provider";

export { MAC_APPS } from "./apps";
export {
  appNameIn,
  errorNumberIn,
  failureKind,
  permissionMessage,
  responsibleApp,
  type ScriptFailureKind,
} from "./errors";
export {
  CALL_TIMEOUT_MS,
  defaultRunner,
  inputIn,
  inputLine,
  libSource,
  MacAppProvider,
  type MacProviderOptions,
  prepareInput,
  SCRIPTS_DIR,
  STATUS_TIMEOUT_MS,
  scriptBody,
  scriptSource,
} from "./provider";
export {
  MAX_OUTPUT_BYTES,
  OSASCRIPT,
  OSASCRIPT_ARGV,
  osascriptRunner,
  processRunner,
  refusingRunner,
  type ScriptOutput,
  type ScriptRequest,
  type ScriptRunner,
} from "./runner";
export { type MacApp, type MacTool, SLOW_APP_CALL_TIMEOUT_MS } from "./spec";

export interface MacProvidersOptions extends MacProviderOptions {
  /**
   * Calendar and Reminders through KivoBot's EventKit helper (T44), with AppleScript as the
   * fallback. Without it, both use AppleScript only.
   */
  eventKit?: EventKitOptions & Pick<EventKitProviderOptions, "onPath" | "callTimeoutMs">;
}

/** One provider per This Mac app, sharing the same options. */
export function macProviders(options: MacProvidersOptions = {}): AppProvider[] {
  const { eventKit, ...shared } = options;
  const helper = eventKit ? eventKitHelper(eventKit) : null;
  return MAC_APPS.map((app) => {
    const applescript = new MacAppProvider(app, shared);
    const entity = EVENTKIT_ENTITIES[app.id];
    if (!helper || !entity) return applescript;
    return new EventKitAppProvider(app, {
      helper,
      entity,
      fallback: applescript,
      ...(shared.platform ? { platform: shared.platform } : {}),
      ...(eventKit?.onPath ? { onPath: eventKit.onPath } : {}),
      ...(eventKit?.callTimeoutMs ? { callTimeoutMs: eventKit.callTimeoutMs } : {}),
    });
  });
}
