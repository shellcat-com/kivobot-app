// Notifications and the "needs you" badge (M2, T35). The seam with the Mac app (T36):
// `notify`, `registerNotifier`, `setBadge`, and `registerBadge`.

export type { NotifyMessage as KivoNotification } from "./notify";
export {
  type Badge,
  hasNativeNotifier,
  lookingAt,
  type Notifier,
  type NotifyKind,
  type NotifyMessage,
  notify,
  notifyTest,
  type PermissionState,
  permissionState,
  registerBadge,
  registerNotifier,
  requestPermission,
  setBadge,
} from "./notify";
export { changesToNotify, needsYouCount, watchStore } from "./watch";
