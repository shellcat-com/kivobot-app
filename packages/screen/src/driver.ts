import type { ScreenInput } from "@kivobot/contracts";

// The browser as the screen manager sees it. `playwright.ts` drives the cached Chromium;
// `testing/` has a fake for tests that need no browser.

export interface LaunchOptions {
  /** The bot's persistent profile folder. */
  profileDir: string;
  /** Where Chromium writes a download before the manager moves it. */
  downloadsDir: string;
  /** In its own window on the Mac, for the user. Otherwise in the background. */
  headed: boolean;
  viewport: { width: number; height: number };
  /** The SOCKS5 proxy every connection goes through, such as socks5://127.0.0.1:50123. */
  proxyServer: string;
  /**
   * Called for every web request before it goes out. `navigation` is true for the top page
   * itself. false refuses it.
   */
  allowRequest(request: { url: string; navigation: boolean }): Promise<boolean>;
  /** A page started a download. Chromium writes it to `downloadsDir`, the daemon's scratch folder. */
  onDownload(download: Download): void;
  /** A page asked for a file to upload. It was given none. */
  onUploadRefused(): void;
  /** The top page moved to another address, or its title changed. */
  onNavigated(): void;
  /** The browser closed by itself, or the user closed its window. */
  onClosed(): void;
}

export interface Frame {
  /** A JPEG, base64. */
  data: string;
  width: number;
  height: number;
}

/** A download, as the manager takes it over. */
export interface Download {
  /** The name the site suggested. Never trusted as a path. */
  name: string;
  /** Waits for the download to finish; its file in the scratch folder, or null when it failed. */
  path(): Promise<string | null>;
  /** Deletes the scratch file. */
  discard(): Promise<void>;
}

/** What a ref from the last snapshot points at, for the password rule. null: not on the page. */
export interface FieldInfo {
  /** A password field now, or one that was a password field at any time it was seen. */
  password: boolean;
  label: string;
  /** Stays the same for one element while its page lives, so a grant covers that field only. */
  token: string;
}

export interface BrowserHandle {
  goto(url: string): Promise<void>;
  url(): string;
  title(): Promise<string>;
  /** The accessibility tree as text, with refs such as [ref=e3]. */
  snapshot(): Promise<string>;
  field(ref: string): Promise<FieldInfo | null>;
  /**
   * The element with focus, in any frame and inside shadow roots, when it is or was a password
   * field. null otherwise.
   */
  focusedPassword(): Promise<FieldInfo | null>;
  click(ref: string): Promise<void>;
  /** Replaces the field's text. */
  fill(ref: string, text: string): Promise<void>;
  press(key: string): Promise<void>;
  back(): Promise<void>;
  /** A PNG of the visible page. */
  screenshot(): Promise<Uint8Array>;
  startScreencast(onFrame: (frame: Frame) => void): Promise<void>;
  stopScreencast(): Promise<void>;
  input(input: ScreenInput): Promise<void>;
  close(): Promise<void>;
}

export interface BrowserDriver {
  launch(options: LaunchOptions): Promise<BrowserHandle>;
  /** Whether a sign-in window can be opened. */
  canOpenWindow(): boolean;
}
