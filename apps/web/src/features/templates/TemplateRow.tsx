import type { BotTemplate } from "@kivobot/contracts";
import { BotAvatar, Button } from "@kivobot/ui";
import { useId } from "react";
import { t } from "../../copy/en";

/**
 * One template in the gallery (master plan 8.8): the avatar, the name, one line, and an Add
 * button. Add opens the detail view. The row is not a second tab stop: a click anywhere on
 * it does the same as Add, and a keyboard user reaches Add.
 */
export function TemplateRow(props: {
  template: BotTemplate;
  onPick: (template: BotTemplate) => void;
  animate?: boolean;
}) {
  const { template } = props;
  const summaryId = useId();
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Add button is the keyboard path.
    <li
      className="flex cursor-pointer items-center gap-3 rounded-card p-3 hover:bg-surface-2"
      data-testid={`template-row-${template.id}`}
      onClick={() => props.onPick(template)}
    >
      <BotAvatar
        shape={template.avatar.shape}
        color={template.avatar.color}
        size={40}
        animate={props.animate ?? false}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{template.name}</span>
        <span id={summaryId} className="text-small text-muted">
          {template.summary}
        </span>
      </div>
      <Button
        variant="secondary"
        aria-label={t("templates.row.addLabel", { name: template.name })}
        aria-describedby={summaryId}
        onClick={(e) => {
          e.stopPropagation();
          props.onPick(template);
        }}
        data-testid={`template-add-${template.id}`}
      >
        {t("templates.row.add")}
      </Button>
    </li>
  );
}
