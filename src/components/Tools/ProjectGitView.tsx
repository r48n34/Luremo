import "../../styles/git.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Copy,
  FileCode2,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  formatRelativeCommitTime,
  gitStatusBadge,
  resolveRemoteAction,
  splitRelPath,
} from "../../lib/projectGit";
import { api } from "../../lib/tauri";
import { pathBaseName } from "../../lib/workbench";
import type {
  GitBranchEntry,
  GitChangedFile,
  GitCommitEntry,
  GitCommitFile,
  GitFileDiff,
  GitImageDiff,
  GitRepoOverview,
  GitStashEntry,
} from "../../types";
import { ProjectGitDiffView } from "./ProjectGitDiffView";

interface ProjectGitViewProps {
  root: string;
  roots: string[];
  onSelectRoot: (root: string) => void;
  onClose: () => void;
  onOpenFile?: (root: string, relPath: string) => void;
  onOpenCodeEditor?: (root: string) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

type SideTab = "changes" | "history";

export function ProjectGitView({
  root,
  roots,
  onSelectRoot,
  onClose,
  onOpenFile,
  onOpenCodeEditor,
  onNotify,
}: ProjectGitViewProps) {
  const [overview, setOverview] = useState<GitRepoOverview | null>(null);
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [branches, setBranches] = useState<GitBranchEntry[]>([]);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [hasMoreCommits, setHasMoreCommits] = useState(false);

  const [sideTab, setSideTab] = useState<SideTab>("changes");
  const [fileFilter, setFileFilter] = useState("");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [commitFiles, setCommitFiles] = useState<GitCommitFile[]>([]);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);

  const [diff, setDiff] = useState<GitFileDiff | null>(null);
  const [imageDiff, setImageDiff] = useState<GitImageDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState("");
  const [ignoreWs, setIgnoreWs] = useState(false);

  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [amend, setAmend] = useState(false);

  const [repoMenuOpen, setRepoMenuOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState("");
  const [newBranchName, setNewBranchName] = useState("");
  const [stashOpen, setStashOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  const [confirmDiscardCtx, setConfirmDiscardCtx] = useState(false);
  const [diffNonce, setDiffNonce] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; file: GitChangedFile } | null>(null);

  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState("");

  const masterCheckRef = useRef<HTMLInputElement>(null);
  const refreshSeqRef = useRef(0);
  const diffSeqRef = useRef(0);

  const closeMenus = useCallback(() => {
    setRepoMenuOpen(false);
    setBranchMenuOpen(false);
    setMoreMenuOpen(false);
    setConfirmDiscardAll(false);
    setConfirmDiscardCtx(false);
    setCtxMenu(null);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".git-dropdown, .git-top-segment, .git-ctx-menu")) {
        return;
      }
      closeMenus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenus();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [closeMenus]);

  const loadRepoData = useCallback(
    async (keepSelection = true) => {
      const seq = ++refreshSeqRef.current;
      setLoading(true);
      try {
        const snap = await api.gitWorkspaceSnapshot(root, 50);
        if (seq !== refreshSeqRef.current) return;
        setOverview(snap.overview);
        setErrorBanner("");
        if (!snap.overview.isGitRepo) {
          setFiles([]);
          setBranches([]);
          setStashes([]);
          setCommits([]);
          setHasMoreCommits(false);
          setSelectedFile(null);
          setDiff(null);
          setImageDiff(null);
          return;
        }
        setFiles(snap.files);
        setBranches(snap.branches);
        setStashes(snap.stashes);
        setCommits(snap.commits);
        setHasMoreCommits(snap.commits.length >= 50);

        setSelectedFile((prev) => {
          if (keepSelection && prev && snap.files.some((f) => f.path === prev)) return prev;
          return snap.files[0]?.path ?? null;
        });
      } catch (err) {
        if (seq !== refreshSeqRef.current) return;
        setErrorBanner(String(err));
      } finally {
        if (seq === refreshSeqRef.current) setLoading(false);
      }
    },
    [root],
  );

  useEffect(() => {
    setSelectedFile(null);
    setSelectedCommitSha(null);
    setSelectedCommitFile(null);
    setCommitFiles([]);
    setDiff(null);
    setImageDiff(null);
    setErrorBanner("");
    void loadRepoData(false);
  }, [root, loadRepoData]);

