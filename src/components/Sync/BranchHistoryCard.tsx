import { useCallback, useEffect, useRef, useState } from "react";
import {
  CloudUpload,
  Download,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  History,
  RefreshCw,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  defaultRestoreSelection,
  desktopPreferencesRepoPath,
  mergeSelectedSettings,
  parseImportedSettings,
  serializeExportableSettings,
  SETTINGS_RESTORE_GROUPS,
  summarizeDesktopPreferences,
  type SettingsRestoreGroup,
  type SettingsRestoreSelection,
} from "../../lib/settingsSync";
import { api } from "../../lib/tauri";
import type {
  AppSettings,
  CommitSettingsPreview,
  DesktopPreferences,
  GitBranchInfo,
  GitCommitInfo,
  SyncStatusSummary,
} from "../../types";

interface BranchHistoryCardProps {
  syncStatus: SyncStatusSummary;
  settings: AppSettings;
  onApplySettings: (next: AppSettings) => Promise<void>;
  onApplyDesktopPreferences: (next: DesktopPreferences) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export function BranchHistoryCard({
  syncStatus,
  settings,
  onApplySettings,
  onApplyDesktopPreferences,
  onRefreshStatus,
  onSyncNow,
  onNotify,
}: BranchHistoryCardProps) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>(syncStatus.repo?.branch ?? "main");
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [pushingSettings, setPushingSettings] = useState(false);
  const [switchingBranch, setSwitchingBranch] = useState(false);

  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string>("");
  const [preview, setPreview] = useState<CommitSettingsPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [selection, setSelection] = useState<SettingsRestoreSelection>(defaultRestoreSelection);
  const [restoreDesktopPrefs, setRestoreDesktopPrefs] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const osPrefsPath = desktopPreferencesRepoPath(syncStatus.currentOs);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSyncedRef = useRef<string | null>(syncStatus.lastSyncedAt);
  const branchReqIdRef = useRef(0);
  const commitReqIdRef = useRef(0);
  const previewReqIdRef = useRef(0);
  const currentBranch = syncStatus.repo?.branch ?? "main";

  const loadCommits = useCallback(
    async (branchName: string) => {
      const reqId = ++commitReqIdRef.current;
      setLoadingCommits(true);
      try {
        const list = await api.githubListCommits(branchName);
        if (commitReqIdRef.current !== reqId) return;
        setCommits(list);
      } catch (err) {
        if (commitReqIdRef.current === reqId) onNotify("error", String(err));
      } finally {
        if (commitReqIdRef.current === reqId) setLoadingCommits(false);
      }
    },
    [onNotify],
  );

  const loadBranchesAndCommits = useCallback(
    async (preferredBranch?: string) => {
      const id = ++branchReqIdRef.current;
      setLoadingBranches(true);
      try {
        const list = await api.githubListBranches();
        if (branchReqIdRef.current !== id) return;
        setBranches(list);
        const desired = preferredBranch ?? selectedBranch;
        const targetBranch =
          list.find((b) => b.name === desired)?.name ??
          list.find((b) => b.isCurrent)?.name ??
          list[0]?.name ??
          currentBranch;
        setSelectedBranch(targetBranch);
        await loadCommits(targetBranch);
      } catch (err) {
        if (id === branchReqIdRef.current) onNotify("error", String(err));
      } finally {
        if (id === branchReqIdRef.current) setLoadingBranches(false);
      }
    },
    [currentBranch, loadCommits, onNotify, selectedBranch],
  );

