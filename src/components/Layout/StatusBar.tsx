import { Activity, Cloud, CloudOff, Monitor, RefreshCw } from "lucide-react";
import { useMonitorSnapshot } from "../../lib/monitorStore";
import {
  formatStatusBarStats,
  type MonitorBarPosition,
  type MonitorVisibility,
} from "../../lib/preferences";
import type { SyncStatusSummary } from "../../types";

function StatusBarMonitor({
  visibility,
  onOpenMonitor,
}: {
  visibility: MonitorVisibility;
  onOpenMonitor: () => void;
}) {
  const { samples } = useMonitorSnapshot();
  const statItems = formatStatusBarStats(samples.at(-1), visibility);
  if (statItems.length === 0) return null;

  return (
    <button
      type="button"
      className="status-monitor-btn"
      onClick={onOpenMonitor}
      title="Open System monitor"
      aria-label="Open System monitor"
    >
      <Activity size={12} className="status-monitor-icon" />
      {statItems.map((item) => (
        <span
          key={item.id}
          className={`status-monitor-item ${item.warn ? "is-warn" : ""}`}
          title={item.title}
        >
          <span className="status-monitor-label">{item.label}</span>
          <span className="status-monitor-value" data-stat-id={item.id}>
            {item.value}
          </span>
        </span>
      ))}
    </button>
  );
}

interface StatusBarProps {
  busy: boolean;
  osLabel: string;
  wordCount: number | null;
  lineCount: number | null;
  isDirty: boolean;
  saveFailed?: boolean;
  isSyncing: boolean;
  reviews: number;
  syncStatus: SyncStatusSummary | null;
  monitorVisibility: MonitorVisibility;
  monitorPosition: MonitorBarPosition;
  onOpenMonitor: () => void;
  onSyncClick: () => void;
  onOpenSyncPanel: () => void;
}

export function StatusBar({
  busy,
  osLabel,
  wordCount,
  lineCount,
  isDirty,
  saveFailed,
  isSyncing,
  reviews,
  syncStatus,
  monitorVisibility,
  monitorPosition,
  onOpenMonitor,
  onSyncClick,
  onOpenSyncPanel,
}: StatusBarProps) {
  const connected = Boolean(syncStatus?.connected && syncStatus?.repo);
  const pending = syncStatus?.pendingLocalChanges ?? 0;

  const monitorChip = (
    <StatusBarMonitor visibility={monitorVisibility} onOpenMonitor={onOpenMonitor} />
  );

  return (
    <footer className="status-bar" inert={busy}>
      <div className="status-group status-group-left">
        {monitorPosition === "left" && monitorChip}

        <span className="status-os-label">
          <Monitor size={12} />
          {osLabel}
        </span>

        {wordCount !== null && lineCount !== null && (
          <span className="status-note-stats">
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
        {monitorPosition === "right" && monitorChip}
        {connected ? (
          <button
            type="button"
            className="status-pill"
            onClick={isSyncing || reviews ? onOpenSyncPanel : onSyncClick}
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
                style={{
                  color:
                    pending > 0 || reviews || syncStatus?.scanFailed
                      ? "var(--aui-warning)"
                      : "var(--aui-success)",
                }}
              />
            )}
            <span>
              {isSyncing
                ? "Syncing..."
                : reviews
                  ? `${reviews} need review`
                  : syncStatus?.scanFailed
                    ? "Vault unavailable"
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
            <span>
              {!syncStatus
                ? "Sync status unknown"
                : syncStatus.repo
                  ? "Sync offline"
                  : "GitHub Sync"}
            </span>
          </button>
        )}
      </div>
    </footer>
  );
}
