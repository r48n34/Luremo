import { listen } from "@tauri-apps/api/event";
import {
  Archive,
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  defaultArchiveOutputPath,
  estimatePasswordStrength,
  formatCompressionRatio,
} from "../../lib/archiveTools";
import { formatBytes } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type { ArchiveInspectResult, ArchiveOperationResult, VaultFileInfo } from "../../types";

type ArchiveTab = "extract" | "create" | "vault";

interface ArchiveStudioToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export function ArchiveStudioTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: ArchiveStudioToolProps) {
  const [tab, setTab] = useState<ArchiveTab>("extract");
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [progressMsg, setProgressMsg] = useState("");
  const [lastResult, setLastResult] = useState<ArchiveOperationResult | null>(null);

  // Inspect & Extract state
  const [archiveInfo, setArchiveInfo] = useState<ArchiveInspectResult | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedEntries, setSelectedEntries] = useState<Set<string>>(new Set());
  const [extractPassword, setExtractPassword] = useState("");
  const [showExtractPw, setShowExtractPw] = useState(false);
  const [overwrite, setOverwrite] = useState(false);

  // Create state
  const [createInputs, setCreateInputs] = useState<string[]>([]);
  const [createFormat, setCreateFormat] = useState<"zip" | "tar.gz">("zip");
  const [compLevel, setCompLevel] = useState<"store" | "fast" | "balanced" | "best">("balanced");
  const [createPassword, setCreatePassword] = useState("");
  const [showCreatePw, setShowCreatePw] = useState(false);

  // Vault (.lenc) state
  const [vaultMode, setVaultMode] = useState<"encrypt" | "decrypt">("encrypt");
  const [vaultSource, setVaultSource] = useState<string | null>(null);
  const [vaultInfo, setVaultInfo] = useState<VaultFileInfo | null>(null);
  const [vaultPassword, setVaultPassword] = useState("");
  const [vaultConfirm, setVaultConfirm] = useState("");
  const [showVaultPw, setShowVaultPw] = useState(false);

  const isBusy = Boolean(busyJobId);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<{ jobId: string; progress: number; message: string }>(
      "archive-job-progress",
      (event) => {
        if (!active || event.payload.jobId !== busyJobId) return;
        setProgressPct(event.payload.progress);
        setProgressMsg(event.payload.message);
      },
    ).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [busyJobId]);

  const loadArchive = useCallback(
    async (path: string) => {
      try {
        const info = await api.inspectArchive(path);
        setArchiveInfo(info);
        setSelectedEntries(new Set());
        setExtractPassword("");
        setTab("extract");
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [onNotify],
  );

  const loadVaultFile = useCallback(
    async (path: string) => {
      setVaultSource(path);
      if (path.toLowerCase().endsWith(".lenc")) {
        setVaultMode("decrypt");
        try {
          const info = await api.inspectVaultFile(path);
          setVaultInfo(info);
        } catch (err) {
          setVaultInfo(null);
          onNotify("error", String(err));
        }
      } else {
        setVaultMode("encrypt");
        setVaultInfo(null);
      }
      setTab("vault");
    },
    [onNotify],
  );

  useEffect(() => {
    registerDropHandler((paths) => {
      if (paths.length === 0) return;
      if (tab === "create") {
        setCreateInputs((prev) => Array.from(new Set([...prev, ...paths])));
        return;
      }
      const first = paths[0].toLowerCase();
      if (first.endsWith(".lenc")) {
        void loadVaultFile(paths[0]);
      } else if (
        first.endsWith(".zip") ||
        first.endsWith(".tar") ||
        first.endsWith(".tar.gz") ||
        first.endsWith(".tgz")
      ) {
        void loadArchive(paths[0]);
      } else if (tab === "vault") {
        void loadVaultFile(paths[0]);
      } else {
        setCreateInputs((prev) => Array.from(new Set([...prev, ...paths])));
        setTab("create");
      }
    });
  }, [loadArchive, loadVaultFile, registerDropHandler, tab]);

  const filteredEntries = useMemo(() => {
    if (!archiveInfo) return [];
    const q = filterQuery.trim().toLowerCase();
    if (!q) return archiveInfo.entries;
    return archiveInfo.entries.filter((e) => e.path.toLowerCase().includes(q));
  }, [archiveInfo, filterQuery]);

  const finishOp = (res: ArchiveOperationResult, label: string) => {
    setBusyJobId(null);
    setProgressPct(0);
    setProgressMsg("");
    setLastResult(res);
    if (res.cancelled) onNotify("info", `${label} cancelled.`);
    else onNotify("success", `${label} complete.`);
  };

  const handleExtract = async (selectedOnly: boolean) => {
    if (!archiveInfo || isBusy) return;
    const outputDir = await api.pickFolder("Select extraction folder");
    if (!outputDir) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Extracting archive…");
    try {
      const res = await api.extractArchive({
        jobId,
        path: archiveInfo.path,
        outputDir,
        selectedEntries: selectedOnly ? Array.from(selectedEntries) : null,
        password: extractPassword || null,
        overwrite,
      });
      if (!res.cancelled) setExtractPassword("");
      finishOp(res, `Extracted ${res.itemCount} file(s)`);
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleCreate = async () => {
    if (createInputs.length === 0 || isBusy) return;
    const defaultOut = defaultArchiveOutputPath(createInputs[0], createFormat);
    const outputPath = await api.pickSaveFile(
      "Save Archive",
      defaultOut,
      createFormat === "tar.gz"
        ? [{ name: "TAR.GZ Archive", extensions: ["gz"] }]
        : [{ name: "ZIP Archive", extensions: ["zip"] }],
    );
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Creating archive…");
    try {
      const res = await api.createArchive({
        jobId,
        inputs: createInputs,
        outputPath,
        format: createFormat,
        compressionLevel: compLevel,
        password: createFormat === "zip" && createPassword ? createPassword : null,
      });
      if (!res.cancelled) setCreatePassword("");
      finishOp(res, `Created archive (${res.itemCount} files)`);
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleVaultSubmit = async () => {
    if (!vaultSource || isBusy) return;
    if (!vaultPassword) {
      onNotify("error", "Enter a password.");
      return;
    }
    if (vaultMode === "encrypt") {
      if (vaultPassword !== vaultConfirm) {
        onNotify("error", "Passwords do not match.");
        return;
      }
      const outputPath = await api.pickSaveFile("Save Encrypted .lenc File", `${vaultSource}.lenc`, [
        { name: "Luremo Encrypted File", extensions: ["lenc"] },
      ]);
      if (!outputPath) return;
      const jobId = crypto.randomUUID();
      setBusyJobId(jobId);
      setProgressMsg("Encrypting with AES-256-GCM…");
      try {
        const res = await api.encryptFileVault({
          jobId,
          path: vaultSource,
          outputPath,
          password: vaultPassword,
        });
        if (!res.cancelled) {
          setVaultPassword("");
          setVaultConfirm("");
        }
        finishOp(res, "Encryption");
      } catch (err) {
        setBusyJobId(null);
        onNotify("error", String(err));
      }
    } else {
      const outputDir = await api.pickFolder("Select folder for decrypted file");
      if (!outputDir) return;
      const jobId = crypto.randomUUID();
      setBusyJobId(jobId);
      setProgressMsg("Decrypting & verifying…");
      try {
        const res = await api.decryptFileVault({
          jobId,
          path: vaultSource,
          outputDir,
          password: vaultPassword,
          overwrite: false,
        });
        if (!res.cancelled) setVaultPassword("");
        finishOp(res, "Decryption");
      } catch (err) {
        setBusyJobId(null);
        onNotify("error", String(err));
      }
    }
  };

  const createStrength = estimatePasswordStrength(createPassword);
  const vaultStrength = estimatePasswordStrength(vaultPassword);

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Archive Studio &amp; File Encryptor</h2>
          <p>
            Inspect/extract ZIP &amp; TAR.GZ selectively, create AES-256 ZIPs, or encrypt files with
            streaming AES-256-GCM.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Archive modes">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "extract"}
            className={`segmented-btn ${tab === "extract" ? "is-active" : ""}`}
            onClick={() => setTab("extract")}
          >
            <Archive size={13} /> Inspect &amp; Extract
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "create"}
            className={`segmented-btn ${tab === "create" ? "is-active" : ""}`}
            onClick={() => setTab("create")}
          >
            <FilePlus2 size={13} /> Create
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "vault"}
            className={`segmented-btn ${tab === "vault" ? "is-active" : ""}`}
            onClick={() => setTab("vault")}
          >
            <Lock size={13} /> Encrypt (.lenc)
          </button>
        </div>
      </header>

      {isBusy && (
        <div className="pdf-progress-bar">
          <div className="media-label-row">
            <span>{progressMsg || "Working…"}</span>
            <button
              type="button"
              className="media-text-btn"
              onClick={() => busyJobId && void api.cancelArchiveJob(busyJobId)}
            >
              Cancel
            </button>
          </div>
          <div className="media-row-progress is-static">
            <div style={{ width: `${Math.max(8, progressPct)}%` }} />
          </div>
        </div>
      )}

      {lastResult && !lastResult.cancelled && (
        <div className="pdf-result-banner">
          <span>
            Done · {lastResult.itemCount} item(s) · {formatBytes(lastResult.outputSizeBytes)}
          </span>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => void api.revealMediaInOs(lastResult.outputPath).catch(() => undefined)}
          >
            <FolderOpen size={13} /> Reveal
          </button>
        </div>
      )}

      {tab === "extract" && (
        <div className="pdf-panel">
          {!archiveInfo ? (
            <button
              type="button"
              className={`media-dropzone pdf-compact-drop ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() =>
                void api.pickArchiveFiles(false).then((paths) => {
                  if (paths[0]) void loadArchive(paths[0]);
                })
              }
            >
              <span className="media-dropzone-icon">
                <Archive size={26} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop or pick an archive to inspect</strong>
                <small>.zip, .tar, .tar.gz, .tgz — Zip-Slip protected</small>
              </span>
            </button>
          ) : (
            <>
              <div className="pdf-source-bar">
                <div className="grow">
                  <strong title={archiveInfo.path}>
                    {archiveInfo.name}{" "}
                    {archiveInfo.hasEncryptedEntries && (
                      <span className="pdf-lock-badge">Encrypted</span>
                    )}
                  </strong>
                  <small>
                    {archiveInfo.format.toUpperCase()} · {archiveInfo.totalFiles} file(s) ·{" "}
                    {formatBytes(archiveInfo.totalUncompressed)} (
                    {formatCompressionRatio(
                      archiveInfo.totalUncompressed,
                      archiveInfo.totalCompressed,
                    )}
                    )
                  </small>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() =>
                    void api.pickArchiveFiles(false).then((paths) => {
                      if (paths[0]) void loadArchive(paths[0]);
                    })
                  }
                >
                  Change archive
                </button>
              </div>

              <div className="pdf-panel-toolbar">
                <div className="aui-input-wrap grow">
                  <span className="aui-input-icon">
                    <Search size={13} />
                  </span>
                  <input
                    className="aui-input has-icon"
                    placeholder="Filter archive entries…"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                  />
                </div>
                {archiveInfo.hasEncryptedEntries && (
                  <div className="api-secret-wrap">
                    <input
                      className="aui-input archive-pw-input"
                      type={showExtractPw ? "text" : "password"}
                      placeholder="Archive password"
                      value={extractPassword}
                      onChange={(e) => setExtractPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="aui-icon-btn"
                      aria-label={showExtractPw ? "Hide password" : "Show password"}
                      onClick={() => setShowExtractPw((v) => !v)}
                    >
                      {showExtractPw ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() =>
                    setSelectedEntries(new Set(filteredEntries.map((e) => e.path)))
                  }
                >
                  Select all
                </button>
                {selectedEntries.size > 0 && (
                  <button
                    type="button"
                    className="media-text-btn"
                    onClick={() => setSelectedEntries(new Set())}
                  >
                    Clear
                  </button>
                )}
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={overwrite}
                    onChange={(e) => setOverwrite(e.target.checked)}
                  />
                  <span>Overwrite</span>
                </label>
                {selectedEntries.size > 0 && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isBusy}
                    onClick={() => void handleExtract(true)}
                  >
                    Extract selected ({selectedEntries.size})
                  </button>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={isBusy}
                  onClick={() => void handleExtract(false)}
                >
                  Extract all
                </button>
              </div>

              {filteredEntries.length > 400 && (
                <small style={{ color: "var(--aui-ink-muted)" }}>
                  Showing 400 of {filteredEntries.length} entries — use the filter box to narrow.
                </small>
              )}
              <div className="archive-table">
                {filteredEntries.slice(0, 400).map((entry) => {
                  const checked = selectedEntries.has(entry.path);
                  return (
                    <label key={entry.path} className="archive-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedEntries((prev) => {
                            const next = new Set(prev);
                            if (next.has(entry.path)) next.delete(entry.path);
                            else next.add(entry.path);
                            return next;
                          })
                        }
                      />
                      <span className="grow archive-entry-path" title={entry.path}>
                        {entry.encrypted && <Lock size={11} />} {entry.path}
                      </span>
                      <small>{entry.isDir ? "Folder" : formatBytes(entry.sizeBytes)}</small>
                      <small className="archive-ratio">
                        {entry.isDir
                          ? ""
                          : formatCompressionRatio(entry.sizeBytes, entry.compressedBytes)}
                      </small>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {tab === "create" && (
        <div className="pdf-panel">
          <div className="pdf-panel-toolbar">
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() =>
                void api.pickAnyFiles(true, "Add files to archive").then((p) => {
                  if (p.length > 0) setCreateInputs((prev) => Array.from(new Set([...prev, ...p])));
                })
              }
            >
              <Upload size={13} /> Add files
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() =>
                void api.pickFolder("Add folder to archive").then((d) => {
                  if (d) setCreateInputs((prev) => Array.from(new Set([...prev, d])));
                })
              }
            >
              <FolderOpen size={13} /> Add folder
            </button>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${createFormat === "zip" ? "is-active" : ""}`}
                onClick={() => setCreateFormat("zip")}
              >
                .zip
              </button>
              <button
                type="button"
                className={`segmented-btn ${createFormat === "tar.gz" ? "is-active" : ""}`}
                onClick={() => setCreateFormat("tar.gz")}
              >
                .tar.gz
              </button>
            </div>
            <div className="segmented">
              {(["store", "fast", "balanced", "best"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  className={`segmented-btn ${compLevel === lvl ? "is-active" : ""}`}
                  onClick={() => setCompLevel(lvl)}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {createFormat === "zip" && (
            <div className="pdf-options-card">
              <label className="pdf-field">
                Optional AES-256 ZIP password
                <div className="api-secret-wrap">
                  <input
                    className="aui-input grow"
                    type={showCreatePw ? "text" : "password"}
                    placeholder="Leave blank for unencrypted ZIP"
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="aui-icon-btn"
                    aria-label={showCreatePw ? "Hide password" : "Show password"}
                    onClick={() => setShowCreatePw((v) => !v)}
                  >
                    {showCreatePw ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </label>
              {createPassword && (
                <div className="pw-meter">
                  <div className={`pw-meter-bar is-${createStrength.level}`}>
                    <div style={{ width: `${createStrength.score}%` }} />
                  </div>
                  <small>{createStrength.label}</small>
                </div>
              )}
            </div>
          )}

          {createInputs.length === 0 ? (
            <button
              type="button"
              className={`media-dropzone pdf-compact-drop ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() =>
                void api.pickAnyFiles(true, "Add files to archive").then((p) => {
                  if (p.length > 0) setCreateInputs((prev) => Array.from(new Set([...prev, ...p])));
                })
              }
            >
              <span className="media-dropzone-icon">
                <FilePlus2 size={26} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop files or folders to pack</strong>
                <small>Creates standard ZIP (optional AES-256) or TAR.GZ locally</small>
              </span>
            </button>
          ) : (
            <div className="pdf-queue-list">
              {createInputs.map((p) => (
                <div className="pdf-queue-row" key={p}>
                  <div className="grow">
                    <strong title={p}>{p.split(/[\\/]/).pop()}</strong>
                    <small>{p}</small>
                  </div>
                  <button
                    type="button"
                    className="aui-icon-btn danger"
                    onClick={() => setCreateInputs((prev) => prev.filter((x) => x !== p))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div>
            <button
              type="button"
              className="aui-btn aui-btn-primary"
              disabled={isBusy || createInputs.length === 0}
              onClick={() => void handleCreate()}
            >
              Create {createFormat.toUpperCase()} archive
            </button>
          </div>
        </div>
      )}

      {tab === "vault" && (
        <div className="pdf-panel">
          <div className="pdf-options-card">
            <div className="pdf-panel-toolbar">
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${vaultMode === "encrypt" ? "is-active" : ""}`}
                  onClick={() => setVaultMode("encrypt")}
                >
                  <Lock size={12} /> Encrypt file
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${vaultMode === "decrypt" ? "is-active" : ""}`}
                  onClick={() => setVaultMode("decrypt")}
                >
                  <Unlock size={12} /> Decrypt .lenc
                </button>
              </div>
              <span className="grow" />
              <small>
                <ShieldCheck size={12} /> Streaming AES-256-GCM + Argon2id
              </small>
            </div>

            <div className="pdf-source-bar">
              <div className="grow">
                {vaultSource ? (
                  <>
                    <strong>{vaultSource.split(/[\\/]/).pop()}</strong>
                    <small>
                      {vaultInfo
                        ? vaultInfo.validLenc
                          ? `Valid .lenc v${vaultInfo.version} · Argon2id ${Math.round(vaultInfo.kdfMemKib / 1024)} MiB`
                          : "Warning: not a valid .lenc file"
                        : vaultSource}
                    </small>
                  </>
                ) : (
                  <small>Select or drop any file to encrypt/decrypt</small>
                )}
              </div>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() =>
                  void api.pickAnyFiles(false, "Choose file").then((p) => {
                    if (p[0]) void loadVaultFile(p[0]);
                  })
                }
              >
                Choose file
              </button>
            </div>

            <label className="pdf-field">
              Password
              <div className="api-secret-wrap">
                <input
                  className="aui-input grow"
                  type={showVaultPw ? "text" : "password"}
                  value={vaultPassword}
                  onChange={(e) => setVaultPassword(e.target.value)}
                  placeholder={
                    vaultMode === "encrypt"
                      ? "Choose a strong passphrase"
                      : "Enter decryption password"
                  }
                />
                <button
                  type="button"
                  className="aui-icon-btn"
                  aria-label={showVaultPw ? "Hide password" : "Show password"}
                  onClick={() => setShowVaultPw((v) => !v)}
                >
                  {showVaultPw ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
            </label>

            {vaultMode === "encrypt" && (
              <>
                <div className="pw-meter">
                  <div className={`pw-meter-bar is-${vaultStrength.level}`}>
                    <div style={{ width: `${vaultStrength.score}%` }} />
                  </div>
                  <small>{vaultStrength.label}</small>
                </div>
                <label className="pdf-field">
                  Confirm password
                  <input
                    className="aui-input"
                    type="password"
                    value={vaultConfirm}
                    onChange={(e) => setVaultConfirm(e.target.value)}
                    placeholder="Re-enter passphrase"
                  />
                </label>
              </>
            )}

            <div>
              <button
                type="button"
                className="aui-btn aui-btn-primary"
                disabled={isBusy || !vaultSource || !vaultPassword}
                onClick={() => void handleVaultSubmit()}
              >
                {vaultMode === "encrypt" ? (
                  <>
                    <Lock size={13} /> Encrypt to .lenc
                  </>
                ) : (
                  <>
                    <Unlock size={13} /> Decrypt &amp; verify
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
