# ADR 0025: Web search through KivoBot, with Tavily and a Wikipedia fallback

Status: proposed, 2026-11-24 (T52b). The lead approves it at merge.

## Decision

- Every bot gets two KivoBot tools, `web_search` and `web_fetch`. A bot whose program has a
  web tool of its own (Claude Code, Codex) uses its own; the tool descriptions and the
  instructions say so. The tools matter most for programs with none, such as free OpenCode
  models.
- **The search service is Tavily**, with the user's own free key. Without a key, KivoBot uses
  **basic search**: English Wikipedia's public search API. Its results start with "Basic
  search (Wikipedia only). For full web search, the user can add a free key in Settings → Web
  search."
- **The key lives in the macOS Keychain**, as a generic password: service
  `app.kivobot.websearch.tavily`, account a 12-character hash of the data folder (so two
  KivoBot copies keep their own keys), label "KivoBot web search key". It is written through
  `security -i` on stdin and read back to check, as T40's provider variables are, so it never
  shows in a process list. `webSearch.setKey` takes it, and nothing ever returns it:
  `webSearch.status` says only whether one is saved. It is never logged, never in the settings
  or the database, and sent only to `https://api.tavily.com/search` in an
  `Authorization: Bearer` header, with redirects refused. A dev daemon keeps it in memory
  unless `KIVOBOT_KEYCHAIN=1`. Off a Mac (T55) a key cannot be saved yet, and bots use basic
  search. No phone may call `webSearch.setKey` or `webSearch.test`.
- `Settings.webSearch.provider` is `tavily` while a key is saved and `basic` after it is
  removed.
- **A monthly counter** counts each search with the key, the Settings test included, in the
  store's meta table (`web_search_month`: `{"month":"2026-11","used":132}`), by the Mac's
  local calendar. At 1,000 KivoBot stops using the key and goes back to basic search until the
  next month, with the line "This month's 1,000 free searches are used up. Full web search
  comes back on 1 December." The count is KivoBot's own guard: searches made with the same key
  elsewhere are not in it, and Tavily's own count wins (its 432 answer reads as "no searches
  left"). If Tavily refuses the key or fails, that search falls back to basic search and the
  result says why.
- **What the bot sees.** `web_search({ query 1-300, count? 1-10, default 5 })` gives numbered
  results: the title, the address on its own line, and a snippet of at most 300 characters,
  in at most 4,000 characters in all. `web_fetch({ url, offset? })` gives the page's title,
  its address, and at most 7,000 characters of its text; when there is more, it ends with
  "N more characters; call again with offset M." Errors say what went wrong and the next
  step, with no stack trace and no raw JSON.
- **web_fetch** sends GET only, to http and https addresses only, through `guardedFetch` from
  `@kivobot/app-gateway`: every address, each redirect included, must resolve to public
  addresses only, and the request goes to the IP the check approved. This Mac, the local
  network, link-local and metadata addresses, and `file:` are refused. A plain http address is
  read over https, because the gateway connects to public servers over https only; a site that
  serves plain http alone cannot be read. An address with a key or token in its query is
  refused, so no secret leaks to a site. 10 seconds, at most 2 MB read. HTML becomes text by a
  small scanner of our own (no dependency): scripts, styles, `<head>`, `<nav>`, footers, asides,
  forms, hidden elements, and elements marked as navigation or a banner are dropped; headings, list items, and table rows
  keep their own lines. A page is kept in memory for 10 minutes (20 at most), so reading on
  with `offset` does not fetch it again.
- **Which sites web_fetch reads without asking** (the lead's decision after the security
  review, 2026-11-24). `web_fetch` sends an address out, so a bot that a page talked into it
  could put what it knows into that address. So:
  - A site is free to read when this run's `web_search` returned it, or when it is on the
    bot's allowed-site list. That is the same list the bot's browser keeps (T42), shown in
    the Screen tab, where the user can remove a site.
  - Any other site raises the browser's site card first: "Allow <site> for this bot", with
    the address as the detail and Allow or Don't allow. Nothing is sent while the card
    waits. Allow reads the page and adds the site to the list. Don't allow reads nothing.
    The card follows the waiting rule: after 4 minutes the bot is told the answer comes
    later, and when it comes the bot is told to call `web_fetch` again.
  - In Full auto no card is shown: the user chose that the bot acts without asking.
  - A site is a host without `www.`, plus the port when it is not the scheme's own. A
    subdomain is a site of its own.
  - An address with a path part or a query longer than 512 characters is refused in every
    mode, so an address cannot carry a file out.
  - With no active run the user cannot be asked, so only free sites are read.
  - A response with no content type is read only when its first 4 KB are clearly text
    (valid UTF-8, no control bytes). Anything else is refused.
