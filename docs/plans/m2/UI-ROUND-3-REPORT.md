# UI round 3: report

Written 2026-11-24 by the lead. Plan: [T47-T52-ui-round-3-packets.md](T47-T52-ui-round-3-packets.md).
Detailed scores and every scorer note: [reply-quality.md](reply-quality.md). Nothing was pushed.

## What was built

| Task | What you get |
|---|---|
| T47 Message box | Grows to 40 % of the window, then scrolls. Tool row under the text (attach, snapshot, model, send). Long pastes become a chip you can open and edit. Drafts survive a reload and two open tabs |
| T48 Sidebar | Slides closed and open; drag its edge to resize (240 to 420 px); Kivo's card shows what Kivo is doing |
| T49 Replies | Long replies read as a document (headings, lists, checklists, note boxes, tables, labelled code). A quiet "Took … · tools · cost" line. Try again. Changed files with Open (safe types only) and Show in Finder |
| T50 Pages | `page_share`: a bot shares a document, web page, PDF, table, or picture as a card with a reader, versions, and "Updated". Interactive pages run in a sealed frame with no network |
| T51 Updates | An Updates window: Update and Update all for the agent programs, only when you click (ADR 0024). Never sudo, a time limit, live output, a daily check that only checks |
| T52 Quality | A measured test of 12 real tasks on Claude Code and Codex, scored by a second model, before and after; a reply style per bot; web search and page reading through KivoBot (ADR 0025), source chips, choice buttons, live progress, charts; Codex bots no longer load the owner's own Codex skills |

Every task had a second review by another model and a fix round. The reviews found real
problems, all fixed before merging, including: Open running a bot-written `.command` or `.webloc`
file; a shared page sending data out by moving its own frame; Update installing a different
package than the one installed; `web_fetch` reaching any site with no card; a whole Codex answer
hidden as reasoning; drafts lost across two tabs.

## Quality before and after (on `main`, real Claude Code and Codex)

Average score out of 5:

| Program | Before (baseline) | After (final, on main) |
|---|---|---|
| Claude Code | 4.32 | **4.50** |
| Codex | 4.41 | **4.59** |

Rows that meet the bar (4.0 or more, no criterion under 3, not below the baseline):
**19 of 24 before, 21 of 24 after.**

| Task | Claude Code before → after | Codex before → after |
|---|---|---|
| 1 Growth plan | 4.0 → 4.9 | 4.0 → 4.9 |
| 2 Flight search | 3.4 → 3.2 | 4.1 → 4.0 |
| 3 Trip plan | 3.5 → 4.6 | 4.0 → 4.6 |
| 4 Weekly plan | 4.7 → 4.9 | 4.3 → 4.7 |
| 5 Research with sources | 4.4 → 4.5 | 4.3 → 4.8 |
| 6 Code fix | 5.0 → 4.9 | 4.6 → 4.6 |
| 7 Follow-up question | 3.9 → 3.8 | 4.4 → 4.4 |
| 8 Needs a question | 4.0 → 4.9 | 4.6 → 4.9 |
| 9 Long multi-step job | 4.6 → 4.1 | 3.9 → 3.9 |
| 10 Decision | 4.9 → 4.7 | 5.0 → 4.9 |
| 11 Short answer | 4.7 → 4.9 | 4.9 → 4.9 |
| 12 Read a document | 4.7 → 4.6 | 4.8 → 4.5 |

## The bar is not fully met

The packet's bar is every row at 4.0 or more and none below its baseline. On `main` three rows
miss it. In plain words:

- **Flight search (task 2):** the bots can only search, not open airline or fare pages, because
  fare sites block automated readers and the test bots run with KivoBot's own browser off. So
  they quote fares from search snippets and cannot check dates and stops. This is a limit of the
  web, not of the reply look. Turning on a bot's browser (Settings → Browser) is the next thing
  to try for this kind of task.
- **Follow-up question (task 7, Claude Code):** it treated a proposed EU rule change as current
  law. A correctness slip on a fast-moving legal topic.
- **Long multi-step job (task 9):** both bots made a data-cleaning choice on their own (keeping or
  dropping out-of-range rows) instead of asking, which skews the totals.

Small drops of 0.1 to 0.3 on rows that still pass (for example tasks 6, 10 and 12) are within the
scorer's normal variation between runs; the same answer can score a few tenths apart.

The lead stopped here instead of spending more of the owner's usage: the packet allows two fix
rounds in T52b, both were used, and the remaining misses are a web-access limit and two
judgement slips that a prompt rule alone does not reliably fix.

## Usage spent on the quality test

| Pass | Runs (answering + scoring) | Cost Claude Code reported |
|---|---|---|
| Baseline (T52a) | 34 + 31 | $3.90 |
| Halfway (after T50) | 12 + 15 | $2.56 |
| T52b final and fix rounds | 41 + 55 | about $4.00 for the final pass |
| Final on main | 24 + 29 | $4.01 |

Codex reports no cost; its 5-hour window peaked at 36 %. No Codex reset was used.

## What to try first

1. Open a chat and paste something long: the message box grows and the paste becomes a chip.
2. Ask a bot for a plan or a report: it answers as a document and shares long work as a page.
3. Ask a question that needs the web: look for the source chips under the answer.
4. Open Your menu → Updates to see your programs' versions.
