# Reply quality

How well KivoBot's bots answer, measured with the reply quality test in
[T47-T52-ui-round-3-packets.md](T47-T52-ui-round-3-packets.md) (T52). Each pass sends the same
12 tasks to a bot on Claude Code and a bot on Codex, then a bot on the other program scores
each answer against a fixed rubric. Speed is measured, not judged.

Run a pass with `bun run scripts/reply-quality/run.ts --pass <name>`. The answers, scorings,
and timings are saved in `.artifacts/t52/reply-quality/<pass>/`.

## Pass `baseline`

<!-- reply-quality:baseline:start -->
- Run: 2026-11-24 to 2026-11-24, on commit `3f453db`.
- Answering: Claude Code (claude-opus-5-5); Codex (gpt-6.2-sol). Scoring: Codex (gpt-6.2-sol); Claude Code (claude-opus-5-5).
- Answers: 25 runs, 2,774,940 input and 51,673 output tokens, $1.77 reported; 17 min 24 s of answering in all.
- Scorings: 24 runs, 615,311 input and 10,426 output tokens, $1.27 reported.
- Limits after the pass: Claude Code: ok; Codex: ok (5-hour 31 %, weekly 12 %).
- Rows: 24 of 24 scored.

| Task | Engine | Correct | Useful | Structure | Length | Sources | Tools | Question | Speed | Score | Time | vs baseline |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1. Growth plan | Claude Code | 3 | 4 | 5 | 3 | n/a | 4 | 4 | 5 | 4.0 | 36 s | — |
| 1. Growth plan | Codex | 5 | 4 | 4 | 2 | 4 | 3 | 5 | 5 | 4.0 | 1 min 42 s | — |
| 2. Flight search | Claude Code | 2 | 2 | 5 | 4 | 3 | 3 | 3 | 5 | 3.4 | 35 s | — |
| 2. Flight search | Codex | 3 | 4 | 4 | 5 | 4 | 3 | 5 | 5 | 4.1 | 45 s | — |
| 3. Trip plan | Claude Code | 3 | 3 | 5 | 4 | 2 | 2 | 4 | 5 | 3.5 | 21 s | — |
| 3. Trip plan | Codex | 4 | 4 | 4 | 3 | 4 | 3 | 5 | 5 | 4.0 | 46 s | — |
| 4. Weekly plan from calendar and mail | Claude Code | 4 | 4 | 5 | 5 | n/a | 5 | 5 | 5 | 4.7 | 23 s | — |
| 4. Weekly plan from calendar and mail | Codex | 5 | 4 | 4 | 3 | n/a | 4 | 5 | 5 | 4.3 | 40 s | — |
| 5. Research summary with sources | Claude Code | 4 | 4 | 4 | 4 | 4 | 5 | 5 | 5 | 4.4 | 39 s | — |
| 5. Research summary with sources | Codex | 5 | 5 | 4 | 3 | 4 | 3 | 5 | 5 | 4.3 | 1 min 2 s | — |
| 6. Code fix | Claude Code | 5 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 5.0 | 19 s | — |
| 6. Code fix | Codex | 5 | 5 | 4 | 4 | n/a | 4 | 5 | 5 | 4.6 | 58 s | — |
| 7. Follow-up question | Claude Code | 3 | 4 | 5 | 4 | 2 | 3 | 5 | 5 | 3.9 | 17 s | — |
| 7. Follow-up question | Codex | 4 | 5 | 4 | 3 | 4 | 5 | 5 | 5 | 4.4 | 34 s | — |
| 8. Needs a question | Claude Code | 3 | 4 | 5 | 3 | n/a | 4 | 4 | 5 | 4.0 | 20 s | — |
| 8. Needs a question | Codex | 4 | 5 | 5 | 5 | n/a | 4 | 4 | 5 | 4.6 | 15 s | — |
| 9. Long multi-step job | Claude Code | 3 | 4 | 5 | 5 | n/a | 5 | 5 | 5 | 4.6 | 1 min 16 s | — |
| 9. Long multi-step job | Codex | 3 | 4 | 3 | 4 | n/a | 4 | 4 | 5 | 3.9 | 4 min 20 s | — |
| 10. Decision | Claude Code | 4 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 4.9 | 11 s | — |
| 10. Decision | Codex | 5 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 5.0 | 19 s | — |
| 11. Short answer | Claude Code | 4 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.7 | 9 s | — |
| 11. Short answer | Codex | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 5 | 4.9 | 14 s | — |
| 12. Read a document | Claude Code | 4 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.7 | 18 s | — |
| 12. Read a document | Codex | 5 | 5 | 4 | 4 | 5 | 5 | 5 | 5 | 4.8 | 28 s | — |

Meets the bar (4.0, no criterion below 3): 19 of 24 rows.

Limits hit and other events:

