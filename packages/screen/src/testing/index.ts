import type { ScreenInput } from "@kivobot/contracts";
import type { BrowserDriver, BrowserHandle, FieldInfo, Frame, LaunchOptions } from "../driver";

// @kivobot/screen/testing: a browser with no Chromium, for tests of the manager and the tools.
// A page is a map of refs to fields. `goto` asks `allowRequest` like the real route does, and
// fails the way Chromium does when it says no.

/** A field on a fake page. Its token is its ref, unless one is given. */
export type FakeField = Omit<FieldInfo, "token"> & { token?: string };

export interface FakePage {
  title: string;
  /** Refs on the page and what they are. */
  fields: Record<string, FakeField>;
  /** A ref that, when clicked, navigates here. */
  links?: Record<string, string>;
}

export class FakeHandle implements BrowserHandle {
  current = "about:blank";
  history: string[] = [];
  typed: Array<{ ref: string; text: string }> = [];
  pressed: string[] = [];
  inputs: ScreenInput[] = [];
  casting: ((frame: Frame) => void) | null = null;
  closed = false;
  /** The ref of the field with focus, for the password rule. */
  focused: string | null = null;

  constructor(
    readonly options: LaunchOptions,
    private readonly pages: Record<string, FakePage>,
  ) {}

  private page(): FakePage | null {
    return this.pages[this.current] ?? null;
  }

  async goto(url: string): Promise<void> {
    if (!(await this.options.allowRequest({ url, navigation: true }))) {
      throw new Error(`page.goto: net::ERR_BLOCKED_BY_CLIENT at ${url}`);
    }
    if (this.current !== "about:blank") this.history.push(this.current);
    this.current = url;
    this.options.onNavigated();
    this.casting?.({ data: "AAAA", width: 1280, height: 800 });
  }

  url(): string {
    return this.current;
  }

  async title(): Promise<string> {
    return this.page()?.title ?? "";
  }

  async snapshot(): Promise<string> {
    const page = this.page();
    if (!page) return "";
    return Object.entries(page.fields)
      .map(([ref, f]) => `- textbox "${f.label}" [ref=${ref}]${f.password ? " [password]" : ""}`)
      .join("\n");
  }

  async field(ref: string): Promise<FieldInfo | null> {
    const field = this.page()?.fields[ref];
    return field ? { ...field, token: field.token ?? ref } : null;
  }

  async focusedPassword(): Promise<FieldInfo | null> {
    if (this.focused === null) return null;
    const field = await this.field(this.focused);
    return field?.password ? field : null;
  }

  async click(ref: string): Promise<void> {
    const to = this.page()?.links?.[ref];
    // A real click does not fail when the navigation it starts is refused.
    if (to) return this.goto(to).catch(() => {});
    if (!this.page()?.fields[ref]) throw new Error(`locator.click: aria-ref=${ref} not found`);
  }

  async fill(ref: string, text: string): Promise<void> {
    this.typed.push({ ref, text });
  }

  async press(key: string): Promise<void> {
    this.pressed.push(key);
  }

  async back(): Promise<void> {
    this.current = this.history.pop() ?? "about:blank";
    this.options.onNavigated();
  }

  async screenshot(): Promise<Uint8Array> {
    return new Uint8Array([137, 80, 78, 71]);
  }

  async startScreencast(onFrame: (frame: Frame) => void): Promise<void> {
    this.casting = onFrame;
    onFrame({ data: "AAAA", width: 1280, height: 800 });
  }

  async stopScreencast(): Promise<void> {
    this.casting = null;
  }

  async input(input: ScreenInput): Promise<void> {
    this.inputs.push(input);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.options.onClosed();
  }
}

export class FakeDriver implements BrowserDriver {
  launched: FakeHandle[] = [];
  window = true;

  constructor(readonly pages: Record<string, FakePage> = {}) {}

  canOpenWindow(): boolean {
    return this.window;
  }

  async launch(options: LaunchOptions): Promise<BrowserHandle> {
    const handle = new FakeHandle(options, this.pages);
    this.launched.push(handle);
    return handle;
  }

  /** The handles that are still open. */
  open(): FakeHandle[] {
    return this.launched.filter((h) => !h.closed);
  }
}
