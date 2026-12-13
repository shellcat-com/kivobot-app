import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ContextMenu,
  Dialog,
  formatShortcut,
  IconButton,
  Input,
  Kbd,
  Menu,
  Popover,
  ScrollArea,
  Select,
  Skeleton,
  Slider,
  Switch,
  Tabs,
  Textarea,
  Toast,
  ToastProvider,
  Tooltip,
} from "../index.ts";
import { withoutOpeners } from "./Button.tsx";
import { StatusDot } from "./Display.tsx";
import { dismissGuard } from "./Overlay.tsx";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

describe("Button", () => {
  for (const variant of ["primary", "secondary", "text", "danger"] as const) {
    test(`${variant} renders with token classes only`, () => {
      const out = html(<Button variant={variant}>Create bot</Button>);
      expect(out).toContain("<button");
      expect(out).toContain('type="button"');
      expect(out).toContain("Create bot");
      expect(out).toContain("rounded-control");
    });
  }
  test("busy shows a spinner and is marked busy", () => {
    const out = html(<Button busy>Saving</Button>);
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain("kv-spinner");
  });
  test("disabled stays focusable and says why", () => {
    const out = html(
      <Button disabled disabledReason="Connect a provider first">
        Create bot
      </Button>,
    );
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toMatch(/\sdisabled=""/);
    expect(out).toContain("Connect a provider first");
    expect(out).toContain("aria-describedby");
  });
  test("the disabled reason is a sibling linked by id, not part of the button's name", () => {
    const out = html(
      <Button disabled disabledReason="Connect a provider first">
        Create bot
      </Button>,
    );
    const inside = out.slice(out.indexOf("<button"), out.indexOf("</button>"));
    expect(inside).toContain("Create bot");
    expect(inside).not.toContain("Connect a provider first");
    const id = /aria-describedby="([^"]+)"/.exec(inside)?.[1];
    expect(id).toBeTruthy();
    const after = out.slice(out.indexOf("</button>"));
    expect(after).toContain(`<span id="${id}" class="sr-only">Connect a provider first</span>`);
  });
  test("an inert button drops the handlers a Radix trigger opens with", () => {
    const props = { onPointerDown: () => {}, onKeyDown: () => {}, onFocus: () => {}, id: "t" };
    const kept = withoutOpeners(props);
    expect(Object.keys(kept).sort()).toEqual(["id", "onFocus"]);
  });
  test("IconButton has an accessible name", () => {
    expect(html(<IconButton label="Search">S</IconButton>)).toContain('aria-label="Search"');
  });
  test("IconButton is square with no side padding, at both sizes", () => {
    for (const size of ["md", "lg"] as const) {
      const out = html(
        <IconButton label="Send" size={size} noTooltip>
          S
        </IconButton>,
      );
      expect(out).toContain("px-0");
      expect(out).not.toMatch(/\bpx-[34]\b/);
      expect(out).toContain(
        size === "md" ? "size-(--control-height)" : "size-(--control-height-lg)",
      );
    }
  });
});

describe("fields", () => {
  test("Input marks invalid", () => {
    const out = html(<Input aria-label="Name" invalid />);
    expect(out).toContain('aria-invalid="true"');
    expect(out).toContain("border-border-control");
  });
  test("Textarea can use the prompt font", () => {
    expect(html(<Textarea aria-label="Message" prompt />)).toContain("font-prompt");
  });
  test("Select renders a combobox trigger", () => {
    const out = html(
      <Select
        aria-label="Runs on"
        defaultValue="a"
        options={[{ value: "a", label: "Claude Code" }]}
      />,
    );
    expect(out).toContain('role="combobox"');
    expect(out).toContain('aria-label="Runs on"');
  });
  test("Switch is a switch", () => {
    const out = html(<Switch aria-label="Keep awake" defaultChecked />);
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-checked="true"');
  });
  test("Slider renders its track and range", () => {
    const out = html(<Slider aria-label="Contrast" defaultValue={100} min={80} max={150} />);
    expect(out).toContain("bg-accent");
    expect(out).toContain("bg-border-control");
  });
});