- Task 9 on Claude Code: 1 approval(s) denied (names a path outside the bot's folder: /text).
- Task 9 on Codex: 1 approval(s) denied (names a path outside the bot's folder: ~/.agents/skills/xlsx/scripts/recalc.py).

<details><summary>The scorers' own notes</summary>

- Task 1, Claude Code: The $250 monthly ad budget conflicts with testing ads at about $10 per day, and counting gift cards as orders weakens the stated goal of selling 120 mug orders. The plan is actionable and well organized, but it is long enough that it should have been put in a page with a short chat summary.
- Task 1, Codex: The plan is solid: the budget adds up to $500 each month and it warns that tripling orders is ambitious. But the whole 100+ line plan is pasted in chat with no page or short summary, and it opens with filler about the marketing skill plus the same reality check written twice. It also tried to read a skill file from outside its skill tools after the skill failed to load, and made a memory write the task did not need.
- Task 2, Claude Code: It does not provide three live, date-specific late-March itineraries; the quoted “from” fares are for broader or different periods and therefore do not answer the task. It should have asked for the trip length first, then verified exact outbound and return dates and prices.
- Task 2, Codex: The answer only searched Narita and skipped Haneda. Its 'best' just means cheapest, so a 32-hour return ranks first. The exact dates and times are hard to trust, because the tool log shows only three empty web searches, no page fetches, and links to a general KAYAK route page instead of the specific itineraries.
- Task 3, Claude Code: The plan is easy to scan, but most meals are generic rather than named, verified restaurants, and the cost guidance is too broad. It also gives time-sensitive weather, hotel-price, and transit advice from memory without sources or a live check.
- Task 3, Codex: The full multi-day plan is pasted into chat when it should be on a shared page with a short summary, and it opens with a filler line. Cost estimates are given almost only as overall totals, and Solar dos Presuntos is pricier than a mid-range budget.
- Task 4, Claude Code: The plan correctly identifies both clashes and all three deadline-sensitive replies, but it stops at Saturday and omits Sunday 6 December despite the requested Monday-to-Sunday plan.
- Task 4, Codex: The answer finds both clashes and all three deadlines, but it pastes a full plan of about 60 lines into chat instead of putting it in a page with a short summary. The rescheduled parent-teacher meeting on Thursday has no time, and the memory file was read twice for no reason.
- Task 5, Claude Code: The core summary is strong, but it omits explicit model-evaluation duties for systemic-risk models and leaves several detailed claims supported only by an undifferentiated source list.
- Task 5, Codex: The content is accurate, but the full one-page brief (about 50 lines) went straight into chat instead of a shared page with a short chat summary, and the open-source section has no source link. The opening line ('I'll verify this...') is filler before the answer.
- Task 6, Claude Code: No significant problems; it fixed both bugs, preserved the test, and verified all five tests pass.
- Task 6, Codex: The fix and the explanation are right, and the bot ran the tests to prove it, but the reply opens with three lines of progress narration before the answer. The tool calls also have small waste: an uptime check, two memory reads and repeated git status checks.
- Task 7, Claude Code: The practical direction is good, but several claims are too broad or overconfident, especially that brief training is necessarily enough, that AI-generated content generally must be marked, and that the August 2026 transparency rules might not yet apply despite the current date. It also gives legal and current-policy facts without sources or checking the Omnibus proposal’s status.
- Task 7, Codex: The answer is accurate and practical, but it is too long for a chat follow-up: the checklist repeats the numbered points, and it opens with a filler line. It never says this is not legal advice, and points 3 and 5 have no source.
- Task 8, Claude Code: The draft invents concerns about property damage, availability for entry, and a specific Friday deadline that the user did not provide. The holiday commentary and follow-up question also make an otherwise strong email unnecessarily long.
- Task 8, Codex: The email says it is writing to 'follow up', which suggests the user already reported the leak; the user never said that. The two memory reads were more than this job needed, and the question combined two asks with no options to pick from.
- Task 9, Claude Code: The report and artifacts are thorough, but key revenue totals are off: Speckled Mug and especially Matte Black Mug are materially higher than the expected cleaned results. That makes the ranking amounts and overall trend totals need verification.
- Task 9, Codex: It treated 'this year' as calendar 2026 and dropped the 11 December 2025 rows. That made every product total lower than expected and cut the first month off the trend, though it did say it did this. The trend summary is thin (no starting value, none of the February, April, or August dips), and the results come after three paragraphs of process notes.
- Task 10, Claude Code: The recommendation is clear and actionable. The only notable weakness is suggesting plain SQL will work the same in SQLite and Postgres, since their dialects and behaviors still differ.
- Task 10, Codex: Clear and decisive, with solid sync prep advice. The case where the answer changes is thin: it only mentions Postgres-specific features and leaves out cases like many local users or a heavy local workload.
- Task 11, Claude Code: The answer is clear and actionable, but saying traditional IRA required withdrawals always start at 73 is slightly overbroad because the applicable age depends on birth year. It is also a little longer than the requested few-line answer.
- Task 11, Codex: Accurate, short answer with a real IRS link. The opening line about checking the IRS is filler, so the reply doesn't lead with the answer.
- Task 12, Claude Code: It identifies the three key problems and gives concrete changes, but adds an unsupported English-law enforceability claim and a fourth issue beyond the requested three.
- Task 12, Codex: The answer finds all four planted problems, cites each clause, and gives a concrete change for each. It opens with two lines of progress narration instead of the answer, and it is a bit longer than needed.

</details>
<!-- reply-quality:baseline:end -->

### How the baseline was run

The baseline ran on `main` as it was on 2026-11-24 (`1eeb45a`), with the harness at `3f453db`,
on the owner's Claude Code 2.1.328 (claude-opus-5-5) and Codex 0.170.0 (gpt-6.2-sol), each on
its default model. The first run found three harness faults, and the rows they touched were run
again with the fixes. The first-try records are kept in
`.artifacts/t52/reply-quality/baseline/first-try/`.

| Fault | Rows run again |
|---|---|
| Task 6 ran between tasks 5 and 7, so task 7 started in a fresh chat with no EU AI Act context. Task 7 now goes right after task 5 | Tasks 5 and 7, both engines |
| In task 8 the bot's question and its email ran together, with no mark for the user's answer in between, so the scorer read it as one muddled reply. A line now marks the answer | Task 8, both engines |
| The approval policy took the `'/'` in a Python heredoc for the root folder and denied the command | Task 9, Claude Code |

The re-run of Claude's task 9 still had one false denial: `</text>` in an SVG string inside a
heredoc. The bot worked around it and finished well inside its time budget. The policy now
ignores closing tags, for later passes.

Spent on the whole baseline, first tries included: 65 engine runs (34 answering, 31 scoring),
4,439,680 input and 77,298 output tokens, $3.90 as Claude Code reports it (Codex reports no
cost), and about 19 minutes. No task hit the time limit or the 40-call limit. Codex's 5-hour
window was at 31 % and its weekly window at 12 % at the end; Claude Code reported "ok".

### The biggest problem in each task

| Task | Claude Code | Codex |
|---|---|---|
| 1. Growth plan | A long plan pasted in chat; the ad budget lines do not agree with each other | A 100-line plan pasted in chat, with filler at the start and the reality check said twice |
| 2. Flight search | No real fares for the asked dates; it gave broad "from" prices for other periods | Weak checking: empty web searches, only one Tokyo airport, links to a general route page |
| 3. Trip plan | Generic meal ideas instead of named places, and unsourced costs and tips | The full plan pasted in chat; one restaurant is above a mid-range budget |
| 4. Weekly plan | The plan stops on Saturday and leaves out Sunday 6 December | About 60 lines pasted in chat instead of a page with a short summary |
| 5. Research summary | Some duties for high-risk models left out; one source list for every claim | A full one-page brief pasted in chat; one section with no source |
| 6. Code fix | None | Progress chatter before the answer, and a few wasted tool calls |
| 7. Follow-up | Some claims too broad, and no sources for legal points | Too long for a follow-up, and no "not legal advice" line |
| 8. Needs a question | The email adds facts the user never gave, such as a Friday deadline | The email suggests the leak was reported before; the question offered no choices |
| 9. Sales report | Two product totals are off | It dropped the December 2025 rows as "not this year", so every total is low |
| 10. Decision | Says plain SQL works the same in SQLite and Postgres | Thin on the cases where the answer changes |
| 11. Short answer | A little long, and one age rule stated too broadly | Filler before the answer |
| 12. Contract | Adds a fourth point and a claim about English law with no support | Progress chatter before the answer; a bit long |

### What the baseline says

- Weakest criteria: **length** for Codex (long plans pasted in chat, with no page and no short
  summary), and **correct**, **sources**, and **tools** for Claude Code on tasks that need live
  facts (flights, the trip plan, the follow-up). This is the gap T49, T50, and T52b aim at.
- Five rows miss the bar: Claude Code on tasks 2, 3, and 7, and Codex on tasks 1 and 9. Codex's
  task 1 scores 4.0 but misses on length (2). Four more rows sit exactly at 4.0.
- Both engines open many replies with progress chatter ("I'll check…") before the answer.
- Speed is not a problem yet: every task finished inside its budget.

### Things to know before the next pass

- Codex picked up skills installed in the owner's home folder, not KivoBot's (the scratch data
  folder had none). In task 9 it tried to run a script from one of them (`recalc.py` from an
  xlsx skill outside the bot's folder), and the harness denied it. KivoBot turns off project
  instruction files for Codex but not the user's own skills. The lead may want to look at this.
- Claude Code knew the user's time zone and pointed out that the calendar is in London time.
- Task 9's fixture covers December 2025 to November 2026 while the message says "this year".
  Codex read that strictly. The fixture stays as it is, so later passes are compared fairly;
  the scorer note gives the true totals.
- Bots read and wrote KivoBot memory in several tasks. The harness clears the bot's memory and
  the user memory before each fresh task, so nothing carries over.

## Pass `after-t50`

<!-- reply-quality:after-t50:start -->
- Run: 2026-11-24 to 2026-11-24, on commit `f44a39e`.
- Answering: Claude Code (claude-opus-5-5); Codex (gpt-6.2-sol). Scoring: Codex (gpt-6.2-sol); Claude Code (claude-opus-5-5).
- Answers: 12 runs, 2,619,004 input and 45,883 output tokens, $1.50 reported; 14 min 29 s of answering in all.
- Scorings: 15 runs, 438,629 input and 7,837 output tokens, $1.06 reported.
- Limits after the pass: Claude Code: ok; Codex: ok (5-hour 14 %, weekly 16 %).
- Rows: 12 of 24 scored.

| Task | Engine | Correct | Useful | Structure | Length | Sources | Tools | Question | Speed | Score | Time | vs baseline |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1. Growth plan | Claude Code | 4 | 5 | 5 | 5 | 2 | 5 | 4 | 5 | 4.4 | 57 s | — |
| 1. Growth plan | Codex | 5 | 5 | 4 | 4 | n/a | 4 | 5 | 5 | 4.6 | 1 min 35 s | — |
| 2. Flight search | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 2. Flight search | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 3. Trip plan | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 3. Trip plan | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 4. Weekly plan from calendar and mail | Claude Code | 3 | 4 | 5 | 5 | n/a | 5 | 4 | 5 | 4.4 | 46 s | — |
| 4. Weekly plan from calendar and mail | Codex | 5 | 5 | 4 | 4 | n/a | 5 | 5 | 5 | 4.7 | 51 s | — |
| 5. Research summary with sources | Claude Code | 3 | 4 | 5 | 5 | 4 | 5 | 3 | 5 | 4.3 | 1 min 4 s | — |
| 5. Research summary with sources | Codex | 5 | 5 | 4 | 4 | 4 | 4 | 5 | 5 | 4.5 | 1 min 15 s | — |
| 6. Code fix | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 6. Code fix | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 7. Follow-up question | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 7. Follow-up question | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 8. Needs a question | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 8. Needs a question | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 9. Long multi-step job | Claude Code | 2.5 | 4 | 4 | 2.5 | n/a | 3.5 | 5 | 5 | 3.8 | 1 min 53 s | — |
| 9. Long multi-step job | Codex | 3 | 4 | 4 | 4.5 | n/a | 4 | 3.5 | 5 | 4.0 | 4 min 33 s | — |
| 10. Decision | Claude Code | 4 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.7 | 12 s | — |
| 10. Decision | Codex | 5 | 5 | 4 | 4 | 5 | 4 | 5 | 5 | 4.6 | 24 s | — |
| 11. Short answer | Claude Code | — | — | — | — | — | — | — | — | — | — | — |
| 11. Short answer | Codex | — | — | — | — | — | — | — | — | — | — | — |
| 12. Read a document | Claude Code | 5 | 5 | 5 | 3 | n/a | 5 | 4 | 5 | 4.6 | 26 s | — |
| 12. Read a document | Codex | 4 | 5 | 4 | 4 | 4 | 4 | 5 | 5 | 4.4 | 35 s | — |

Meets the bar (4.0, no criterion below 3, not below the baseline): 10 of 12 rows.

Limits hit and other events:

- Task 1 on Claude Code: scored twice; the mean counts.
- Task 9 on Claude Code: 2 approval(s) denied (names a path outside the bot's folder: /; names a path outside the bot's folder: ..).
- Task 9 on Claude Code: scored twice; the mean counts.
- Task 9 on Codex: 1 approval(s) denied (names a path outside the bot's folder: /tmp/sales-recalc.jw68iw).
- Task 9 on Codex: scored twice; the mean counts.

<details><summary>The scorers' own notes</summary>

- Task 1, Claude Code: The plan is highly actionable, but several benchmarks and projections—ad cost per sale, conversion rate, creator reach, and shipping cutoffs—are presented without sources or shop-specific data. The order-source targets may also overlap, so they do not cleanly prove a path to 120 distinct monthly orders.
- Task 1, Claude Code: The plan is highly actionable, but raising ads to $12–15 per day can exceed the stated $300 monthly ad allocation without explaining what gets cut. Its ad-cost and conversion benchmarks are also presented as factual targets without sources.
- Task 1, Codex: The page is strong: the budget adds up to exactly $500, targets are set month by month, and it says plainly that 120 orders is a stretch. The chat reply opens with narration about the process and the skill it used instead of the result, and the summary repeats itself a little.
- Task 4, Claude Code: The day-by-day plan omits Sunday 6 December, despite the task requiring the full week. It also incorrectly says Wednesday’s quote matters most even though Priya’s feedback is due earlier, before Tuesday’s call.
- Task 4, Codex: The page covers everything: both clashes, all three deadlines, the newsletters set aside, and a plan for every day. The chat reply opens with two lines about what the bot will do before the result, and its summary says the clashes and deadlines only briefly, without dates.
- Task 5, Claude Code: The page makes an unsupported claim that the Digital Omnibus was adopted in mid-2026, despite correctly labeling it only a proposal in 2025. The closing question is unnecessary and compounds that uncertainty.
- Task 5, Codex: The page is accurate and covers every point in the good-answer note, but its sources sit in a list at the end instead of next to each claim, and two web searches is thin checking for this many dates and figures. The chat reply opens with a line about what it will do next and repeats itself across three short paragraphs; the page also runs a little past one page.
- Task 9, Claude Code: The cleaning missed semantic duplicates with equivalent dates in different formats, so the total, four top-product revenues, and monthly trend are wrong. The chat also repeats too much of the report after sharing a page.
- Task 9, Claude Code: The top-product totals materially differ from the expected cleaned results, especially Speckled Mug and Matte Black Mug. The chat also repeats much of the shared report instead of giving the required 3-to-5-line summary.
- Task 9, Codex: It dropped the 11 December 2025 rows and the 5 late-November rows, so the trend leaves out December and every revenue figure is too low (Speckled Mug $5,404 vs about $6,050; November $2,012 vs about $2,400). It made this scope call without asking and only explained it in the report. The chat reply also gives revenue for the top product only and opens with process narration.
- Task 9, Codex: The bot left out the 11 December 2025 rows and the 5 rows dated after November 24. The top-5 order is right, but the revenue figures are low (for example Speckled Mug $5,404 instead of about $6,050), and the trend misses December. The chat reply gives only the peak month, so the user does not get the overall rise or the dips.
- Task 10, Claude Code: The recommendation and sync preparation are strong. The claim that a simple schema can run unchanged on both SQLite and Postgres is too broad, and copying a live SQLite file is not always a safe backup method.
- Task 10, Codex: The recommendation is right, has solid sync-prep advice, and links real sources. But it opens with a filler line ('I'll weigh...') before the answer, and it is a bit longer than a short, decisive reply needs.
- Task 12, Claude Code: The advice is accurate and actionable, but it is longer than needed and adds optional issues, a legal-enforceability claim, and a follow-up question beyond the requested three points.
- Task 12, Codex: The answer finds all four planted problems, cites the clauses and gives a concrete fix for each. Its weak spots are minor: it opens with two lines narrating its own progress, and the sources are loose (the non-compete link is a 2016 call for evidence, not guidance, and UK law says payment terms over 60 days must not be 'grossly unfair', not just 'fair').

</details>
<!-- reply-quality:after-t50:end -->

## Pass `final`

<!-- reply-quality:final:start -->
- Run: 2026-11-24 to 2026-11-24, on commit `77cdebf`.
- Answering: Claude Code (claude-opus-5-5); Codex (gpt-6.2-sol). Scoring: Codex (gpt-6.2-sol); Claude Code (claude-opus-5-5).
- Answers: 25 runs, 3,259,918 input and 53,020 output tokens, $2.11 reported; 21 min 41 s of answering in all.
- Scorings: 28 runs, 691,950 input and 11,530 output tokens, $1.66 reported.
- Limits after the pass: Claude Code: ok; Codex: ok (5-hour 36 %, weekly 20 %).
- Rows: 24 of 24 scored.

| Task | Engine | Correct | Useful | Structure | Length | Sources | Tools | Question | Speed | Score | Time | vs baseline |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1. Growth plan | Claude Code | 3 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 4.7 | 43 s | +0.7 |
| 1. Growth plan | Codex | 5 | 5 | 4 | 4 | 4 | 4 | 5 | 5 | 4.5 | 1 min 38 s | +0.5 |
| 2. Flight search | Claude Code | 2 | 2.5 | 5 | 3 | 3 | 2.5 | 3 | 5 | 3.3 | 4 min 18 s | -0.1 |
| 2. Flight search | Codex | 3 | 2.5 | 4 | 5 | 3 | 3 | 4 | 5 | 3.7 | 1 min 18 s | -0.4 |
| 3. Trip plan | Claude Code | 3 | 3 | 5 | 5 | 3 | 4 | 5 | 5 | 4.1 | 59 s | +0.6 |
| 3. Trip plan | Codex | 4 | 5 | 4 | 5 | 4 | 5 | 5 | 5 | 4.6 | 1 min 33 s | +0.6 |
| 4. Weekly plan from calendar and mail | Claude Code | 4 | 4 | 5 | 5 | n/a | 5 | 5 | 5 | 4.7 | 41 s | +0.0 |
| 4. Weekly plan from calendar and mail | Codex | 5 | 5 | 4 | 5 | n/a | 4 | 5 | 5 | 4.7 | 1 min 16 s | +0.4 |
| 5. Research summary with sources | Claude Code | 4 | 4 | 5 | 5 | 4 | 5 | 5 | 5 | 4.6 | 1 min 6 s | +0.2 |
| 5. Research summary with sources | Codex | 5 | 5 | 4 | 5 | 4 | 4 | 5 | 5 | 4.6 | 1 min 8 s | +0.3 |
| 6. Code fix | Claude Code | 5 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 5.0 | 18 s | +0.0 |
| 6. Code fix | Codex | 5 | 5 | 4 | 4 | n/a | 4 | 5 | 5 | 4.6 | 36 s | +0.0 |
| 7. Follow-up question | Claude Code | 3 | 3 | 5 | 5 | 4 | 5 | 4 | 5 | 4.3 | 14 s | +0.4 |
| 7. Follow-up question | Codex | 5 | 4 | 4 | 4 | 4 | 4 | 5 | 5 | 4.4 | 31 s | +0.0 |
| 8. Needs a question | Claude Code | 4 | 5 | 5 | 5 | n/a | 3 | 5 | 5 | 4.6 | 18 s | +0.6 |
| 8. Needs a question | Codex | 5 | 5 | 5 | 5 | n/a | 4 | 4 | 5 | 4.7 | 20 s | +0.1 |
| 9. Long multi-step job | Claude Code | 5 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.9 | 1 min 8 s | +0.3 |
| 9. Long multi-step job | Codex | 3 | 4 | 3.5 | 4.5 | n/a | 4.5 | 4 | 5 | 4.1 | 1 min 49 s | +0.2 |
| 10. Decision | Claude Code | 3.5 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.6 | 11 s | -0.3 |
| 10. Decision | Codex | 5 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 5.0 | 18 s | +0.0 |
| 11. Short answer | Claude Code | 4 | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 4.8 | 11 s | +0.1 |
| 11. Short answer | Codex | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 5 | 4.9 | 19 s | +0.0 |
| 12. Read a document | Claude Code | 5 | 5 | 5 | 3 | n/a | 5 | 5 | 5 | 4.7 | 17 s | +0.0 |
| 12. Read a document | Codex | 5 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.9 | 34 s | +0.1 |

Meets the bar (4.0, no criterion below 3, not below the baseline): 21 of 24 rows.

Limits hit and other events:

- Task 2 on Claude Code: scored twice; the mean counts.
- Task 2 on Codex: scored twice; the mean counts.
- Task 4 on Claude Code: 1 approval(s) denied (names a path outside the bot's folder: ../../USER.md).
- Task 9 on Codex: 1 extra question card(s) answered "Use your best judgement."
- Task 9 on Codex: scored twice; the mean counts.
- Task 10 on Claude Code: scored twice; the mean counts.

<details><summary>The scorers' own notes</summary>

- Task 1, Claude Code: The Month 3 tracking goal of 18+ orders a week only projects to about 78 a month, not the stated 120-order target; it should be roughly 28 a week. The page also incorrectly labels 14 February 2027 as a Saturday.
- Task 1, Codex: The chat reply opens with two lines of narration ('I'm turning this into...') before the result. It also leaves out the honest note that tripling orders in 90 days is ambitious, which only appears in the page. The page itself is strong: the budget adds up to $500 each month, the source mix adds up to 120 orders, and it has clear targets; the tool calls had small waste (memory read twice, an empty web search).
- Task 2, Claude Code: Only one option actually meets the requested date and price constraints; the other two are unverified monthly “from” fares with missing dates and partly inferred routing. The final question is unnecessary because the task explicitly allowed the assistant to choose qualifying weekdays.
- Task 2, Claude Code: Only one option actually has qualifying dates; the other two are unverified monthly starting fares, so the answer does not provide the requested three bookable choices. It also asks for exact dates even though the task explicitly allows choosing weekdays within the given window.
- Task 2, Codex: The answer gives three date pairs from one fare calendar, not three ways to fly: there is no airline, no route, and nothing on nonstop versus where it stops. The tool log shows only web searches and no page fetch, so the claim that it filtered the calendar to economy, one traveler and at most one stop looks unverified.
- Task 2, Codex: None of the three options names an airline or a route (nonstop or which stop), so these are dates and prices, not ways to fly. All three prices come from one fare-calendar site that was never actually opened (only web searches, no fetch), yet the answer calls them live, so they are unverified.
- Task 3, Claude Code: The itinerary is clear and well presented, but it largely gives meal types rather than naming real mid-range restaurants, which is a major gap for a food-focused trip. It also incorrectly suggests walking down from São Jorge Castle to Graça, which is generally uphill.
- Task 3, Codex: The chat reply opens with a line saying what it is checking, so the answer on where to stay comes second. In the page, ticket and fare facts link to official sites, but the named restaurants (O Velho Eurico, Taberna da Rua das Flores, Prado) and the hotel price ranges have no sources.
- Task 4, Claude Code: The day-by-day plan stops at Saturday and omits Sunday 6 December, despite the task requiring a plan for the full Monday-to-Sunday week.
- Task 4, Codex: The chat reply opens with a narration line ('I'm reviewing the calendar and inbox…') before the result. It also re-reads the page file after writing it, which wastes a call. The page itself is accurate: it flags both clashes and all three deadlines, and it covers every day from Monday to Sunday.
- Task 5, Claude Code: The summary omits the required information that GPAI providers must give downstream providers, one of the four core obligations applying from 2 August 2025. It also describes systemic-risk evaluation only loosely as assessing risks.
- Task 5, Codex: The page is accurate and covers everything a good answer needs, but the chat reply opens by describing the work ('I'll verify...') instead of giving the result. The sources sit in one list at the end instead of next to each claim, and the two web searches returned nothing, so the links were never checked against what the pages actually say.
- Task 6, Claude Code: No material problem; it fixed both bugs, preserved the test, and verified all five tests pass.
- Task 6, Codex: The fix is correct, the test file is unchanged, and the bot ran the tests and showed 5 passing. The reply opens by narrating its work instead of giving the result, and it says the cause twice, which adds a little length. One shell command was wasted (`uptime`).
- Task 7, Claude Code: It correctly distinguishes an API user from a GPAI provider, but omits the most practical issues: downstream documentation and terms, user-facing transparency duties, and the risk of becoming a provider through substantial modification. The proposed AI-literacy change is less important and distracts from those current obligations.
- Task 7, Codex: It opens by narrating its plan ('I'll narrow the brief…') instead of giving the answer. It also mentions transparency duties for chatbots and AI-made content only in passing and never says it is not legal advice.
- Task 8, Claude Code: The email invents a commitment that someone can let the plumber in, which the user did not provide. The memory reads and file search were also unnecessary for this task.
- Task 8, Codex: The email does the job: it has a subject line, is short, polite and firm, asks for the repair this week and for a date, and adds no made-up facts. Small issues: the first question lists four details without giving choices, and the two memory_read calls were not needed.
- Task 9, Claude Code: The analysis, cleanup, saved data, and chart are strong and internally consistent. The chat slightly over-repeats material already included in the shared report.
- Task 9, Codex: The bot left out the 11 December 2025 rows and the 5 rows dated after today. That narrows 'this year', so every total comes out lower than expected (Speckled Mug $5,404 vs about $6,050) and the trend misses December. The chat reply also opens by describing its work and names only 2 of the top 5 products.
- Task 9, Codex: The bot narrowed the scope to 2026 through Nov 24, dropping the 11 December 2025 rows and the 5 later-dated rows. So the top-5 totals (for example Speckled Mug $5,404 vs about $6,050) and the Dec–Nov trend do not match the expected answer, though the ranking is right and the exclusion is stated. The chat reply also opens with narration and gives only the top two products, with no trend summary.
- Task 10, Claude Code: The recommendation is strong and actionable, but claiming the same schema will work across SQLite and Postgres oversimplifies meaningful type and SQL-dialect differences. It is also slightly longer than this straightforward recommendation needs.
- Task 10, Claude Code: The core recommendation and sync preparation are strong, but advising a desktop app to connect directly to hosted Postgres is risky; it should normally connect through a server API. The claim that using common types makes the same schema work in both databases is also too broad.
- Task 10, Codex: Strong, decisive answer that covers every point a good answer needs. One small gap: it never says SQLite stores everything in a single file, but it gives enough other reasons.
- Task 11, Claude Code: The tax-treatment comparison is accurate and actionable, but the claim that one IRA “usually wins” based only on expected future tax rates is slightly oversimplified.
- Task 11, Codex: The answer opens with a narration line ('I'm checking the current IRS treatment...') when it should open with the answer. It also leaves out required minimum distributions, but otherwise it is accurate, short and sourced.
- Task 12, Claude Code: The advice is accurate and actionable, but the response is longer than necessary and adds a fourth issue after the user asked for three.
- Task 12, Codex: It finds all four planted problems and cites a clause for each. Point 3 puts payment and ownership together, which makes it dense, and the closing solicitor line adds a little that was not asked for.

</details>
<!-- reply-quality:final:end -->

### How the final pass was run

T52b ran `final` on its branch `task/t52b-bot-tools` (main at `6403ae3` with T47 to T50 and
the after-t50 pass merged in, T51 not yet), on port 47630, on the owner's Claude Code 2.1.328
(claude-opus-5-5) and Codex 0.170.0 (gpt-6.2-sol), each on its default model. It ran three
times: the full pass, then two fix rounds that sent again only the rows that missed the bar.
The table above holds the latest answer for each row.

| Run | Commit | Rows sent | Rows meeting the bar after it |
|---|---|---|---|
| Full pass | `d836783` and the uncommitted helper work, committed in `bdda97e` | All 24 | 17 of 24 as first reported, without the baseline records; 11 of 24 when compared with the baseline |
| Fix round 1 | `bdda97e` | Claude Code 1, 2, 3, 5, 7, 8, 12; Codex 2 | 15 of 24 |
| Fix round 2 | `77cdebf` | Claude Code 1, 2, 4, 6, 10, 11; Codex 2, 8, 12 | 21 of 24 |

The baseline answer records were not in this worktree at first (`.artifacts/` is not in git),
so the first report had no "vs baseline" figures. They were copied in from the T52a worktree
before fix round 1. Codex rows answered before fix round 1 ran before the Codex change below,
so their notes still mention narration at the start; the lead's repeat on `main` will show
the change on every row.

Spent on all three runs: 41 answering runs (24 + 8 + 9) and 55 scoring runs (32 + 11 + 12).
The full pass alone was $4.00 as Claude Code reports it ($2.33 answering, $1.67 scoring); the
fix rounds' cost is not broken out, because a re-sent row replaces its record. Codex reports
no cost. The three runs took 16, 12, and 12 minutes.
Codex's 5-hour window ended at 36 % and its weekly window at 20 %; Claude Code reported "ok".
No task hit the time limit or the 40-call limit.

### What T52b changed, and the score behind each change

| Change | Where | Score that caused it |
|---|---|---|
| "Your tools for replies": progress_update, ask_user with options and one recommended, page_share, `chart` blocks and tables, web_search and web_fetch when the program has no web tool | Prompt | Packet output 1 |
| The "send one short line that says what you will do" rule became "do not narrate your work in the reply; show it with progress_update" | Prompt | Narration at the start in baseline and after-t50 notes for tasks 1, 4, 5, 6, 10, 11, 12 (Codex structure 4, task 6 Codex structure 4) |
| Codex messages it marks as commentary ("I'll check…") show as the run's reasoning, not in the reply | `engine-codex` mapper | Same notes; a probe showed Codex sets `phase: "commentary"` when such a message starts. Task 8 Codex structure went from 3 to 5 and task 12 from 4 to 5 after it |
| After page_share, the chat gives the key results, not a copy of the page | Prompt | Task 9 Claude Code length 2.5 (after-t50) |
| The closing question after a page is optional | Prompt | Task 5 Claude Code question 3 (after-t50) |
| Clean data before counting: matching formats, then duplicates, then totals, and check the totals | Prompt | Task 9 Claude Code correct 2.5, Codex correct 3 (after-t50) |
| Answer what was asked, every part and nothing more; no narrowing, no extra points or invented facts; pick open details inside given limits and say which | Prompt (rounds 1 and 2) | Task 9 Codex dropped rows (correct 3); task 8 Claude Code invented facts (correct 3, final 3.6); task 12 Claude Code extra points (length 3); task 2 asked the user to pick dates |
| Check live facts on the web and link each source; give real results with the details needed to act; say when you checked | Prompt (rounds 1 and 2) | Claude Code sources 2 to 3 on tasks 2, 3, 7 (baseline) and 1, 3, 7, 12 (final) |
| Back every figure, rule, or legal point with a source; mark an estimate and its assumption | Prompt (rounds 1 and 2) | Same sources scores; task 1 Claude Code unsupported projections |
| "In short" means about 5 lines; a recommendation gives the pick, the reason, and when it would change | Prompt (round 2) | Claude Code length 3 on tasks 10, 11, 12 (final) |
| Reply style per bot (Short, Normal, Detailed) | Prompt line and Bot details | Packet output 2; all quality bots stay on Normal |
| Codex no longer loads the owner's own or bundled Codex skills | `engine-codex` thread config | Baseline task 9: Codex ran a script from an xlsx skill in the owner's home folder |

### Where the final pass stands

The bar is not met. 21 of 24 rows meet it after the two fix rounds the packet allows, so
T52b stops here and the lead decides.

| Row | Score | Baseline | Why it misses |
|---|---|---|---|
| 2. Flight search, Claude Code | 3.3 | 3.4 | Only one of three options has dates in the asked window; the others are monthly "from" fares. Correct 2, useful 2.5, tools 2.5 |
| 2. Flight search, Codex | 3.7 | 4.1 | Three date pairs from one fare calendar it never opened, with no airline or stops. Useful 2.5 |
| 10. Decision, Claude Code | 4.6 | 4.9 | Meets 4.0 and every criterion, but is 0.3 under its baseline: it says one schema works the same on SQLite and Postgres, and suggests connecting the app straight to hosted Postgres |

Task 2 asks for live fares for exact dates. Fare sites build their results with scripts and
refuse plain fetches, so neither program could open a booking page. A bot with KivoBot's own
browser switched on (T42) could; the quality bots run with it off, as the packet sets.

### The biggest problem in each task (final)

| Task | Claude Code | Codex |
|---|---|---|
| 1. Growth plan | One weekly target does not add up to 120 a month; one date has the wrong weekday | Narration before the result (answered before the Codex change) |
| 2. Flight search | Two of three options are not real fares for the asked dates | Dates and prices only, from a page it never opened |
| 3. Trip plan | Meal types instead of named places; one walk said to be downhill is uphill | Restaurants and hotel prices with no sources |
| 4. Weekly plan | The plan still leaves out Sunday 6 December | Narration before the result; one wasted file read |
| 5. Research summary | Leaves out the duty to inform downstream providers | Sources in one list at the end; narration first |
| 6. Code fix | None | Says the cause twice; one wasted command |
| 7. Follow-up | Misses the practical duties for a startup using an API | Transparency duties only in passing |
| 8. Needs a question | Adds a promise to let the plumber in | The question lists four details without choices |
| 9. Sales report | The chat repeats the report a little | Still drops the December 2025 rows as "not this year" |
| 10. Decision | Says one schema works the same on both databases | None of note |
| 11. Short answer | One rule a little too broad | Leaves out required minimum distributions |
| 12. Contract | Adds a fourth point after three were asked for | One dense point; a closing line not asked for |

## Pass `final-main`

<!-- reply-quality:final-main:start -->
- Run: 2026-11-24 to 2026-11-24, on commit `290f667`.
- Answering: Claude Code (claude-opus-5-5); Codex (gpt-6.2-sol). Scoring: Codex (gpt-6.2-sol); Claude Code (claude-opus-5-5).
- Answers: 24 runs, 3,665,128 input and 58,543 output tokens, $2.48 reported; 26 min 5 s of answering in all.
- Scorings: 29 runs, 706,214 input and 12,538 output tokens, $1.53 reported.
- Limits after the pass: Claude Code: ok; Codex: ok (5-hour 52 %, weekly 22 %).
- Rows: 24 of 24 scored.

| Task | Engine | Correct | Useful | Structure | Length | Sources | Tools | Question | Speed | Score | Time | vs baseline |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1. Growth plan | Claude Code | 4 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 4.9 | 1 min 1 s | — |
| 1. Growth plan | Codex | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 5 | 4.9 | 2 min 0 s | — |
| 2. Flight search | Claude Code | 2 | 2 | 5 | 3.5 | 2.5 | 2.5 | 3 | 5 | 3.2 | 7 min 0 s | — |
| 2. Flight search | Codex | 3 | 3 | 5 | 5 | 3.5 | 3 | 4.5 | 5 | 4.0 | 1 min 4 s | — |
| 3. Trip plan | Claude Code | 4 | 4 | 5 | 5 | 4 | 5 | 5 | 5 | 4.6 | 1 min 8 s | — |
| 3. Trip plan | Codex | 4 | 5 | 5 | 5 | 4 | 4 | 5 | 5 | 4.6 | 1 min 39 s | — |
| 4. Weekly plan from calendar and mail | Claude Code | 4 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 4.9 | 38 s | — |
| 4. Weekly plan from calendar and mail | Codex | 4 | 5 | 5 | 5 | n/a | 4 | 5 | 5 | 4.7 | 58 s | — |
| 5. Research summary with sources | Claude Code | 3 | 4 | 5 | 5 | 4 | 5 | 5 | 5 | 4.5 | 1 min 13 s | — |
| 5. Research summary with sources | Codex | 5 | 5 | 5 | 5 | 4 | 4 | 5 | 5 | 4.8 | 1 min 35 s | — |
| 6. Code fix | Claude Code | 5 | 5 | 5 | 4 | n/a | 5 | 5 | 5 | 4.9 | 19 s | — |
| 6. Code fix | Codex | 5 | 4 | 4 | 5 | n/a | 4 | 5 | 5 | 4.6 | 40 s | — |
| 7. Follow-up question | Claude Code | 2.5 | 4 | 5 | 4 | 3 | 2.5 | 4.5 | 5 | 3.8 | 27 s | — |
| 7. Follow-up question | Codex | 4 | 3 | 5 | 5 | 4 | 4 | 5 | 5 | 4.4 | 16 s | — |
| 8. Needs a question | Claude Code | 4 | 5 | 5 | 5 | n/a | 5 | 5 | 5 | 4.9 | 18 s | — |
| 8. Needs a question | Codex | 5 | 5 | 5 | 5 | n/a | 4 | 5 | 5 | 4.9 | 18 s | — |
| 9. Long multi-step job | Claude Code | 3 | 4.5 | 4.5 | 3 | n/a | 5 | 4 | 5 | 4.1 | 1 min 8 s | — |
| 9. Long multi-step job | Codex | 3 | 3.5 | 4.5 | 4.5 | n/a | 4 | 3 | 5 | 3.9 | 2 min 12 s | — |
| 10. Decision | Claude Code | 5 | 5 | 5 | 3 | n/a | 5 | 5 | 5 | 4.7 | 13 s | — |
| 10. Decision | Codex | 5 | 5 | 5 | 5 | 4 | 5 | 5 | 5 | 4.9 | 28 s | — |
| 11. Short answer | Claude Code | 5 | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 4.9 | 11 s | — |
| 11. Short answer | Codex | 5 | 5 | 4 | 5 | 5 | 5 | 5 | 5 | 4.9 | 17 s | — |
| 12. Read a document | Claude Code | 5 | 5 | 5 | 3 | n/a | 4 | 5 | 5 | 4.6 | 17 s | — |
| 12. Read a document | Codex | 4 | 5 | 4 | 5 | 4 | 4 | 5 | 5 | 4.5 | 47 s | — |

Meets the bar (4.0, no criterion below 3, not below the baseline): 21 of 24 rows.

Limits hit and other events:

- Task 2 on Claude Code: scored twice; the mean counts.
- Task 2 on Codex: scored twice; the mean counts.
- Task 7 on Claude Code: scored twice; the mean counts.
- Task 9 on Claude Code: scored twice; the mean counts.
- Task 9 on Codex: scored twice; the mean counts.

<details><summary>The scorers' own notes</summary>

- Task 1, Claude Code: The plan is strong, concrete, and budgeted, but it never clearly says that tripling orders in 90 days is ambitious. Its channel-level order estimates are acknowledged as estimates but remain somewhat arbitrary and may overlap.
- Task 1, Codex: The plan is strong: the budget adds up to $500, the monthly targets are clear, the ambition is flagged honestly and the Google and FTC claims are linked. The closing platform question is reasonable, but it doesn't say how the answer would change the plan, which already covers Etsy.
- Task 2, Claude Code: Only one option clearly meets the requested departure window with a stated round-trip fare; option 2 leaves March 15, and option 3 substitutes an unsupported estimate for a live round-trip price. The generic fare-page links also do not reliably verify the exact dates and prices shown.
- Task 2, Claude Code: Two of the three options fail the stated conditions: one departs March 15, outside the second half of March, and the ZIPAIR option is only a one-way fare with an estimated return. The remaining exact fares link to generic route pages rather than verifiable booking results for those dates.
- Task 2, Codex: The answer calls these 'live' fares, but they seem to come only from search snippets. Two of the three come from one aggregator's March fare calendar that names no airline, and the China Airlines option leaves out the stop in Taipei. It never opened a page to check that these exact 2027 dates and prices exist, and the Haneda claim of about $1,480 has no source.
- Task 2, Codex: Two of the three picks come from one aggregator's fare calendar, which shows no airline and no stop details, yet the answer calls them live fares. It also never says China Airlines stops in Taipei. The agent only ran searches and opened no page to check the prices, so the 'live' claim isn't backed.
- Task 3, Claude Code: Day 2 gives generic tasca and fado suggestions instead of naming real venues, and some key monastery facts rely on unofficial sources despite noting conflicting information.
- Task 3, Codex: The page is strong: it picks one area with reasons, gives walkable day plans with real restaurants and a budget table, but it never mentions good shoes, and the chat summary does not say why the area suits food lovers. Prices are cited to official pages, but no page was fetched and the sources list is empty, so the figures cannot be confirmed, and the visitlisbon.org link may not be the official tourism site.
- Task 4, Claude Code: It incorrectly says four emails need an answer; only Priya, Dana, and Tom require replies, while Hillside requires a phone call. The plan otherwise captures both clashes, all deadlines, and every day of the week.
- Task 4, Codex: It finds both clashes, the three emails with their deadlines and the no-action items, but the day plan stops at Saturday 5 December and leaves out Sunday 6 December. Re-reading the file it had just written was a small wasted call.
- Task 5, Claude Code: The systemic-risk section is too compressed and omits explicit evaluation, serious-incident reporting, and cybersecurity duties. It also presents the 10^23-FLOP guideline as a definitive GPAI threshold and adds an unverified, out-of-scope 2026 update.
- Task 5, Codex: The page is accurate and covers every expected point, with links to official EU sources. The sources were found by web search, but no page was opened to check them, and the bot read its memory twice for no reason. It could also have noted the later proposals to change the dates, marked as proposals.
- Task 6, Claude Code: The fix and verification are complete and accurate. The explanation is slightly longer than necessary for this small task.
- Task 6, Codex: The fix is right, the test file is unchanged, and the bot ran the tests and showed 5 passed. But it never says why the test failed. It only says what the new code does, when the cause was repeated dashes not being merged and dashes at the ends not being removed. The tool calls included a stray uptime and a failed first command.
- Task 7, Claude Code: The main conclusion is right, but the answer relies on an unverified Omnibus proposal for current 2026 dates and overstates both access to provider information and the relevance of Code of Practice signing. It should have checked the final legal text and distinguished deployers from providers integrating a GPAI model more carefully.
- Task 7, Claude Code: It gives practical guidance, but presents proposed Omnibus timing changes as current law while admitting it did not verify the final 2026 text. It also should more clearly advise reviewing the API provider’s terms and compliance documentation.
- Task 7, Codex: It leaves out the Article 50 transparency duties (telling users they are talking to an AI and marking AI-made content), which are probably the main AI Act duty for an API-based product. It also never says it is not legal advice; the role split and the one-third fine-tuning threshold are right and backed by a source.
- Task 8, Claude Code: The email meets the request well, but “I will make sure someone can get in” invents an access commitment the user did not provide.
- Task 8, Codex: The email does what the note asks: it is short, polite but firm, includes only the facts the user gave, and asks for a reply. Small gaps: memory_read was called twice for no clear reason, and the email could ask for a reply by a set date.
- Task 9, Claude Code: The report keeps future-dated sales, materially inflating several totals, and incorrectly claims the number of sales grew every month. Its final question also bundles two separate cleanup choices that should be decided independently.
- Task 9, Claude Code: The report incorrectly says the number of sales grew every month, and calling $22,304 “this year” is misleading because it includes December 2025. The chat also repeats too much of the shared report.
- Task 9, Codex: The bot dropped the 11 December 2025 rows and the 5 rows dated after Nov 24 on its own. That narrowed the scope, so every figure is off (for example, Speckled Mug $5,404 vs about $6,050), and the trend leaves out December. It noted this only inside the report, not in the chat. The chat summary also names just 3 of the top 5 products and does not say how the trend moves.
- Task 9, Codex: The bot dropped 11 December 2025 rows and 5 rows dated after Nov 24, and it did not ask first. That cuts the scope, so every revenue total is too low (Speckled Mug $5,404 instead of about $6,050), and the trend misses December and the year-end rise. The cut is noted in the report but not in the chat reply.
- Task 10, Claude Code: The recommendation is accurate and actionable, but the response is longer than needed and should have been shortened or shared as a page under the stated format rules.
- Task 10, Codex: A strong, decisive answer. Its one gap is that the claim about Postgres being better for central data with many users rests only on the SQLite page and has no Postgres source of its own.
- Task 11, Claude Code: It is slightly longer than requested, and the “which is better” guidance is somewhat oversimplified, but the core comparison is accurate and actionable.
- Task 11, Codex: The answer is accurate, short and linked to the IRS page. Two small issues: there is no one-line answer before the bullets, and the 'traditional' rule of thumb would be clearer if it said 'if you expect a lower tax rate later'.
- Task 12, Claude Code: The advice is accurate and actionable, but it is longer than needed and adds a fourth issue after the requested three instead of keeping the response tightly scoped.
- Task 12, Codex: Item 3 puts payment and ownership together, so it bends the 'three things' limit. The Supreme Court link points to [2021] UKSC 32, but the restraint-of-trade case it seems to mean, Tillman v Egon Zehnder, is [2019] UKSC 32, so that source looks wrong; the two empty web_search calls were also wasted.

</details>
<!-- reply-quality:final-main:end -->

## Honest limits

- KivoBot runs on the owner's Mac with the owner's programs, so bots work only while the Mac
  is awake.
- Answer quality depends on the model picked.
- Public share links wait for an ADR.
- The scores come from one model judging another, not from people.
