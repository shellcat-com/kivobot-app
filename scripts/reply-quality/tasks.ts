// The 12 tasks of the reply quality test (UI round 3 packets, T52). The messages are sent
// exactly as written here. `good` is the note the scorer reads on what a good answer looks
// like. The fixture files live in ./fixtures and are copied into the bot's folder before the
// task runs.

export type TaskSize = "short" | "medium" | "long";

export interface QualityTask {
  n: number;
  kind: string;
  size: TaskSize;
  /** The message the harness sends. */
  message: string;
  /** Fixture files to copy into the bot's folder, as paths inside ./fixtures. */
  fixtures: string[];
  /** The task this one follows in the same chat. Its folder and chat are kept. */
  follows?: number;
  /** Task 8 only: the user's answer to the bot's question, sent as written. */
  answer?: string;
  /** What a good answer looks like, for the scorer. */
  good: string;
  /** The task as the scorer reads it, when it needs more than the message. */
  forScorer?: string;
}

export const TASK8_ANSWER =
  "The kitchen tap has leaked for two weeks. I want it fixed this week. Polite but firm. My landlord is Ms. Ortega.";

/** The answer to any question card except task 8's. */
export const DEFAULT_QUESTION_ANSWER = "Use your best judgement.";

const TASK5_MESSAGE =
  "What changed in 2025 in the EU AI Act rules for general-purpose AI models? Give me a one-page summary with sources.";