  useEffect(() => {
    const onFocus = () => {
      if (!busyAction) void loadRepoData(true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [busyAction, loadRepoData]);

  const selectedFileSig = useMemo(() => {
    if (!selectedFile) return "";
    const entry = files.find((f) => f.path === selectedFile);
    if (!entry) return "";
    return `${entry.path}:${entry.indexCode}${entry.worktreeCode}:${entry.staged}`;
  }, [files, selectedFile]);

  const selectedFileOldPath = useMemo(() => {
    if (!selectedFile) return null;
    return files.find((f) => f.path === selectedFile)?.oldPath ?? null;
  }, [files, selectedFile]);

  // Load working-tree diff (only re-fetches when selected file status or explicit diffNonce changes)
  useEffect(() => {
    if (sideTab !== "changes" || !overview?.isGitRepo || !selectedFile) {
      if (sideTab === "changes") {
        setDiff(null);
        setImageDiff(null);
        setDiffError("");
      }
      return;
    }
    const seq = ++diffSeqRef.current;
    setDiffLoading(true);
    setDiffError("");
    void api
      .gitWorkingDiff(root, selectedFile, ignoreWs)
      .then(async (nextDiff) => {
        if (seq !== diffSeqRef.current) return;
        setDiff(nextDiff);
        if (nextDiff.isImage) {
          const img = await api
            .gitImageDiff(root, selectedFile, null, selectedFileOldPath)
            .catch(() => null);
          if (seq === diffSeqRef.current) setImageDiff(img);
        } else {
          setImageDiff(null);
        }
      })
      .catch((err) => {
        if (seq !== diffSeqRef.current) return;
        setDiffError(String(err));
        setDiff(null);
      })
      .finally(() => {
        if (seq === diffSeqRef.current) setDiffLoading(false);
      });
  }, [diffNonce, ignoreWs, overview?.isGitRepo, root, selectedFile, selectedFileOldPath, selectedFileSig, sideTab]);

  // Load commit files when selecting a commit
  useEffect(() => {
    if (sideTab !== "history" || !overview?.isGitRepo || !selectedCommitSha) return;
    let active = true;
    void api
      .gitCommitFiles(root, selectedCommitSha)
      .then((next) => {
        if (!active) return;
        setCommitFiles(next);
        setSelectedCommitFile(next[0]?.path ?? null);
      })
      .catch((err) => {
        if (active) setErrorBanner(String(err));
      });
    return () => {
      active = false;
    };
  }, [overview?.isGitRepo, root, selectedCommitSha, sideTab]);

  const selectedCommitFileObj = useMemo(() => {
    if (!selectedCommitFile) return null;
    return commitFiles.find((f) => f.path === selectedCommitFile) ?? null;
  }, [commitFiles, selectedCommitFile]);

  // Load commit file diff
  useEffect(() => {
    if (sideTab !== "history" || !selectedCommitSha || !selectedCommitFile) {
      if (sideTab === "history") {
        setDiff(null);
        setImageDiff(null);
      }
      return;
    }
    const seq = ++diffSeqRef.current;
    setDiffLoading(true);
    setDiffError("");
    void api
      .gitCommitFileDiff(
        root,
        selectedCommitSha,
        selectedCommitFile,
        ignoreWs,
        selectedCommitFileObj?.status ?? null,
        selectedCommitFileObj?.oldPath ?? null,
      )
      .then(async (nextDiff) => {
        if (seq !== diffSeqRef.current) return;
        setDiff(nextDiff);
        if (nextDiff.isImage) {
          const img = await api
            .gitImageDiff(
              root,
              selectedCommitFile,
              selectedCommitSha,
              selectedCommitFileObj?.oldPath ?? null,
            )
            .catch(() => null);
          if (seq === diffSeqRef.current) setImageDiff(img);
        } else {
          setImageDiff(null);
        }
      })
      .catch((err) => {
        if (seq !== diffSeqRef.current) return;
        setDiffError(String(err));
        setDiff(null);
      })
      .finally(() => {
        if (seq === diffSeqRef.current) setDiffLoading(false);
      });
  }, [ignoreWs, root, selectedCommitFile, selectedCommitFileObj, selectedCommitSha, sideTab]);

  const stagedCount = useMemo(
    () => files.filter((f) => f.staged === "all" || f.staged === "partial").length,
    [files],
  );
  const allStaged = files.length > 0 && files.every((f) => f.staged === "all");
  const someStaged = files.some((f) => f.staged === "all" || f.staged === "partial");

  useEffect(() => {
    if (masterCheckRef.current) {
      masterCheckRef.current.indeterminate = someStaged && !allStaged;
    }
  }, [allStaged, someStaged]);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [fileFilter, files]);

  const filteredBranches = useMemo(() => {
    const q = branchQuery.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q));
  }, [branchQuery, branches]);

