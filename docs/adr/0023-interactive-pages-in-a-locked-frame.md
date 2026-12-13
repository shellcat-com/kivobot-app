# ADR 0023: Interactive pages run in a locked frame on a separate local origin

Status: proposed, 2026-11-24 (T50). The lead approves it at merge.

## Decision

- A bot shares a file from its folder with `page_share`. Markdown, HTML, PDF, CSV, PNG, JPEG,
  GIF, and WebP can be pages. Nothing else, and no SVG this round.
- Markdown, CSV, and images come from the app's own origin
  (`GET /pages/:botId/:pageId/:version`, with the session cookie, `default-src 'none'; sandbox`)
  and are drawn by the app: Markdown through the safe Markdown component, CSV by our own small
  parser, images in an `<img>`.
- HTML and PDF come from a second listener, the **pages origin**: `127.0.0.1` on a port the
  system picks, addressed as `http://localhost:<port>`. The host name differs from the app's
  (`127.0.0.1`), so the app's session cookie is never sent to it, and it never reads or sets a
  cookie. It is never on the phone listener. The daemon keeps the port and takes the same one
  at the next start when it is free.
- The pages origin answers GET and HEAD only, only with `Host: localhost:<port>`, and only
  under `/v/<token>/` and `/w/<token>/`. A token is 128 random bits from `pages.frameUrl` or
  `pages.open`, for one page version, for one hour. Under `/v/`: the page itself and, for
  HTML, its other files. Both come from copies in the data folder, never from the bot's folder.
- **An HTML page's other files are copied with the version.** When a version is saved, the
  regular files in the page's folder and below are copied to `v<N>.files/` beside it: no
  links, no hidden files or folders, a fixed list of types, each within the page limits, the
  page's own folder first and by name, at most 50 files and 20 MB together. They count toward
  the bot's 200 MB and go with their version. A version is then one fixed thing: what the bot
  writes later is not served. Sharing the page again takes changed files as a new version; a
  change in the other files alone, found at a run's end, does not.
- **Reads from the bot's folder are checked twice.** Every step of the path is checked for
  links, the file is opened with `O_NOFOLLOW`, and with the file open the path is checked
  again: the file at the end of the link-free path must be the open one (same device and
  inode). A folder swapped for a link between the check and the open is refused.
- Every answer carries `default-src 'none'; script-src 'self' 'unsafe-inline';
  style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:;
  media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';
  object-src 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none';
  webrtc 'block'; frame-ancestors <daemon origin> <dev origins> <pages origin>;
  sandbox allow-scripts`, and `nosniff`, `no-referrer`, `no-store`,
  `cross-origin-opener-policy: same-origin`, `x-dns-prefetch-control: off`, and a
  permissions policy that turns off the camera, microphone, location, clipboard, USB, and
  payment.
- An HTML page shows in `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`: no
  `allow-same-origin`, no top navigation, no popups, no forms, no dialogs. Scripts run; the
  page reaches no network, no cookie, no KivoBot, and no other window.
- **The frame cannot leave the pages origin.** The app's own document is served with
  `content-security-policy: frame-src 'self' http://localhost:<pages port>` and no other
  directive. A browser checks every navigation of a frame against its parent's `frame-src`,
  so when a page sets `location`, adds a meta refresh, or has a link clicked, the browser
  refuses the new address before any request leaves. The app has one frame, the page frame,
  so it needs no `blob:` or `data:` there. The daemon sends the header on every answer that
  has no policy of its own. In dev and in the browser tests the Vite server serves the
  document, so it asks the daemon (`/healthz`) for the header each time and sends the same one.
- The app hears of a refused address (`securitypolicyviolation`) and also counts the frame's
  `load` events; a second one means the page went to another address. Either way the app
  removes the frame and says "This page tried to open another address, so KivoBot stopped it."
  with Load again. A window that was open before a restart on another pages port has the old
  port in its policy: the reader then says to reload the window.
- **Open in browser opens a wrapper, not the page.** `pages.open` hands macOS
  `http://localhost:<port>/w/<token>/<name>`: a document with no script and one frame, served
  with `default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'`.
  The frame holds the page from `/v/<token>/`, sandboxed as in the app. So in the browser too,
  the page cannot send its frame to another address. An HTML file is never opened from disk.
- **Open in browser for Markdown, CSV, and images opens the daemon's copy** of the version
  (mode 0600 in the data folder), never the file in the bot's folder, which the bot could swap
  for something else between the check and the open. As with `workspace.reveal`, only a type
  on the short safe list is opened, and not when the file names its own app; anything else is
  shown in Finder. Show in Finder only selects the bot's file. No phone may call `pages.open`,
  and the phone's page has no such buttons. A test daemon prints what it would open.
- A PDF answer has the same policy with `script-src 'none'` and without the `sandbox`
  directive, and its frame has no `sandbox` attribute. Chromium refuses to run its PDF viewer
  in a sandboxed frame (checked on Chromium 1248: a sandboxed frame shows the "blocked" page, a
  plain one shows the PDF). The PDF still comes from the other origin, so it cannot reach the
  app, and the policy keeps scripts off.
