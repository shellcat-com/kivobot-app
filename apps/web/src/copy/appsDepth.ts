// Copy for Apps depth (M2, T45): finding servers in the MCP registry, and apps whose
// sign-in needs a client id or KivoBot's client file.

const appsDepth = {
  findMore: "Find more apps",
  findMoreHint: "Search the MCP registry",
  emptyRegistry: "Search the MCP registry for “{query}”",
  registry: {
    title: "Find more apps",
    intro:
      "Servers from the official MCP registry. Anyone can publish there, so add only servers you trust.",
    searchLabel: "Search the MCP registry",
    searchPlaceholder: "Search by name, such as notion",
    search: "Search",
    searching: "Searching the registry",
    failed: "Could not search the registry. {reason}",
    retry: "Try again",
    none: "No servers match “{query}”. The registry searches names, so try one word.",
    more: "Show more",
    loadingMore: "Loading more",
    resultsLabel: "Servers in the registry",
    by: "By {publisher}",
    version: "Version {version}",
    remote: "Connects over the web",
    local: "Runs on this Mac",
    add: "Add",
    addLabel: "Add {name}",
    added: "Added",
    addedLabel: "{name} is added. Open it",
    cannotAdd: "Cannot add yet",
    howToInstall: "How to install",
    hideInstall: "Hide install steps",
    installIntro:
      "KivoBot does not install programs. Install it yourself, then add a custom connector with the command that starts it.",
    copy: "Copy",
    copied: "Copied",
    copyLabel: "Copy the command for {name}",
    noCommand:
      "The registry gives no plain {kind} command for it, so KivoBot shows none. See its page for how to install it.",
    needsSettings: "It needs these settings: {names}.",
    website: "Website",
  },
  prefill: {
    from: "From the MCP registry: {name}",
    needsToken: "This server asks for a token. Paste one below.",
    placeholder: "Replace the part in braces with your own value.",
  },
  client: {
    title: "Sign-in registration",
    intro:
      "{name} accepts only apps it already knows. Give KivoBot one of these, then press Connect.",
    idTitle: "A client id you registered",
    idHint:
      "On {name}'s developer site, register a public app (no secret) with the redirect address {redirect}. Paste its client id here.",
    idLabel: "Client id",
    idSave: "Save client id",
    idRemove: "Remove client id",
    idSaved: "KivoBot signs in to {name} with this client id.",
    idRequired: "Paste a client id first.",
    idFailed: "Could not save the client id. {reason}",
    fileTitle: "KivoBot's client file",
    fileHint:
      "Publish this file at an HTTPS address you control. {name}'s sign-in server reads it to learn about KivoBot.",
    fileServes:
      "If this Mac can be reached at that address, KivoBot serves the file itself at /oauth/client.json.",
    fileLabel: "Address of the file",
    filePlaceholder: "https://example.com/kivobot/client.json",
    fileSave: "Save address",
    fileClear: "Clear address",
    fileCheck: "Check again",
    fileChecking: "Checking the address",
    fileCopy: "Copy the file",
    fileCopied: "Copied",
    fileFallback:
      "KivoBot signs in another way until this works: dynamic registration, or your client id.",
    fileFailed: "Could not save the address. {reason}",
    fileLoadFailed: "Could not check the client file. {reason}",
    fileInvalid: "Enter an address that starts with https:// and names the file.",
    status: {
      ok: "Ready",
      local: "Not reachable",
      unreachable: "Not found",
      mismatch: "Not KivoBot's file",
      not_set: "Not set",
    },
  },
};

export default appsDepth;

declare module "./en" {
  interface CopyBook {
    appsDepth: typeof appsDepth;
  }
}