  const localBranches = filteredBranches.filter((b) => !b.isRemote);
  const remoteBranches = filteredBranches.filter((b) => b.isRemote);

  const remoteAction = useMemo(() => resolveRemoteAction(overview), [overview]);

  const runAction = async (label: string, fn: () => Promise<void>, refreshDiff = false) => {
    setBusyAction(label);
    setErrorBanner("");
    try {
      await fn();
      await loadRepoData(true);
      if (refreshDiff) setDiffNonce((n) => n + 1);
    } catch (err) {
      setErrorBanner(String(err));
      onNotify("error", String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInitRepo = () =>
    void runAction("init", async () => {
      await api.gitInitRepo(root);
      onNotify("success", "Initialized Git repository.");
    });

  const handleToggleAll = () => {
    const prevFiles = files;
    const nextStaged = !allStaged;
    setFiles((cur) => cur.map((f) => ({ ...f, staged: nextStaged ? "all" : "none" })));
    void (async () => {
      setBusyAction("stage-all");
      setErrorBanner("");
      try {
        await api.gitSetFilesStaged(
          root,
          prevFiles.map((f) => f.path),
          nextStaged,
        );
        await loadRepoData(true);
        setDiffNonce((n) => n + 1);
      } catch (err) {
        setFiles(prevFiles);
        setErrorBanner(String(err));
        onNotify("error", String(err));
      } finally {
        setBusyAction(null);
      }
    })();
  };

  const handleToggleFile = (file: GitChangedFile) => {
    const prevFiles = files;
    const nextStaged = file.staged !== "all";
    setFiles((cur) =>
      cur.map((f) => (f.path === file.path ? { ...f, staged: nextStaged ? "all" : "none" } : f)),
    );
    void (async () => {
      setBusyAction("stage-file");
      setErrorBanner("");
      try {
        await api.gitSetFilesStaged(root, [file.path], nextStaged);
        await loadRepoData(true);
        if (selectedFile === file.path) setDiffNonce((n) => n + 1);
      } catch (err) {
        setFiles(prevFiles);
        setErrorBanner(String(err));
        onNotify("error", String(err));
      } finally {
        setBusyAction(null);
      }
    })();
  };

  const handleApplyPatch = async (patch: string, cached: boolean, reverse: boolean) => {
    await runAction(
      "patch",
      async () => {
        await api.gitApplyPatch(root, patch, cached, reverse);
      },
      true,
    );
  };

  const handleDiscardFile = async (relPath: string) => {
    await runAction(
      "discard",
      async () => {
        await api.gitDiscardFiles(root, [relPath]);
        onNotify("info", `Discarded changes in ${relPath}`);
      },
      true,
    );
  };

  const handleDiscardAll = () => {
    closeMenus();
    if (files.length === 0) return;
    void runAction(
      "discard-all",
      async () => {
        await api.gitDiscardFiles(
          root,
          files.map((f) => f.path),
        );
        onNotify("info", "Discarded all working tree changes.");
      },
      true,
    );
  };

  const handleCommit = () => {
    if (!summary.trim() || (!amend && stagedCount === 0)) return;
    void runAction("commit", async () => {
      await api.gitCommit(root, summary.trim(), description, amend);
      setSummary("");
      setDescription("");
      setAmend(false);
      onNotify("success", `Committed to ${overview?.branch ?? "HEAD"}`);
    });
  };

  const handleUndoLastCommit = () => {
    void runAction("undo", async () => {
      const restored = await api.gitUndoLastCommit(root);
      setSummary(restored.summary);
      setDescription(restored.description);
      onNotify("info", "Undid last commit. Changes are back in staging.");
    });
  };

  const handleRemoteAction = () => {
    if (remoteAction.kind === "none") return;
    void runAction(remoteAction.kind, async () => {
      if (remoteAction.kind === "publish") {
        await api.gitPush(root, true);
        onNotify("success", `Published ${overview?.branch}`);
      } else if (remoteAction.kind === "pull") {
        await api.gitPull(root);
        onNotify("success", "Pulled latest changes from origin.");
      } else if (remoteAction.kind === "push") {
        await api.gitPush(root, false);
        onNotify("success", "Pushed commits to origin.");
      } else {
        await api.gitFetch(root);
        onNotify("info", "Fetched origin.");
      }
    });
  };

  const handleCheckout = (name: string, isRemote = false) => {
    closeMenus();
    void runAction(
      "checkout",
      async () => {
        await api.gitCheckoutBranch(root, name, isRemote);
        onNotify("success", `Switched to ${name}`);
      },
      true,
    );
  };

  const handleCreateBranch = () => {
    const name = newBranchName.trim();
    if (!name) return;
    closeMenus();
    setNewBranchName("");
    void runAction("create-branch", async () => {
      await api.gitCreateBranch(root, name);
      onNotify("success", `Created and switched to ${name}`);
    });
  };

  const handleDeleteBranch = (name: string) => {
    void runAction("delete-branch", async () => {
      await api.gitDeleteBranch(root, name, false);
      onNotify("info", `Deleted branch ${name}`);
    });
  };

  const handleLoadMoreCommits = async () => {
    try {
      const more = await api.gitHistory(root, 50, commits.length);
      setCommits((prev) => [...prev, ...more]);
      setHasMoreCommits(more.length >= 50);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const repoDisplay = pathBaseName(root) || root;

  return (
    <div className="git-view">
      {/* Top 3-segment GitHub Desktop header */}
      <header className="git-topbar">
        <div className="git-top-segment">
          <button
            type="button"
            className="git-top-btn"
            aria-expanded={repoMenuOpen}
            onClick={() => {
              setBranchMenuOpen(false);
              setMoreMenuOpen(false);
              setRepoMenuOpen((v) => !v);
            }}
          >
            <FolderGit2 size={15} aria-hidden="true" />
            <span className="git-top-btn-copy">
              <small>Current repository</small>
              <strong>{repoDisplay}</strong>
            </span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>

          {repoMenuOpen && (
            <div className="git-dropdown" role="menu">
              <div className="git-dropdown-list">
                <div className="git-dropdown-section">Saved directories</div>
                {roots.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="menuitem"
                    className={`git-dropdown-item ${r === root ? "is-active" : ""}`}
                    onClick={() => {
                      closeMenus();
                      onSelectRoot(r);
                    }}
                  >
                    <span className="git-dropdown-item-main">{pathBaseName(r) || r}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {overview?.isGitRepo && (
          <div className="git-top-segment">
            <button
              type="button"
              className="git-top-btn"
              aria-expanded={branchMenuOpen}
              onClick={() => {
                setRepoMenuOpen(false);
                setMoreMenuOpen(false);
                setBranchMenuOpen((v) => !v);
              }}
            >
              <GitBranch size={15} aria-hidden="true" />
              <span className="git-top-btn-copy">
                <small>Current branch</small>
                <strong>{overview.branch}</strong>
              </span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>

            {branchMenuOpen && (
              <div className="git-dropdown" role="menu">
                <div className="git-dropdown-head">
                  <div className="git-dropdown-search">
                    <Search size={12} aria-hidden="true" />
                    <input
                      type="search"
                      value={branchQuery}
                      placeholder="Filter branches…"
                      onChange={(e) => setBranchQuery(e.target.value)}
                    />
                  </div>
                  <form
                    className="git-new-branch-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCreateBranch();
                    }}
                  >
                    <input
                      type="text"
                      value={newBranchName}
                      placeholder="New branch name…"
                      onChange={(e) => setNewBranchName(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="aui-btn aui-btn-sm aui-btn-primary"
                      disabled={!newBranchName.trim()}
                      title="Create branch"
                    >
                      <Plus size={12} aria-hidden="true" />
                    </button>
                  </form>
                </div>
                <div className="git-dropdown-list">
                  {localBranches.length > 0 && (
                    <div className="git-dropdown-section">Local</div>
                  )}
                  {localBranches.map((b) => (
                    <div className="git-dropdown-row" key={b.name}>
                      <button
                        type="button"
                        className={`git-dropdown-item ${b.isCurrent ? "is-active" : ""}`}
                        onClick={() => handleCheckout(b.name, false)}
                      >
                        <span className="git-dropdown-item-main">
                          <GitBranch size={12} aria-hidden="true" />
                          {b.name}
                        </span>
                      </button>
                      {!b.isCurrent && (
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Delete branch ${b.name}`}
                          aria-label={`Delete branch ${b.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteBranch(b.name);
                          }}
                        >
                          <Trash2 size={11} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                  {remoteBranches.length > 0 && (
                    <div className="git-dropdown-section">Remote</div>
                  )}
                  {remoteBranches.map((b) => (
                    <button
                      key={b.name}
                      type="button"
                      className="git-dropdown-item"
                      onClick={() => handleCheckout(b.name, true)}
                    >
                      <span className="git-dropdown-item-main">{b.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {overview?.isGitRepo && (
          <div className="git-top-segment">
            <button
              type="button"
              className={`git-top-btn git-remote-btn ${
                remoteAction.kind === "push" ||
                remoteAction.kind === "pull" ||
                remoteAction.kind === "publish"
                  ? "is-accent"
                  : ""
              }`}
              disabled={remoteAction.kind === "none" || Boolean(busyAction)}
              onClick={handleRemoteAction}
            >
              {remoteAction.kind === "push" || remoteAction.kind === "publish" ? (
                <CloudUpload size={15} aria-hidden="true" />
              ) : (
                <CloudDownload size={15} aria-hidden="true" />
              )}
              <span className="git-top-btn-copy">
                <small>{overview.hasOrigin ? "origin" : "local only"}</small>
                <strong>
                  {busyAction === remoteAction.kind ? "Working…" : remoteAction.label}
                </strong>
              </span>
              {remoteAction.count > 0 && (
                <span className="git-remote-count">
                  {remoteAction.kind === "push" ? (
                    <ArrowUp size={10} aria-hidden="true" />
                  ) : (
                    <ArrowDown size={10} aria-hidden="true" />
                  )}
                  {remoteAction.count}
                </span>
              )}
            </button>
          </div>
        )}

        <div className="git-top-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="Refresh repository"
            aria-label="Refresh repository"
            disabled={loading || Boolean(busyAction)}
            onClick={() => {
              void loadRepoData(true);
              setDiffNonce((n) => n + 1);
            }}
          >
            <RefreshCw size={14} className={loading ? "spin" : undefined} aria-hidden="true" />
          </button>
          {onOpenCodeEditor && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Open in Code Editor"
              aria-label="Open in Code Editor"
              onClick={() => onOpenCodeEditor(root)}
            >
              <FileCode2 size={14} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="aui-icon-btn"
            title="Close Git view"
            aria-label="Close Git view"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {errorBanner && (
        <div className="git-banner is-error" role="alert">
          <span>{errorBanner}</span>
          <button type="button" className="aui-icon-btn" onClick={() => setErrorBanner("")}>
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {overview?.isGitRepo && overview.mergeState !== "none" && (
        <div className="git-banner is-warn">
          <span>
            Repository is currently{" "}
            {overview.mergeState === "merging"
              ? "merging"
              : overview.mergeState === "rebasing"
                ? "rebasing"
                : "cherry-picking"}
            . Resolve any conflicted files before committing.
          </span>
        </div>
      )}

      {!overview ? (
        <div className="git-empty-state">Loading repository status…</div>
      ) : !overview.gitAvailable ? (
        <div className="git-empty-state">
          <FolderGit2 size={32} strokeWidth={1.5} aria-hidden="true" />
          <h2>Git not found</h2>
          <p>Install Git and make sure it is available on your PATH to use the Git view.</p>
        </div>
      ) : !overview.isGitRepo ? (
        <div className="git-empty-state">
          <FolderGit2 size={32} strokeWidth={1.5} aria-hidden="true" />
          <h2>Not a Git repository</h2>
          <p>
            <strong>{repoDisplay}</strong> does not contain a <code>.git</code> directory yet.
          </p>
          <button
            type="button"
            className="aui-btn aui-btn-primary"
            disabled={Boolean(busyAction)}
            onClick={handleInitRepo}
          >
            <Plus size={14} aria-hidden="true" /> Initialize Git Repository
          </button>
        </div>
      ) : (
        <div className="git-body">
          {/* Left column: Changes & History */}
          <aside className="git-side">
            <div className="git-side-tabs" role="tablist" aria-label="Git panels">
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === "changes"}
                className={`git-side-tab ${sideTab === "changes" ? "is-active" : ""}`}
                onClick={() => setSideTab("changes")}
              >
                <span>Changes</span>
                <span className="git-count-pill">{files.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === "history"}
                className={`git-side-tab ${sideTab === "history" ? "is-active" : ""}`}
                onClick={() => {
                  setSideTab("history");
                  if (!selectedCommitSha && commits[0]) {
                    setSelectedCommitSha(commits[0].sha);
                  }
                }}
              >
                <History size={13} aria-hidden="true" />
                <span>History</span>
              </button>
            </div>

            {sideTab === "changes" ? (
              <>
                <div className="git-filter-bar">
                  <input
                    type="search"
                    className="git-filter-input"
                    value={fileFilter}
                    placeholder="Filter changed files…"
                    aria-label="Filter changed files"
                    onChange={(e) => setFileFilter(e.target.value)}
                  />
                  <div className="git-top-segment" style={{ border: "none" }}>
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="More actions"
                      aria-label="More change actions"
                      onClick={() => setMoreMenuOpen((v) => !v)}
                    >
                      <Archive size={13} aria-hidden="true" />
                    </button>
                    {moreMenuOpen && (
                      <div className="git-dropdown" style={{ left: "auto", right: 0, minWidth: 190 }}>
                        <div className="git-dropdown-list">
                          <button
                            type="button"
                            className="git-dropdown-item"
                            disabled={files.length === 0}
                            onClick={() => {
                              closeMenus();
                              void runAction("stash-push", async () => {
                                await api.gitStashPush(root, null, true);
                                onNotify("info", "Stashed all changes.");
                              });
                            }}
                          >
                            <span className="git-dropdown-item-main">
                              <Archive size={12} aria-hidden="true" /> Stash all changes
                            </span>
                          </button>
                          {confirmDiscardAll ? (
                            <div className="git-dropdown-row">
                              <button
                                type="button"
                                className="git-dropdown-item"
                                style={{ color: "#f87171", fontWeight: 600 }}
                                onClick={handleDiscardAll}
                              >
                                <span className="git-dropdown-item-main">
                                  <RotateCcw size={12} aria-hidden="true" /> Confirm discard all
                                </span>
                              </button>
                              <button
                                type="button"
                                className="git-hunk-btn"
                                onClick={() => setConfirmDiscardAll(false)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="git-dropdown-item"
                              style={{ color: "#f87171" }}
                              disabled={files.length === 0}
                              onClick={() => setConfirmDiscardAll(true)}
                            >
                              <span className="git-dropdown-item-main">
                                <RotateCcw size={12} aria-hidden="true" /> Discard all changes
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="git-master-row">
                  <label className="git-master-check">
                    <input
                      ref={masterCheckRef}
                      type="checkbox"
                      checked={allStaged}
                      disabled={files.length === 0 || Boolean(busyAction)}
                      onChange={handleToggleAll}
                    />
                    <span>
                      {files.length} changed {files.length === 1 ? "file" : "files"}
                    </span>
                  </label>
                  <span>{stagedCount} staged</span>
                </div>

                <div
                  className="git-file-list"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (filteredFiles.length === 0) return;
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const idx = filteredFiles.findIndex((f) => f.path === selectedFile);
                      const nextIdx =
                        e.key === "ArrowDown"
                          ? Math.min(filteredFiles.length - 1, idx < 0 ? 0 : idx + 1)
                          : Math.max(0, idx <= 0 ? 0 : idx - 1);
                      setSelectedFile(filteredFiles[nextIdx].path);
                    }
                  }}
                >
                  {filteredFiles.length === 0 ? (
                    <div className="git-empty-state" style={{ padding: 20 }}>
                      <p>
                        {files.length === 0
                          ? "No local changes. Working tree is clean."
                          : "No files match your filter."}
                      </p>
                    </div>
                  ) : (
                    filteredFiles.map((file) => {
                      const { fileName, dirPath } = splitRelPath(file.path);
                      const badge = gitStatusBadge(file.status);
                      const checked = file.staged === "all";
                      return (
                        <div
                          key={file.path}
                          className={`git-file-row ${selectedFile === file.path ? "is-selected" : ""}`}
                          onClick={() => setSelectedFile(file.path)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedFile(file.path);
                            setCtxMenu({ x: e.clientX, y: e.clientY, file });
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            ref={(el) => {
                              if (el) el.indeterminate = file.staged === "partial";
                            }}
                            disabled={Boolean(busyAction)}
                            aria-label={`Stage ${file.path}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => handleToggleFile(file)}
                          />
                          <div className="git-file-info">
                            <span className="git-file-name" title={file.path}>
                              {fileName}
                            </span>
                            {dirPath && (
                              <span className="git-file-dir" title={dirPath}>
                                {dirPath}
                              </span>
                            )}
                          </div>
                          <span className={`git-status-glyph is-${file.status}`} title={badge.label}>
                            {badge.glyph}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>

                {stashes.length > 0 && (
                  <div className="git-stash-box">
                    <button
                      type="button"
                      className="git-stash-toggle"
                      onClick={() => setStashOpen((v) => !v)}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        {stashOpen ? (
                          <ChevronDown size={13} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} aria-hidden="true" />
                        )}
                        Stashed changes ({stashes.length})
                      </span>
                    </button>
                    {stashOpen &&
                      stashes.map((st) => (
                        <div className="git-stash-item" key={st.reference}>
                          <span className="git-stash-msg" title={st.message}>
                            {st.message}
                          </span>
                          <button
                            type="button"
                            className="git-hunk-btn"
                            onClick={() =>
                              void runAction("stash-pop", async () => {
                                await api.gitStashApply(root, st.index, true);
                                onNotify("info", `Restored ${st.reference}`);
                              })
                            }
                          >
                            Pop
                          </button>
                          <button
                            type="button"
                            className="git-hunk-btn is-danger"
                            onClick={() =>
                              void runAction("stash-drop", async () => {
                                await api.gitStashDrop(root, st.index);
                              })
                            }
                          >
                            Drop
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                <div className="git-composer">
                  <div className="git-summary-wrap">
                    <input
                      type="text"
                      className="git-summary-input"
                      value={summary}
                      placeholder="Summary (required)"
                      aria-label="Commit summary"
                      onChange={(e) => setSummary(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                          e.preventDefault();
                          handleCommit();
                        }
                      }}
                    />
                    <span
                      className={`git-summary-count ${summary.length > 50 ? "is-over" : ""}`}
                      title="Recommended summary length is 50 characters"
                    >
                      {summary.length}
                    </span>
                  </div>
                  <textarea
                    className="git-desc-input"
                    value={description}
                    placeholder="Description"
                    aria-label="Commit description"
                    onChange={(e) => setDescription(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        handleCommit();
                      }
                    }}
                  />
                  <div className="git-composer-foot">
                    <label className="git-amend-label">
                      <input
                        type="checkbox"
                        checked={amend}
                        disabled={overview.unbornHead}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setAmend(next);
                          if (next && !summary && overview.lastCommit) {
                            setSummary(overview.lastCommit.summary);
                            setDescription(overview.lastCommit.body);
                          }
                        }}
                      />
                      <span>Amend last commit</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary git-commit-btn"
                    disabled={
                      !summary.trim() || (!amend && stagedCount === 0) || Boolean(busyAction)
                    }
                    onClick={handleCommit}
                  >
                    <GitCommitHorizontal size={14} aria-hidden="true" />
                    {busyAction === "commit"
                      ? "Committing…"
                      : amend
                        ? `Amend commit on ${overview.branch}`
                        : `Commit to ${overview.branch}`}
                  </button>
                </div>

                {overview.lastCommit?.unpushed && (
                  <div className="git-undo-bar">
                    <div className="git-undo-copy">
                      <small>Committed {overview.lastCommit.shortSha}</small>
                      <strong title={overview.lastCommit.summary}>
                        {overview.lastCommit.summary}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={Boolean(busyAction)}
                      onClick={handleUndoLastCommit}
                    >
                      <Undo2 size={12} aria-hidden="true" /> Undo
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="git-history-list">
                  {commits.length === 0 ? (
                    <div className="git-empty-state" style={{ padding: 20 }}>
                      <p>No commits yet on this branch.</p>
                    </div>
                  ) : (
                    <>
                      {commits.map((c) => (
                        <button
                          key={c.sha}
                          type="button"
                          className={`git-commit-row ${
                            selectedCommitSha === c.sha ? "is-selected" : ""
                          }`}
                          onClick={() => setSelectedCommitSha(c.sha)}
                        >
                          <div className="git-commit-summary-row">
                            <span className="git-commit-summary" title={c.summary}>
                              {c.summary}
                            </span>
                            {c.unpushed && (
                              <span className="git-unpushed-tag" title="Not pushed to remote">
                                ↑
                              </span>
                            )}
                          </div>
                          <div className="git-commit-meta">
                            <span>{c.author}</span>
                            <span>·</span>
                            <span>{formatRelativeCommitTime(c.timestamp)}</span>
                            <span>·</span>
                            <span>{c.shortSha}</span>
                          </div>
                        </button>
                      ))}
                      {hasMoreCommits && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm"
                          style={{ margin: 8 }}
                          onClick={() => void handleLoadMoreCommits()}
                        >
                          Load more commits
                        </button>
                      )}
                    </>
                  )}
                </div>

                {selectedCommitSha && (
                  <div className="git-commit-files-drawer">
                    <div className="git-commit-files-head">
                      <span>Changed files</span>
                      <span>{commitFiles.length}</span>
                    </div>
                    {commitFiles.map((cf) => {
                      const { fileName, dirPath } = splitRelPath(cf.path);
                      const badge = gitStatusBadge(cf.status);
                      return (
                        <div
                          key={cf.path}
                          className={`git-file-row ${
                            selectedCommitFile === cf.path ? "is-selected" : ""
                          }`}
                          onClick={() => setSelectedCommitFile(cf.path)}
                        >
                          <div className="git-file-info">
                            <span className="git-file-name" title={cf.path}>
                              {fileName}
                            </span>
                            {dirPath && <span className="git-file-dir">{dirPath}</span>}
                          </div>
                          <span className={`git-status-glyph is-${cf.status}`} title={badge.label}>
                            {badge.glyph}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </aside>

          {/* Right full-width diff viewer */}
          <ProjectGitDiffView
            diff={diff}
            imageDiff={imageDiff}
            loading={diffLoading}
            error={diffError}
            mode={sideTab === "changes" ? "working" : "history"}
            ignoreWhitespace={ignoreWs}
            onToggleIgnoreWhitespace={() => setIgnoreWs((v) => !v)}
            onApplyPatch={sideTab === "changes" ? handleApplyPatch : undefined}
            onDiscardFile={sideTab === "changes" ? handleDiscardFile : undefined}
            onOpenFile={onOpenFile ? (relPath) => onOpenFile(root, relPath) : undefined}
          />
        </div>
      )}

      {ctxMenu && (
        <div
          className="git-ctx-menu"
          role="menu"
          style={{
            left: Math.min(ctxMenu.x, window.innerWidth - 210),
            top: Math.min(ctxMenu.y, window.innerHeight - 210),
          }}
        >
          {onOpenFile && ctxMenu.file.status !== "deleted" && (
            <button
              type="button"
              role="menuitem"
              className="git-ctx-item"
              onClick={() => {
                const path = ctxMenu.file.path;
                closeMenus();
                onOpenFile(root, path);
              }}
            >
              <FileCode2 size={13} aria-hidden="true" /> Open file preview
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="git-ctx-item"
            onClick={() => {
              const path = ctxMenu.file.path;
              closeMenus();
              void navigator.clipboard
                ?.writeText(path)
                .then(() => onNotify("info", "Copied relative path"))
                .catch(() => undefined);
            }}
          >
            <Copy size={13} aria-hidden="true" /> Copy relative path
          </button>
          <button
            type="button"
            role="menuitem"
            className="git-ctx-item"
            onClick={() => {
              const path = ctxMenu.file.path;
              closeMenus();
              void api.revealProjectEntryInOs(root, path).catch((e) => onNotify("error", String(e)));
            }}
          >
            <FolderOpen size={13} aria-hidden="true" /> Reveal in folder
          </button>
          <button
            type="button"
            role="menuitem"
            className="git-ctx-item"
            onClick={() => {
              const path = ctxMenu.file.path;
              closeMenus();
              void runAction("ignore", async () => {
                await api.gitIgnorePattern(root, path);
                onNotify("info", `Added ${path} to .gitignore`);
              });
            }}
          >
            <Plus size={13} aria-hidden="true" /> Add to .gitignore
          </button>
          {confirmDiscardCtx ? (
            <div className="git-ctx-confirm">
              <button
                type="button"
                role="menuitem"
                className="git-ctx-item is-danger"
                style={{ fontWeight: 600 }}
                onClick={() => {
                  const path = ctxMenu.file.path;
                  closeMenus();
                  void handleDiscardFile(path);
                }}
              >
                <RotateCcw size={13} aria-hidden="true" /> Confirm discard
              </button>
              <button
                type="button"
                role="menuitem"
                className="git-ctx-item"
                onClick={() => setConfirmDiscardCtx(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="git-ctx-item is-danger"
              onClick={() => setConfirmDiscardCtx(true)}
            >
              <RotateCcw size={13} aria-hidden="true" /> Discard changes
            </button>
          )}
        </div>
      )}
    </div>
  );
}
