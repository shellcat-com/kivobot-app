import { type Bot, SCREEN_LIMITS, type ScreenInput, type ScreenStatus } from "@kivobot/contracts";
import { Button, cn, IconButton, StatusDot, Switch } from "@kivobot/ui";
import { AppWindow, Hand, MonitorOff, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useId, useRef, type WheelEvent } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus, useSettings } from "../../hooks";
import { InlineError, ReadOnlyNote, Section } from "../panels/parts";
import { shell } from "../shell/store";
import { useScreenActions, useScreenStatus, useWatchFrames } from "./hooks";
import { buttonOf, keyInput, pointOnFrame } from "./input";
import type { ScreenFrame } from "./store";

// The Screen tab (M2, T42): the bot's own browser, live. A switch lets the bot use it; the
// view shows the page about 5 times a second while the tab is visible; Take over sends the
// user's clicks and keys to the page until Give back. The sites the bot may visit are listed
// under it, each with a remove button.

const VIEW_ASPECT = `${SCREEN_LIMITS.viewport.width} / ${SCREEN_LIMITS.viewport.height}`;

export interface ScreenViewProps {
  bot: Bot;
  status: ScreenStatus | null;
  frame: ScreenFrame | null;
  settingsOn: boolean;
  readOnly: boolean;
  busy: string | null;
  error: string | null;
  loadError: string | null;
  onRetry?: () => void;
  onEnabled?: (on: boolean) => void;
  onTakeOver?: () => void;
  onGiveBack?: () => void;
  onOpenWindow?: () => void;
  onClose?: () => void;
  onForget?: (site: string) => void;
  onInput?: (input: ScreenInput) => void;
  onOpenSettings?: () => void;
}

export function ScreenTab(props: { bot: Bot }) {
  const { bot } = props;
  const { settings } = useSettings();
  const online = useConnectionStatus().connection === "open";
  const { status, frame, error: loadError, reload } = useScreenStatus(bot.id);
  const actions = useScreenActions(bot.id);
  const live = status?.enabled === true && status.state === "open";
  useWatchFrames(bot.id, live);
  return (
    <ScreenView
      bot={bot}
      status={status}
      frame={frame}
      settingsOn={settings?.screen === true}
      readOnly={!online}
      busy={actions.busy}
      error={actions.error}
      loadError={loadError}
      onRetry={reload}
      onEnabled={(on) => void actions.setEnabled(on)}
      onTakeOver={() => void actions.control("user")}
      onGiveBack={() => void actions.control("bot")}
      onOpenWindow={() => void actions.openWindow()}
      onClose={() => void actions.close()}
      onForget={(site) => void actions.forget(site)}
      onInput={actions.input}
      onOpenSettings={() => shell().openSettings("browser")}
    />
  );
}

