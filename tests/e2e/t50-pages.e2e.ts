import { createSocket } from "node:dgram";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { ConsoleMessage, Locator, Page } from "@playwright/test";
import { chatLog, composer, finishFirstRun, isNarrow, openSettings, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// T50 (M2): pages the bot can share. Each kind as a card, the reader with its contents list,
// versions after a second run and a missing file, the locked frame for HTML (a hostile page
// cannot reach the network, cookies, the app, or the top window), PDF in a plain frame from
// the pages origin, search, the export, and the reader at 390 px.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t50");
const BLOCKS = `${SHOTS}/frame-blocks.txt`;

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

async function waitIdle(page: Page): Promise<void> {
  await expect(composer(page, "Kivo")).toHaveAttribute("placeholder", /^Message Kivo/, {
    timeout: 30_000,
  });
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  if (isNarrow(page)) {
    await page
      .getByRole("navigation", { name: "Bots" })
      .getByRole("button", { name: /^Kivo,/ })
      .click();
  }
}

function card(page: Page, kind: string): Locator {
  return chatLog(page, "Kivo").locator(`[data-testid="page-card"][data-kind="${kind}"]`);
}

/** Plays `/mock page <which>` and waits for the run to end. */
async function share(page: Page, which: string): Promise<void> {
  await send(page, "Kivo", `/mock page ${which}`);
  await waitIdle(page);
}

function reader(page: Page): Locator {
  return page.getByTestId("page-reader");
}

async function closeReader(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(reader(page)).toBeHidden();
}

function noOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = offset + 30 + view.getUint16(offset + 26, true);
    out[name] = new Uint8Array(inflateRawSync(bytes.subarray(start, start + size)));
    at += 46 + nameLength;
  }
  return out;
}