- **Page versions are copies of their own, not T39 checkpoints.** Checkpoints skip big
  folders and keep only 50 per bot. A page keeps `<data>/pages/<botId>/<pageId>/v<N>.<ext>`,
  listed in `<data>/pages/<botId>/pages.json`: at most 20 versions per page and 200 MB per bot.
  The oldest versions go first, never the newest of a page. This replaces the outline's "uses
  T39 checkpoints". Sharing the same path again, or a change found when one of the bot's runs
  ends (size or change time moved, and a different SHA-256), saves the next version. A file
  that is gone marks the card missing; earlier versions stay readable.
- **The Mac app.** `main.ts` prints `Pages <origin>` after the "Open" line (and, with
  `--reuse`, asks the running daemon for it with the launch secret). The app reads it from the
  daemon's output. Its navigation rule lets the window's frames load the pages origin.
- **What the Mac app's navigation handler sees.** WKWebView asks about the navigations of
  every frame, and wry 0.57 calls the handler for each, with the address only and no word on
  which frame asked (`wkwebview/navigation.rs`). So the app cannot tell a frame's navigation
  from the window's. The rule: once a page frame has loaded, any other address is refused and
  nothing opens. Before that, a stray link still opens in the browser, as before. The app's
  own links open new windows (`target=_blank`, `window.open`), which `on_new_window` sends to
  the browser either way. In the built app (2026-11-24) the app read the line
  (`KivoBot app: pages at http://localhost:<port>`) and opened nothing in the browser. Clicking
  through to the HTML page was not possible that day: the Mac's screen was locked, so the
  window could not be driven or captured. The lead should open the HTML fixture once in the
  app.
- **Print in the Mac app.** wry has no handler for a page's `window.print()`, so it does
  nothing there. In the app, Print opens the page in the browser for every kind.

## Reason

- The owner wants interactive pages (decision 2 of the round 3 packets), but a bot's HTML is
  untrusted. A separate origin keeps the page away from the app's DOM, storage, and session
  even if a sandbox flag were lost; the sandbox and the policy keep it away from the network
  and the window even if the origin rule were wrong. Each layer covers the other.
- A different host name, not only a different port, keeps the session cookie off: cookies
  ignore ports.
- Copies make versions independent of the workspace's size and of checkpoint pruning, and the
  limits keep the data folder small.

## What is left open

Closed by the security review of 2026-11-24 (lead decision): a page sending its own frame to an
outside address with data in that address. The parent's `frame-src` stops it in the app and in
the "Open in browser" wrapper. The browser test (Chromium 156, Playwright build 1248) has a
hostile page set `location`, add a meta refresh, and have a link clicked, each to a local test
server: the server got no request, in the app and in the wrapper. As a control, the same page
opened as a document of its own did reach the server.

Still open:

- **WebRTC.** The policy has `webrtc 'block'`, but Chromium 156 does not hold a page to it: in
  the same browser test the page's `RTCPeerConnection` sent STUN packets to a local UDP socket
  (10 packets over 8 loads; `.artifacts/t50/hostile-open-channels.txt`). A page can so send
  data in a STUN or TURN server's name (a DNS look-up and UDP packets) or in a TURN user name.
  Removing `RTCPeerConnection` with an injected script would not hold: a page can take a fresh
  one from a child frame it makes. WebKit was not run; assume the same. What a page can send
  is what it holds itself: the bot's own work. It has no access to KivoBot, no cookies, and
  no `fetch`. Closing this needs a browser switch (the Mac app's web view) or pages without
  scripts.
- **DNS look-ups.** `x-dns-prefetch-control: off` is sent. In the browser test the page's
  `dns-prefetch`, `preconnect`, `prefetch`, and `prerender` links opened no connection to the
  test server. The test uses an IP address, so it cannot see a DNS look-up on its own. The
  links are not stripped from the HTML: a script could add them again. WebKit was not run.
- **WebKit, in the Mac app.** That WKWebView holds a frame's later navigations to the parent's
  `frame-src` was not run in the built app. The app's own navigation rule (once a page frame
  has loaded, every other address is refused) stays as a second layer.
- **PDF links.** A PDF frame has no sandbox. A link clicked in a PDF is held to the parent's
  `frame-src` like any other navigation of the frame, in the app and in the wrapper. That was
  not tested: the test browser has no PDF viewer.
- **More than 50 other files.** Only the first 50 (the page's own folder first, by name) go
  with a version. A page that needs more shows without the rest.
- **A window open across a restart.** If the pages port changed, an open window cannot show
  HTML or PDF pages until it is reloaded; the reader says so.
- Public share links are not part of this. They come later, with their own ADR.

## Rejected

- `srcdoc` or a `blob:` frame: they inherit or blur the app's origin, and a policy is harder
  to hold on them.
- Rendering HTML as sanitised Markdown: it drops the scripts the owner asked for.
- Serving HTML from the app's own origin with `sandbox` alone: one missing header would put
  the page on the app's origin with its cookie.
- Using T39 checkpoints for versions (see above).
