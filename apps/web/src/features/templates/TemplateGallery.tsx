import type { BotTemplate } from "@kivobot/contracts";
import { Dialog } from "@kivobot/ui";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections, useSettings } from "../../hooks";
import { shell } from "../shell/store";
import type { CategoryChip } from "./filter";
import { type CreateFromTemplate, TemplateDetail } from "./TemplateDetail";
import { TemplateList } from "./TemplateList";
import { useTemplates } from "./useTemplates";

export interface TemplateGalleryProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the new bot's id after it exists. The caller opens its chat. */
  onCreated: (botId: string) => void;
}

/**
 * The template gallery (J19, master plan 8.8 and 4.15). A dialog with two views: the list of
 * ten templates, and the detail of one. It fills the `templateGallery` slot of the shell and
 * opens from "Start from a template" in the create-bot dialog and from the command palette.
 */
export function TemplateGallery(props: TemplateGalleryProps) {
  return props.open ? <GalleryDialog {...props} /> : null;
}

function GalleryDialog(props: TemplateGalleryProps) {
  const { connection } = useConnectionStatus();
  const online = connection === "open";
  const { connections } = useConnections();
  const { settings } = useSettings();
  const state = useTemplates({ active: true, online });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryChip>("all");
  const [picked, setPicked] = useState<BotTemplate | null>(null);
  const animate = settings?.animateAvatars ?? true;

  async function create(input: CreateFromTemplate) {
    if (!picked) return;
    const bot = await call("bots.createFromTemplate", {
      templateId: picked.id,
      connectionId: input.connectionId,
      name: input.name,
      avatar: input.avatar,
    });
    props.onCreated(bot.id);
  }

  return (
    <Dialog
      open
      onOpenChange={props.onOpenChange}
      title={t("templates.title")}
      closeLabel={t("templates.close")}
      className="h-[min(calc(var(--space-12)*14),calc(100dvh-var(--space-8)))]! w-[min(calc(var(--space-12)*15),calc(100vw-var(--space-8)))]! overflow-hidden!"
    >
      {picked ? (
        <TemplateDetail
          // A new template starts with its own name, look, and routines.
          key={picked.id}
          template={picked}
          connections={connections}
          online={online}
          animate={animate}
          onCreate={create}
          onBack={() => setPicked(null)}
          onOpenProviders={() => {
            props.onOpenChange(false);
            shell().openSettings("providers");
          }}
        />
      ) : (
        <TemplateList
          state={state}
          online={online}
          query={query}
          onQuery={setQuery}
          category={category}
          onCategory={setCategory}
          onPick={setPicked}
          animate={animate}
        />
      )}
    </Dialog>
  );
}
