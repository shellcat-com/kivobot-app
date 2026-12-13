import {
  dataScope,
  quoteForSecurity,
  runSecurity,
  type SecurityRunner,
  valueProblem,
} from "@kivobot/connections/secrets";

// The web search key (T52b, ADR 0025), in the macOS Keychain as a generic password: service
// `app.kivobot.websearch.<provider>`, account = a short hash of the data folder, so two
// KivoBot copies keep their own keys. Written through `security -i` on stdin, as T40's
// provider variables are, so it never shows in a process list. Nothing here logs it.

export const KEY_PROVIDER = "tavily";
export const KEYCHAIN_SERVICE = `app.kivobot.websearch.${KEY_PROVIDER}`;
const NOT_FOUND = 44;

export interface KeyStore {
  /** Saves or replaces the key. Throws with a plain reason when it cannot. */
  set(key: string): void;
  /** The key, or null when there is none or the Keychain did not answer. */
  get(): string | null;
  /** Deletes the key. A missing key is not an error. */
  remove(): void;
}

export function keychainKeyStore(dataDir: string, run: SecurityRunner = runSecurity): KeyStore {
  const account = dataScope(dataDir);
  const store: KeyStore = {
    set(key) {
      const problem = valueProblem(key);
      if (problem) throw new Error(problem.replace("A value", "The key"));
      const line = `${[
        "add-generic-password",
        "-U",
        "-s",
        quoteForSecurity(KEYCHAIN_SERVICE),
        "-a",
        quoteForSecurity(account),
        "-l",
        quoteForSecurity("KivoBot web search key"),
        "-w",
        quoteForSecurity(key),
      ].join(" ")}\n`;
      const result = run(["-i"], line);
      // `security -i` exits 0 even when a command fails, so read the key back.
      if (result.code !== 0 || store.get() !== key) {
        try {
          store.remove();
        } catch {
          // The caller reports the failure.
        }
        throw new Error("The Keychain did not save the key. Unlock the Keychain and try again.");
      }
    },
    get() {
      const result = run(["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"]);
      if (result.code !== 0) return null;
      return result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
    },
    remove() {
      const result = run(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account]);
      if (result.code !== 0 && result.code !== NOT_FOUND) {
        throw new Error("The Keychain did not remove the key. Unlock the Keychain and try again.");
      }
    },
  };
  return store;
}

/** A key in memory only: for tests and dev daemons that must not touch the Keychain. */
export function memoryKeyStore(): KeyStore {
  let value: string | null = null;
  return {
    set(key) {
      const problem = valueProblem(key);
      if (problem) throw new Error(problem.replace("A value", "The key"));
      value = key;
    },
    get: () => value,
    remove() {
      value = null;
    },
  };
}

/** Off a Mac there is no Keychain in this build (T55): a key cannot be saved. */
export function unavailableKeyStore(): KeyStore {
  return {
    set() {
      throw new Error("Saving a web search key needs the macOS Keychain.");
    },
    get: () => null,
    remove() {},
  };
}
