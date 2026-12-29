import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  FolderGit2,
  Github,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { BranchHistoryCard } from "./BranchHistoryCard";
import { SyncGuide } from "./SyncGuide";
import { GITHUB_BROWSER_SIGN_IN_ENABLED } from "../../lib/featureFlags";
import { detectClientOsKind, osKindLabel } from "../../lib/settingsSync";
import { api } from "../../lib/tauri";
import { confirmDialog } from "../../lib/dialogs";
import type {
  AppSettings,
  ConflictItem,
  ConflictResolution,
  DesktopPreferences,
  DeviceCodeStart,
  GitHubRepo,
  SyncReport,
  SyncStatusSummary,
} from "../../types";

interface SyncPanelProps {
  syncStatus: SyncStatusSummary | null;
  settings: AppSettings;
  githubClientId: string;
  isSyncing: boolean;
  lastReport: SyncReport | null;
  conflicts: ConflictItem[];
  onRefreshStatus: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onApplySettings: (next: AppSettings) => Promise<void>;
  onApplyDesktopPreferences: (next: DesktopPreferences) => Promise<void>;
  onResolveConflict: (item: ConflictItem, resolution: ConflictResolution) => Promise<void>;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
  onOpenSettings: () => void;
}

const NEW_REPO_URL = "https://github.com/new";
const FINE_GRAINED_TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";
const MANAGE_TOKENS_URL = "https://github.com/settings/personal-access-tokens";

