import { Sparkles } from "lucide-react";
import { t } from "../../copy/en";
import { registerDetailsSlot } from "../panels/store";
import { registerSettingsPane } from "../settings/registry";
import { registerCommands } from "../shell/commands";
import { shell } from "../shell/store";
import { BotSkills } from "./BotSkills";
import { openSkillEditor } from "./SkillEditor";
import { SKILLS_ROWS, SkillsPane } from "./SkillsPane";

// Loaded by the shell's loadFeatures before the first render (M2, T43): Settings → Skills,
// the Skills part of a bot's details, and two palette commands.

registerSettingsPane({
  id: "skills",
  group: "agents",
  order: 40,
  label: t("skills.nav"),
  icon: Sparkles,
  rows: SKILLS_ROWS,
  component: SkillsPane,
});

registerDetailsSlot("skills", BotSkills);

registerCommands("skills", () => [
  {
    id: "skills-open",
    group: "settings",
    label: t("skills.commands.open"),
    keywords: ["skill", "know-how", "SKILL.md"],
    run: () => shell().openSettings("skills"),
  },
  {
    id: "skills-new",
    group: "actions",
    label: t("skills.commands.create"),
    keywords: ["skill", "add skill"],
    needsDaemon: true,
    run: () => {
      shell().openSettings("skills");
      openSkillEditor(null);
    },
  },
]);
