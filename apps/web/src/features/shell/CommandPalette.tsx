import { BotAvatar, Dialog, Kbd } from "@kivobot/ui";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { Fragment, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import {
  type CommandGroup,
  type PaletteCommand,
  paletteScore,
  useCommandSources,
} from "./commands";
import { shortcutText } from "./keys";
import { useSlot } from "./slots";
import { useShell } from "./store";

const GROUPS: CommandGroup[] = ["bots", "actions", "settings"];

/** Calls every source hook. The list of sources is fixed while the palette is open. */
function useAllCommands(own: PaletteCommand[]): PaletteCommand[] {
  const sources = useCommandSources();
  const extra = sources.flatMap((source) => source());
  return [...own, ...extra];
}

function Inner(props: {
  own: PaletteCommand[];
  initialText: string;
  onClose: () => void;
  /** Set when the search across chats is there (T38): goes to it with the text typed. */
  onSearch: ((text: string) => void) | null;
}) {
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const commands = useAllCommands(props.own);
  const [text, setText] = useState(props.initialText);
  const query = text.trim();
  const { onSearch } = props;
  return (
    <Command
      label={t("shell.palette.title")}
      loop
      filter={paletteScore}
      className="flex min-h-0 flex-col gap-2"
      data-testid="command-palette"
    >
      <Command.Input
        autoFocus
        value={text}
        onValueChange={setText}
        placeholder={t("shell.palette.placeholder")}
        className="h-(--control-height-lg) w-full rounded-control border border-border-control bg-surface-3 px-3 font-ui text-body text-fg placeholder:text-faint"
      />
      <Command.List className="max-h-[min(calc(var(--space-12)*8),60dvh)] overflow-y-auto">
        {onSearch && query ? null : (
          <Command.Empty className="px-2 py-6 text-center text-body text-muted">
            {t("shell.palette.empty")}
          </Command.Empty>
        )}
        {GROUPS.map((group) => {
          const items = commands.filter((c) => c.group === group);
          if (items.length === 0) return null;
          return (
            <Command.Group
              key={group}
              heading={t(`shell.palette.group.${group}`)}
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted"
            >
              {items.map((c) => {
                const disabled = c.disabled || (c.needsDaemon === true && offline);
                return (
                  <Fragment key={c.id}>
                    <Command.Item
                      value={`${c.group}:${c.id}`}
                      keywords={[c.label, ...(c.keywords ?? [])]}
                      disabled={disabled}
                      onSelect={() => {
                        props.onClose();
                        c.run();
                      }}
                      className="flex h-(--menu-row-height) cursor-default items-center gap-2 rounded-control px-2 text-body text-fg data-[disabled=true]:opacity-50 data-[selected=true]:bg-surface-3"
                    >
                      {c.avatar ? (
                        <BotAvatar
                          shape={c.avatar.shape}
                          color={c.avatar.color}
                          size={24}
                          animate={false}
                        />
                      ) : null}
                      <span className="truncate">{c.label}</span>
                      {disabled && c.needsDaemon && offline ? (
                        <span className="text-caption text-faint">
                          {t("shell.palette.needsDaemon")}
                        </span>
                      ) : null}
                      {c.shortcut ? (
                        <Kbd className="ml-auto">{shortcutText(c.shortcut)}</Kbd>
                      ) : null}
                    </Command.Item>
                  </Fragment>
                );
              })}
            </Command.Group>
          );
        })}
        {onSearch && query ? (
          <Command.Group
            forceMount
            heading={t("search.palette.group")}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted"
          >
            <Command.Item
              forceMount
              value="chats:search"
              onSelect={() => onSearch(text)}
              data-testid="palette-search-chats"
              // The words are in the box already; a name without them keeps this one option
              // from matching every command's name as well.
              aria-label={t("search.palette.searchTyped")}
              className="flex h-(--menu-row-height) cursor-default items-center gap-2 rounded-control px-2 text-body text-fg data-[selected=true]:bg-surface-3"
            >
              <Search className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
              <span className="truncate">{t("search.palette.searchFor", { text: query })}</span>
              <Kbd className="ml-auto">{shortcutText("mod+shift+f")}</Kbd>
            </Command.Item>
          </Command.Group>
        ) : null}
      </Command.List>
    </Command>
  );
}

/**
 * The command palette on mod+K: bots, actions, and settings (master plan 8.8). With the
 * search feature (T38) it also searches every chat: "Search chats for …" under the commands,
 * or mod+shift+F, shows the search in its place.
 */
export function CommandPalette(props: { commands: PaletteCommand[] }) {
  const open = useShell((s) => s.paletteOpen);
  const mode = useShell((s) => s.paletteMode);
  const text = useShell((s) => s.paletteSearchText);
  const setOpen = useShell((s) => s.setPalette);
  const openSearch = useShell((s) => s.openSearch);
  const backToCommands = useShell((s) => s.backToCommands);
  const SearchChats = useSlot("paletteSearch");
  const searching = mode === "search" && SearchChats !== undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={searching ? t("search.palette.title") : t("shell.palette.title")}
      closeLabel={t("shell.close")}
      className="top-(--palette-top)! translate-y-0! gap-2! p-3!"
    >
      {!open ? null : searching ? (
        <SearchChats
          key="search"
          initialText={text}
          onBack={backToCommands}
          onClose={() => setOpen(false)}
        />
      ) : (
        <Inner
          key="commands"
          own={props.commands}
          initialText={text}
          onClose={() => setOpen(false)}
          onSearch={SearchChats ? openSearch : null}
        />
      )}
    </Dialog>
  );
}
