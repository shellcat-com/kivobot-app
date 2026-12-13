import { SKILL_LIMITS, type Skill } from "@kivobot/contracts";
import { Button, Dialog, Input, Textarea } from "@kivobot/ui";
import { useEffect, useId, useState } from "react";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { shell } from "../shell/store";
import { reloadSkills, useSkillText } from "./useSkills";

// The skill editor (M2, T43): a name, the one-line description bots read, and the
// instructions. It writes SKILL.md through `skills.save`. A skill's other files stay as they
// are. Delete asks once more in place, since a deleted folder cannot come back.

/** Which skill the editor shows: `null` for a new one. Closed when `open` is false. */
export const useSkillEditor = create<{ open: boolean; skill: Skill | null }>()(() => ({
  open: false,
  skill: null,
}));

export function openSkillEditor(skill: Skill | null = null): void {
  useSkillEditor.setState({ open: true, skill });
}

const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength;

export function SkillEditor() {
  const { open, skill } = useSkillEditor();
  const close = () => useSkillEditor.setState({ open: false });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? null : close())}
      title={skill ? t("skills.editor.editTitle") : t("skills.editor.newTitle")}
      description={t("skills.editor.description")}
      className="w-[min(40rem,calc(100vw-2rem))]"
    >
      {open ? <EditorBody key={skill?.id ?? "new"} skill={skill} onDone={close} /> : null}
    </Dialog>
  );
}

function EditorBody(props: { skill: Skill | null; onDone: () => void }) {
  const { skill } = props;
  const text = useSkillText(skill?.id ?? null);
  const [name, setName] = useState(skill?.name ?? "");
  const [summary, setSummary] = useState(skill?.description ?? "");
  const [body, setBody] = useState("");
  const [loaded, setLoaded] = useState(skill === null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const ids = { name: useId(), summary: useId(), body: useId(), help: useId(), bodyHelp: useId() };

  useEffect(() => {
    if (text.instructions !== null && !loaded) {
      setBody(text.instructions);
      setLoaded(true);
    }
  }, [text.instructions, loaded]);

  const tooLong = bytesOf(body) > SKILL_LIMITS.fileBytes - 1_024;
  const problem =
    name.trim() === ""
      ? t("skills.editor.needName")
      : summary.trim() === ""
        ? t("skills.editor.needSummary")
        : tooLong
          ? t("skills.editor.tooLong")
          : null;

  const save = async () => {
    if (problem) {
      setError(problem);
      return;
    }
    setBusy("save");
    setError(null);
    try {
      await call("skills.save", {
        ...(skill ? { id: skill.id } : {}),
        name: name.trim(),
        description: summary.trim(),
        instructions: body,
      });
      await reloadSkills();
      props.onDone();
    } catch (e) {
      setError(t("skills.editor.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!skill) return;
    setBusy("delete");
    setError(null);
    try {
      await call("skills.delete", { id: skill.id });
      await reloadSkills();
      shell().notify(t("skills.editor.deleted", { name: skill.name }));
      props.onDone();
    } catch (e) {
      setError(t("skills.editor.failed", { reason: e instanceof Error ? e.message : String(e) }));
      setBusy(null);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="skill-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.name} className="text-caption font-medium text-muted">
          {t("skills.editor.name")}
        </label>
        <Input
          id={ids.name}
          value={name}
          maxLength={SKILL_LIMITS.name}
          placeholder={t("skills.editor.namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
          data-testid="skill-name"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.summary} className="text-caption font-medium text-muted">
          {t("skills.editor.summary")}
        </label>
        <Input
          id={ids.summary}
          value={summary}
          maxLength={SKILL_LIMITS.description}
          placeholder={t("skills.editor.summaryPlaceholder")}
          aria-describedby={ids.help}
          onChange={(e) => setSummary(e.target.value)}
          data-testid="skill-summary"
        />
        <p id={ids.help} className="text-small text-muted">
          {t("skills.editor.summaryHelp")}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.body} className="text-caption font-medium text-muted">
          {t("skills.editor.instructions")}
        </label>
        {text.error ? (
          <p role="alert" className="text-small text-danger">
            {t("skills.editor.loadFailed", { reason: text.error })}
          </p>
        ) : null}
        <Textarea
          id={ids.body}
          rows={12}
          value={body}
          disabled={!loaded}
          invalid={tooLong}
          placeholder={t("skills.editor.instructionsPlaceholder")}
          aria-describedby={ids.bodyHelp}
          onChange={(e) => setBody(e.target.value)}
          className="font-mono text-code"
          data-testid="skill-instructions"
        />
        <p id={ids.bodyHelp} className="text-small text-muted">
          {tooLong ? t("skills.editor.tooLong") : t("skills.editor.instructionsHelp")}
        </p>
        {skill && skill.files.length > 0 ? (
          <p className="text-small text-muted">
            {t("skills.editor.filesNote", { files: skill.files.join(", ") })}
          </p>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-small text-danger" data-testid="skill-error">
          {error}
        </p>
      ) : null}
      {confirming && skill ? (
        <p className="text-small text-muted">{t("skills.editor.deleteHelp")}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div>
          {skill ? (
            confirming ? (
              <Button
                type="button"
                variant="danger"
                busy={busy === "delete"}
                disabled={busy !== null}
                onClick={() => void remove()}
                data-testid="skill-delete-confirm"
              >
                {t("skills.editor.confirmDelete")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="text"
                className="text-danger"
                disabled={busy !== null}
                onClick={() => setConfirming(true)}
                data-testid="skill-delete"
              >
                {t("skills.editor.delete")}
              </Button>
            )
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={props.onDone} disabled={busy !== null}>
            {t("skills.editor.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            busy={busy === "save"}
            disabled={busy !== null || !loaded}
            data-testid="skill-save"
          >
            {t("skills.editor.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
