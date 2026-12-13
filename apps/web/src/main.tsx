import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { exchangeLaunchKey } from "./client/auth";
import { startSync } from "./client/sync";
import { showPairingIfNeeded } from "./features/phone/gate";
import { applyCachedAppearance, applyDefaultAppearance } from "./features/shell/appearance";
import "./features/shell/loadFeatures";
import { fixtureScenario } from "./fixtures/flag";
import "./styles/app.css";

// The cached look goes on before anything renders, so the page never flashes the wrong
// theme (master plan 8.7). A damaged cache must not stop the app from starting.
try {
  applyCachedAppearance();
} catch {
  applyDefaultAppearance();
}

await exchangeLaunchKey();
const root = document.getElementById("root");

// On the phone listener, a phone that is not paired gets the pairing page instead (T54).
if (!(await showPairingIfNeeded(root))) {
  const socket = startSync();

  // Dev only: fixture providers and a fixture sign-in terminal until T10 is merged.
  const scenario = fixtureScenario();
  if (scenario) {
    const { installFixtures } = await import("./fixtures/rpc");
    installFixtures(socket, scenario);
  }

  if (root) {
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
}
