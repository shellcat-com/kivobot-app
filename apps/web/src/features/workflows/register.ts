import { Workflow } from "lucide-react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { registerItemRenderer } from "../chat/registry";
import { registerSettingsPane } from "../settings/registry";
import { registerCommands } from "../shell/commands";
import { shell } from "../shell/store";
import { ReviewCard } from "./ReviewCard";
import { followWorkflows, useWorkflows } from "./useWorkflows";
import { openWorkflowEditor } from "./WorkflowEditor";
import { WORKFLOWS_ROWS, WorkflowsPane } from "./WorkflowsPane";

// Loaded by the shell's loadFeatures before the first render (M2, T43): Settings → Workflows,
// the review card in a chat, and palette commands to open, make, and run workflows.

registerSettingsPane({
  id: "workflows",
  group: "agents",
  order: 50,
  label: t("workflows.nav"),
  icon: Workflow,
  rows: WORKFLOWS_ROWS,
  component: WorkflowsPane,
});

registerItemRenderer("workflow_review", ReviewCard);

followWorkflows();

registerCommands("workflows", () => {
  const workflows = useWorkflows().workflows ?? [];
  return [
    {
      id: "workflows-open",
      group: "settings",
      label: t("workflows.commands.open"),
      keywords: ["workflow", "chain", "steps"],
      run: () => shell().openSettings("workflows"),
    },
    {
      id: "workflows-new",
      group: "actions",
      label: t("workflows.commands.create"),
      keywords: ["workflow", "chain"],
      needsDaemon: true,
      run: () => {
        shell().openSettings("workflows");
        openWorkflowEditor(null);
      },
    },
    ...workflows.map((w) => ({
      id: `workflow-run-${w.id}`,
      group: "actions" as const,
      label: t("workflows.commands.run", { name: w.name }),
      keywords: ["workflow", "run", w.name],
      needsDaemon: true,
      run: () => {
        call("workflows.run", { id: w.id }).then(
          () => shell().notify(t("workflows.started", { name: w.name })),
          (e: unknown) =>
            shell().notify(
              t("workflows.runFailed", { reason: e instanceof Error ? e.message : String(e) }),
            ),
        );
      },
    })),
  ];
});
