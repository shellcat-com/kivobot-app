import type { PermissionRule } from "@kivobot/contracts";
import { IconButton } from "@kivobot/ui";
import { Ban, Check, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "../../../copy/en";
import type { Load } from "../data/hooks";
import { codeWords, reasonOf, ruleCoverage, toolKindWord } from "../logic/words";
import { InlineError, ListSkeleton } from "../parts";

/**
 * The saved permission rules, each with what it covers in the approval card's own words,
 * and a way to remove it.
 */
export function RulesList(props: {
  botName: string;
  load: Load<PermissionRule[]>;
  disabled: boolean;
  onRemove: (id: string) => Promise<void>;
}) {
  const { load } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);

  if (load.state === "loading") {
    return (
      <ListSkeleton label={t("panels.details.rulesLoading")} rows={2} testId="rules-loading" />
    );
  }
  if (load.state === "error") {
    return (
      <InlineError
        text={t("panels.couldNotLoad", { reason: codeWords(load.reason) })}
        onRetry={load.retry}
        testId="rules-error"
      />
    );
  }
  const remove = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await props.onRemove(id);
      setRemoved(true);
    } catch (e) {
      setError(reasonOf(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {load.data.length === 0 ? (
        <p className="text-small text-muted" data-testid="rules-empty">
          {t("panels.details.rulesEmpty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="rules-list">
          {load.data.map((rule) => (
            <li
              key={rule.id}
              className="flex items-start gap-2 rounded-card bg-surface-2 px-3 py-2"
              data-testid="rule-row"
            >
              {rule.effect === "allow" ? (
                <Check
                  className="mt-0.5 size-4 shrink-0 text-success"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              ) : (
                <Ban
                  className="mt-0.5 size-4 shrink-0 text-danger"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-small font-medium">
                  {rule.effect === "allow"
                    ? t("panels.details.ruleAllow")
                    : t("panels.details.ruleDeny")}
                  {" · "}
                  {toolKindWord(rule.toolKind)}
                </span>
                <span className="text-small break-words text-muted">{ruleCoverage(rule)}</span>
              </div>
              <IconButton
                label={t("panels.details.removeRule")}
                onClick={() => void remove(rule.id)}
                busy={busy === rule.id}
                disabled={props.disabled}
                disabledReason={t("panels.offlineShort")}
                data-testid="rule-remove"
              >
                <Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {error ? <InlineError text={t("panels.couldNotSave", { reason: error })} /> : null}
      <p role="status" className="sr-only">
        {removed ? t("panels.details.ruleRemoved", { name: props.botName }) : ""}
      </p>
    </div>
  );
}
