import type { Runtime } from "@kivobot/core";
import type { AttachmentFiles } from "./files";
import type { Snapshotter } from "./snapshot";

// Attachments and snapshots (T37). The daemon makes one `AttachmentFiles` and one
// `Snapshotter` at start and attaches them to the runtime, so the RPC handlers and the
// HTTP routes reach the same ones.

export interface AttachmentServices {
  files: AttachmentFiles;
  snapshots: Snapshotter;
}

const services = new WeakMap<Runtime, AttachmentServices>();

export function attachAttachments(runtime: Runtime, value: AttachmentServices): void {
  services.set(runtime, value);
}

export function attachmentsOf(runtime: Runtime): AttachmentServices | null {
  return services.get(runtime) ?? null;
}

export {
  AttachmentError,
  AttachmentFiles,
  type AttachmentProblem,
  isAttachmentId,
  isBotFolderId,
} from "./files";
export {
  SCREEN_SETTINGS_URL,
  SnapshotBusyError,
  type SnapshotPorts,
  Snapshotter,
  SnapshotUnsupportedError,
  systemSnapshotPorts,
} from "./snapshot";