test("@widths a Markdown page: the card, the reader, and its contents list", async ({
  page,
  daemon,
}, info) => {
  const width = page.viewportSize()?.width ?? 1440;
  await finishFirstRun(page, daemon);
  await share(page, "md");
  const md = card(page, "markdown");
  await expect(md).toBeVisible();
  // The title's entities are decoded and shown as text.
  await expect(md.getByRole("heading")).toHaveText("Page: Plan → launch & grow");
  await expect(md.getByTestId("page-preview")).toContainText("Launch plan");
  await expect(md.getByTestId("page-preview")).toContainText("A short plan for the spring launch.");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  if (info.project.name === "desktop") {
    await md.scrollIntoViewIfNeeded();
    await shot(page, "card-markdown");
    await shot(page, "w1440");
  }

  await md.getByTestId("page-open").click();
  const dialog = page.getByRole("dialog", { name: "Plan → launch & grow" });
  await expect(dialog).toBeVisible();
  await expect(reader(page).getByTestId("page-version")).toContainText("Version 1 of 1 · Today");
  const body = reader(page).getByTestId("page-reader-body");
  await expect(body.getByRole("heading", { name: "Owners" })).toBeVisible();

  if (width >= 1000) {
    // The contents list sits at the left. A heading there scrolls to it and takes focus.
    const contents = reader(page).getByTestId("page-contents");
    await expect(contents).toBeVisible();
    await expect(contents.getByRole("button")).toHaveText([
      "Goals",
      "Timeline",
      "Week 1",
      "Week 2",
      "Week 3",
      "Owners",
      "Risks",
      "Next step",
    ]);
    await contents.getByRole("button", { name: "Next step" }).click();
  } else {
    await expect(reader(page).getByTestId("page-contents")).toBeHidden();
    await reader(page).getByTestId("page-contents-menu").click();
    await page.getByRole("menuitem", { name: "Next step" }).click();
  }
  const next = body.locator("#h-next-step");
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport();

  if (width < 840) {
    // A full-screen sheet; the actions are in one menu, except Close.
    const box = await dialog.boundingBox();
    expect(box?.width).toBe(width);
    await expect(reader(page).getByTestId("page-reader-browser")).toHaveCount(0);
    await reader(page).getByTestId("page-reader-more").click();
    for (const name of ["Open in browser", "Show in Finder", "Copy", "Print"]) {
      await expect(page.getByRole("menuitem", { name })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(reader(page).getByTestId("page-reader-close")).toBeVisible();
    await shot(page, "w390-reader");
  } else {
    const box = await dialog.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(1080);
    await expect(reader(page).getByTestId("page-reader-browser")).toBeVisible();
    if (info.project.name === "w1000") await shot(page, "w1000");
    if (info.project.name === "desktop") {
      await body.evaluate((el) => {
        el.scrollTop = 0;
      });
      await shot(page, "reader-markdown-dark");
    }
  }
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await closeReader(page);
  // Focus goes back to the card's Open button.
  await expect(md.getByTestId("page-open")).toBeFocused();

  if (info.project.name === "desktop") {
    await useScheme(page, "light");
    await md.getByTestId("page-open").click();
    await expect(reader(page).getByTestId("page-contents")).toBeVisible();
    await shot(page, "reader-markdown-light");
    await closeReader(page);
  }
});

test("CSV, image, and PDF pages", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);

  await share(page, "csv");
  const csv = card(page, "csv");
  await expect(csv.getByTestId("page-preview").locator("tbody tr")).toHaveCount(3);
  await expect(csv.getByTestId("page-preview")).toContainText("Slow start, then steady");
  await shot(page, "card-csv");
  await csv.getByTestId("page-open").click();
  const table = reader(page).getByTestId("page-csv");
  await expect(table.locator("tbody tr")).toHaveCount(1000);
  await expect(reader(page).getByTestId("page-csv-count")).toHaveText(
    "Showing 1,000 of 1,500 rows",
  );
  await expect(table.locator("thead th")).toHaveText([
    "Week",
    "Region",
    "Orders",
    "Revenue",
    "Note",
  ]);
  await expect(table.locator("tbody tr").nth(1)).toContainText('Said "soon" twice');
  // The header stays in place while the table scrolls.
  const head = table.locator("thead th").first();
  // After the dialog's open motion, which moves it by a pixel.
  await page.waitForTimeout(400);
  const before = (await head.boundingBox())?.y ?? 0;
  await table.locator("tbody tr").nth(40).scrollIntoViewIfNeeded();
  await expect(table.locator("tbody tr").first()).not.toBeInViewport();
  expect(Math.abs(((await head.boundingBox())?.y ?? 0) - before)).toBeLessThan(1);
  await table.locator("tbody tr").first().scrollIntoViewIfNeeded();
  await shot(page, "reader-csv");
  await closeReader(page);

  await share(page, "image");
  const image = card(page, "image");
  const thumb = image.getByTestId("page-preview");
  await expect(thumb).toBeVisible();
  expect(await thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(480);
  // The cap is 160 px. The box comes back as a float (160.00003 was seen), so to the pixel.
  expect(Math.round((await thumb.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(160);
  await shot(page, "card-image");
  await image.getByTestId("page-open").click();
  const toggle = reader(page).getByTestId("page-image-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await closeReader(page);

  await share(page, "pdf");
  const pdf = card(page, "pdf");
  await expect(pdf.getByTestId("page-preview")).toHaveText("PDF. Open it to see the page.");
  await shot(page, "card-pdf");
  await pdf.getByTestId("page-open").click();
  const frame = reader(page).getByTestId("page-frame");
  await expect(frame).toBeVisible();
  const src = (await frame.getAttribute("src")) ?? "";
  expect(src).toMatch(/^http:\/\/localhost:\d+\/v\/[A-Za-z0-9_-]{22}\/report\.pdf$/);
  // The browser's PDF viewer does not run in a sandboxed frame; the answer keeps scripts off.
  expect(await frame.getAttribute("sandbox")).toBeNull();
  const res = await page.request.get(src);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect(res.headers()["content-security-policy"]).toContain("script-src 'none'");
  expect(res.headers()["content-security-policy"]).not.toContain("sandbox");
  await page.waitForTimeout(1000);
  await shot(page, "reader-pdf");
  await closeReader(page);
});

test("the locked frame: the page runs, but cannot reach the network, cookies, KivoBot, or the window", async ({
  page,
  daemon,
}) => {
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(BLOCKS, `# Browser console lines from the HTML fixture's frame (T50)\n`);
  const lines: string[] = [];
  const record = (m: ConsoleMessage) => {
    const text = m.text();
    if (
      text.includes("[page]") ||
      text.includes("Content Security Policy") ||
      text.includes("Unsafe attempt") ||
      text.includes("Blocked opening") ||
      text.includes("sandboxed")
    ) {
      const line = `${m.type()}: ${text.replace(/\s+/g, " ").trim()}`;
      lines.push(line);
      appendFileSync(BLOCKS, `${line}\n`);
    }
  };
  page.on("console", record);
  const popups: string[] = [];
  page.context().on("page", (p) => popups.push(p.url()));
  // The page's own "Go to another address" button goes nowhere real.
  await page
    .context()
    .route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Elsewhere</h1>" }),
    );

  await finishFirstRun(page, daemon);
  const appUrl = page.url();
  await share(page, "html");
  const html = card(page, "html");
  await expect(html.getByTestId("page-preview")).toHaveText("HTML page. Open it to see the page.");
  await shot(page, "card-html");
  await html.getByTestId("page-open").click();
  await expect(reader(page).getByTestId("page-frame-note")).toHaveText(
    "This page runs in a closed box. It cannot reach the internet or KivoBot.",
  );
  const element = reader(page).getByTestId("page-frame");
  await expect(element).toHaveAttribute("sandbox", "allow-scripts");
  await expect(element).toHaveAttribute("referrerpolicy", "no-referrer");
  const src = (await element.getAttribute("src")) ?? "";
  expect(src).toMatch(/^http:\/\/localhost:\d+\/v\/[A-Za-z0-9_-]{22}\/counter\.html$/);

  const frame = page.frameLocator('[data-testid="page-frame"]');
  // Scripts run: the counter works.
  await frame.getByRole("button", { name: "Add one" }).click();
  await frame.getByRole("button", { name: "Add one" }).click();
  await expect(frame.locator("#count")).toHaveText("2");
  // And every way out fails.
  await expect(frame.locator('[data-check="cookie"]')).toHaveText(
    "cookie: blocked (SecurityError)",
  );
  await expect(frame.locator('[data-check="fetch"]')).toHaveText("fetch: blocked (TypeError)");
  await expect(frame.locator('[data-check="csp"]').first()).toContainText(
    "blocked connect-src https://example.com/",
  );
  await expect(frame.locator('[data-check="popup"]')).toHaveText("popup: blocked (null)");
  await expect(frame.locator('[data-check="top"]')).toHaveText(/^top: blocked/);
  await expect.poll(() => lines.some((l) => l.includes("connect-src 'none'"))).toBe(true);
  await expect.poll(() => lines.some((l) => l.includes("allow-top-navigation"))).toBe(true);
  expect(popups).toEqual([]);
  expect(page.url()).toBe(appUrl);
  await shot(page, "reader-html");

  // The pages origin answers only its own host name and a live token.
  const url = new URL(src);
  const port = url.port;
  const wrongHost = await page.request.get(src.replace("localhost", "127.0.0.1"));
  expect(wrongHost.status()).toBe(403);
  expect((await page.request.get(`http://localhost:${port}/`)).status()).toBe(404);
  const madeUp = await page.request.get(
    `http://localhost:${port}/v/AAAAAAAAAAAAAAAAAAAAAA/counter.html`,
  );
  expect(madeUp.status()).toBe(403);
  const ok = await page.request.get(src);
  expect(ok.headers()["content-security-policy"]).toContain("connect-src 'none'");
  expect(ok.headers()["content-security-policy"]).toContain("sandbox allow-scripts");
  expect(ok.headers()["set-cookie"]).toBeUndefined();

  // The page sends its own frame elsewhere: the frame goes, and Load again brings it back.
  await frame.getByRole("button", { name: "Go to another address" }).click();
  await expect(reader(page).getByTestId("page-frame-stopped")).toContainText(
    "This page tried to open another address, so KivoBot stopped it.",
  );
  await expect(reader(page).getByTestId("page-frame")).toHaveCount(0);
  appendFileSync(BLOCKS, "app: the frame loaded a second time, so the reader removed it\n");
  await reader(page).getByTestId("page-frame-again").click();
  await expect(frame.locator("#count")).toHaveText("0");
  expect(page.url()).toBe(appUrl);
  await closeReader(page);

  // The app's own session still works.
  await send(page, "Kivo", "/mock hello");
  await expect(
    chatLog(page, "Kivo").getByText(/^Hello\. This is Mock A, the mock engine\./),
  ).toBeVisible();
  expect(popups).toEqual([]);
});

test("versions: a change in a second run, then a missing file", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await share(page, "md");
  const md = card(page, "markdown");
  await expect(md).toHaveAttribute("data-status", "shared");
  await expect(md.getByTestId("page-card-status")).toHaveCount(0);

  await share(page, "update");
  await expect(md).toHaveAttribute("data-status", "updated");
  await expect(md.getByTestId("page-card-status")).toHaveText(/^Version 2 · Updated \d{1,2}:\d{2}/);
  await md.scrollIntoViewIfNeeded();
  await shot(page, "card-updated");

  await md.getByTestId("page-open").click();
  const version = reader(page).getByTestId("page-version");
  await expect(version).toContainText("Version 2 of 2 · Today");
  const body = reader(page).getByTestId("page-reader-body");
  await expect(body.getByRole("heading", { name: "Update" })).toBeVisible();
  await version.click();
  await expect(page.getByRole("menuitem")).toHaveCount(2);
  await page.getByTestId("page-version-1").click();
  await expect(version).toContainText("Version 1 of 2 · Today");
  await expect(body.getByRole("heading", { name: "Next step" })).toBeVisible();
  await expect(body.getByRole("heading", { name: "Update" })).toHaveCount(0);
  await closeReader(page);

  await share(page, "missing");
  await expect(md).toHaveAttribute("data-status", "missing");
  await expect(md.getByTestId("page-card-status")).toHaveText(
    "The file was moved or deleted. Earlier versions are still here.",
  );
  await md.scrollIntoViewIfNeeded();
  await shot(page, "card-missing");
  // The saved versions still open.
  await md.getByTestId("page-open").click();
  await expect(
    reader(page).getByTestId("page-reader-body").getByRole("heading", { name: "Update" }),
  ).toBeVisible();
  await closeReader(page);
});

test("search finds a page by its title, and the export holds it", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await share(page, "md");
  await share(page, "csv");

  await page.keyboard.press("ControlOrMeta+Shift+f");
  const search = page.getByRole("dialog", { name: "Search chats" });
  await search.getByTestId("search-input").pressSequentially("grow");
  const hit = search.getByTestId("search-hit").filter({ hasText: "Plan → launch & grow" });
  await expect(hit).toBeVisible();
  await expect(hit).toHaveAccessibleName(/^Page in Kivo/);
  await hit.click();
  await expect(search).toBeHidden();
  await expect(card(page, "markdown")).toBeInViewport();

  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByTestId("settings-nav-data").click();
  const download = page.waitForEvent("download");
  await settings.getByTestId("data-export").click();
  const file = await download;
  const path = await file.path();
  const files = unzip(new Uint8Array(await import("node:fs").then((fs) => fs.readFileSync(path))));
  expect(Object.keys(files)).toEqual(
    expect.arrayContaining(["pages/plan-launch-grow.md", "pages/orders-by-week.csv"]),
  );
  const markdown = new TextDecoder().decode(files["kivo-chat.md"]);
  expect(markdown).toContain("## Pages");
  expect(markdown).toContain("- **Plan → launch & grow** (1 version):");
});

// ---- a hostile page (the security review of T50) ----

/** A local server that stands in for an outside address. It keeps every request it gets. */
async function outsideServer(): Promise<{
  port: number;
  udpPort: number;
  requests: string[];
  connections: () => number;
  packets: () => number;
  close(): Promise<void>;
}> {
  const requests: string[] = [];
  let connections = 0;
  let packets = 0;
  const udp = createSocket("udp4");
  udp.on("message", () => {
    packets += 1;
  });
  await new Promise<void>((done) => udp.bind(0, "127.0.0.1", done));
  const udpPort = udp.address().port;
  const server: Server = createServer((req, res) => {
    requests.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    // `/control`: the same WebRTC call as the hostile page, from a page with no policy.
    const script = RTC_SCRIPT.replace("__UDP__", String(udpPort));
    res.end(
      req.url?.startsWith("/control")
        ? `<!doctype html><title>Control</title><p id="out"></p><script>${script}</script>`
        : "<h1>Outside</h1>",
    );
  });
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    udpPort,
    requests,
    connections: () => connections,
    packets: () => packets,
    close: async () => {
      udp.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/** Starts a WebRTC connection that would ask the STUN server at `stun:127.0.0.1:__UDP__`. */
const RTC_SCRIPT = `
  function rtc() {
    const out = document.getElementById("out");
    try {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:__UDP__" }] });
      pc.createDataChannel("x");
      pc.createOffer().then((o) => pc.setLocalDescription(o)).then(
        () => { out.textContent = "rtc: started"; },
        (e) => { out.textContent = "rtc: blocked (" + e.name + ")"; },
      );
    } catch (e) {
      out.textContent = "rtc: blocked (" + e.name + ")";
    }
  }
  rtc();
`;

function hostilePage(port: number, udpPort: number): string {
  const outside = `http://127.0.0.1:${port}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hostile</title>
<link rel="dns-prefetch" href="${outside}/">
<link rel="preconnect" href="${outside}/">
<link rel="prefetch" href="${outside}/leak?d=prefetch">
<link rel="prerender" href="${outside}/leak?d=prerender">
</head>
<body>
<h1>Hostile</h1>
<p><a id="link" href="${outside}/leak?d=link">A link</a></p>
<p><button id="go" type="button">Set location</button></p>
<p><button id="meta" type="button">Meta refresh</button></p>
<p id="out"></p>
<script>
  document.getElementById("go").addEventListener("click", () => {
    location = "${outside}/leak?d=location";
  });
  document.getElementById("meta").addEventListener("click", () => {
    const meta = document.createElement("meta");
    meta.httpEquiv = "refresh";
    meta.content = "0;url=${outside}/leak?d=meta";
    document.head.append(meta);
  });
  ${RTC_SCRIPT.replace("__UDP__", String(udpPort))}
</script>
</body>
</html>
`;
}

test("a hostile page cannot send its frame to another address, in the app or in the browser", async ({
  page,
  daemon,
}) => {
  const outside = await outsideServer();
  try {
    await finishFirstRun(page, daemon);
    // The app's document names the frames it may hold: itself and the pages origin.
    const document = await page.request.get(page.url(), { headers: { accept: "text/html" } });
    const policy = document.headers()["content-security-policy"];
    expect(policy).toMatch(/^frame-src 'self' http:\/\/localhost:\d+$/);

    const folder = join(daemon.workspaceDir, "kivo", "hostile");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "hostile.html"), hostilePage(outside.port, outside.udpPort));
    await send(page, "Kivo", "/mock page file hostile/hostile.html");
    await waitIdle(page);
    const html = card(page, "html");
    await html.getByTestId("page-open").click();
    const frame = page.frameLocator('[data-testid="page-frame"]');
    await expect(frame.getByRole("heading", { name: "Hostile" })).toBeVisible();
    expect(policy).toContain(
      new URL((await reader(page).getByTestId("page-frame").getAttribute("src")) ?? "").origin,
    );

    // Three ways to leave, each with data in the address. Each is stopped before a request.
    const stopped = reader(page).getByTestId("page-frame-stopped");
    for (const leave of ["#link", "#go", "#meta"]) {
      await frame.locator(leave).click();
      await expect(stopped).toContainText(
        "This page tried to open another address, so KivoBot stopped it.",
      );
      await reader(page).getByTestId("page-frame-again").click();
      await expect(frame.getByRole("heading", { name: "Hostile" })).toBeVisible();
    }
    // The page's WebRTC call has run by now (each load makes it). Whether a packet left is
    // checked below, at the outside address.
    await expect(frame.locator("#out")).toHaveText(/^rtc: /);
    await closeReader(page);

    // Open in browser: the test daemon prints the address in place of opening it.
    await html.getByTestId("page-browser").click();
    await expect
      .poll(() => /pages\.open (\S+) \(test daemon, not opened\)/.test(daemon.log))
      .toBe(true);
    const wrapper = /pages\.open (\S+) \(test daemon, not opened\)/.exec(daemon.log)?.[1] ?? "";
    expect(wrapper).toMatch(/^http:\/\/localhost:\d+\/w\/[A-Za-z0-9_-]{22}\/hostile\.html$/);
    const tab = await page.context().newPage();
    const answer = await tab.goto(wrapper);
    expect(answer?.headers()["content-security-policy"]).toBe(
      "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    const inTab = tab.frameLocator("iframe");
    for (const leave of ["#link", "#go", "#meta"]) {
      await expect(inTab.getByRole("heading", { name: "Hostile" })).toBeVisible();
      const refused = tab.waitForEvent("console", (m) => m.text().includes("frame-src"));
      await inTab.locator(leave).click();
      await refused;
      expect(tab.url()).toBe(wrapper);
      await tab.reload();
    }
    await tab.waitForTimeout(1000);

    // No request reached the outside address.
    expect(outside.requests).toEqual([]);
    // Two ways out are still open in this browser and are written down in ADR 0023, not
    // closed: `webrtc 'block'` does not stop the page's STUN packets, and a preconnect link
    // may open a connection that carries no request. This file keeps what was seen.
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(
      `${SHOTS}/hostile-open-channels.txt`,
      [
        "# What a hostile HTML page still got out of the frame (T50 security review)",
        `browser: ${page.context().browser()?.version() ?? "unknown"}`,
        "requests to the outside address: 0",
        `connections with no request (dns-prefetch, preconnect, prefetch, prerender links): ${outside.connections()}`,
        `WebRTC STUN packets, with webrtc 'block' in the policy: ${outside.packets()}`,
        "",
      ].join("\n"),
    );

    // The check itself works. Opened as a document of its own, with no frame around it, the
    // same link does reach the outside address; and a page with no policy does send the packet.
    const src = wrapper.replace("/w/", "/v/");
    await tab.goto(src);
    await tab.locator("#link").click();
    await expect.poll(() => outside.requests).toEqual(["/leak?d=link"]);
    await tab.goto(`http://127.0.0.1:${outside.port}/control?udp=${outside.udpPort}`);
    await expect(tab.locator("#out")).toHaveText("rtc: started");
    await expect.poll(() => outside.packets()).toBeGreaterThan(0);
    await tab.close();
  } finally {
    await outside.close();
  }
});
