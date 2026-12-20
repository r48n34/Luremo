import { Cloud, CloudOff, Command, Monitor, RefreshCw } from "lucide-react";
import type { SyncStatusSummary } from "../../types";

interface StatusBarProps {
  busy: boolean;
  osLabel: string;
  wordCount: number | null;
  lineCount: number | null;
  isDirty: boolean;
  saveFailed?: boolean;
  isSyncing: boolean;
  syncStatus: SyncStatusSummary | null;
  onSyncClick: () => void;
  onOpenSyncPanel: () => void;
  onOpenCommandPalette: () => void;
}

export function StatusBar({
  busy,
  osLabel,
  wordCount,
  lineCount,
  isDirty,
  saveFailed,
  isSyncing,
  syncStatus,
  onSyncClick,
  onOpenSyncPanel,
  onOpenCommandPalette,
}: StatusBarProps) {
  const connected = Boolean(syncStatus?.connected && syncStatus?.repo);
  const pending = syncStatus?.pendingLocalChanges ?? 0;

  return (
    <footer className="status-bar" inert={busy}>
      <div className="status-group">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <Monitor size={12} />
          {osLabel}
        </span>

        {wordCount !== null && lineCount !== null && (
          <span>
            {wordCount} words · {lineCount} lines
            {saveFailed
              ? " · Save failed (Ctrl+S to retry)"
              : isDirty
                ? " · Saving..."
                : " · Saved"}
          </span>
        )}
      </div>

      <div className="status-group">
        <button
          type="button"
          className="status-pill"
          onClick={onOpenCommandPalette}
          title="Open Quick Command Palette"
        >
          <Command size={12} />
          <span>Quick Command</span>
          <span className="aui-kbd">Ctrl+K</span>
        </button>

        {connected ? (
          <button
            type="button"
            className="status-pill"
            onClick={isSyncing ? onOpenSyncPanel : onSyncClick}
            title={
              syncStatus?.repo
                ? `Sync with ${syncStatus.repo.owner}/${syncStatus.repo.repo} (Ctrl+Shift+S)`
                : "Sync with GitHub"
            }
          >
            {isSyncing ? (
              <RefreshCw size={12} className="spin" />
            ) : (
              <Cloud
                size={12}
                style={{ color: pending > 0 ? "var(--aui-warning)" : "var(--aui-success)" }}
              />
            )}
            <span>
              {isSyncing
                ? "Syncing..."
                : pending > 0
                  ? `${pending} pending`
                  : (syncStatus?.repo?.repo ?? "Synced")}
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="status-pill"
            onClick={onOpenSyncPanel}
            title="Connect GitHub Sync"
          >
            <CloudOff size={12} />
            <span>GitHub Sync</span>
          </button>
        )}
      </div>
    </footer>
  );
}
