import type { Skill } from "@kivobot/contracts";
import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { useConnectionStatus } from "../../hooks";

// The skill library (M2, T43), shared by Settings → Skills and each bot's Skills part. It is
// read with `skills.list` and read again when the daemon says the library changed.

interface SkillsState {
  skills: Skill[] | null;
  error: string | null;
}

const useSkillsStore = create<SkillsState>()(() => ({ skills: null, error: null }));

let loading: Promise<void> | null = null;

/** Reads the library again. Calls made while one is in flight share it. */
export function reloadSkills(): Promise<void> {
  loading ??= call("skills.list", {})
    .then(
      (r) => useSkillsStore.setState({ skills: r.skills, error: null }),
      (e: unknown) =>
        useSkillsStore.setState({ error: e instanceof Error ? e.message : String(e) }),
    )
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function useSkills(): SkillsState & { reload: () => void } {
  const state = useSkillsStore();
  const { connection } = useConnectionStatus();
  const reload = useCallback(() => void reloadSkills(), []);
  useEffect(() => {
    if (connection === "open") reload();
  }, [connection, reload]);
  useEffect(
    () =>
      onLive((event) => {
        if (event.type === "skills.changed") reload();
      }),
    [reload],
  );
  return { ...state, reload };
}

/** A file the user picked, as `skills.import` takes it. */
export async function fileToImport(file: File): Promise<{ path: string; base64: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return { path: rel && rel.length > 0 ? rel : file.name, base64: btoa(binary) };
}

/** For a skill's editor: its instructions, read once when it opens. */
export function useSkillText(id: string | null): {
  instructions: string | null;
  error: string | null;
} {
  const [instructions, setInstructions] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setInstructions(null);
    setError(null);
    if (id === null) return;
    let cancelled = false;
    call("skills.get", { id }).then(
      (r) => {
        if (!cancelled) setInstructions(r.instructions);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id]);
  return { instructions, error };
}
