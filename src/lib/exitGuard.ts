import type { OpenTab } from "../types";

export interface ExitPendingInput {
  tabs: Pick<OpenTab, "path" | "name" | "content" | "savedContent" | "saveFailed">[];
  settingsSaveFailed: boolean;
  settingsSaving: boolean;
  syncConnected: boolean;
  pendingLocalChanges: number;
}

export interface ExitPendingSummary {
  unsavedNotes: { path: string; name: string; failed: boolean }[];
  settingsPending: boolean;
  settingsFailed: boolean;
  unsyncedChanges: number;
  hasAny: boolean;
}

export function collectExitPendingItems(input: ExitPendingInput): ExitPendingSummary {
  const unsavedNotes = input.tabs
    .filter((t) => t.content !== t.savedContent || Boolean(t.saveFailed))
    .map((t) => ({
      path: t.path,
      name: t.name,
      failed: Boolean(t.saveFailed),
    }));

  const settingsFailed = Boolean(input.settingsSaveFailed);
  const settingsPending = Boolean(input.settingsSaving) || settingsFailed;
  const unsyncedChanges =
    input.syncConnected && input.pendingLocalChanges > 0 ? input.pendingLocalChanges : 0;

  return {
    unsavedNotes,
    settingsPending,
    settingsFailed,
    unsyncedChanges,
    hasAny: unsavedNotes.length > 0 || settingsPending || unsyncedChanges > 0,
  };
}
