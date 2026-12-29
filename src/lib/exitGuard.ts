import type { OpenTab } from "../types";

export interface ExitPendingInput {
  tabs: Pick<OpenTab, "path" | "name" | "content" | "savedContent" | "saveFailed">[];
  hasPendingSave?: (path: string) => boolean;
  settingsSaveFailed: boolean;
  settingsSaving: boolean;
  syncConnected: boolean;
  syncRunning?: boolean;
  unknown?: boolean;
  needsReview?: number;
  pendingLocalChanges: number;
}

export interface ExitPendingSummary {
  unsavedNotes: { path: string; name: string; failed: boolean }[];
  settingsPending: boolean;
  settingsFailed: boolean;
  unsyncedChanges: number;
  hasAny: boolean;
  syncNotice?: string;
}

export function collectExitPendingItems(input: ExitPendingInput): ExitPendingSummary {
  const unsavedNotes = input.tabs
    // Undo can restore the displayed text while an earlier edit is still being written.
    .filter((t) => t.content !== t.savedContent || t.saveFailed || input.hasPendingSave?.(t.path))
    .map((t) => ({
      path: t.path,
      name: t.name,
      failed: Boolean(t.saveFailed),
    }));

  const settingsFailed = Boolean(input.settingsSaveFailed);
  const settingsPending = Boolean(input.settingsSaving) || settingsFailed;
  const unsyncedChanges =
    input.syncConnected && input.pendingLocalChanges > 0 ? input.pendingLocalChanges : 0;

  const syncNotice = input.syncRunning
    ? "Sync is in progress. Exiting may leave changes pending."
    : input.needsReview
      ? `${input.needsReview} file(s) still need review.`
      : input.unknown
        ? "GitHub status is unavailable. You can still save locally."
        : undefined;
  return {
    syncNotice,
    unsavedNotes,
    settingsPending,
    settingsFailed,
    unsyncedChanges,
    hasAny:
      Boolean(syncNotice) || unsavedNotes.length > 0 || settingsPending || unsyncedChanges > 0,
  };
}