- Wikipedia is asked with the User-Agent `KivoBot/0.1 (desktop app; web search for the
  user's bots)`. It names KivoBot and nothing about the user.

## Options checked (2026-11-24)

The rules, in order: an official API, not scraping result pages; a free tier that needs no
payment card; terms that allow use in an app; results with titles, addresses, and snippets.

| Option | Official API | Free tier without a card | Use in an app | Titles, addresses, snippets | Verdict |
|---|---|---|---|---|---|
| Tavily | Yes, `POST https://api.tavily.com/search` | Yes: 1,000 credits a month, no card. A basic search costs 1 credit | Yes: the terms allow connecting the API to your own app; no competing product | Yes: `title`, `url`, `content` | **Chosen** |
| Brave Search API | Yes | No: "There's no free tier." Each plan has $5 of monthly credit, and a card is needed "to prevent abuse" | Yes, but results may not be stored beyond what the app needs to run | Yes | Fails rule 2 |
| Exa | Yes, `POST https://api.exa.ai/search` | A $10 monthly credit, no card. A dollar amount, not a count | Unclear: clause 4.2(a) bars displaying information from the service unless the terms allow it | Titles and addresses always; text only when asked for | Runner-up |
| SearXNG, self-hosted | Software, not a service | Free, but the user must run a server | Yes | JSON only when the instance turns it on | Not an API service |
| DuckDuckGo Instant Answer API | No current documentation | Free | Unclear | Instant answers only, no web results. Calls on 2026-11-24 for "python" and "best laptops 2026" returned an empty body | Fails rule 4 |

Sources, read on 2026-11-24:

- Tavily: https://docs.tavily.com/documentation/api-reference/endpoint/search,
  https://www.tavily.com/pricing, https://docs.tavily.com/documentation/api-credits,
  https://www.tavily.com/terms (updated 2026-05-04). Sign-up: https://app.tavily.com.
- Brave: https://brave.com/search/api/,
  https://api-dashboard.search.brave.com/terms-of-service.
- Exa: https://exa.ai/pricing, https://exa.ai/docs/reference/search, https://exa.ai/terms.
- SearXNG: https://docs.searxng.org/own-instance.html,
  https://docs.searxng.org/dev/search_api.html.
- DuckDuckGo: https://duckduckgo.com/api (shows an error), https://api.duckduckgo.com/api
  (goes to the home page).
- Wikipedia: https://www.mediawiki.org/wiki/API:Search,
  https://www.mediawiki.org/wiki/API:Data_formats,
  https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy,
  https://www.mediawiki.org/wiki/API:Etiquette.

## Reason

- Tavily is the only checked service that meets all four rules. Its free plan is a plain
  count, so "Used this month: 132 of 1,000" means what it says.
- Exa would be next if Tavily changes its plan. Its free tier is in dollars, so the count
  depends on the kind of search, and its display clause needs a closer reading.
- Wikipedia needs no key and no account, so a free bot can search something on the first
  day. It is honest about what it is: the result says it is Wikipedia only.
- The gateway's address-pinning fetch already keeps T45's app traffic off this Mac and the
  local network. Using it for `web_fetch` gives bots the same rule with no new code to trust.
- The key is the user's, like a provider's variables, so it is kept the same way.

## What is left open

- **Wikimedia asks for contact details** in a User-Agent (an email or a web address). KivoBot
  has no public address yet, and the user's own details must not be sent. When KivoBot has a
  public page, add it to the User-Agent.
- **Tavily may keep queries and results** to train its own models (its terms). The Settings
  pane does not say so yet; the lead may want one line there.
- **The month** is the Mac's calendar month. Tavily's own month may start on another day, so
  near the end of a month the two counts can differ.
- **Plain http sites.** A site with no https cannot be read through `web_fetch`. Allowing
  plain http would need a change to the gateway's address check, which T45 owns.
- **Addresses with key-like names in the query** (`?key=`, `?token=`, `?session=`) are
  refused, even when the value is not a secret.
- **Redirects and the site card.** The card covers the site the bot named. A free site that
  redirects to another public site is still followed, without a second card; the gateway
  checks each hop's address and sends none of KivoBot's headers across. A card per hop is
  not built.
- **The search query itself** goes to the search service (Tavily or Wikipedia) with no card.
  It is at most 300 characters.
- **A site allowed for web_fetch is allowed for the bot's browser too**, because the list is
  one. The card says "for this bot", not "for this tool".

## Rejected

- Scraping a search engine's result pages: against rule 1 and against most terms.
- A key in Settings or in the database: it would end up in exports and backups.
- Following redirects from the search service: the key could follow them.
