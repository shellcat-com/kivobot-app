import { BotAvatar, cn } from "@kivobot/ui";
import { t } from "../../copy/en";

// Live previews for the typography rows. They read the same font, size, and wrap tokens as
// the rest of the app, and a change is applied to the root at once, so each preview
// updates as the user picks a value.

/** A sample bot message, in the interface font and size. */
export function MessagePreview() {
  return (
    <figure
      aria-label={t("appearance.preview.message")}
      data-testid="preview-message"
      className="flex gap-2 rounded-card bg-surface-1 p-3"
    >
      <BotAvatar shape="crane" color="teal" size={24} animate={false} />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-caption font-medium text-muted">
          {t("appearance.preview.botName")}
        </span>
        <p className="rounded-card bg-(--bot-teal-soft) px-3 py-2 font-ui text-body">
          {t("appearance.preview.messageText")}
        </p>
      </div>
    </figure>
  );
}

/** A sample prompt in a message box, in the prompt font and size. */
export function PromptPreview() {
  return (
    <figure
      aria-label={t("appearance.preview.prompt")}
      data-testid="preview-prompt"
      className="rounded-card border border-border-control bg-surface-1 px-3 py-2"
    >
      <p className="font-prompt text-prompt">{t("appearance.preview.promptText")}</p>
    </figure>
  );
}

const DIFF: Array<{ kind: "context" | "add" | "remove"; n: number; text: string }> = [
  { kind: "context", n: 1, text: "export function greet(user: User): string {" },
  { kind: "remove", n: 2, text: '  return "Hello " + user.name;' },
  {
    kind: "add",
    n: 2,
    text: '  return "Hello " + user.name + ", you have " + user.unread + " unread messages from " + user.team.length + " bots";',
  },
  { kind: "context", n: 3, text: "}" },
];

const SIGN = { context: " ", add: "+", remove: "−" } as const;

/** A sample diff in the code font and size. One long line shows the word wrap setting. */
export function DiffPreview() {
  return (
    <figure
      aria-label={t("appearance.preview.diff")}
      data-testid="preview-diff"
      className="overflow-hidden rounded-card bg-surface-1"
    >
      <figcaption className="flex items-center justify-between gap-2 px-3 py-1.5 text-caption text-muted">
        <span className="truncate font-code">{t("appearance.preview.diffFile")}</span>
        <span className="shrink-0 tabular-nums">
          <span aria-hidden="true">
            <span className="text-success">+1</span> <span className="text-danger">−1</span>
          </span>
          <span className="sr-only">{t("appearance.preview.counts")}</span>
        </span>
      </figcaption>
      <div className="overflow-x-auto pb-1 font-code text-code">
        {DIFF.map((line) => (
          <div
            key={`${line.kind}-${line.n}`}
            data-line={line.kind}
            className={cn(
              "flex min-w-fit gap-2 px-3",
              line.kind === "add" && "bg-(--diff-add)",
              line.kind === "remove" && "bg-(--diff-remove)",
            )}
          >
            <span
              className="w-5 shrink-0 select-none text-right text-faint tabular-nums"
              aria-hidden="true"
            >
              {line.n}
            </span>
            <span className="w-3 shrink-0 select-none text-muted" aria-hidden="true">
              {SIGN[line.kind]}
            </span>
            {line.kind !== "context" ? (
              <span className="sr-only">
                {t(line.kind === "add" ? "appearance.preview.added" : "appearance.preview.removed")}
                :{" "}
              </span>
            ) : null}
            <span className="[overflow-wrap:anywhere] [white-space:var(--code-white-space,pre)]">
              {line.text}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}

/** All three previews, for a place that shows them together. */
export function FontPreviews() {
  return (
    <div className="flex flex-col gap-3">
      <MessagePreview />
      <PromptPreview />
      <DiffPreview />
    </div>
  );
}
