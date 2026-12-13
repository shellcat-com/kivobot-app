import type { BotTemplate } from "@kivobot/contracts";
import { useCallback, useEffect, useState } from "react";
import { call } from "../../client/rpc";

// The ten templates come from `templates.list`. They never change while the app runs, so the
// list is kept after the first load and shown again, even while the daemon is unreachable.

let cached: BotTemplate[] | null = null;

export type TemplatesState =
  | { status: "loading"; templates: null; error: null }
  | { status: "error"; templates: null; error: string }
  | { status: "ready"; templates: BotTemplate[]; error: null };

/** For tests. */
export function resetTemplateCache(): void {
  cached = null;
}

export function useTemplates(input: { active: boolean; online: boolean }): TemplatesState & {
  retry: () => void;
} {
  const [state, setState] = useState<TemplatesState>(
    cached
      ? { status: "ready", templates: cached, error: null }
      : { status: "loading", templates: null, error: null },
  );
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load when the user presses Retry.
  useEffect(() => {
    if (!input.active || cached || !input.online) return;
    let cancelled = false;
    setState({ status: "loading", templates: null, error: null });
    call("templates.list", {})
      .then((r) => {
        cached = r.templates;
        if (!cancelled) setState({ status: "ready", templates: r.templates, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({
            status: "error",
            templates: null,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [input.active, input.online, attempt]);

  return { ...state, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
