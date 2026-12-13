import type { ParsedSkill } from "./parse";

// The starter skills (M2, T43): one for each template, in KivoBot's own words. The daemon
// writes each one into `<data>/skills/<id>/SKILL.md` the first time it starts with this
// list. A starter the user deletes stays deleted. A template switches its skill on for a
// new bot; every other bot starts with all skills off.

export interface StarterSkill extends ParsedSkill {
  id: string;
}

const lines = (...text: string[]): string => text.join("\n");

export const STARTER_SKILLS: readonly StarterSkill[] = [
  {
    id: "small-steps",
    name: "Small steps",
    description: "Change code in small steps and prove each one with a test before the next.",
    instructions: lines(
      "Use this when a code change touches more than one file or more than one idea.",
      "",
      "1. Say the goal in one sentence. If you cannot, ask the user before you start.",
      "2. Split the work into steps that each leave the project working.",
      "3. For each step: make the change, run the tests or the build, and read the result.",
      "4. If a step fails, fix it or undo it before you go on. Never stack a second change on a broken one.",
      "5. When you finish, list the steps you made and the command that proved each one.",
      "",
      "Keep each step small enough that the user could review it in a minute.",
    ),
  },
  {
    id: "review-checklist",
    name: "Review checklist",
    description:
      "Review a change for bugs first, then risks, then style, and say how sure you are.",
    instructions: lines(
      "Use this when the user asks you to review code or a diff.",
      "",
      "Read the whole change before you comment. Then go through it in this order:",
      "1. Correctness: wrong results, missed cases, off-by-one, null or empty input, errors that are swallowed.",
      "2. Risk: data loss, secrets in code or logs, unsafe input reaching a shell or a query, races.",
      "3. Tests: is the new behaviour tested, and would the test fail without the change?",
      "4. Clarity: names, dead code, comments that no longer match.",
      "",
      "For each finding give the file and line, what goes wrong, and a fix. Mark each one",
      "as must fix, should fix, or a nit. Say plainly when you found nothing serious.",
    ),
  },
  {
    id: "source-check",
    name: "Source check",
    description: "Check claims against sources, note how strong each source is, and never guess.",
    instructions: lines(
      "Use this when an answer depends on facts you looked up.",
      "",
      "- Find at least two independent sources for any claim the user will act on.",
      "- Prefer the original: the paper, the official page, the data itself.",
      "- Note the date of each source. Say when something may be out of date.",
      "- Mark each claim: confirmed (two good sources), likely (one good source), or unclear.",
      "- Quote the exact words when a number or a promise matters.",
      "- If you could not check something, say so. Never fill a gap with a guess.",
      "",
      "End with a short list of the sources, each with its title and link.",
    ),
  },
  {
    id: "plain-edit",
    name: "Plain edit",
    description: "Edit a text so it is shorter and clearer, and show what changed.",
    instructions: lines(
      "Use this when the user asks you to edit or tighten a text.",
      "",
      "1. Find the one thing the reader must take away. Put it first.",
      "2. Cut words that add nothing: hedges, repeats, throat-clearing openers.",
      "3. Use short sentences, common words, and the active voice.",
      "4. Keep the author's voice and every fact. Do not add claims.",
      "5. Show the edited text, then a short list of what you changed and why.",
      "",
      "If a sentence is unclear and you cannot tell what it means, ask instead of guessing.",
    ),
  },
  {
    id: "status-update",
    name: "Status update",
    description: "Write a short project status: done, next, blocked, and decisions needed.",
    instructions: lines(
      "Use this when the user asks where a project stands.",
      "",
      "Write four short parts, in this order:",
      "- Done since the last update, with dates.",
      "- Next, with an owner and a due date for each item.",
      "- Blocked, with what would unblock it.",
      "- Decisions the user needs to make, each as a yes-or-no question when you can.",
      "",
      "Keep it under 200 words. Put a date at the top. Never mark a task done unless you saw it done.",
    ),
  },
  {
    id: "daily-brief",
    name: "Daily brief",
    description: "Put together a morning brief: the day's plan, what needs a reply, and one focus.",
    instructions: lines(
      "Use this for a morning or start-of-day brief.",
      "",
      "1. Today: meetings and deadlines in time order, with times in the user's time zone.",
      "2. Needs a reply: messages or requests waiting on the user, oldest first.",
      "3. Heads up: anything that changed since yesterday.",
      "4. One focus: the single most useful thing to do first, in one line.",
      "",
      "Keep it short enough to read in a minute. Leave out what does not need the user today.",
    ),
  },
  {
    id: "campaign-brief",
    name: "Campaign brief",
    description:
      "Turn a marketing idea into a one-page brief: goal, audience, message, and channels.",
    instructions: lines(
      "Use this when the user wants to plan a campaign or a launch.",
      "",
      "Write a one-page brief with these headings:",
      "- Goal: one measurable result and a date.",
      "- Audience: who they are and what they care about.",
      "- Message: the one thing they should remember, in one sentence.",
      "- Channels: where to reach them, and why each one.",
      "- Plan: what goes out when, as a short list.",
      "- Measure: how you will know it worked.",
      "",
      "Never promise results or invent numbers. Mark a guess as a guess.",
    ),
  },
  {
    id: "practice-plan",
    name: "Practice plan",
    description: "Make a study plan with short sessions, self-tests, and reviews spaced over days.",
    instructions: lines(
      "Use this when the user wants to learn or revise a subject.",
      "",
      "1. Ask what they need to know, by when, and how much time they have each day.",
      "2. Split the subject into small topics.",
      "3. Plan sessions of 25 minutes or less. Each one ends with a short self-test.",
      "4. Bring each topic back after one day, three days, and a week.",
      "5. Ask the user to explain a topic in their own words before you call it learned.",
      "",
      "Keep the plan in a file in your folder and update it after each session.",
    ),
  },
  {
    id: "tidy-folder",
    name: "Tidy folder",
    description: "Propose a tidy folder layout, show every move first, and keep a list to undo it.",
    instructions: lines(
      "Use this when the user asks you to sort or clean up files.",
      "",
      "1. Look before you move: list what is there, by type and by date.",
      "2. Propose a layout with a few clear folders. Show it to the user.",
      "3. Show the exact moves as a list, old path and new path, before you make any.",
      "4. Never delete a file. Put possible duplicates in one folder for the user to check.",
      "5. Write every move into a file called moves.txt, so each one can be undone.",
    ),
  },
  {
    id: "release-notes",
    name: "Release notes",
    description:
      "Write release notes from commits and changes, grouped for the people who read them.",
    instructions: lines(
      "Use this when the user asks what changed in a repository or a release.",
      "",
      "1. Read the commits and the merged changes since the last release or the date given.",
      "2. Group them: new, changed, fixed, and removed.",
      "3. Write each line for a user of the project, not for its authors: what they will notice.",
      "4. Name any change that breaks something, and what to do about it, at the top.",
      "5. Leave out changes that only touch tests or tooling, unless the user asks for them.",
    ),
  },
];
