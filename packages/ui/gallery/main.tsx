import "./gallery.css";
import { Bell, Copy, Pin, Search, Send, Settings, Trash2 } from "lucide-react";
import { type ReactNode, StrictMode, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  type Appearance,
  AVATAR_COLOR_NAMES,
  AVATAR_COLORS,
  AVATAR_SHAPE_NAMES,
  AVATAR_SHAPES,
  AVATAR_SIZES,
  Avatar,
  type AvatarColor,
  type AvatarShape,
  applyAppearance,
  Badge,
  BOT_STATE_WORDS,
  BOT_STATES,
  BotAvatar,
  Button,
  type ButtonVariant,
  Card,
  CHAT_WIDTHS,
  type ChatWidth,
  CONTRAST_MAX,
  CONTRAST_MIN,
  type ColorScheme,
  ContextMenu,
  DEFAULT_APPEARANCE,
  Dialog,
  IconButton,
  Input,
  Kbd,
  Menu,
  Popover,
  ScrollArea,
  Select,
  Skeleton,
  Slider,
  StatusDot,
  Switch,
  Tabs,
  Textarea,
  THEME_IDS,
  THEMES,
  type ThemeId,
  Toast,
  ToastProvider,
  Tooltip,
} from "../src/index.ts";

// ---------- URL state, so screenshots can open any combination ----------

const params = new URLSearchParams(globalThis.location.search);
const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const initialAppearance: Appearance = {
  ...DEFAULT_APPEARANCE,
  colorScheme: pick(params.get("scheme"), ["system", "light", "dark"] as const, "dark"),
  lightThemeId: pick(params.get("theme"), THEME_IDS, "kivo"),
  darkThemeId: pick(params.get("theme"), THEME_IDS, "kivo"),
  contrast: Number(params.get("contrast") ?? 1) || 1,
};
const initialAnimate = params.get("animate") !== "0";

// ---------- Layout helpers ----------

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 border-t border-border pt-6"
    >
      <div>
        <h2 id={`${id}-title`} className="text-section font-semibold">
          {title}
        </h2>
        {note ? <p className="text-small text-muted">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="text-caption text-faint">{label}</span>
      {children}
    </div>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-end gap-4">{children}</div>;
}

// ---------- Controls ----------

function ThemeCard({
  id,
  selected,
  onSelect,
}: {
  id: ThemeId;
  selected: boolean;
  onSelect: () => void;
}) {
  const theme = THEMES[id];
  const preview = (scheme: "light" | "dark") => {
    const set = theme[scheme];
    return (
      <span
        aria-hidden="true"
        className="relative inline-block size-9 rounded-full border border-border"
        style={{ background: set.bg }}
      >
        <span className="absolute inset-2 rounded-full" style={{ background: set["surface-2"] }} />
        <span
          className="absolute right-1 bottom-1 size-3 rounded-full"
          style={{ background: set.accent }}
        />
      </span>
    );
  };
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="flex w-36 flex-col items-start gap-2 rounded-card border border-border bg-surface-1 p-3 text-left hover:bg-surface-2 aria-pressed:border-accent aria-pressed:outline-1 aria-pressed:outline-accent"
    >
      <span className="flex gap-2">
        {preview("light")}
        {preview("dark")}
      </span>
      <span className="text-body font-medium">{theme.name}</span>
    </button>
  );
}