export function ScreenView(props: ScreenViewProps) {
  const { bot, status } = props;
  const name = bot.name;
  const switchId = useId();
  const helpId = useId();
  const available = status?.available ?? true;
  const botOn = status?.botEnabled ?? false;
  const usable = available && props.settingsOn && botOn;
  const disabled = props.readOnly || !available || !props.settingsOn || status === null;
  const userHas = status?.control === "user";
  const open = status?.state === "open";
  const inWindow = status?.state === "window";
  const busy = props.busy;

  return (
    <div className="flex flex-col gap-5" data-testid="screen-tab">
      {props.readOnly ? <ReadOnlyNote /> : null}
      {props.loadError ? (
        <InlineError
          text={t("screen.failed", { reason: props.loadError })}
          {...(props.onRetry ? { onRetry: props.onRetry } : {})}
        />
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor={switchId} className="text-body font-medium">
            {t("screen.switch", { name })}
          </label>
          <p id={helpId} className="text-small text-muted">
            {t("screen.switchHelp")}
          </p>
        </div>
        <Switch
          id={switchId}
          aria-describedby={helpId}
          checked={botOn}
          disabled={disabled || busy === "enabled"}
          data-testid="screen-switch"
          onCheckedChange={(on) => props.onEnabled?.(on)}
        />
      </div>

      {!available ? (
        <Notice icon="off" text={t("screen.unavailable")} testId="screen-unavailable" />
      ) : !props.settingsOn ? (
        <div className="flex flex-col items-start gap-2">
          <Notice icon="off" text={t("screen.offInSettings")} testId="screen-off-in-settings" />
          <Button onClick={props.onOpenSettings}>{t("screen.openSettings")}</Button>
        </div>
      ) : null}

      <section className="flex flex-col gap-2" aria-label={t("screen.view.label", { name })}>
        <PageView
          name={name}
          status={status}
          frame={open ? props.frame : null}
          usable={usable}
          interactive={usable && open && userHas && !props.readOnly}
          {...(props.onInput ? { onInput: props.onInput } : {})}
        />
        {status && (open || inWindow) ? (
          <div className="flex min-w-0 flex-col gap-1">
            <p className="truncate text-small" data-testid="screen-page-title">
              {status.title || status.url || ""}
            </p>
            {status.url ? (
              <p
                className="truncate font-code text-code text-muted"
                data-testid="screen-page-url"
                title={status.url}
              >
                {status.url}
              </p>
            ) : null}
            <StatusDot
              tone={userHas ? "warning" : "success"}
              label={
                inWindow
                  ? t("screen.who.window")
                  : userHas
                    ? t("screen.who.user")
                    : t("screen.who.bot", { name })
              }
            />
          </div>
        ) : null}

        {usable ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {inWindow ? (
              <Button
                variant="primary"
                busy={busy === "giveBack"}
                disabled={props.readOnly || busy !== null}
                onClick={props.onGiveBack}
                data-testid="screen-close-window"
              >
                {t("screen.closeWindow")}
              </Button>
            ) : userHas ? (
              <Button
                variant="primary"
                busy={busy === "giveBack"}
                disabled={props.readOnly || busy !== null}
                onClick={props.onGiveBack}
                data-testid="screen-give-back"
              >
                <Hand className="size-4" strokeWidth={1.5} aria-hidden="true" />
                {t("screen.giveBack")}
              </Button>
            ) : (
              <Button
                variant="primary"
                busy={busy === "takeOver"}
                disabled={props.readOnly || busy !== null}
                onClick={props.onTakeOver}
                data-testid="screen-take-over"
              >
                <Hand className="size-4" strokeWidth={1.5} aria-hidden="true" />
                {t("screen.takeOver")}
              </Button>
            )}
            {inWindow ? null : (
              <Button
                busy={busy === "window"}
                disabled={props.readOnly || busy !== null}
                onClick={props.onOpenWindow}
                title={t("screen.openWindowHelp")}
                data-testid="screen-open-window"
              >
                <AppWindow className="size-4" strokeWidth={1.5} aria-hidden="true" />
                {t("screen.openWindow")}
              </Button>
            )}
            {open ? (
              <Button
                variant="text"
                busy={busy === "close"}
                disabled={props.readOnly || busy !== null}
                onClick={props.onClose}
                data-testid="screen-close"
              >
                {t("screen.close")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {props.error ? (
          <InlineError text={t("screen.failed", { reason: props.error })} testId="screen-error" />
        ) : null}
        {status && usable ? (
          <p className="text-caption text-faint tabular-nums" data-testid="screen-open-count">
            {t("screen.openCount", { n: status.openCount, max: status.maxOpen })}
          </p>
        ) : null}
      </section>

      {status && botOn ? (
        <Section
          title={t("screen.sites.title")}
          help={t("screen.sites.help")}
          testId="screen-sites"
        >
          {status.sites.length === 0 ? (
            <p className="text-small text-muted">{t("screen.sites.empty")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {status.sites.map((site) => (
                <li
                  key={site}
                  className="flex min-h-8 items-center justify-between gap-2 rounded-control bg-surface-2 pr-1 pl-3"
                >
                  <span className="min-w-0 truncate font-code text-code">{site}</span>
                  <IconButton
                    label={t("screen.sites.forget", { site })}
                    disabled={props.readOnly || busy === `forget:${site}`}
                    onClick={() => props.onForget?.(site)}
                  >
                    <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </div>
  );
}

function Notice(props: { icon: "off"; text: string; testId: string }) {
  return (
    <p
      data-testid={props.testId}
      className="flex items-start gap-2 rounded-card bg-surface-2 px-3 py-2 text-small text-muted"
    >
      <MonitorOff className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      {props.text}
    </p>
  );
}

/**
 * The page itself. While the user has it, the view takes focus on click and passes pointer,
 * wheel, and key input on; Tab still moves focus out, so the keyboard is never trapped.
 */
function PageView(props: {
  name: string;
  status: ScreenStatus | null;
  frame: ScreenFrame | null;
  usable: boolean;
  interactive: boolean;
  onInput?: (input: ScreenInput) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const { status, frame, interactive } = props;
  const send = (input: ScreenInput) => props.onInput?.(input);
  const point = (event: { clientX: number; clientY: number }) => {
    const box = ref.current?.getBoundingClientRect();
    return box ? pointOnFrame(box, event.clientX, event.clientY) : null;
  };

  let empty: string | null = null;
  if (!props.usable) empty = t("screen.view.off", { name: props.name });
  else if (status?.state === "window") empty = t("screen.view.window");
  else if (status?.state !== "open") empty = t("screen.view.closed", { name: props.name });
  else if (!frame) empty = t("screen.view.starting");

  const handlers = interactive
    ? {
        tabIndex: 0,
        role: "application",
        "aria-roledescription": t("screen.view.label", { name: props.name }),
        "aria-label": t("screen.view.takenOver"),
        onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
          const at = point(event);
          if (!at) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture?.(event.pointerId);
          pressed.current = true;
          send({ kind: "mouse", action: "down", ...at, button: buttonOf(event.button) });
        },
        onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
          // Moves matter only while a button is down, for dragging and selecting.
          if (!pressed.current) return;
          const at = point(event);
          if (at) send({ kind: "mouse", action: "move", ...at });
        },
        onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
          if (!pressed.current) return;
          pressed.current = false;
          const at = point(event) ?? { x: 0, y: 0 };
          send({ kind: "mouse", action: "up", ...at, button: buttonOf(event.button) });
        },
        onWheel: (event: WheelEvent<HTMLDivElement>) => {
          const at = point(event);
          if (at) send({ kind: "wheel", ...at, dx: event.deltaX, dy: event.deltaY });
        },
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
          const input = keyInput(event);
          if (!input) return;
          event.preventDefault();
          send(input);
        },
        onContextMenu: (event: { preventDefault(): void }) => event.preventDefault(),
      }
    : {};

  return (
    <div
      ref={ref}
      data-testid="screen-view"
      data-live={frame ? "true" : "false"}
      data-interactive={interactive ? "true" : "false"}
      style={{ aspectRatio: VIEW_ASPECT }}
      className={cn(
        "relative w-full overflow-hidden rounded-card bg-surface-2",
        interactive
          ? "cursor-default touch-none outline-2 outline-offset-2 outline-warning focus-visible:outline-accent"
          : null,
      )}
      {...handlers}
    >
      {frame ? (
        <img
          src={frame.src}
          alt=""
          draggable={false}
          data-testid="screen-frame"
          className="pointer-events-none absolute inset-0 size-full select-none object-contain"
        />
      ) : null}
      {empty ? (
        <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-small text-muted">
          {empty}
        </p>
      ) : null}
      {interactive ? (
        <p className="pointer-events-none absolute right-2 bottom-2 left-2 truncate rounded-control bg-surface-1 px-2 py-1 text-caption text-muted">
          {t("screen.view.takeOverHint")}
        </p>
      ) : null}
    </div>
  );
}
