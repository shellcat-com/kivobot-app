import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useAppStore } from "../../state/store";
import { onPhoneListener, type PhoneAccess, phoneInfo } from "./api";
import { PairPage, takeCodeFromHash } from "./PairPage";

// The phone's way into the app (T54). main.tsx asks this first. On the Mac's own page it
// does nothing. On the phone listener, a phone that is not paired gets the pairing page
// instead of the app, and the app never opens its socket. A paired phone gets the app; if
// the Mac revokes it later, the page reloads into the pairing page.

const REVOKED_FLAG = "kivobot.phoneRevoked";

/** True when the pairing page was shown, so main.tsx must not start the app. */
export async function showPairingIfNeeded(root: HTMLElement | null): Promise<boolean> {
  if (!onPhoneListener()) return false;
  const code = takeCodeFromHash();
  const info = await phoneInfo();
  if (info?.paired) {
    safely(() => sessionStorage.removeItem(REVOKED_FLAG));
    watchForRevoke();
    watchForAccessChange(info.device?.access ?? null);
    return false;
  }
  if (!root) return true;
  const revoked = safely(() => sessionStorage.getItem(REVOKED_FLAG)) === "1";
  createRoot(root).render(
    <StrictMode>
      <PairPage
        fingerprint={info?.fingerprint ?? null}
        initialCode={code}
        revoked={revoked}
        onPaired={() => {
          safely(() => sessionStorage.removeItem(REVOKED_FLAG));
          window.location.replace("/");
        }}
      />
    </StrictMode>,
  );
  return true;
}

/** Once the socket reports signed out, asks whether this phone is still paired. */
function watchForRevoke(): void {
  let checking = false;
  useAppStore.subscribe((state) => {
    if (state.connection !== "signed_out" || checking) return;
    checking = true;
    void phoneInfo().then((info) => {
      checking = false;
      if (info && !info.paired) {
        safely(() => sessionStorage.setItem(REVOKED_FLAG, "1"));
        window.location.reload();
      }
    });
  });
}

/**
 * When the Mac changes what this phone may do, the Mac closes its socket. The page holds
 * what the old access let it see, so once the socket is back it asks what the access is
 * now and loads again if it changed.
 */
function watchForAccessChange(access: PhoneAccess | null): void {
  let wasOpen = false;
  let dropped = false;
  useAppStore.subscribe((state) => {
    if (state.connection !== "open") {
      dropped = wasOpen;
      return;
    }
    wasOpen = true;
    if (!dropped) return;
    dropped = false;
    void phoneInfo().then((info) => {
      if (info?.paired && info.device && info.device.access !== access) window.location.reload();
    });
  });
}

function safely<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}
