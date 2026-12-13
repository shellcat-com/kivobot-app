import type { BotTemplate } from "@kivobot/contracts";
import { codeReviewer } from "./code-reviewer";
import { developer } from "./developer";
import { fileOrganizer } from "./file-organizer";
import { marketingPlanner } from "./marketing-planner";
import { morningBrief } from "./morning-brief";
import { projectManager } from "./project-manager";
import { repoWatcher } from "./repo-watcher";
import { researcher } from "./researcher";
import { studyCoach } from "./study-coach";
import { writer } from "./writer";

/** The ten templates of master plan 4.15, in the order the gallery shows them. */
export const TEMPLATES: readonly BotTemplate[] = [
  developer,
  codeReviewer,
  researcher,
  writer,
  projectManager,
  morningBrief,
  marketingPlanner,
  studyCoach,
  fileOrganizer,
  repoWatcher,
];