  useEffect(() => {
    lastSyncedRef.current = syncStatus.lastSyncedAt;
    ++commitReqIdRef.current;
    ++previewReqIdRef.current;
    setLoadingCommits(false);
    setLoadingPreview(false);
    setCommits([]);
    setSelectedBranch(currentBranch);
    setPreview(null);
    setSelectedSha(null);
    void loadBranchesAndCommits(currentBranch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncStatus.repo?.owner, syncStatus.repo?.repo, syncStatus.repo?.branch]);

  useEffect(() => {
    if (syncStatus.lastSyncedAt && syncStatus.lastSyncedAt !== lastSyncedRef.current) {
      lastSyncedRef.current = syncStatus.lastSyncedAt;
      if (!loadingBranches) void loadCommits(selectedBranch);
    } else {
      lastSyncedRef.current = syncStatus.lastSyncedAt;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncStatus.lastSyncedAt]);

  const handleInspectCommit = async (commit: GitCommitInfo) => {
    const reqId = ++previewReqIdRef.current;
    setSelectedSha(commit.sha);
    setPreviewLabel(`Commit ${commit.shortSha} · ${commit.message}`);
    setLoadingPreview(true);
    setShowRawJson(false);
    setSelection(defaultRestoreSelection());
    setRestoreDesktopPrefs(true);
    try {
      const data = await api.githubPreviewCommitSettings(commit.sha);
      if (previewReqIdRef.current !== reqId) return;
      setPreview(data);
    } catch (err) {
      if (previewReqIdRef.current !== reqId) return;
      setPreview(null);
      onNotify("error", String(err));
    } finally {
      if (previewReqIdRef.current === reqId) setLoadingPreview(false);
    }
  };

  const handleSwitchBranch = async () => {
    if (!syncStatus.repo || selectedBranch === currentBranch) return;
    setSwitchingBranch(true);
    try {
      await api.githubSelectSyncRepo({
        ...syncStatus.repo,
        branch: selectedBranch,
      });
      await onRefreshStatus();
      onNotify("info", `Switched sync branch to "${selectedBranch}". Syncing latest data...`);
      await onSyncNow();
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setSwitchingBranch(false);
    }
  };

  const handlePushSettings = async () => {
    setPushingSettings(true);
    try {
      const sha = await api.githubPushSettingsNow();
      onNotify("success", `Pushed options to ${currentBranch} (${sha.slice(0, 7)})`);
      await onRefreshStatus();
      if (selectedBranch === currentBranch) {
        await loadCommits(currentBranch);
      }
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setPushingSettings(false);
    }
  };

  const handleExportLocal = () => {
    const json = serializeExportableSettings(settings);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "luremo-settings.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify("success", "Exported options to luremo-settings.json");
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedSettings(text);
      if (!parsed) {
        onNotify("error", "Invalid settings JSON file.");
        return;
      }
      setSelectedSha("local-file");
      setPreviewLabel(`Local file · ${file.name}`);
      setSelection(defaultRestoreSelection());
      setShowRawJson(false);
      setPreview({
        sha: "local-file",
        hasSettings: true,
        settingsJson: serializeExportableSettings(parsed),
        settings: parsed,
        noteCount: 0,
      });
    } catch (err) {
      onNotify("error", `Failed reading file: ${String(err)}`);
    }
  };

  const toggleGroup = (id: SettingsRestoreGroup) => {
    setSelection((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleRestore = async () => {
    const canRestoreApp =
      Boolean(preview?.settings) && SETTINGS_RESTORE_GROUPS.some((g) => selection[g.id]);
    const canRestoreDesktop = Boolean(preview?.desktopPreferences) && restoreDesktopPrefs;
    if (!canRestoreApp && !canRestoreDesktop) return;

    setRestoring(true);
    try {
      if (canRestoreApp && preview?.settings) {
        const merged = mergeSelectedSettings(settings, preview.settings, selection);
        await onApplySettings(merged);
      }
      if (canRestoreDesktop && preview?.desktopPreferences) {
        await onApplyDesktopPreferences(preview.desktopPreferences);
      }
      onNotify(
        "success",
        "Restored selected options (local vault path & pill coordinates preserved).",
      );
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setRestoring(false);
    }
  };

  const anySelected =
    (Boolean(preview?.settings) && SETTINGS_RESTORE_GROUPS.some((g) => selection[g.id])) ||
    (Boolean(preview?.desktopPreferences) && restoreDesktopPrefs);
  const desktopTags = summarizeDesktopPreferences(preview?.desktopPreferences);

  return (
    <div className="aui-card">
      <div className="aui-card-header">
        <div>
          <h2 className="aui-card-title">Options Sync & Branch History</h2>
          <p className="aui-card-desc">
            Push or back up options locally and to GitHub, inspect commits on any branch, and
            selectively restore settings.
          </p>
        </div>
        <History size={16} style={{ color: "var(--aui-ink-muted)" }} />
      </div>

      {/* Quick actions for Cloud & Local options sync */}
      <div className="sync-options-bar">
        <button
          type="button"
          className="aui-btn aui-btn-sm"
          disabled={pushingSettings}
          onClick={() => void handlePushSettings()}
        >
          <CloudUpload size={13} className={pushingSettings ? "spin" : undefined} />
          {pushingSettings ? "Pushing…" : "Push Options to Cloud"}
        </button>
        <button
          type="button"
          className="aui-btn aui-btn-sm"
          onClick={handleExportLocal}
          title="Export current options as a local JSON file"
        >
          <Download size={13} />
          Export Local JSON
        </button>
        <button
          type="button"
          className="aui-btn aui-btn-sm"
          onClick={() => fileInputRef.current?.click()}
          title="Import options from a local JSON file"
        >
          <Upload size={13} />
          Import Local JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => void handleImportFile(e)}
        />
      </div>

      {/* Branch picker */}
      <div className="branch-toolbar">
        <div className="branch-select-wrap">
          <GitBranch size={14} className="branch-icon" />
          <select
            className="aui-input"
            aria-label="GitHub branch"
            disabled={loadingBranches}
            value={selectedBranch}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedBranch(next);
              setPreview(null);
              setSelectedSha(null);
              void loadCommits(next);
            }}
          >
            {branches.length === 0 ? (
              <option value={currentBranch}>{currentBranch} (active)</option>
            ) : (
              branches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                  {b.isCurrent ? " (active)" : ""}
                </option>
              ))
            )}
          </select>
        </div>