describe("overlays and menus render their triggers", () => {
  test("Dialog", () => {
    const out = html(
      <Dialog trigger={<button type="button">Open</button>} title="Delete Scout?" />,
    );
    expect(out).toContain('aria-haspopup="dialog"');
  });
  test("a dialog that is not dismissible stops Esc and clicks outside", () => {
    expect(dismissGuard(true)).toBeUndefined();
    let stopped = 0;
    dismissGuard(false)?.({ preventDefault: () => stopped++ });
    expect(stopped).toBe(1);
  });
  test("Popover", () => {
    const out = html(<Popover trigger={<button type="button">Snooze</button>}>x</Popover>);
    expect(out).toContain('aria-haspopup="dialog"');
  });
  test("Menu", () => {
    const out = html(
      <Menu.Root>
        <Menu.Trigger>Bot menu</Menu.Trigger>
        <Menu.Content>
          <Menu.Item>Pin</Menu.Item>
        </Menu.Content>
      </Menu.Root>,
    );
    expect(out).toContain('aria-haspopup="menu"');
  });
  test("ContextMenu", () => {
    const out = html(
      <ContextMenu.Root>
        <ContextMenu.Trigger>Row</ContextMenu.Trigger>
      </ContextMenu.Root>,
    );
    expect(out).toContain("Row");
  });
  test("Tooltip wraps its trigger", () => {
    expect(
      html(
        <Tooltip content="Search bots">
          <button type="button">Search</button>
        </Tooltip>,
      ),
    ).toContain("Search");
  });
  test("Toast provider renders the notice region", () => {
    const out = html(
      <ToastProvider>
        <Toast title="Snoozed" />
      </ToastProvider>,
    );
    expect(out).toContain("Notifications");
  });
  test("Tabs mark the active tab", () => {
    const out = html(
      <Tabs.Root defaultValue="a">
        <Tabs.List aria-label="Panel">
          <Tabs.Trigger value="a">Details</Tabs.Trigger>
          <Tabs.Trigger value="b">Activity</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="a">One</Tabs.Content>
      </Tabs.Root>,
    );
    expect(out).toContain('role="tablist"');
    expect(out).toContain('aria-selected="true"');
  });
});

describe("display", () => {
  test("Card shows title, detail, and actions", () => {
    const out = html(
      <Card title="Run bun test?" actions={<button type="button">Allow once</button>}>
        detail
      </Card>,
    );
    expect(out).toContain("Run bun test?");
    expect(out).toContain("Allow once");
  });
  test("Badge with a tone carries words, not only colour", () => {
    expect(html(<Badge tone="danger">Not signed in</Badge>)).toContain("Not signed in");
  });
  test("Kbd prints shortcuts per system", () => {
    expect(formatShortcut("mod+shift+j", "mac")).toBe("⌘⇧J");
    expect(formatShortcut("mod+shift+j", "other")).toBe("Ctrl+Shift+J");
    expect(html(<Kbd keys="mod+k" platform="mac" />)).toContain("⌘K");
  });
  test("Skeleton is hidden from screen readers", () => {
    expect(html(<Skeleton />)).toContain('aria-hidden="true"');
  });
  test("ScrollArea with a label is a focusable region", () => {
    const out = html(<ScrollArea label="Activity">x</ScrollArea>);
    expect(out).toContain('aria-label="Activity"');
    expect(out).toContain('tabindex="0"');
  });
  test("Avatar falls back to initials", () => {
    const out = html(<Avatar name="Alex M" />);
    expect(out).toContain("AM");
    expect(out).toContain('aria-label="Alex M"');
  });
  test("StatusDot always has words", () => {
    const out = html(<StatusDot tone="warning" label="Needs you" showLabel={false} />);
    expect(out).toContain("sr-only");
    expect(out).toContain("Needs you");
  });
  test("StatusDot: each tone has its own shape, not only its own colour", () => {
    const mark = (tone: "neutral" | "success" | "warning" | "danger") => {
      const out = html(<StatusDot tone={tone} label="x" />);
      const cls = /<span aria-hidden="true" class="([^"]+)"/.exec(out)?.[1] ?? "";
      const shape = [
        cls.includes("rounded-full") ? "round" : "square",
        cls.includes("rotate-45") ? "turned" : "upright",
        cls.includes("border ") ? "ring" : "filled",
      ];
      return shape.join(" ");
    };
    const shapes = new Set(
      ["neutral", "success", "warning", "danger"].map((t) => mark(t as never)),
    );
    expect(shapes.size).toBe(4);
    expect(mark("danger")).toBe("square upright filled");
    expect(mark("success")).toBe("round upright filled");
  });
});

test("no component uses a fixed colour", async () => {
  const dirs = [new URL("./", import.meta.url), new URL("../avatar/", import.meta.url)];
  const offenders: string[] = [];
  for (const dir of dirs) {
    for (const name of await readdir(dir)) {
      if (!name.endsWith(".tsx") || name.endsWith(".test.tsx")) continue;
      const source = await Bun.file(new URL(name, dir)).text();
      const hits = source.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g);
      if (hits) offenders.push(`${name}: ${hits.join(", ")}`);
    }
  }
  expect(offenders).toEqual([]);
});
