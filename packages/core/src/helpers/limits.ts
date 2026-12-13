// The limits of master plan 4.20, as named constants. The tool schemas and the service read them.

/** The longest brief, in characters. */
export const BRIEF_MAX = 12_000;
/** The longest title, in characters. The default title is the brief's first line, cut to this. */
export const TITLE_MAX = 80;
/** The longest `requestId`, in characters. */
export const REQUEST_ID_MAX = 128;
/** A helper's result reaches the bot cut to this many characters, with a note when cut. */
export const RESULT_MAX = 20_000;
/** The helper item's `resultPreview` holds this many characters of the result. */
export const PREVIEW_MAX = 280;
/** One job can use this many helpers in all. A second opinion is not part of a job. */
export const HELPERS_PER_JOB = 8;
/** `helper_status` reads one to this many helpers. */
export const STATUS_IDS_MAX = 8;
/** A helper's question that its bot has goes to the user after this long without an answer. */
export const QUESTION_WAIT_MS = 2 * 60_000;
/**
 * The `triggerRef` prefix of an "Ask once" helper (T33). The bot never sees that message, so
 * the switch summary leaves it out too.
 */
export const ONCE_REF = "once:";
