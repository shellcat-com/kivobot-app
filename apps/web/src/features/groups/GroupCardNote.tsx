import { Button } from "@kivobot/ui";
import { Users } from "lucide-react";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import type { ItemRendererProps } from "../chat";
import { shell } from "../shell/store";
import { GroupAvatar } from "./GroupAvatar";
import { useGroup } from "./hooks";
import { membersOf } from "./logic";

/**
 * In a member's own chat: one of its cards waits in a group (T41). The daemon writes
 * "In the group <name>: this needs you there." with the group's id as `ref`. The row links to
 * the group, where the card is.
 */
export function GroupCardNote({ item }: ItemRendererProps<"note">) {
  const group = useGroup(item.ref);
  const { byId } = useBots();
  return (
    <div
      data-testid="group-card-note"
      className="flex min-w-0 flex-wrap items-center gap-2 text-small text-muted"
    >
      {group ? (
        <GroupAvatar colors={membersOf(group, byId).map((b) => b.avatar.color)} size={24} />
      ) : (
        <Users className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      )}
      <span className="min-w-0">{item.text}</span>
      {group ? (
        <Button variant="text" onClick={() => shell().openGroup(group.id)} data-testid="open-group">
          {t("groups.note.open", { name: group.name })}
        </Button>
      ) : (
        <span className="text-faint">{t("groups.note.gone")}</span>
      )}
    </div>
  );
}
