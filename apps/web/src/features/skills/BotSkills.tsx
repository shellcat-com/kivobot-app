import { Button, Switch } from "@kivobot/ui";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import type { DetailsSlotProps } from "../panels";
import { shell } from "../shell/store";
import { useSkills } from "./useSkills";

// The Skills part of a bot's details (M2, T43): one switch per skill in the library. Every
// skill starts off. The bot sees the names and descriptions of the ones that are on.

export function BotSkills({ bot, readOnly }: DetailsSlotProps) {
  const { skills } = useSkills();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const on = new Set(bot.skills ?? []);

  const toggle = async (id: string, value: boolean) => {
    setBusy(id);
    setError(null);
    // An id no longer in the library is dropped, so it never blocks the change.
    const known = new Set((skills ?? []).map((s) => s.id));
    const kept = [...on].filter((s) => s !== id && (skills === null || known.has(s)));
    const next = value ? [...kept, id] : kept;
    try {
      await call("bots.update", { id: bot.id, skills: next });
    } catch (e) {
      setError(t("skills.bot.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };

  if (skills !== null && skills.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2" data-testid="bot-skills">
        <p className="text-small text-muted">{t("skills.bot.none")}</p>
        <Button variant="secondary" onClick={() => shell().openSettings("skills")}>
          {t("skills.bot.open")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="bot-skills">
      <p className="text-small text-muted">{t("skills.bot.help", { name: bot.name })}</p>
      <ul className="flex flex-col">
        {(skills ?? []).map((skill) => (
          <li key={skill.id} className="flex min-h-12 items-center justify-between gap-3 py-1.5">
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-body">{skill.name}</span>
              <span className="line-clamp-2 text-small text-muted">{skill.description}</span>
            </div>
            <Switch
              checked={on.has(skill.id)}
              disabled={readOnly || busy !== null}
              aria-label={t("skills.bot.toggle", { name: bot.name, skill: skill.name })}
              data-testid={`bot-skill-${skill.id}`}
              onCheckedChange={(value) => void toggle(skill.id, value)}
            />
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <Button variant="text" className="self-start" onClick={() => shell().openSettings("skills")}>
        {t("skills.bot.open")}
      </Button>
    </div>
  );
}
