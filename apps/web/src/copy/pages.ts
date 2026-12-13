// Copy for pages the bot can share (M2, T50): the page card in the chat and the reader.

const pages = {
  kind: {
    markdown: "Markdown",
    html: "HTML page",
    pdf: "PDF",
    csv: "Table",
    image: "Image",
  },
  card: {
    label: "Page",
    open: "Open",
    openLabel: "Open {title}",
    browser: "Open in browser",
    finder: "Show in Finder",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Could not copy",
    more: "More actions",
    updated: "Version {version} · Updated {time}",
    missing: "The file was moved or deleted. Earlier versions are still here.",
    noPreview: "{kind}. Open it to see the page.",
    previewFailed: "No preview. Open it to see the page.",
    nested: "Shared a page: {title}",
  },
  reader: {
    close: "Close",
    contents: "Contents",
    onThisPage: "On this page",
    print: "Print",
    version: "Version {version} of {latest} · {when}",
    versionItem: "Version {version} · {when}",
    versionsLabel: "Choose a version",
    today: "Today",
    yesterday: "Yesterday",
    when: "{day} {time}",
    loading: "Loading the page",
    failed: "This page could not be opened. {reason}",
    retry: "Try again",
    tooLarge: "This page is large to show here. Open it in a browser or in Finder.",
    rows: "Showing {shown} of {total} rows",
    columns: "Showing {shown} of {total} columns",
    emptyTable: "This table has no rows.",
    imageFit: "Show at actual size",
    imageActual: "Fit to the window",
    imageAlt: "{title}",
    frameNote: "This page runs in a closed box. It cannot reach the internet or KivoBot.",
    frameTitle: "Page: {title}",
    navigated: "This page tried to open another address, so KivoBot stopped it.",
    loadAgain: "Load again",
    stale: "KivoBot restarted, so this window cannot show the page yet. Reload the window.",
    reload: "Reload",
    missingVersion: "Version {version} is no longer kept.",
  },
  offline: "Waiting for KivoBot to reconnect.",
  openFailed: "Could not open it. {reason}",
};

export default pages;

declare module "./en" {
  interface CopyBook {
    pages: typeof pages;
  }
}