export function SyncPanel({
  syncStatus,
  settings,
  githubClientId,
  isSyncing,
  lastReport,
  conflicts,
  onRefreshStatus,
  onSyncNow,
  onApplySettings,
  onApplyDesktopPreferences,
  onResolveConflict,
  onNotify,
  onOpenSettings,
}: SyncPanelProps) {
  const currentOs = syncStatus?.currentOs ?? detectClientOsKind();
  const currentOsLabel = syncStatus?.currentOsLabel || osKindLabel(currentOs);
  // Auth state
  const [deviceStart, setDeviceStart] = useState<DeviceCodeStart | null>(null);
  const [deviceMessage, setDeviceMessage] = useState<string>("");
  const [showTokenBox, setShowTokenBox] = useState(
    !GITHUB_BROWSER_SIGN_IN_ENABLED || !githubClientId.trim(),
  );
  const [tokenInput, setTokenInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollRunIdRef = useRef(0);
  const mountedRef = useRef(true);
  const [expandedConflicts, setExpandedConflicts] = useState<Set<string>>(() => new Set());

  // Repo setup state
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoSearch, setRepoSearch] = useState("");
  const [newRepoName, setNewRepoName] = useState("luremo-sync");
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [connectingRepoId, setConnectingRepoId] = useState<number | null>(null);
  const [showRepoPicker, setShowRepoPicker] = useState(false);

  const stopPolling = () => {
    pollRunIdRef.current += 1;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, []);

  useEffect(() => {
    if (syncStatus?.connected && (!syncStatus.repo || showRepoPicker)) {
      void loadRepos();
    }
  }, [syncStatus?.connected, syncStatus?.repo, showRepoPicker]);

  const loadRepos = async () => {
    setLoadingRepos(true);
    try {
      const list = await api.githubListRepos();
      setRepos(list);
    } catch (e) {
      onNotify("error", String(e));
    } finally {
      setLoadingRepos(false);
    }
  };

  const startDeviceSignIn = async () => {
    if (!GITHUB_BROWSER_SIGN_IN_ENABLED) {
      setShowTokenBox(true);
      onNotify(
        "info",
        "GitHub browser sign-in is temporarily disabled. Use Quick Connect with Token below.",
      );
      return;
    }

    const cid = githubClientId.trim();
    if (!cid) {
      setShowTokenBox(true);
      onNotify(
        "info",
        "No OAuth Client ID set yet. Use Quick Connect with GitHub Token below, or add an OAuth Client ID in Settings.",
      );
      return;
    }

    setAuthBusy(true);
    stopPolling();
    const runId = pollRunIdRef.current;
    try {
      const start = await api.githubDeviceFlowStart(cid);
      if (pollRunIdRef.current !== runId || !mountedRef.current) return;
      setDeviceStart(start);
      setDeviceMessage("Waiting for approval in your browser...");
      try {
        await navigator.clipboard.writeText(start.userCode);
        if (mountedRef.current) {
          onNotify("info", `Code ${start.userCode} copied! Opening GitHub in your browser...`);
        }
      } catch {
        // clipboard may be unavailable in restricted contexts
      }
      if (pollRunIdRef.current !== runId || !mountedRef.current) return;
      await api.openExternalUrl(start.verificationUri);

      const pollOnce = async (intervalSec: number) => {
        if (pollRunIdRef.current !== runId || !mountedRef.current) return;
        try {
          const res = await api.githubDeviceFlowPoll(cid, start.deviceCode);
          if (pollRunIdRef.current !== runId || !mountedRef.current) return;
          if (res.status === "authorized") {
            setDeviceStart(null);
            setAuthBusy(false);
            onNotify("success", `Signed in as @${res.user?.login ?? "GitHub user"}`);
            await onRefreshStatus();
            return;
          }
          if (res.status === "pending" || res.status === "slow_down") {
            const nextSec =
              res.interval ?? (res.status === "slow_down" ? intervalSec + 5 : intervalSec);
            setDeviceMessage(res.message ?? "Waiting for approval...");
            pollTimerRef.current = window.setTimeout(() => void pollOnce(nextSec), nextSec * 1000);
            return;
          }
          setDeviceStart(null);
          setAuthBusy(false);
          onNotify("error", res.message ?? "GitHub sign-in was cancelled.");
        } catch (err) {
          if (pollRunIdRef.current !== runId || !mountedRef.current) return;
          setDeviceStart(null);
          setAuthBusy(false);
          onNotify("error", String(err));
        }
      };

      pollTimerRef.current = window.setTimeout(
        () => void pollOnce(start.interval),
        start.interval * 1000,
      );
    } catch (e) {
      if (pollRunIdRef.current === runId && mountedRef.current) {
        setAuthBusy(false);
        onNotify("error", String(e));
      }
    }
  };

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    setAuthBusy(true);
    try {
      const user = await api.githubLoginWithToken(trimmed);
      setTokenInput("");
      onNotify("success", `Signed in to GitHub as @${user.login}`);
      await onRefreshStatus();
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    stopPolling();
    setDeviceStart(null);
    setAuthBusy(false);
    try {
      await api.githubLogout();
      setShowRepoPicker(false);
      onNotify("info", "Signed out of GitHub.");
      await onRefreshStatus();
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    if (!newRepoPrivate) {
      const ok = await confirmDialog({
        title: "Create public sync repository?",
        message:
          "Anyone on the internet will be able to read your synced notes, settings, terminal commands, and environment variables (including deleted items in Git history).",
        confirmLabel: "Create public repo",
        tone: "warning",
      });
      if (!ok) return;
    }
    setCreatingRepo(true);
    try {
      const target = await api.githubCreateSyncRepo(
        newRepoName.trim(),
        newRepoPrivate,
        "Personal notes and settings synced by Luremo",
      );
      setShowRepoPicker(false);
      onNotify("success", `Created & connected ${target.owner}/${target.repo}`);
      await onRefreshStatus();
      await onSyncNow();
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleSelectRepo = async (repo: GitHubRepo) => {
    const isSharedRepo =
      Boolean(syncStatus?.user?.login) &&
      repo.ownerLogin.toLowerCase() !== syncStatus!.user!.login.toLowerCase();
    if (!repo.private || isSharedRepo) {
      const reasons: string[] = [];
      if (!repo.private) {
        reasons.push(
          "This repository is PUBLIC. Anyone on the internet can read your synced notes, settings, terminal commands, and environment variables.",
        );
      }
      if (isSharedRepo) {
        reasons.push(
          `This repository is owned by @${repo.ownerLogin} rather than your account. Collaborators with write access can read your synced data and propose changes to synced terminal profiles.`,
        );
      }
      const ok = await confirmDialog({
        title: `Connect ${repo.fullName}?`,
        message: `${reasons.join("\n\n")}\n\nConnect ${repo.fullName} anyway?`,
        confirmLabel: "Connect anyway",
        tone: "warning",
      });
      if (!ok) {
        return;
      }
    }
    const branch = repo.defaultBranch || "main";
    setConnectingRepoId(repo.id);
    try {
      await api.githubSelectSyncRepo({
        owner: repo.ownerLogin,
        repo: repo.name,
        branch,
        private: repo.private,
        htmlUrl: repo.htmlUrl,
      });
      setShowRepoPicker(false);
      await onRefreshStatus();
      onNotify("info", `Connected to ${repo.fullName} (${branch}). Syncing latest data...`);
      await onSyncNow();
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setConnectingRepoId(null);
    }
  };

  const filteredRepos = repos.filter((r) =>
    r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase()),
  );

  return (
    <div className="panel-scroll">
      <div className="panel-container">
        <div className="panel-heading">
          <div>
            <h1>GitHub Sync</h1>
            <p>
              Keep your Markdown notes, settings, terminal profiles, and {currentOsLabel} desktop
              preferences synced via GitHub—no Git CLI needed. Windows, macOS, and Linux each keep
              their own separate desktop setup.
            </p>
          </div>
          {syncStatus?.connected && syncStatus.repo && (
            <button
              type="button"
              className="aui-btn aui-btn-primary"
              disabled={isSyncing}
              onClick={() => void onSyncNow()}
            >
              <RefreshCw size={14} className={isSyncing ? "spin" : undefined} />
              {isSyncing ? "Syncing..." : "Sync Now"}
            </button>
          )}
        </div>

        {/* Step 1: Not Signed In */}
        {!syncStatus?.connected && (
          <div className="aui-card">
            <div className="aui-card-header">
              <div>
                <h2 className="aui-card-title">Step 1 · Sign in to GitHub</h2>
                <p className="aui-card-desc">
                  Your credentials are stored in your OS credential store (Windows Credential
                  Manager / macOS Keychain / Linux Secret Service).
                </p>
              </div>
              <span className="aui-badge accent">Secure</span>
            </div>

            {GITHUB_BROWSER_SIGN_IN_ENABLED &&
              (!deviceStart ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary"
                    disabled={authBusy}
                    onClick={() => void startDeviceSignIn()}
                  >
                    <Github size={15} />
                    Sign in with GitHub Browser
                  </button>
                  <button
                    type="button"
                    className="aui-btn"
                    onClick={() => setShowTokenBox((s) => !s)}
                  >
                    <KeyRound size={14} />
                    Quick Connect with Token
                  </button>
                  {!githubClientId.trim() && (
                    <button type="button" className="aui-btn" onClick={onOpenSettings}>
                      Configure OAuth Client ID
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <div className="device-code-box">
                    <div>
                      <div
                        style={{ fontSize: 11.5, color: "var(--aui-ink-muted)", marginBottom: 4 }}
                      >
                        Enter this one-time code on GitHub:
                      </div>
                      <div className="device-code-value">{deviceStart.userCode}</div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="aui-btn"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(deviceStart.userCode)
                            .then(() => onNotify("info", "Code copied to clipboard"))
                            .catch(() => onNotify("error", "Could not copy code to clipboard"));
                        }}
                      >
                        <Copy size={13} />
                        Copy
                      </button>
                      <button
                        type="button"
                        className="aui-btn aui-btn-primary"
                        onClick={() =>
                          void api
                            .openExternalUrl(deviceStart.verificationUri)
                            .catch((err) => onNotify("error", String(err)))
                        }
                      >
                        <ExternalLink size={13} />
                        Open GitHub
                      </button>
                    </div>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12.5,
                      color: "var(--aui-ink-muted)",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <RefreshCw size={13} className="spin" />
                      {deviceMessage}
                    </span>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => {
                        stopPolling();
                        setDeviceStart(null);
                        setAuthBusy(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ))}

            {(!GITHUB_BROWSER_SIGN_IN_ENABLED || showTokenBox) &&
              (() => {
                const trimmedToken = tokenInput.trim();
                const isClassicToken = /^ghp_/i.test(trimmedToken);
                const isFineGrainedToken = /^github_pat_/i.test(trimmedToken);
                return (
                  <div className="token-guide-wrap">
                    <div className="token-security-card">
                      <div className="token-security-header">
                        <ShieldCheck size={15} className="token-security-icon" />
                        <strong>Use a single-repo fine-grained token (recommended)</strong>
                      </div>
                      <p className="token-security-intro">
                        Restrict your token so it can only access your dedicated notes repository,
                        not your other GitHub projects.
                      </p>
                      <ol className="token-guide-steps">
                        <li>
                          Create a private notes repo first (for example <code>luremo-notes</code>),
                          if you do not have one yet.
                        </li>
                        <li>
                          Open <strong>Fine-grained personal access tokens</strong> and name it{" "}
                          <code>Luremo Notes Sync</code> with an expiration (for example 90 days).
                        </li>
                        <li>
                          Under <strong>Repository access</strong>, select{" "}
                          <strong>Only select repositories</strong> and pick only your notes repo.
                        </li>
                        <li>
                          Under <strong>Permissions → Repository permissions</strong>, set{" "}
                          <strong>Contents</strong> to <strong>Read and write</strong>. Leave all
                          other permissions off. (Metadata: Read-only is added automatically.)
                        </li>
                        <li>
                          Click <strong>Generate token</strong> and paste the{" "}
                          <code>github_pat_...</code> token below.
                        </li>
                      </ol>
                      <div className="token-guide-actions">
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm"
                          onClick={() => void api.openExternalUrl(NEW_REPO_URL)}
                        >
                          <ExternalLink size={13} />
                          Create Private Notes Repo
                        </button>
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm aui-btn-primary"
                          onClick={() => void api.openExternalUrl(FINE_GRAINED_TOKEN_URL)}
                        >
                          <ExternalLink size={13} />
                          Open Fine-Grained Token Page
                        </button>
                      </div>
                    </div>

                    <form className="form-row" onSubmit={handleTokenLogin}>
                      <input
                        className="aui-input"
                        type="password"
                        style={{ fontFamily: "var(--aui-font-mono)" }}
                        placeholder="Paste your github_pat_... token here"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="aui-btn aui-btn-primary"
                        disabled={authBusy || !trimmedToken}
                      >
                        {authBusy ? "Verifying..." : "Connect"}
                      </button>
                    </form>

                    {isFineGrainedToken && (
                      <div className="token-kind-hint is-good" role="status">
                        <ShieldCheck size={13} />
                        <span>
                          Fine-grained token detected. Make sure Repository access is limited to
                          only your notes repository.
                        </span>
                      </div>
                    )}

                    {isClassicToken && (
                      <div className="token-kind-hint is-warn" role="alert">
                        <AlertTriangle size={13} />
                        <span>
                          Classic token (<code>ghp_...</code>) detected. Classic tokens grant broad
                          access across repositories; prefer a fine-grained token (
                          <code>github_pat_...</code>) scoped to one repo.
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}
          </div>
        )}

        {/* Signed In Account Banner */}
        {syncStatus?.connected && syncStatus.user && (
          <div className="aui-card">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <img
                  src={syncStatus.user.avatarUrl}
                  alt={syncStatus.user.login}
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 99,
                    border: "1px solid var(--aui-border-strong)",
                  }}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    {syncStatus.user.name || syncStatus.user.login}
                    <span style={{ color: "var(--aui-ink-muted)", fontWeight: 400, marginLeft: 6 }}>
                      @{syncStatus.user.login}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--aui-ink-muted)",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginTop: 2,
                    }}
                  >
                    <span className="aui-badge success">Connected</span>
                    <span className="aui-badge accent">{currentOsLabel} profile</span>
                    {syncStatus.repo && (
                      <span style={{ fontFamily: "var(--aui-font-mono)" }}>
                        {syncStatus.repo.owner}/{syncStatus.repo.repo} ({syncStatus.repo.branch})
                      </span>
                    )}
                    {syncStatus.repo && !syncStatus.repo.private && (
                      <span className="aui-badge warning">Public repo</span>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                {syncStatus.repo && (
                  <>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        void api
                          .openExternalUrl(syncStatus.repo!.htmlUrl)
                          .catch((err) => onNotify("error", String(err)))
                      }
                    >
                      <ExternalLink size={13} />
                      View on GitHub
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => setShowRepoPicker((v) => !v)}
                    >
                      <FolderGit2 size={13} />
                      Switch Repo
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  title="Review or revoke GitHub tokens"
                  onClick={() => void api.openExternalUrl(MANAGE_TOKENS_URL)}
                >
                  <KeyRound size={13} />
                  Manage Tokens
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => void handleLogout()}
                >
                  <LogOut size={13} />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Create or Select Repository */}
        {syncStatus?.connected && (!syncStatus.repo || showRepoPicker) && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: 14,
            }}
          >
            <div className="aui-card">
              <div className="aui-card-header">
                <div>
                  <h2 className="aui-card-title">Create New Sync Repo</h2>
                  <p className="aui-card-desc">
                    Creates a private repository automatically. If you use a single-repo
                    fine-grained token, use Connect Existing Repo instead.
                  </p>
                </div>
                <span className="aui-badge accent">1-Click</span>
              </div>

              <form onSubmit={handleCreateRepo}>
                <div className="form-field">
                  <label className="form-label">Repository Name</label>
                  <input
                    className="aui-input"
                    style={{ fontFamily: "var(--aui-font-mono)" }}
                    value={newRepoName}
                    onChange={(e) => setNewRepoName(e.target.value)}
                    placeholder="luremo-sync"
                  />
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: 10,
                  }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 12.5,
                      cursor: "pointer",
                    }}
                  >
                    <button
                      type="button"
                      role="switch"
                      aria-checked={newRepoPrivate}
                      className={`aui-switch ${newRepoPrivate ? "is-on" : ""}`}
                      onClick={() => setNewRepoPrivate((p) => !p)}
                    />
                    <Lock size={13} />
                    Private repository
                  </label>
                  <button
                    type="submit"
                    className="aui-btn aui-btn-primary"
                    disabled={creatingRepo || !newRepoName.trim()}
                  >
                    <Plus size={14} />
                    {creatingRepo ? "Creating..." : "Create & Sync"}
                  </button>
                </div>
                {!newRepoPrivate && (
                  <div className="token-kind-hint is-warn" role="alert" style={{ marginTop: 10 }}>
                    <AlertTriangle size={13} />
                    <span>
                      Public repositories expose all synced notes, settings, terminal commands, and
                      environment variables (and deleted items remain in Git history).
                    </span>
                  </div>
                )}
              </form>
            </div>

            <div className="aui-card">
              <div className="aui-card-header">
                <div>
                  <h2 className="aui-card-title">Connect Existing Repo</h2>
                  <p className="aui-card-desc">
                    Pick a repository you already synced from another Windows or macOS machine.
                  </p>
                </div>
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Refresh repositories"
                  onClick={() => void loadRepos()}
                >
                  <RefreshCw size={14} className={loadingRepos ? "spin" : undefined} />
                </button>
              </div>

              <input
                className="aui-input"
                placeholder="Search your repositories..."
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                style={{ marginBottom: 8 }}
              />

              <div
                style={{
                  maxHeight: 190,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                {loadingRepos ? (
                  <div style={{ padding: 14, fontSize: 12.5, color: "var(--aui-ink-muted)" }}>
                    Loading repositories...
                  </div>
                ) : filteredRepos.length === 0 ? (
                  <div style={{ padding: 14, fontSize: 12.5, color: "var(--aui-ink-muted)" }}>
                    No repositories found.
                  </div>
                ) : (
                  filteredRepos.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="tree-item"
                      disabled={connectingRepoId !== null || creatingRepo || isSyncing}
                      style={{
                        border: "1px solid var(--aui-border-subtle)",
                        background: "var(--aui-inset)",
                        width: "100%",
                        textAlign: "left",
                      }}
                      onClick={() => void handleSelectRepo(r)}
                    >
                      {connectingRepoId === r.id ? (
                        <RefreshCw
                          size={14}
                          className="spin"
                          style={{ color: "var(--aui-ink-muted)" }}
                        />
                      ) : (
                        <FolderGit2 size={14} style={{ color: "var(--aui-ink-muted)" }} />
                      )}
                      <span className="tree-item-label">{r.fullName}</span>
                      <span className="aui-badge">{r.defaultBranch || "main"}</span>
                      {r.private ? (
                        <span className="aui-badge">Private</span>
                      ) : (
                        <span className="aui-badge warning">Public</span>
                      )}
                      {syncStatus?.user?.login &&
                        r.ownerLogin.toLowerCase() !== syncStatus.user.login.toLowerCase() && (
                          <span className="aui-badge warning">Shared</span>
                        )}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Affect UI Decision Cards for Sync Conflicts */}
        {conflicts.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {conflicts.map((item) => (
              <div key={item.repoPath} className="decision-card">
                <div className="aui-card-header" style={{ marginBottom: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <AlertTriangle size={16} style={{ color: "var(--aui-warning)" }} />
                    <div>
                      <h3 className="aui-card-title">Conflict in {item.displayName}</h3>
                      <p className="aui-card-desc">
                        {item.repoPath === "settings/terminal-profiles.json"
                          ? "Remote terminal profiles changed. Review commands, working directories, and environment variables before accepting—new or changed profiles will require confirmation before running."
                          : "This file was edited both on this device and on GitHub. Choose which version to keep:"}
                      </p>
                    </div>
                  </div>
                  <span className="aui-badge warning">Action Required</span>
                </div>

                <div className="decision-diff-grid">
                  <div>
                    <div className="form-label" style={{ marginBottom: 4 }}>
                      This Device (Local)
                    </div>
                    <div className="decision-diff-box">
                      {expandedConflicts.has(item.repoPath) || item.localContent.length <= 800
                        ? item.localContent
                        : `${item.localContent.slice(0, 800)}\n… (showing first 800 of ${item.localContent.length} chars)`}
                    </div>
                  </div>
                  <div>
                    <div className="form-label" style={{ marginBottom: 4 }}>
                      GitHub (Remote)
                    </div>
                    <div className="decision-diff-box">
                      {item.repoPath === "settings/terminal-profiles.json" ||
                      expandedConflicts.has(item.repoPath) ||
                      item.remoteContent.length <= 800
                        ? item.remoteContent
                        : `${item.remoteContent.slice(0, 800)}\n… (showing first 800 of ${item.remoteContent.length} chars)`}
                    </div>
                  </div>
                </div>
                {(item.localContent.length > 800 || item.remoteContent.length > 800) && (
                  <div>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        setExpandedConflicts((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.repoPath)) next.delete(item.repoPath);
                          else next.add(item.repoPath);
                          return next;
                        })
                      }
                    >
                      {expandedConflicts.has(item.repoPath) ? "Show preview" : "Show full content"}
                    </button>
                  </div>
                )}

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    disabled={isSyncing}
                    onClick={() => void onResolveConflict(item, "keepLocal")}
                  >
                    Keep Local Version
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isSyncing}
                    onClick={() => void onResolveConflict(item, "keepRemote")}
                  >
                    Use GitHub Version
                  </button>
                  {item.repoPath.startsWith("notes/") && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={isSyncing}
                      onClick={() => void onResolveConflict(item, "keepBoth")}
                    >
                      Keep Both (Save Copy)
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Latest Sync Step Trail (Affect UI StepTrail pattern) */}
        {lastReport && (
          <div className="aui-card">
            <div className="aui-card-header">
              <div>
                <h2 className="aui-card-title">Latest Sync Activity</h2>
                <p className="aui-card-desc">{lastReport.message}</p>
              </div>
              <span
                className={`aui-badge ${
                  lastReport.status === "conflicts" || lastReport.status === "error"
                    ? "warning"
                    : "success"
                }`}
              >
                {lastReport.status === "up_to_date"
                  ? "Up to date"
                  : lastReport.status === "synced"
                    ? "Synced"
                    : lastReport.status}
              </span>
            </div>

            <div className="step-trail">
              {lastReport.deferred.length > 0 && (
                <div role="status">
                  These files were skipped. Save any drafts and sync again to retry.
                  <ul>{lastReport.deferred.map((path) => <li key={path}>{path}</li>)}</ul>
                </div>
              )}
              {lastReport.steps.map((s, idx) => (
                <div key={idx} className="step-row">
                  <span className={`step-dot ${s.status}`} />
                  <span className="step-label">{s.label}</span>
                  {s.detail && <span className="step-detail">{s.detail}</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Branch Browser, Cloud/Local Options Sync & Selective Restore */}
        {syncStatus?.connected && syncStatus.repo && (
          <BranchHistoryCard
            syncStatus={syncStatus}
            settings={settings}
            onApplySettings={onApplySettings}
            onApplyDesktopPreferences={onApplyDesktopPreferences}
            onRefreshStatus={onRefreshStatus}
            onSyncNow={onSyncNow}
            onNotify={onNotify}
          />
        )}

        {/* Sync History Log */}
        {syncStatus?.connected && syncStatus.repo && (
          <div className="aui-card">
            <div className="aui-card-header">
              <div>
                <h2 className="aui-card-title">Recent Sync History</h2>
                <p className="aui-card-desc">
                  {syncStatus.scanFailed ? "Vault scan incomplete. Changes are unknown."
                    : syncStatus.pendingReviews ? `${syncStatus.pendingReviews} file(s) pending. Sync again to refresh the comparison.`
                    : syncStatus.pendingLocalChanges > 0
                    ? `${syncStatus.pendingLocalChanges} local file(s) changed since last sync.`
                    : "All local notes and settings match your last sync snapshot."}
                </p>
              </div>
              <Cloud size={16} style={{ color: "var(--aui-ink-muted)" }} />
            </div>

            {syncStatus.history.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--aui-ink-muted)" }}>
                No sync runs recorded yet. Click <strong>Sync Now</strong> to push your vault &
                settings.
              </div>
            ) : (
              <div className="step-trail">
                {syncStatus.history.slice(0, 8).map((h) => {
                  const isWarn = h.status === "conflicts" || h.status === "error";
                  const ts = Date.parse(h.timestamp);
                  return (
                    <div key={h.id} className="step-row">
                      {isWarn ? (
                        <AlertTriangle
                          size={14}
                          style={{
                            color:
                              h.status === "error" ? "var(--aui-danger)" : "var(--aui-warning)",
                            flexShrink: 0,
                          }}
                        />
                      ) : (
                        <CheckCircle2
                          size={14}
                          style={{ color: "var(--aui-success)", flexShrink: 0 }}
                        />
                      )}
                      <span className="step-label">{h.summary}</span>
                      <span className="step-detail">
                        {Number.isFinite(ts) ? new Date(ts).toLocaleString() : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <SyncGuide currentOs={currentOs} />
      </div>
    </div>
  );
}
