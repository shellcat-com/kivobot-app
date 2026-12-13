import { SKILL_LIMITS, type Skill } from "@kivobot/contracts";
import { Button, Menu, Skeleton } from "@kivobot/ui";
import { ChevronDown, FileText, Folder } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import { SettingsRow } from "../settings/SettingsRow";
import { shell } from "../shell/store";
import { PaneSection } from "./PaneSection";
import { openSkillEditor, SkillEditor } from "./SkillEditor";
import { fileToImport, reloadSkills, useSkills } from "./useSkills";

// Settings → Skills (M2, T43): every skill in the library, with New skill (the editor) and
// Add skill (a Markdown file or a folder with a SKILL.md). Each row says how many bots have
// the skill on. Bots switch skills on in their own details.

/** Row titles, for the search box. */
export const SKILLS_ROWS = [t("skills.title"), t("skills.newSkill"), t("skills.addSkill")];

function meta(skill: Skill, bots: number): string {
  const parts: string[] = [];
  if (skill.source === "starter") parts.push(t("skills.starter"));
  if (skill.files.length === 1) parts.push(t("skills.oneFile"));
  else if (skill.files.length > 1) parts.push(t("skills.files", { count: skill.files.length }));
  if (bots === 1) parts.push(t("skills.usedByOne"));
  else if (bots > 1) parts.push(t("skills.usedBy", { count: bots }));
  return parts.join(" · ");
}

/** Why these files cannot be one skill, in words, or null. */
export function tooLarge(files: ReadonlyArray<Pick<File, "size">>): string | null {
  if (files.length > SKILL_LIMITS.files + 1) {
    return t("skills.tooMany", { max: SKILL_LIMITS.files });
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > SKILL_LIMITS.folderBytes) {
    return t("skills.tooBig", { kb: SKILL_LIMITS.folderBytes / 1024 });
  }
  return null;
}

function AddSkill({ setError }: { setError: (error: string | null) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const add = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setError(null);
    // The daemon checks the same limits. Checking here first keeps a large folder from going
    // over the socket at all.
    const picked = [...list].filter((f) => !f.name.startsWith("."));
    const tooBig = tooLarge(picked);
    if (tooBig) {
      setError(t("skills.addFailed", { reason: tooBig }));
      return;
    }
    setBusy(true);
    try {
      let files: Array<{ path: string; base64: string }>;
      try {
        files = await Promise.all(picked.map(fileToImport));
      } catch {
        setError(t("skills.readFailed"));
        return;
      }
      const skill = await call("skills.import", { files });
      await reloadSkills();
      shell().notify(t("skills.added", { name: skill.name }));
    } catch (e) {
      setError(t("skills.addFailed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
      if (folderRef.current) folderRef.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".md,.markdown,text/markdown"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="skill-file-input"
        onChange={(e) => void add(e.target.files)}
      />
      <input
        ref={folderRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="skill-folder-input"
        // A folder pick: the browser gives every file with its path inside the folder.
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        multiple
        onChange={(e) => void add(e.target.files)}
      />
      <Menu.Root>
        <Menu.Trigger asChild>
          <Button variant="secondary" busy={busy} data-testid="skill-add">
            {busy ? t("skills.adding") : t("skills.addSkill")}
            <ChevronDown className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </Menu.Trigger>
        <Menu.Content align="end">
          <Menu.Item
            icon={<FileText className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onSelect={() => fileRef.current?.click()}
          >
            {t("skills.addFile")}
          </Menu.Item>
          <Menu.Item
            icon={<Folder className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onSelect={() => folderRef.current?.click()}
          >
            {t("skills.addFolder")}
          </Menu.Item>
        </Menu.Content>
      </Menu.Root>
    </>
  );
}

export function SkillsPane() {
  const { skills, error, reload } = useSkills();
  const { bots } = useBots();
  const [addError, setAddError] = useState<string | null>(null);
  const usage = useMemo(() => {
    const count = new Map<string, number>();
    for (const bot of bots)
      for (const id of bot.skills ?? []) count.set(id, (count.get(id) ?? 0) + 1);
    return count;
  }, [bots]);

  return (
    <div className="flex flex-col gap-6" data-testid="skills-pane">
      <PaneSection
        title={t("skills.title")}
        help={t("skills.help")}
        actions={
          <>
            <AddSkill setError={setAddError} />
            <Button variant="primary" onClick={() => openSkillEditor(null)} data-testid="skill-new">
              {t("skills.newSkill")}
            </Button>
          </>
        }
        notice={
          addError ? (
            <p role="alert" className="px-1 text-small text-danger" data-testid="skill-add-error">
              {addError}
            </p>
          ) : null
        }
      >
        <div className="contents" data-testid="skill-list">
          {error && skills === null ? (
            <SettingsRow
              plain
              title={t("skills.title")}
              help={
                <span role="alert" className="text-danger">
                  {t("skills.loadFailed", { reason: error })}
                </span>
              }
            >
              <Button variant="text" onClick={reload}>
                {t("skills.retry")}
              </Button>
            </SettingsRow>
          ) : skills === null ? (
            <SettingsRow plain title={t("skills.title")} help={<Skeleton className="h-4 w-64" />}>
              <span className="sr-only">{t("skills.loading")}</span>
            </SettingsRow>
          ) : skills.length === 0 ? (
            <SettingsRow plain title={t("skills.empty")} />
          ) : (
            skills.map((skill) => {
              const line = meta(skill, usage.get(skill.id) ?? 0);
              return (
                <SettingsRow
                  key={skill.id}
                  plain
                  title={skill.name}
                  help={
                    <span className="flex flex-col" data-testid={`skill-row-${skill.id}`}>
                      <span>{skill.description}</span>
                      {line ? <span className="text-caption text-faint">{line}</span> : null}
                    </span>
                  }
                >
                  <Button
                    variant="secondary"
                    aria-label={t("skills.editLabel", { name: skill.name })}
                    onClick={() => openSkillEditor(skill)}
                    data-testid={`skill-edit-${skill.id}`}
                  >
                    {t("skills.edit")}
                  </Button>
                </SettingsRow>
              );
            })
          )}
        </div>
      </PaneSection>
      <SkillEditor />
    </div>
  );
}
