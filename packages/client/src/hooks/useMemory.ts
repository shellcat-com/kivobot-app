import type { MemoryScope } from "@kivobot/contracts";
import { useEffect, useState } from "react";
import { call } from "../client/rpc";
import { RequestError } from "../client/socket";
import { useAppStore } from "../state/store";

/**
 * A memory file: the bot's MEMORY.md or the shared USER.md. Reloads when `memory.updated`
 * names it. Until the memory task merges, `error` is "not_implemented".
 */
export function useMemory(scope: MemoryScope, botId?: string) {
  const key = scope === "user" ? "user" : `bot:${botId}`;
  const version = useAppStore((s) => s.memoryVersion[key] ?? 0);
  const [file, setFile] = useState<{
    content: string;
    path: string;
    updatedAt: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (scope === "bot" && botId === undefined) return;
    let cancelled = false;
    void version;
    call("memory.get", { scope, ...(botId === undefined ? {} : { botId }) })
      .then((r) => {
        if (!cancelled) {
          setFile(r);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof RequestError ? e.error.code : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [scope, botId, version]);

  return {
    file,
    error,
    save: (content: string) =>
      call("memory.set", { scope, content, ...(botId === undefined ? {} : { botId }) }),
  };
}