function Controls({
  appearance,
  setAppearance,
  animate,
  setAnimate,
}: {
  appearance: Appearance;
  setAppearance: (a: Appearance) => void;
  animate: boolean;
  setAnimate: (v: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Row>
        <Labelled label="Colour scheme">
          <Select
            aria-label="Colour scheme"
            value={appearance.colorScheme}
            onValueChange={(v) => setAppearance({ ...appearance, colorScheme: v as ColorScheme })}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        </Labelled>
        <Labelled label={`Contrast ${Math.round(appearance.contrast * 100)}%`}>
          <div className="flex items-center gap-2">
            <Slider
              aria-label="Contrast"
              aria-valuetext={`${Math.round(appearance.contrast * 100)}%`}
              min={CONTRAST_MIN * 100}
              max={CONTRAST_MAX * 100}
              step={5}
              value={Math.round(appearance.contrast * 100)}
              onValueChange={(v) => setAppearance({ ...appearance, contrast: v / 100 })}
            />
            <Button variant="text" onClick={() => setAppearance({ ...appearance, contrast: 1 })}>
              Reset
            </Button>
          </div>
        </Labelled>
        <Labelled label="Chat width">
          <Select
            aria-label="Chat width"
            value={appearance.chatWidth}
            onValueChange={(v) => setAppearance({ ...appearance, chatWidth: v as ChatWidth })}
            options={(Object.keys(CHAT_WIDTHS) as ChatWidth[]).map((w) => ({
              value: w,
              label: `${w[0]?.toUpperCase()}${w.slice(1)} ${CHAT_WIDTHS[w]} px`,
            }))}
          />
        </Labelled>
        <Labelled label="Animate avatars">
          <div className="flex h-8 items-center">
            <Switch aria-label="Animate avatars" checked={animate} onCheckedChange={setAnimate} />
          </div>
        </Labelled>
      </Row>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Theme</legend>
        {THEME_IDS.map((id) => (
          <ThemeCard
            key={id}
            id={id}
            selected={appearance.darkThemeId === id}
            onSelect={() => setAppearance({ ...appearance, lightThemeId: id, darkThemeId: id })}
          />
        ))}
      </fieldset>
    </div>
  );
}

// ---------- Avatar sections ----------

function AvatarSections({ animate }: { animate: boolean }) {
  const [size, setSize] = useState<number>(40);
  const [shape, setShape] = useState<AvatarShape>("fox");
  const [color, setColor] = useState<AvatarColor>("ember");
  return (
    <>
      <Section
        id="folds"
        title="Paper folds"
        note="Twelve folds in ten colours. Pick a size to see every combination at that size."
      >
        <Row>
          <Labelled label="Size">
            <Select
              aria-label="Avatar size"
              value={String(size)}
              onValueChange={(v) => setSize(Number(v))}
              options={AVATAR_SIZES.map((s) => ({ value: String(s), label: `${s} px` }))}
            />
          </Labelled>
        </Row>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-2">
            <thead>
              <tr>
                <th className="text-left text-caption font-medium text-faint">
                  <span className="sr-only">Fold</span>
                </th>
                {AVATAR_COLORS.map((c) => (
                  <th key={c} className="text-caption font-medium text-faint">
                    {AVATAR_COLOR_NAMES[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {AVATAR_SHAPES.map((s) => (
                <tr key={s}>
                  <th className="pr-2 text-left text-small font-medium text-muted">
                    {AVATAR_SHAPE_NAMES[s]}
                  </th>
                  {AVATAR_COLORS.map((c) => (
                    <td key={c} className="text-center" data-testid={`grid-${s}-${c}`}>
                      <BotAvatar
                        shape={s}
                        color={c}
                        size={size}
                        animate={animate}
                        label={`${AVATAR_SHAPE_NAMES[s]} ${AVATAR_COLOR_NAMES[c]}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="sizes"
        title="Sizes"
        note="24 px uses the simpler drawing. Every point sits on a whole pixel."
      >
        <div className="flex flex-col gap-3">
          {AVATAR_SHAPES.map((s) => (
            <div key={s} className="flex items-end gap-4">
              <span className="w-14 text-small text-muted">{AVATAR_SHAPE_NAMES[s]}</span>
              {AVATAR_SIZES.map((px) => (
                <BotAvatar
                  key={px}
                  shape={s}
                  color={AVATAR_COLORS[AVATAR_SHAPES.indexOf(s) % 10] ?? "ember"}
                  size={px}
                  animate={animate}
                />
              ))}
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="outline"
        title="Outline test"
        note="All twelve folds as solid shapes at 24 px, with no state and no colour. No two may be confused."
      >
        <div className="kv-silhouette flex flex-wrap gap-4 rounded-card bg-surface-1 p-4">
          {AVATAR_SHAPES.map((s) => (
            <div key={s} className="flex flex-col items-center gap-1">
              <BotAvatar shape={s} color="slate" size={24} animate={false} />
              <span className="text-caption text-faint">{AVATAR_SHAPE_NAMES[s]}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="states"
        title="States"
        note="Each state shows three ways at once: the flap, the lean, and the badge. Turn off Animate avatars to check that each still reads."
      >
        <Row>
          <Labelled label="Fold">
            <Select
              aria-label="Fold"
              value={shape}
              onValueChange={(v) => setShape(v as AvatarShape)}
              options={AVATAR_SHAPES.map((s) => ({ value: s, label: AVATAR_SHAPE_NAMES[s] }))}
            />
          </Labelled>
          <Labelled label="Colour">
            <Select
              aria-label="Colour"
              value={color}
              onValueChange={(v) => setColor(v as AvatarColor)}
              options={AVATAR_COLORS.map((c) => ({ value: c, label: AVATAR_COLOR_NAMES[c] }))}
            />
          </Labelled>
        </Row>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
          {BOT_STATES.map((state) => (
            <div
              key={state}
              className="flex flex-col items-center gap-3 rounded-card bg-surface-1 p-4"
              data-testid={`state-${state}`}
            >
              <BotAvatar
                shape={shape}
                color={color}
                state={state}
                size={64}
                animate={animate}
                label="Scout"
              />
              <div className="flex items-end gap-3">
                <BotAvatar shape={shape} color={color} state={state} size={40} animate={animate} />
                <BotAvatar shape={shape} color={color} state={state} size={24} animate={animate} />
              </div>
              <span className="text-small text-muted">{BOT_STATE_WORDS[state]}</span>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-2">
            <thead>
              <tr>
                <th className="sr-only">Fold</th>
                {BOT_STATES.map((st) => (
                  <th key={st} className="max-w-16 text-caption font-medium text-faint">
                    {BOT_STATE_WORDS[st]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {AVATAR_SHAPES.map((s, i) => (
                <tr key={s}>
                  <th className="pr-2 text-left text-small font-medium text-muted">
                    {AVATAR_SHAPE_NAMES[s]}
                  </th>
                  {BOT_STATES.map((st) => (
                    <td key={st} className="text-center">
                      <BotAvatar
                        shape={s}
                        color={AVATAR_COLORS[i % 10] ?? "ember"}
                        state={st}
                        size={40}
                        animate={animate}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="roster"
        title="In a roster"
        note="The primary bot carries a spark. Rows sit on the sidebar surface."
      >
        <div className="flex w-72 flex-col rounded-card bg-surface-1 p-1 [--avatar-ring:var(--surface-1)]">
          {(
            [
              ["Kivo", "crane", "teal", "working", "Running tests", true],
              ["Researcher", "fox", "ember", "waiting_approval", "Wants to run bun install", false],
              ["Writer", "kite", "violet", "thinking", "Drafting the summary", false],
              ["Scout", "whale", "sky", "done", "Found 12 sources", false],
              ["Night shift", "peak", "slate", "offline", "Engine is not running", false],
            ] as const
          ).map(([name, s, c, st, line, primary]) => (
            <div
              key={name}
              className="flex h-(--row-height) items-center gap-3 rounded-control px-2 hover:bg-surface-2"
            >
              <BotAvatar
                shape={s}
                color={c}
                state={st}
                size={40}
                isPrimary={primary}
                label={name}
                animate={animate}
              />
              <div className="min-w-0">
                <div className="truncate text-body font-medium">{name}</div>
                <div className="truncate text-small text-muted">{line}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="flex max-w-(--chat-width) flex-col gap-2">
          {AVATAR_COLORS.slice(0, 4).map((c) => (
            <div
              key={c}
              className="rounded-card px-3 py-2 text-body"
              style={{ background: `var(--bot-${c}-soft)` }}
            >
              A bot message tinted {AVATAR_COLOR_NAMES[c].toLowerCase()}.{" "}
              <span className="text-muted">Second line in muted text.</span>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

// ---------- Primitive sections ----------

const BUTTON_STATES = ["Rest", "Hover", "Pressed", "Focus", "Disabled", "Busy"] as const;
const VARIANTS: Array<[ButtonVariant, string]> = [
  ["primary", "Create bot"],
  ["secondary", "Hand off"],
  ["text", "Cancel"],
  ["danger", "Delete bot"],
];

const STEPS = Array.from({ length: 14 }, (_, i) => `Step ${i + 1}: read a file`);

function PrimitiveSections() {
  const [toastOpen, setToastOpen] = useState(false);
  const [switchOn, setSwitchOn] = useState(true);
  return (
    <>
      <Section
        id="buttons"
        title="Buttons"
        note="Hover, Pressed, and Focus are live here; the screenshots force those states."
      >
        <table className="border-separate border-spacing-2">
          <thead>
            <tr>
              <th className="sr-only">Variant</th>
              {BUTTON_STATES.map((s) => (
                <th key={s} className="text-left text-caption font-medium text-faint">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {VARIANTS.map(([variant, label]) => (
              <tr key={variant}>
                <th className="pr-2 text-left text-small font-medium text-muted">{variant}</th>
                {BUTTON_STATES.map((s) => (
                  <td key={s}>
                    <Button
                      variant={variant}
                      data-force={
                        s === "Hover"
                          ? "hover"
                          : s === "Pressed"
                            ? "active"
                            : s === "Focus"
                              ? "focus-visible"
                              : undefined
                      }
                      disabled={s === "Disabled"}
                      disabledReason={s === "Disabled" ? "Connect a provider first" : undefined}
                      busy={s === "Busy"}
                    >
                      {label}
                    </Button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <Row>
          <Labelled label="Large">
            <Button
              variant="primary"
              size="lg"
              icon={<Send className="size-4" strokeWidth={1.5} />}
            >
              Send
            </Button>
          </Labelled>
          <Labelled label="Icon buttons">
            <div className="flex gap-1">
              <IconButton label="Search">
                <Search className="size-4" strokeWidth={1.5} />
              </IconButton>
              <IconButton label="Settings" variant="secondary">
                <Settings className="size-4" strokeWidth={1.5} />
              </IconButton>
              <IconButton label="Notifications" data-force="focus-visible">
                <Bell className="size-4" strokeWidth={1.5} />
              </IconButton>
              <IconButton label="Pin" disabled disabledReason="Pinned bots are full">
                <Pin className="size-4" strokeWidth={1.5} />
              </IconButton>
            </div>
          </Labelled>
        </Row>
      </Section>

      <Section id="fields" title="Fields">
        <Row>
          <Labelled label="Rest">
            <Input aria-label="Name your bot" placeholder="Name your bot" />
          </Labelled>
          <Labelled label="Filled">
            <Input aria-label="Filled" defaultValue="Researcher" />
          </Labelled>
          <Labelled label="Focus">
            <Input aria-label="Focused" defaultValue="Scout" data-force="focus-visible" />
          </Labelled>
          <Labelled label="Invalid">
            <Input
              aria-label="Invalid"
              defaultValue="Kivo"
              invalid
              aria-describedby="invalid-help"
            />
            <span id="invalid-help" className="text-small text-danger">
              A bot named Kivo already exists. Pick another name.
            </span>
          </Labelled>
          <Labelled label="Disabled">
            <Input aria-label="Disabled" defaultValue="Read only" disabled />
          </Labelled>
        </Row>
        <Row>
          <Labelled label="Textarea">
            <Textarea
              aria-label="Instructions"
              placeholder="What should this bot always remember?"
              className="w-80"
            />
          </Labelled>
          <Labelled label="Prompt font">
            <Textarea
              aria-label="Message Kivo"
              prompt
              placeholder="Message Kivo"
              className="w-80"
            />
          </Labelled>
        </Row>
      </Section>

      <Section id="choices" title="Select, switch, slider, tabs">
        <Row>
          <Labelled label="Select">
            <Select
              aria-label="Runs on"
              defaultValue="claude"
              options={[
                { value: "claude", label: "Claude Code" },
                { value: "codex", label: "Codex" },
                { value: "opencode", label: "OpenCode" },
                { value: "gone", label: "Not installed", disabled: true },
              ]}
            />
          </Labelled>
          <Labelled label="Placeholder">
            <Select
              aria-label="Model"
              placeholder="Pick a model"
              options={[{ value: "a", label: "Model A" }]}
            />
          </Labelled>
          <Labelled label="Disabled">
            <Select
              aria-label="Effort"
              disabled
              defaultValue="m"
              options={[{ value: "m", label: "Medium" }]}
            />
          </Labelled>
          <Labelled label="Switch on, off, disabled">
            <div className="flex h-8 items-center gap-4">
              <Switch aria-label="Keep awake" checked={switchOn} onCheckedChange={setSwitchOn} />
              <Switch aria-label="Helpers" />
              <Switch aria-label="Locked" disabled defaultChecked />
            </div>
          </Labelled>
          <Labelled label="Slider">
            <Slider aria-label="Volume" defaultValue={40} />
          </Labelled>
        </Row>
        <Tabs.Root defaultValue="details" className="max-w-(--panel-width)">
          <Tabs.List aria-label="Bot panel">
            <Tabs.Trigger value="details">Details</Tabs.Trigger>
            <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
            <Tabs.Trigger value="routines">Routines</Tabs.Trigger>
            <Tabs.Trigger value="memory" disabled>
              Memory
            </Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="details" className="text-small text-muted">
            Runs on Claude Code. Asks before it changes files.
          </Tabs.Content>
          <Tabs.Content value="activity" className="text-small text-muted">
            Ran 2 commands, edited 1 file.
          </Tabs.Content>
          <Tabs.Content value="routines" className="text-small text-muted">
            No routines yet.
          </Tabs.Content>
        </Tabs.Root>
      </Section>

      <Section id="overlays" title="Menus, dialog, popover, tooltip, notice">
        <Row>
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button>Bot menu</Button>
            </Menu.Trigger>
            <Menu.Content align="start">
              <Menu.Group>
                <Menu.Item shortcut="⌘N">New conversation</Menu.Item>
                <Menu.Item icon={<Pin className="size-4" strokeWidth={1.5} />}>Pin</Menu.Item>
                <Menu.Sub>
                  <Menu.SubTrigger>Snooze</Menu.SubTrigger>
                  <Menu.SubContent>
                    <Menu.Item>Later today</Menu.Item>
                    <Menu.Item>Tomorrow, 9:00 AM</Menu.Item>
                  </Menu.SubContent>
                </Menu.Sub>
              </Menu.Group>
              <Menu.Separator />
              <Menu.Group>
                <Menu.Item icon={<Copy className="size-4" strokeWidth={1.5} />}>Copy</Menu.Item>
                <Menu.Item disabled>Rename…</Menu.Item>
              </Menu.Group>
              <Menu.Separator />
              <Menu.Item danger icon={<Trash2 className="size-4" strokeWidth={1.5} />}>
                Delete…
              </Menu.Item>
            </Menu.Content>
          </Menu.Root>

          <ContextMenu.Root>
            <ContextMenu.Trigger className="flex h-(--control-height) items-center rounded-control border border-dashed border-border-control px-3 text-small text-muted">
              Right-click here, or Shift+F10
            </ContextMenu.Trigger>
            <ContextMenu.Content>
              <ContextMenu.Item>Mark unread</ContextMenu.Item>
              <ContextMenu.Item>Details</ContextMenu.Item>
              <ContextMenu.Separator />
              <ContextMenu.Item danger>Delete…</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Root>

          <Dialog
            trigger={<Button>Open dialog</Button>}
            title="Delete Scout?"
            description="Scout's chat and memory will be removed. Its files stay where they are."
            footer={
              <>
                <Button variant="text">Cancel</Button>
                <Button variant="danger">Delete bot</Button>
              </>
            }
          >
            <Input aria-label="Type the name to confirm" placeholder="Scout" />
          </Dialog>

          <Popover trigger={<Button>Snooze…</Button>} label="Snooze until">
            <div className="flex flex-col gap-2">
              <span className="text-small text-muted">Snooze until</span>
              <Input aria-label="Snooze until" placeholder="sat 9am" />
            </div>
          </Popover>

          <Tooltip content="Search bots" open>
            <Button variant="text">Tooltip, held open</Button>
          </Tooltip>

          <Button onClick={() => setToastOpen(true)}>Show notice</Button>
        </Row>
        <Toast
          open={toastOpen}
          onOpenChange={setToastOpen}
          title="Scout is snoozed until tomorrow, 9:00 AM"
          action={{ label: "Undo", altText: "Undo snooze", onAction: () => setToastOpen(false) }}
        />
      </Section>

      <Section id="display" title="Cards, badges, keys, status, skeleton, scroll area, avatar">
        <div className="grid max-w-(--chat-width) grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-2">
          <Card
            title="Run bun test?"
            tone="needs-you"
            actions={
              <>
                <Button variant="primary">Allow once</Button>
                <Button>Always allow</Button>
                <Button variant="text">Deny</Button>
              </>
            }
          >
            Researcher wants to run{" "}
            <code className="font-code text-code">bun test packages/ui</code> in the KivoBot folder.
          </Card>
          <Card title="Allowed once">Ran bun test. 42 tests passed.</Card>
        </div>
        <Row>
          <Labelled label="Badges">
            <div className="flex gap-2">
              <Badge>12</Badge>
              <Badge>Free</Badge>
              <Badge tone="success">Connected</Badge>
              <Badge tone="warning">Needs you</Badge>
              <Badge tone="danger">Not signed in</Badge>
            </div>
          </Labelled>
          <Labelled label="Keys, Mac and other">
            <div className="flex gap-2">
              <Kbd keys="mod+k" platform="mac" />
              <Kbd keys="mod+shift+j" platform="mac" />
              <Kbd keys="mod+k" platform="other" />
              <Kbd>Esc</Kbd>
            </div>
          </Labelled>
          <Labelled label="Status">
            <div className="flex gap-4">
              <StatusDot tone="neutral" label="Checking" />
              <StatusDot tone="success" label="Connected" />
              <StatusDot tone="warning" label="Untested version" />
              <StatusDot tone="danger" label="Not signed in" />
            </div>
          </Labelled>
          <Labelled label="Avatar">
            <div className="flex gap-2">
              <Avatar name="Alex M" size={24} />
              <Avatar name="Alex M" size={32} />
              <Avatar name="Sam" size={40} />
            </div>
          </Labelled>
        </Row>
        <Row>
          <Labelled label="Skeleton">
            <div className="flex w-64 flex-col gap-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </Labelled>
          <Labelled label="Scroll area">
            <ScrollArea className="h-32 w-64 rounded-card bg-surface-1" label="Activity">
              <ul className="p-3 text-small text-muted">
                {STEPS.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            </ScrollArea>
          </Labelled>
        </Row>
      </Section>
    </>
  );
}

// ---------- App ----------

function Gallery() {
  const [appearance, setAppearance] = useState<Appearance>(initialAppearance);
  const [animate, setAnimate] = useState(initialAnimate);
  useLayoutEffect(() => {
    applyAppearance(appearance);
  }, [appearance]);
  return (
    <ToastProvider>
      <main className="mx-auto flex max-w-[1280px] flex-col gap-6 p-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-title font-semibold">KivoBot UI gallery</h1>
          <p className="text-small text-muted">
            Tokens, six themes, the primitives, and the paper-fold avatars. Every change applies at
            once.
          </p>
        </header>
        <Controls
          appearance={appearance}
          setAppearance={setAppearance}
          animate={animate}
          setAnimate={setAnimate}
        />
        <AvatarSections animate={animate} />
        <PrimitiveSections />
      </main>
    </ToastProvider>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Gallery />
    </StrictMode>,
  );
}
