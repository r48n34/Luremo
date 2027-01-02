import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SyncStatusSummary, SyncReport, ConflictItem } from "../types";
import { api } from "./tauri";
import { latestRefresh } from "./refresh";

export function useSyncStore() {
  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary | null>(null);
  const syncRunning = useRef(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncReport, setLastSyncReport] = useState<SyncReport | null>(null);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);

  const checkingStatus = useRef(false);
  const refreshSyncStatus = useMemo(() => {
    const refresh = latestRefresh(api.getSyncStatus, (status) => {
      setSyncStatus(status);
      if (!status.pendingReviews) setConflicts((items) => (items.length ? [] : items));
    });
    return async () => {
      checkingStatus.current = true;
      try {
        return await refresh();
      } catch {
        setSyncStatus(null);
        return null;
      } finally {
        checkingStatus.current = false;
      }
    };
  }, []);

  // A status check scans the vault. Batch bursts of successful saves.
  const statusTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(statusTimer.current), []);

  const queueStatus = useCallback(() => {
    window.clearTimeout(statusTimer.current);
    statusTimer.current = window.setTimeout(() => {
      statusTimer.current = undefined;
      void refreshSyncStatus();
    }, 250);
  }, [refreshSyncStatus]);

  return {
    syncStatus,
    syncRunning,
    isSyncing,
    setIsSyncing,
    lastSyncReport,
    setLastSyncReport,
    conflicts,
    setConflicts,
    conflictModalOpen,
    setConflictModalOpen,
    checkingStatus,
    refreshSyncStatus,
    statusTimer,
    queueStatus,
    setSyncStatus,
  };
}
