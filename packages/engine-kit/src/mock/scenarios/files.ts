import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { Scenario } from "../scenario";

/**
 * Changes real files in the session's workspace, for Undo (T39). `/mock files` makes
 * `notes/plan.md`, adds a line to `README.md`, and deletes `old.txt` when they are there.
 * `/mock files write <path> <words>` writes one file. Paths stay inside the workspace.
 */
export const files: Scenario = {
  name: "files",
  summary: "Makes, edits, and deletes files in the workspace.",
  async run(ctx) {
    const root = resolve(ctx.session.cwd);
    const inside = (path: string) => {
      const full = resolve(root, path);
      if (!full.startsWith(`${root}${sep}`)) throw new Error(`${path} is outside the workspace`);
      return full;
    };
    const edit = async (title: string, path: string, change: () => void) => {
      const callId = ctx.callId();
      ctx.emit({ type: "tool_start", callId, toolKind: "file_edit", title, input: { path } });
      change();
      await ctx.sleep(100);
      ctx.emit({ type: "tool_end", callId, status: "completed" });
    };
    mkdirSync(root, { recursive: true });
    const changed: string[] = [];
    if (ctx.args[0] === "write") {
      const path = ctx.args[1] ?? "note.txt";
      const text = `${ctx.args.slice(2).join(" ") || "Written by the mock engine."}\n`;
      await edit(`Write ${path}`, path, () => {
        const full = inside(path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
      });
      changed.push(path);
    } else {
      await edit("Write notes/plan.md", "notes/plan.md", () => {
        mkdirSync(join(root, "notes"), { recursive: true });
        writeFileSync(join(root, "notes/plan.md"), "# Plan\n\n1. Write the tests.\n");
      });
      changed.push("notes/plan.md");
      const readme = join(root, "README.md");
      if (existsSync(readme)) {
        await edit("Edit README.md", "README.md", () => {
          writeFileSync(readme, `${readFileSync(readme, "utf8")}\nEdited by the mock engine.\n`);
        });
        changed.push("README.md");
      }
      const old = join(root, "old.txt");
      if (existsSync(old)) {
        await edit("Delete old.txt", "old.txt", () => rmSync(old));
        changed.push("old.txt");
      }
    }
    await ctx.say(
      `I changed ${changed.length} ${changed.length === 1 ? "file" : "files"}: ${changed.join(", ")}.`,
    );
    ctx.emit({ type: "usage", inputTokens: 400, outputTokens: 90 });
  },
};

/** Reports a cost in US dollars, the way a provider billed per token does: `/mock cost 2.5`. */
export const cost: Scenario = {
  name: "cost",
  summary: "Replies and reports a cost in dollars.",
  async run(ctx) {
    const usd = Number(ctx.args[0]);
    const costUsd = Number.isFinite(usd) && usd >= 0 ? usd : 1;
    await ctx.say(`This reply cost $${costUsd.toFixed(2)}.`);
    ctx.emit({ type: "usage", inputTokens: 1000, outputTokens: 200, costUsd });
  },
};