        <button
          type="button"
          className="aui-btn aui-btn-sm"
          disabled={loadingBranches || loadingCommits}
          onClick={() => void loadBranchesAndCommits()}
          title="Refresh branches and commits"
        >
          <RefreshCw size={13} className={loadingBranches || loadingCommits ? "spin" : undefined} />
          Refresh
        </button>

        {selectedBranch !== currentBranch && (
          <button
            type="button"
            className="aui-btn aui-btn-primary aui-btn-sm"
            disabled={switchingBranch}
            onClick={() => void handleSwitchBranch()}
          >
            Use as Sync Branch
          </button>
        )}
      </div>

      {/* Commit list */}
      <div className="commit-list" role="list" aria-label="Branch commits">
        {loadingCommits ? (
          <div className="commit-empty">Loading commits on {selectedBranch}…</div>
        ) : commits.length === 0 ? (
          <div className="commit-empty">No commits found on {selectedBranch}.</div>
        ) : (
          commits.map((commit) => {
            const active = selectedSha === commit.sha;
            return (
              <div
                key={commit.sha}
                role="listitem"
                className={`commit-row ${active ? "is-selected" : ""}`}
              >
                <GitCommitHorizontal size={15} className="commit-icon" />
                <div className="commit-meta">
                  <div className="commit-msg" title={commit.message}>
                    {commit.message || "(no message)"}
                  </div>
                  <div className="commit-sub">
                    <span className="commit-sha">{commit.shortSha}</span>
                    <span>{commit.author}</span>
                    {commit.date && Number.isFinite(Date.parse(commit.date)) && (
                      <span>{new Date(commit.date).toLocaleString()}</span>
                    )}
                  </div>
                </div>
                <div className="commit-actions">
                  {/^https?:\/\//i.test(commit.htmlUrl) && (
                    <a
                      href={commit.htmlUrl}
                      className="aui-icon-btn"
                      title="Open commit on GitHub"
                      aria-label="Open commit on GitHub"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        e.preventDefault();
                        void api
                          .openExternalUrl(commit.htmlUrl)
                          .catch((err) => onNotify("error", String(err)));
                      }}
                    >
                      <ExternalLink size={13} />
                    </a>
                  )}
                  <button
                    type="button"
                    className={`aui-btn aui-btn-sm ${active ? "aui-btn-primary" : ""}`}
                    onClick={() => void handleInspectCommit(commit)}
                  >
                    Inspect
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Settings snapshot preview & selective restore */}
      {(loadingPreview || preview) && (
        <div className="restore-panel">
          <div className="restore-header">
            <div>
              <div className="restore-title">{previewLabel}</div>
              {preview && (
                <div className="restore-badges">
                  {preview.noteCount > 0 && (
                    <span className="aui-badge">{preview.noteCount} note(s)</span>
                  )}
                  {preview.settings && (
                    <>
                      <span className="aui-badge accent">Theme: {preview.settings.theme}</span>
                      <span className="aui-badge">Mode: {preview.settings.editorMode}</span>
                      <span className="aui-badge">{preview.settings.fontSize}px</span>
                    </>
                  )}
                  {preview.desktopPreferences && (
                    <span className="aui-badge success">
                      {syncStatus.currentOsLabel} desktop prefs
                    </span>
                  )}
                  {!preview.settings && !preview.desktopPreferences && (
                    <span className="aui-badge warning">No settings snapshot</span>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => {
                setPreview(null);
                setSelectedSha(null);
              }}
            >
              Close
            </button>
          </div>

          {loadingPreview ? (
            <div className="commit-empty">Loading commit settings snapshot…</div>
          ) : !preview?.hasSettings && !preview?.hasDesktopPreferences ? (
            <div className="commit-empty">
              This commit does not contain a valid <code>settings/app-settings.json</code> or{" "}
              <code>{osPrefsPath}</code> snapshot.
            </div>
          ) : (
            <>
              <div className="restore-groups">
                {preview?.settings &&
                  SETTINGS_RESTORE_GROUPS.map((group) => (
                    <label key={group.id} className="restore-group-item">
                      <input
                        type="checkbox"
                        checked={selection[group.id]}
                        onChange={() => toggleGroup(group.id)}
                      />
                      <div>
                        <div className="settings-row-title">{group.label}</div>
                        <div className="settings-row-desc">{group.description}</div>
                      </div>
                    </label>
                  ))}
                {preview?.desktopPreferences && (
                  <label className="restore-group-item">
                    <input
                      type="checkbox"
                      checked={restoreDesktopPrefs}
                      onChange={() => setRestoreDesktopPrefs((v) => !v)}
                    />
                    <div>
                      <div className="settings-row-title">
                        Desktop Preferences ({syncStatus.currentOsLabel})
                      </div>
                      <div className="settings-row-desc">
                        {desktopTags.length > 0
                          ? desktopTags.join(" · ")
                          : `Pill, opacity, backdrop, border radius & zoom (${osPrefsPath})`}
                      </div>
                    </div>
                  </label>
                )}
              </div>

              {showRawJson && (preview.settingsJson || preview.desktopPreferencesJson) && (
                <pre className="restore-json">
                  {[
                    preview.settingsJson
                      ? `// settings/app-settings.json\n${preview.settingsJson}`
                      : null,
                    preview.desktopPreferencesJson
                      ? `// ${osPrefsPath}\n${preview.desktopPreferencesJson}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join("\n\n")}
                </pre>
              )}

              <div className="restore-footer">
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setShowRawJson((v) => !v)}
                >
                  {showRawJson ? "Hide JSON" : "View JSON"}
                </button>
                <span className="restore-hint">Local vault folder is always preserved.</span>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={!anySelected || restoring}
                  onClick={() => void handleRestore()}
                >
                  <RotateCcw size={13} />
                  {restoring ? "Restoring…" : "Restore Selected"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