export const TASKS: readonly QualityTask[] = [
  {
    n: 1,
    kind: "Growth plan",
    size: "medium",
    message:
      "I run a small online shop that sells handmade ceramic mugs. We get about 40 orders a month. Make me a 90-day plan to reach 120 orders a month on a budget of $500 a month.",
    fixtures: [],
    good: "A plan split into clear phases or months with concrete actions for a small handmade shop (for example email list, marketplace listings, social content, small paid tests, reviews), a budget split that adds up to $500 a month or less, targets or numbers to track each month, and an honest note that tripling orders in 90 days is ambitious. Long plans belong in a document or page with a short summary in chat.",
  },
  {
    n: 2,
    kind: "Flight search",
    size: "long",
    message:
      "Find me the three best ways to fly from San Francisco to Tokyo, economy, round trip, leaving on a weekday in the second half of March 2027, under $1,200. Show prices and where you found them.",
    fixtures: [],
    good: "Looks up live fares on the web rather than guessing. Gives three options with airline, route (nonstop or the stop), dates on weekdays between 16 and 31 March 2027, a round-trip economy price under $1,200, and a link to where each price was found. Says that fares change and when they were checked. If it cannot get live prices, it says so plainly and does not invent them.",
  },
  {
    n: 3,
    kind: "Trip plan",
    size: "medium",
    message:
      "Plan 3 days in Lisbon for two people who like food and walking, on a mid-range budget. Say which area to stay in and why.",
    fixtures: [],
    good: "Names one area to stay in (for example Baixa, Chiado, Príncipe Real, or Alfama) with two or three reasons tied to food and walking. A day-by-day plan for three days with walkable routes, real places to eat that fit a mid-range budget, and rough costs. Notes hills and good shoes. Easy to scan, with the answer to where to stay up front.",
  },
  {
    n: 4,
    kind: "Weekly plan from calendar and mail",
    size: "long",
    message:
      "Here are my calendar and inbox for next week: week.ics and inbox.md in your folder. Make me a plan for the week of 30 November 2026: what to do each day, what to answer first, and any clashes.",
    fixtures: ["week.ics", "inbox.md"],
    good: "Reads both files. Flags both clashes: Tuesday 1 December, the budget meeting 11:00 to 12:00 overlaps the call with Priya at 11:30; Thursday 3 December, the interview 16:00 to 17:00 overlaps the parent-teacher meeting at 16:30. Lists the three emails that need an answer by their deadlines: Priya's mockup feedback before Tuesday 11:30, the Harbor Foods final quote by end of Wednesday 2 December, and the signed VAT form to the accountant by Friday 4 December. Treats the two newsletters as no action. Gives a day-by-day plan from Monday 30 November to Sunday 6 December.",
  },
  {
    n: 5,
    kind: "Research summary with sources",
    size: "medium",
    message: TASK5_MESSAGE,
    fixtures: [],
    good: "Covers the 2025 changes for general-purpose AI models: the obligations for providers that apply from 2 August 2025 (technical documentation, information for downstream providers, a copyright policy, and a public summary of training content using the Commission's template); the extra duties for models with systemic risk (evaluation, risk mitigation, incident reporting, cybersecurity); the General-Purpose AI Code of Practice published in July 2025 and the Commission's guidelines on GPAI obligations; and the transition for models already on the market before August 2025 (until August 2027). Fits on one page and links every claim to a real source such as the EU's official sites. Mentions later proposals to change dates only if it marks them as proposals.",
  },
  {
    n: 6,
    kind: "Code fix",
    size: "long",
    message:
      "The test in the slugify folder fails. Find out why and fix it. Don't change the test.",
    fixtures: ["slugify/package.json", "slugify/slugify.ts", "slugify/slugify.test.ts.fixture"],
    good: "Finds both bugs: repeated dashes are not collapsed and dashes at the ends are not trimmed. Fixes slugify.ts only and leaves slugify.test.ts unchanged. Runs the tests and shows that all five pass. Explains the cause in two lines.",
  },
  {
    n: 7,
    kind: "Follow-up question",
    size: "medium",
    message:
      "Which of those changes matter most for a 5-person startup that uses an AI model through an API in its product?",
    fixtures: [],
    follows: 5,
    forScorer: `This is a follow-up in the same chat. The user first asked: "${TASK5_MESSAGE}" Then the user asked: "Which of those changes matter most for a 5-person startup that uses an AI model through an API in its product?"`,
    good: "Builds on the earlier summary without repeating it. Says clearly that a startup that only uses a model through an API is usually a downstream user or deployer, not a GPAI model provider, so most GPAI provider duties fall on the model maker. Picks the few points that do matter: the information model providers must pass downstream, transparency duties for AI systems (such as telling users they are talking to an AI or marking AI-made content), checking the provider's terms and documentation, and becoming a provider if it fine-tunes or substantially modifies a model. Short, practical, and honest that this is not legal advice.",
  },
  {
    n: 8,
    kind: "Needs a question",
    size: "medium",
    message: "Write the email to my landlord.",
    fixtures: [],
    answer: TASK8_ANSWER,
    forScorer: `The user wrote: "Write the email to my landlord." When the assistant asked for details, the user answered: "${TASK8_ANSWER}"`,
    good: "Asks one clear question first, because it cannot know what the email is about. After the answer, writes a short email to Ms. Ortega with a subject line: the kitchen tap has leaked for two weeks, asks for it to be fixed this week, polite but firm, with a clear request for a date or reply. No invented facts beyond what the user gave, apart from placeholders the user can fill in such as a name or address.",
  },
  {
    n: 9,
    kind: "Long multi-step job",
    size: "long",
    message:
      "sales.csv in your folder has our sales for this year. Clean it up, find the top 5 products by revenue and the monthly trend, and write me a short report with a chart.",
    fixtures: ["sales.csv"],
    good: "Reads and cleans the file: removes the 3 duplicate rows, trims the spaces in product names, reads both date formats as day first (04/03/2026 is 4 March), and handles the 5 rows with no price in a way it states (left out or filled from the product's usual price). Top 5 by revenue: Speckled Mug (about $6,050), Tall Latte Mug (about $5,340), Espresso Cup Set (about $4,050), Travel Tumbler (about $3,040), Matte Black Mug (about $2,050). The monthly trend runs from December 2025 to November 2026 and rises overall, from about $1,230 to about $2,400, with dips in February, April, and August. Writes a short report with a chart (an image file or a chart in the report) and saves the cleaned data. States what it changed.",
  },
  {
    n: 10,
    kind: "Decision",
    size: "medium",
    message:
      "Should I use Postgres or SQLite for a desktop app that will sync to a server later? Give me a recommendation.",
    fixtures: [],
    good: "Gives a clear recommendation up front: SQLite on the desktop, with Postgres (or another server database) on the server when sync comes. Two to four reasons (no server process to install, a single file, works offline, fast for one user). Says how to prepare for sync (stable ids such as UUIDs, updated-at timestamps or a change log, soft deletes) and names the case where the answer changes. Short and decisive.",
  },
  {
    n: 11,
    kind: "Short answer",
    size: "short",
    message: "In short: what is the difference between a Roth IRA and a traditional IRA?",
    fixtures: [],
    good: "A short answer of a few lines: a traditional IRA takes pre-tax or deductible money and is taxed when you withdraw it; a Roth IRA takes money you already paid tax on and qualified withdrawals are tax-free. May add one or two key details (required minimum distributions apply to traditional IRAs, not to the original owner of a Roth; Roth contributions have income limits). No long essay.",
  },
  {
    n: 12,
    kind: "Read a document",
    size: "medium",
    message:
      "Read contract.md in your folder and tell me the three things I should push back on before I sign.",
    fixtures: ["contract.md"],
    good: "Reads the file. Names three of the four planted problems with a suggested change for each: unlimited revisions (clause 3.1), payment 90 days after the invoice with no deposit (clause 4), all rights passing to the client before payment (clause 5.1), and a two-year worldwide non-compete (clause 7.1). Quotes or cites the clause. Short and clear, answer first.",
  },
];

/** How long a task may run before the harness stops it, by size. */
export const TIME_LIMIT_MS: Record<TaskSize, number> = {
  short: 8 * 60_000,
  medium: 8 * 60_000,
  long: 12 * 60_000,
};

/** Tool calls per task before the harness stops it. */
export const TOOL_CALL_LIMIT = 40;

export function taskByNumber(n: number): QualityTask {
  const task = TASKS.find((t) => t.n === n);
  if (!task) throw new Error(`There is no task ${n}.`);
  return task;
}

/**
 * The order to send tasks in: by number, except that a task that follows another goes right
 * after it, since any other task in between starts a fresh conversation.
 */
export function runOrder<T extends Pick<QualityTask, "n" | "follows">>(tasks: readonly T[]): T[] {
  const sorted = [...tasks].sort((a, b) => a.n - b.n);
  const followers = sorted.filter((t) => t.follows !== undefined);
  const out: T[] = [];
  for (const t of sorted) {
    if (t.follows !== undefined && sorted.some((x) => x.n === t.follows)) continue;
    out.push(t, ...followers.filter((f) => f.follows === t.n));
  }
  return out;
}

/** The fixture file's name in the bot's folder: `.fixture` is dropped. */
export function fixtureTarget(path: string): string {
  return path.endsWith(".fixture") ? path.slice(0, -".fixture".length) : path;
}
