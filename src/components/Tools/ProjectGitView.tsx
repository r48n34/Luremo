import "../../styles/git.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignLeft,
  Archive,
  ArrowDown,
  ArrowUp,
  BookMarked,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  Copy,
  FileCode2,
  FileDiff,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  Monitor,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SquareTerminal,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { localWindowControlsSide } from "../../lib/platform";
import {
  formatRelativeCommitTime,
  gitStagePaths,
  gitStatusBadge,
  groupRepositories,
  partitionChangedFiles,
  recordRecentRepo,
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
  GitRepoSummary,
  GitStashEntry,
} from "../../types";
import {
  handleTitleBarDoubleClick,
  handleTitleBarMouseDown,
  WindowControls,
} from "../Layout/WindowControls";
import { ProjectGitDiffView } from "./ProjectGitDiffView";

interface ProjectGitViewProps {
  root: string;
  roots: string[];
  standalone?: boolean;
  onSelectRoot: (root: string) => void;
  onAddRoot?: (root: string) => void;
  onClose?: () => void;
  onOpenFile?: (root: string, relPath: string) => void;
  onOpenCodeEditor?: (root: string) => void;
  onOpenTerminal?: (root: string) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const RECENT_REPOS_KEY = "rbox.gitRecentRepos";
// Keep unfinished messages in this window when switching repositories.
const commitDrafts = new Map<string, { summary: string; description: string }>();

function readRecentRepos(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_REPOS_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

type SideTab = "changes" | "history";
type ActiveDrawer = "repos" | "branches" | "stashes" | null;

function formatBusyLabel(
  busyAction: string | null,
  loading: boolean,
  diffLoading: boolean,
): string {
  switch (busyAction) {
    case "fetch":
      return "Fetching origin…";
    case "pull":
      return "Pulling origin…";
    case "push":
      return "Pushing origin…";
    case "publish":
      return "Publishing branch…";
    case "commit":
      return "Committing…";
    case "undo":
      return "Undoing commit…";
    case "checkout":
      return "Switching branch…";
    case "create-branch":
      return "Creating branch…";
    case "delete-branch":
      return "Deleting branch…";
    case "stage-all":
    case "stage-file":
      return "Updating staging…";
    case "patch":
      return "Applying patch…";
    case "discard":
    case "discard-all":
      return "Discarding changes…";
    case "stash-push":
      return "Stashing changes…";
    case "stash-pop":
      return "Restoring stash…";
    case "stash-drop":
      return "Dropping stash…";
    case "init":
      return "Initializing repository…";
    case "ignore":
      return "Updating .gitignore…";
    default:
      if (loading) return "Refreshing…";
      if (diffLoading) return "Loading diff…";
      return "";
  }
}

export function ProjectGitView({
  root,
  roots,
  standalone = false,
  onSelectRoot,
  onAddRoot,
  onClose,
  onOpenFile,
  onOpenCodeEditor,
  onOpenTerminal,
  onNotify,
}: ProjectGitViewProps) {
  const [overview, setOverview] = useState<GitRepoOverview | null>(null);
  const [confirmedFiles, setFiles] = useState<GitChangedFile[]>([]);
  const [branches, setBranches] = useState<GitBranchEntry[]>([]);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [hasMoreCommits, setHasMoreCommits] = useState(false);

  const [sideTab, setSideTab] = useState<SideTab>("changes");
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);
  const [stagedCollapsed, setStagedCollapsed] = useState(false);
  const [unstagedCollapsed, setUnstagedCollapsed] = useState(false);
  const [commitFilesOpen, setCommitFilesOpen] = useState(true);
  const [descOpen, setDescOpen] = useState(() => Boolean(commitDrafts.get(root)?.description));

  const [fileFilter, setFileFilter] = useState("");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [commitFiles, setCommitFiles] = useState<GitCommitFile[]>([]);
  const [commitFilesLoading, setCommitFilesLoading] = useState(false);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);

  const [diff, setDiff] = useState<GitFileDiff | null>(null);
  const [imageDiff, setImageDiff] = useState<GitImageDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState("");
  const [ignoreWs, setIgnoreWs] = useState(false);

  const [summary, setSummary] = useState(() => commitDrafts.get(root)?.summary ?? "");
  const [description, setDescription] = useState(() => commitDrafts.get(root)?.description ?? "");
  const [amend, setAmend] = useState(false);

  useEffect(() => {
    if (summary || description) commitDrafts.set(root, { summary, description });
    else commitDrafts.delete(root);
  }, [root, summary, description]);

  const [repoQuery, setRepoQuery] = useState("");
  const [repoAddOpen, setRepoAddOpen] = useState(false);
  const [repoSummaries, setRepoSummaries] = useState<GitRepoSummary[]>([]);
  const [repoInspecting, setRepoInspecting] = useState(false);
  const [repoFocusIdx, setRepoFocusIdx] = useState(-1);
  const [recentRepos, setRecentRepos] = useState<string[]>(readRecentRepos);
  const [branchQuery, setBranchQuery] = useState("");
  const [newBranchName, setNewBranchName] = useState("");
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  const [confirmDiscardCtx, setConfirmDiscardCtx] = useState(false);
  const [diffNonce, setDiffNonce] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; file: GitChangedFile } | null>(
    null,
  );

  const [loading, setLoading] = useState(false);
  const [loadingMoreCommits, setLoadingMoreCommits] = useState(false);
  const [operation, setBusyAction] = useState<string | null>(null);
  const [staging, setStaging] = useState(new Map<string, boolean>());
  const stageQueue = useRef(Promise.resolve());
  const pendingPaths = useRef(new Set<string>());
  const busyAction = operation ?? (staging.size ? "stage-file" : null);
  const files = useMemo(
    () =>
      confirmedFiles.map((file) =>
        staging.has(file.path)
          ? { ...file, staged: staging.get(file.path) ? ("all" as const) : ("none" as const) }
          : file,
      ),
    [confirmedFiles, staging],
  );
  const [errorBanner, setErrorBanner] = useState("");

  const masterCheckRef = useRef<HTMLInputElement>(null);
  const repoFilterRef = useRef<HTMLInputElement>(null);
  const branchFilterRef = useRef<HTMLInputElement>(null);
  const refreshSeqRef = useRef(0);
  const diffSeqRef = useRef(0);
  const lastRefreshAtRef = useRef(0);
  const inspectSeqRef = useRef(0);

  const closeMenus = useCallback(() => {
    setActiveDrawer(null);
    setRepoAddOpen(false);
    setMoreMenuOpen(false);
    setConfirmDiscardAll(false);
    setConfirmDiscardCtx(false);
    setCtxMenu(null);
  }, []);

  const toggleDrawer = useCallback((drawer: Exclude<ActiveDrawer, null>) => {
    setMoreMenuOpen(false);
    setCtxMenu(null);
    setRepoAddOpen(false);
    setConfirmDiscardAll(false);
    setConfirmDiscardCtx(false);
    setActiveDrawer((prev) => (prev === drawer ? null : drawer));
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !target.closest(".git-ctx-menu")) {
        setCtxMenu(null);
        setConfirmDiscardCtx(false);
      }
      if (!target || !target.closest(".git-more-wrap")) {
        setMoreMenuOpen(false);
        setConfirmDiscardAll(false);
      }
      if (!target || !target.closest(".git-drawer, .git-rail, .git-crumb-pill")) {
        setActiveDrawer(null);
        setRepoAddOpen(false);
      }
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
    async (keepSelection = true, refreshDiff = true) => {
      const seq = ++refreshSeqRef.current;
      lastRefreshAtRef.current = Date.now();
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
        if (refreshDiff) setDiffNonce((n) => n + 1);
        setBranches(snap.branches);
        setStashes(snap.stashes);
        setCommits(snap.commits);
        setHasMoreCommits(snap.commits.length >= 50);

        setSelectedFile((prev) => {
          if (keepSelection && prev && snap.files.some((f) => f.path === prev)) return prev;
          return snap.files[0]?.path ?? null;
        });

        setSelectedCommitSha((prev) => {
          if (snap.commits.length === 0) return null;
          if (prev && snap.commits.some((c) => c.sha === prev)) return prev;
          return snap.commits[0]?.sha ?? null;
        });
        if (snap.commits.length === 0) {
          setCommitFiles([]);
          setSelectedCommitFile(null);
        }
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
    pendingPaths.current = new Set();
    setStaging(new Map());
    void loadRepoData(false, false);
  }, [root, loadRepoData]);

  useEffect(() => {
    const onFocus = () => {
      if (!busyAction && Date.now() - lastRefreshAtRef.current >= 1500) {
        void loadRepoData(true);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [busyAction, loadRepoData]);

  const selectedFileSig = useMemo(() => {
    if (!selectedFile) return "";
    const entry = confirmedFiles.find((f) => f.path === selectedFile);
    if (!entry) return "";
    return `${entry.path}:${entry.indexCode}${entry.worktreeCode}:${entry.staged}`;
  }, [confirmedFiles, selectedFile]);

  const selectedFileOldPath = useMemo(() => {
    if (!selectedFile) return null;
    return confirmedFiles.find((f) => f.path === selectedFile)?.oldPath ?? null;
  }, [confirmedFiles, selectedFile]);

  // Load working-tree diff
  useEffect(() => {
    if (sideTab !== "changes" || !overview?.isGitRepo || !selectedFile) {
      if (sideTab === "changes") {
        ++diffSeqRef.current;
        setDiffLoading(false);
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
  }, [
    diffNonce,
    ignoreWs,
    overview?.isGitRepo,
    root,
    selectedFile,
    selectedFileOldPath,
    selectedFileSig,
    sideTab,
  ]);

  // Load commit files when selecting a commit
  useEffect(() => {
    if (sideTab !== "history" || !overview?.isGitRepo || !selectedCommitSha) {
      if (!selectedCommitSha) {
        setCommitFiles([]);
        setSelectedCommitFile(null);
        setCommitFilesLoading(false);
      }
      return;
    }
    let active = true;
    setCommitFiles([]);
    setSelectedCommitFile(null);
    setCommitFilesLoading(true);
    void api
      .gitCommitFiles(root, selectedCommitSha)
      .then((next) => {
        if (!active) return;
        setCommitFiles(next);
        setSelectedCommitFile(next[0]?.path ?? null);
      })
      .catch((err) => {
        if (active) setErrorBanner(String(err));
      })
      .finally(() => {
        if (active) setCommitFilesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [overview?.isGitRepo, root, selectedCommitSha, sideTab]);

  const selectedCommit = useMemo(
    () => commits.find((c) => c.sha === selectedCommitSha) ?? null,
    [commits, selectedCommitSha],
  );

  const selectedCommitFileObj = useMemo(() => {
    if (!selectedCommitFile) return null;
    return commitFiles.find((f) => f.path === selectedCommitFile) ?? null;
  }, [commitFiles, selectedCommitFile]);

  // Load commit file diff
  useEffect(() => {
    if (sideTab !== "history" || !selectedCommitSha || !selectedCommitFile) {
      if (sideTab === "history") {
        ++diffSeqRef.current;
        setDiffLoading(false);
        setDiffError("");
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
  const unstagedCount = useMemo(() => files.filter((f) => f.staged !== "all").length, [files]);
  const allStaged = files.length > 0 && unstagedCount === 0;
  const someStaged = stagedCount > 0;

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

  const { staged: stagedFiles, unstaged: unstagedFiles } = useMemo(
    () => partitionChangedFiles(filteredFiles),
    [filteredFiles],
  );

  const navOrderFiles = useMemo(
    () => [...(stagedCollapsed ? [] : stagedFiles), ...(unstagedCollapsed ? [] : unstagedFiles)],
    [stagedCollapsed, stagedFiles, unstagedCollapsed, unstagedFiles],
  );

  const filteredBranches = useMemo(() => {
    const q = branchQuery.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q));
  }, [branchQuery, branches]);

  const localBranches = filteredBranches.filter((b) => !b.isRemote);
  const remoteBranches = filteredBranches.filter((b) => b.isRemote);

  const remoteAction = useMemo(() => resolveRemoteAction(overview), [overview]);

  const runAction = async (label: string, fn: () => Promise<void>, refreshDiff = false) => {
    if (busyAction || pendingPaths.current.size) return;
    setBusyAction(label);
    setErrorBanner("");
    try {
      await fn();
      await loadRepoData(true, refreshDiff);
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

  const setBatchStaged = (targetFiles: GitChangedFile[], nextStaged: boolean) => {
    const pending = pendingPaths.current;
    const paths = gitStagePaths(
      targetFiles.filter(
        (file) =>
          !pending.has(file.path) &&
          (nextStaged || file.indexCode !== "R" || !file.oldPath || !pending.has(file.oldPath)),
      ),
      nextStaged,
    );
    if (!paths.length || operation || loading) return;
    paths.forEach((path) => pending.add(path));
    setStaging((prev) => {
      const next = new Map(prev);
      paths.forEach((path) => next.set(path, nextStaged));
      return next;
    });
    setErrorBanner("");
    // Git serializes index writers. Keep later clicks visible over each confirmed status.
    stageQueue.current = stageQueue.current.then(async () => {
      let applied = false;
      try {
        await api.gitSetFilesStaged(root, paths, nextStaged);
        applied = true;
        const status = await api.gitStatus(root);
        if (pending !== pendingPaths.current) return;
        setFiles(status);
        setSelectedFile((old) =>
          status.some((f) => f.path === old) ? old : (status[0]?.path ?? null),
        );
        lastRefreshAtRef.current = Date.now();
      } catch (error) {
        if (pending !== pendingPaths.current) return;
        if (applied) {
          setFiles((current) =>
            current.map((file) =>
              paths.includes(file.path) ? { ...file, staged: nextStaged ? "all" : "none" } : file,
            ),
          );
        }
        setErrorBanner(String(error));
        onNotify("error", String(error));
      } finally {
        paths.forEach((path) => pending.delete(path));
        if (pending === pendingPaths.current)
          setStaging((prev) => {
            const next = new Map(prev);
            paths.forEach((path) => next.delete(path));
            return next;
          });
      }
    });
  };

  const handleToggleAll = () => setBatchStaged(files, !allStaged);
  const handleToggleFile = (file: GitChangedFile) => setBatchStaged([file], file.staged !== "all");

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
      commitDrafts.delete(root);
      setSummary("");
      setDescription("");
      setDescOpen(false);
      setAmend(false);
      onNotify("success", `Committed to ${overview?.branch ?? "HEAD"}`);
    });
  };

  const handleUndoLastCommit = () => {
    void runAction("undo", async () => {
      const restored = await api.gitUndoLastCommit(root);
      setSummary(restored.summary);
      setDescription(restored.description);
      if (restored.description.trim()) setDescOpen(true);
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
    if (loadingMoreCommits) return;
    setLoadingMoreCommits(true);
    try {
      const more = await api.gitHistory(root, 50, commits.length);
      setCommits((prev) => [...prev, ...more]);
      setHasMoreCommits(more.length >= 50);
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setLoadingMoreCommits(false);
    }
  };

  useEffect(() => {
    if (!root) return;
    setRecentRepos((prev) => {
      const next = recordRecentRepo(prev, root, 6);
      try {
        localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, [root]);

  // Refresh repository metadata whenever the Repos drawer opens.
  useEffect(() => {
    if (activeDrawer !== "repos") {
      setRepoQuery("");
      setRepoAddOpen(false);
      setRepoFocusIdx(-1);
    }
    if (activeDrawer !== "branches") {
      setBranchQuery("");
    }
    if (activeDrawer === "repos") {
      window.setTimeout(() => repoFilterRef.current?.focus(), 0);
      const seq = ++inspectSeqRef.current;
      setRepoInspecting(true);
      void api
        .gitInspectRepos(roots)
        .then((list) => {
          if (seq === inspectSeqRef.current) setRepoSummaries(list);
        })
        .catch(() => undefined)
        .finally(() => {
          if (seq === inspectSeqRef.current) setRepoInspecting(false);
        });
    } else if (activeDrawer === "branches") {
      window.setTimeout(() => branchFilterRef.current?.focus(), 0);
    }
  }, [activeDrawer, roots]);

  const effectiveRepoSummaries = useMemo<GitRepoSummary[]>(() => {
    const byKey = new Map<string, GitRepoSummary>();
    const norm = (p: string) => p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    for (const s of repoSummaries) byKey.set(norm(s.path), s);
    const currentKey = norm(root);
    return roots.map((r) => {
      const k = norm(r);
      const cached = byKey.get(k);
      const isCurrent = k === currentKey;
      if (cached) {
        return isCurrent && overview
          ? {
              ...cached,
              isGitRepo: overview.isGitRepo,
              hasChanges: files.length > 0,
            }
          : cached;
      }
      return {
        path: r,
        name: pathBaseName(r) || r,
        isGitRepo: isCurrent && overview ? overview.isGitRepo : true,
        owner: null,
        hasRemote: isCurrent && overview ? overview.hasOrigin : false,
        hasChanges: isCurrent ? files.length > 0 : false,
      };
    });
  }, [files.length, overview, repoSummaries, root, roots]);

  const repoGroups = useMemo(
    () => groupRepositories(effectiveRepoSummaries, recentRepos, repoQuery),
    [effectiveRepoSummaries, recentRepos, repoQuery],
  );

  const flatRepoItems = useMemo(() => repoGroups.flatMap((g) => g.items), [repoGroups]);

  const handleChooseRepo = useCallback(
    (targetPath: string) => {
      closeMenus();
      if (targetPath !== root) {
        onSelectRoot(targetPath);
      }
    },
    [closeMenus, onSelectRoot, root],
  );

  const handleAddLocalRepo = useCallback(async () => {
    setRepoAddOpen(false);
    try {
      const picked = await api.pickFolder("Add Local Repository");
      if (!picked) return;
      closeMenus();
      if (onAddRoot) onAddRoot(picked);
      else onSelectRoot(picked);
      onNotify("success", `Added ${pathBaseName(picked) || picked}`);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [closeMenus, onAddRoot, onNotify, onSelectRoot]);

  const handleCreateNewRepo = useCallback(async () => {
    setRepoAddOpen(false);
    try {
      const picked = await api.pickFolder("Choose Folder to Initialize Git Repository");
      if (!picked) return;
      await api.gitInitRepo(picked);
      closeMenus();
      if (onAddRoot) onAddRoot(picked);
      else onSelectRoot(picked);
      onNotify("success", `Initialized Git repository in ${pathBaseName(picked) || picked}`);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [closeMenus, onAddRoot, onNotify, onSelectRoot]);

  const switchToTab = useCallback(
    (tab: SideTab) => {
      closeMenus();
      setSideTab(tab);
      if (tab === "history" && !selectedCommitSha && commits[0]) {
        setSelectedCommitSha(commits[0].sha);
      }
    },
    [closeMenus, commits, selectedCommitSha],
  );

  const handleCopySha = useCallback(
    (sha: string) => {
      void navigator.clipboard
        ?.writeText(sha)
        .then(() => onNotify("info", "Copied commit SHA"))
        .catch(() => undefined);
    },
    [onNotify],
  );

  const renderFileRow = (file: GitChangedFile) => {
    const { fileName, dirPath } = splitRelPath(file.path);
    const badge = gitStatusBadge(file.status);
    const checked = file.staged === "all";
    return (
      <div
        key={file.path}
        className={`git-file-row ${selectedFile === file.path ? "is-selected" : ""}`}
        onClick={() => setSelectedFile(file.path)}
        onDoubleClick={() => {
          if (onOpenFile && file.status !== "deleted") {
            onOpenFile(root, file.path);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setActiveDrawer(null);
          setMoreMenuOpen(false);
          setConfirmDiscardCtx(false);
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
          disabled={loading || Boolean(operation) || staging.has(file.path)}
          aria-label={`Stage ${file.path}`}
          onClick={(e) => e.stopPropagation()}
          onChange={() => handleToggleFile(file)}
        />
        <div className="git-file-info">
          <span className="git-file-name-row">
            <span className="git-file-name" title={file.path}>
              {fileName}
            </span>
            {file.staged === "partial" && (
              <span className="git-partial-chip" title="Partially staged">
                Partial
              </span>
            )}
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
  };

  const repoDisplay = pathBaseName(root) || root;
  const busyStatusText = formatBusyLabel(busyAction, loading, diffLoading);
  const showDescInput = descOpen || description.length > 0;
  const isBranchBusy =
    busyAction === "checkout" || busyAction === "create-branch" || busyAction === "delete-branch";

  return (
    <div className="git-view">
      {/* Unified 44px draggable Luremo Git Studio Header */}
      <header
        className="git-studio-header"
        data-controls-side={standalone ? localWindowControlsSide : undefined}
        onMouseDown={standalone ? handleTitleBarMouseDown : undefined}
        onDoubleClick={standalone ? handleTitleBarDoubleClick : undefined}
      >
        <div className="git-header-left">
          {standalone && localWindowControlsSide === "left" && <WindowControls side="left" />}

          <button
            type="button"
            className={`git-crumb-pill ${activeDrawer === "repos" ? "is-open" : ""}`}
            aria-expanded={activeDrawer === "repos"}
            title={root}
            onClick={() => toggleDrawer("repos")}
          >
            <BookMarked size={13} aria-hidden="true" />
            <span className="git-crumb-label">{repoDisplay}</span>
            {activeDrawer === "repos" ? (
              <ChevronUp size={12} aria-hidden="true" />
            ) : (
              <ChevronDown size={12} aria-hidden="true" />
            )}
          </button>

          {overview?.isGitRepo && (
            <>
              <span className="git-crumb-sep" aria-hidden="true">
                /
              </span>
              <button
                type="button"
                className={`git-crumb-pill ${activeDrawer === "branches" ? "is-open" : ""}`}
                aria-expanded={activeDrawer === "branches"}
                title={`Branch: ${overview.branch}`}
                onClick={() => toggleDrawer("branches")}
              >
                {isBranchBusy ? (
                  <Loader2 size={13} className="spin" aria-hidden="true" />
                ) : (
                  <GitBranch size={13} aria-hidden="true" />
                )}
                <span className="git-crumb-label">{overview.branch}</span>
                {activeDrawer === "branches" ? (
                  <ChevronUp size={12} aria-hidden="true" />
                ) : (
                  <ChevronDown size={12} aria-hidden="true" />
                )}
              </button>
            </>
          )}
        </div>

        <div className="git-header-center">
          {overview?.isGitRepo && (
            <div className="git-mode-switch" role="tablist" aria-label="Workspace mode">
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === "changes"}
                className={`git-mode-btn ${sideTab === "changes" ? "is-active" : ""}`}
                onClick={() => switchToTab("changes")}
              >
                <FileDiff size={12} aria-hidden="true" />
                <span>Changes</span>
                <span className="git-count-pill">{files.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === "history"}
                className={`git-mode-btn ${sideTab === "history" ? "is-active" : ""}`}
                onClick={() => switchToTab("history")}
              >
                <History size={12} aria-hidden="true" />
                <span>Timeline</span>
              </button>
            </div>
          )}
        </div>

        <div className="git-header-right">
          {overview?.isGitRepo && (
            <button
              type="button"
              className={`git-sync-pill ${
                remoteAction.kind === "push" ||
                remoteAction.kind === "pull" ||
                remoteAction.kind === "publish"
                  ? "is-accent"
                  : ""
              }`}
              disabled={remoteAction.kind === "none" || Boolean(busyAction)}
              title={overview.hasOrigin ? remoteAction.label : "No origin remote configured"}
              onClick={handleRemoteAction}
            >
              {busyAction === remoteAction.kind ? (
                <Loader2 size={13} className="spin" aria-hidden="true" />
              ) : remoteAction.kind === "push" || remoteAction.kind === "publish" ? (
                <CloudUpload size={13} aria-hidden="true" />
              ) : (
                <CloudDownload size={13} aria-hidden="true" />
              )}
              <span>
                {busyAction === "fetch"
                  ? "Fetching…"
                  : busyAction === "pull"
                    ? "Pulling…"
                    : busyAction === "push"
                      ? "Pushing…"
                      : busyAction === "publish"
                        ? "Publishing…"
                        : remoteAction.kind === "none"
                          ? "Local"
                          : remoteAction.kind === "publish"
                            ? "Publish"
                            : remoteAction.kind === "pull"
                              ? "Pull"
                              : remoteAction.kind === "push"
                                ? "Push"
                                : "Fetch"}
              </span>
              {remoteAction.count > 0 && (
                <span className="git-sync-count">
                  {remoteAction.kind === "push" ? (
                    <ArrowUp size={10} aria-hidden="true" />
                  ) : (
                    <ArrowDown size={10} aria-hidden="true" />
                  )}
                  {remoteAction.count}
                </span>
              )}
            </button>
          )}

          {!standalone && onClose && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Close Git view"
              aria-label="Close Git view"
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}

          {standalone && localWindowControlsSide === "right" && <WindowControls side="right" />}
        </div>
      </header>

      {errorBanner && (
        <div className="git-banner is-error" role="alert">
          <span>{errorBanner}</span>
          <button
            type="button"
            className="aui-icon-btn"
            aria-label="Dismiss error"
            onClick={() => setErrorBanner("")}
          >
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

      {/* Main Studio Body: 44px Left Rail + Drawers + Workspace */}
      <div className="git-studio-body">
        <nav className="git-rail" aria-label="Git Studio navigation">
          <div className="git-rail-group">
            <button
              type="button"
              className={`git-rail-btn ${activeDrawer === "repos" ? "is-active" : ""}`}
              title="Repositories"
              aria-label="Repositories"
              aria-pressed={activeDrawer === "repos"}
              onClick={() => toggleDrawer("repos")}
            >
              <FolderGit2 size={17} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`git-rail-btn ${
                activeDrawer === null && sideTab === "changes" ? "is-active" : ""
              }`}
              title="Working tree changes"
              aria-label="Working tree changes"
              aria-pressed={activeDrawer === null && sideTab === "changes"}
              onClick={() => switchToTab("changes")}
            >
              <FileDiff size={17} aria-hidden="true" />
              {files.length > 0 && (
                <span className="git-rail-badge" aria-hidden="true">
                  {files.length > 99 ? "99+" : files.length}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`git-rail-btn ${
                activeDrawer === null && sideTab === "history" ? "is-active" : ""
              }`}
              title="Commit timeline"
              aria-label="Commit timeline"
              aria-pressed={activeDrawer === null && sideTab === "history"}
              onClick={() => switchToTab("history")}
            >
              <History size={17} aria-hidden="true" />
            </button>

            {overview?.isGitRepo && (
              <>
                <button
                  type="button"
                  className={`git-rail-btn ${activeDrawer === "branches" ? "is-active" : ""}`}
                  title="Branches"
                  aria-label="Branches"
                  aria-pressed={activeDrawer === "branches"}
                  onClick={() => toggleDrawer("branches")}
                >
                  <GitBranch size={17} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={`git-rail-btn ${activeDrawer === "stashes" ? "is-active" : ""}`}
                  title="Stashes"
                  aria-label="Stashes"
                  aria-pressed={activeDrawer === "stashes"}
                  onClick={() => toggleDrawer("stashes")}
                >
                  <Archive size={17} aria-hidden="true" />
                  {stashes.length > 0 && (
                    <span className="git-rail-badge is-neutral" aria-hidden="true">
                      {stashes.length > 99 ? "99+" : stashes.length}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>

          <div className="git-rail-group git-rail-bottom">
            <button
              type="button"
              className="git-rail-btn"
              title="Refresh repository"
              aria-label="Refresh repository"
              disabled={loading || Boolean(busyAction)}
              onClick={() => {
                void loadRepoData(true);
              }}
            >
              <RefreshCw size={16} className={loading ? "spin" : undefined} aria-hidden="true" />
            </button>
            {onOpenTerminal && (
              <button
                type="button"
                className="git-rail-btn"
                title="Open in main terminal"
                aria-label="Open in main terminal"
                onClick={() => onOpenTerminal(root)}
              >
                <SquareTerminal size={16} aria-hidden="true" />
              </button>
            )}
            {onOpenCodeEditor && (
              <button
                type="button"
                className="git-rail-btn"
                title="Open in Code Editor"
                aria-label="Open in Code Editor"
                onClick={() => onOpenCodeEditor(root)}
              >
                <FileCode2 size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </nav>

        {/* Left-anchored Slide Drawers */}
        {activeDrawer && (
          <>
            <div className="git-drawer-backdrop" aria-hidden="true" onClick={() => closeMenus()} />

            {activeDrawer === "repos" && (
              <div className="git-drawer" role="dialog" aria-label="Switch repository">
                <div className="git-drawer-head">
                  <label className="git-repo-filter">
                    <Search size={13} aria-hidden="true" />
                    <input
                      ref={repoFilterRef}
                      type="search"
                      value={repoQuery}
                      placeholder="Filter repositories…"
                      aria-label="Filter repositories"
                      onChange={(e) => {
                        setRepoQuery(e.target.value);
                        setRepoFocusIdx(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          closeMenus();
                        } else if (e.key === "ArrowDown" && flatRepoItems.length > 0) {
                          e.preventDefault();
                          setRepoFocusIdx((i) => (i + 1) % flatRepoItems.length);
                        } else if (e.key === "ArrowUp" && flatRepoItems.length > 0) {
                          e.preventDefault();
                          setRepoFocusIdx((i) => (i <= 0 ? flatRepoItems.length - 1 : i - 1));
                        } else if (e.key === "Enter" && flatRepoItems.length > 0) {
                          e.preventDefault();
                          const chosen = flatRepoItems[Math.max(0, repoFocusIdx)];
                          if (chosen) handleChooseRepo(chosen.path);
                        }
                      }}
                    />
                  </label>

                  <div className="git-repo-add-wrap">
                    <button
                      type="button"
                      className="git-repo-add-btn"
                      aria-expanded={repoAddOpen}
                      onClick={() => setRepoAddOpen((v) => !v)}
                    >
                      <span>Add</span>
                      <ChevronDown size={11} aria-hidden="true" />
                    </button>
                    {repoAddOpen && (
                      <div className="git-repo-add-menu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          className="git-dropdown-item"
                          onClick={() => void handleAddLocalRepo()}
                        >
                          <span className="git-dropdown-item-main">
                            <FolderOpen size={13} aria-hidden="true" /> Add local repository…
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="git-dropdown-item"
                          onClick={() => void handleCreateNewRepo()}
                        >
                          <span className="git-dropdown-item-main">
                            <Plus size={13} aria-hidden="true" /> Create new repository…
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="git-drawer-list" role="listbox" aria-label="Repositories">
                  {repoGroups.length === 0 ? (
                    <div className="git-empty-state" style={{ padding: 20 }}>
                      <p>No repositories match &ldquo;{repoQuery.trim()}&rdquo;.</p>
                    </div>
                  ) : (
                    (() => {
                      let flatCursor = -1;
                      return repoGroups.map((group) => (
                        <div className="git-repo-group" key={group.label}>
                          <div className="git-repo-group-title">{group.label}</div>
                          {group.items.map((item) => {
                            flatCursor += 1;
                            const isFocused = flatCursor === repoFocusIdx;
                            const isCurrent =
                              item.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() ===
                              root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
                            const Icon = !item.isGitRepo
                              ? FolderGit2
                              : item.hasRemote
                                ? BookMarked
                                : Monitor;
                            return (
                              <button
                                key={`${group.label}-${item.path}`}
                                type="button"
                                role="option"
                                aria-selected={isCurrent}
                                title={item.path}
                                className={`git-repo-item ${isCurrent ? "is-active" : ""} ${
                                  isFocused ? "is-focused" : ""
                                }`}
                                onClick={() => handleChooseRepo(item.path)}
                              >
                                <Icon size={14} className="git-repo-item-icon" aria-hidden="true" />
                                <span className="git-repo-item-name">{item.name}</span>
                                {item.hasChanges && (
                                  <span
                                    className="git-repo-dirty-dot"
                                    title="Has uncommitted changes"
                                    aria-label="Has uncommitted changes"
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ));
                    })()
                  )}
                  {repoInspecting && (
                    <div className="git-repo-syncing">
                      <Loader2 size={12} className="spin" aria-hidden="true" />
                      <span>Refreshing repositories…</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeDrawer === "branches" && (
              <div className="git-drawer" role="dialog" aria-label="Branches">
                <div className="git-drawer-titlebar">
                  <span className="git-drawer-title">
                    <GitBranch size={14} aria-hidden="true" />
                    Branches
                  </span>
                  <span className="git-count-pill">{branches.length}</span>
                </div>
                <div className="git-drawer-head is-stacked">
                  <label className="git-repo-filter">
                    <Search size={13} aria-hidden="true" />
                    <input
                      ref={branchFilterRef}
                      type="search"
                      value={branchQuery}
                      placeholder="Filter branches…"
                      aria-label="Filter branches"
                      onChange={(e) => setBranchQuery(e.target.value)}
                    />
                  </label>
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
                      aria-label="New branch name"
                      onChange={(e) => setNewBranchName(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="aui-btn aui-btn-sm aui-btn-primary"
                      disabled={!newBranchName.trim() || Boolean(busyAction)}
                      title="Create branch"
                    >
                      {busyAction === "create-branch" ? (
                        <Loader2 size={12} className="spin" aria-hidden="true" />
                      ) : (
                        <Plus size={12} aria-hidden="true" />
                      )}
                    </button>
                  </form>
                </div>
                <div className="git-drawer-list">
                  {localBranches.length > 0 && <div className="git-repo-group-title">Local</div>}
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
                        {b.isCurrent && <Check size={12} aria-hidden="true" />}
                      </button>
                      {!b.isCurrent && (
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Delete branch ${b.name}`}
                          aria-label={`Delete branch ${b.name}`}
                          disabled={Boolean(busyAction)}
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
                  {remoteBranches.length > 0 && <div className="git-repo-group-title">Remote</div>}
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
                  {localBranches.length === 0 && remoteBranches.length === 0 && (
                    <div className="git-dropdown-empty">
                      {branchQuery.trim()
                        ? `No branches match "${branchQuery.trim()}".`
                        : "No branches found."}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeDrawer === "stashes" && (
              <div className="git-drawer" role="dialog" aria-label="Stashes">
                <div className="git-drawer-titlebar">
                  <span className="git-drawer-title">
                    <Archive size={14} aria-hidden="true" />
                    Stashes
                  </span>
                  <span className="git-count-pill">{stashes.length}</span>
                </div>
                <div className="git-drawer-head">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm aui-btn-primary"
                    style={{ width: "100%", justifyContent: "center" }}
                    disabled={files.length === 0 || Boolean(busyAction)}
                    onClick={() => {
                      void runAction("stash-push", async () => {
                        await api.gitStashPush(root, null, true);
                        onNotify("info", "Stashed all changes.");
                      });
                    }}
                  >
                    {busyAction === "stash-push" ? (
                      <>
                        <Loader2 size={12} className="spin" aria-hidden="true" /> Stashing…
                      </>
                    ) : (
                      <>
                        <Archive size={12} aria-hidden="true" /> Stash all changes
                      </>
                    )}
                  </button>
                </div>
                <div className="git-drawer-list">
                  {stashes.length === 0 ? (
                    <div className="git-empty-state" style={{ padding: 20 }}>
                      <p>No stashed changes yet.</p>
                    </div>
                  ) : (
                    stashes.map((st) => (
                      <div className="git-stash-card" key={st.reference}>
                        <div className="git-stash-card-top">
                          <span className="git-stash-ref">{st.reference}</span>
                        </div>
                        <div className="git-stash-msg" title={st.message}>
                          {st.message}
                        </div>
                        <div className="git-stash-card-actions">
                          <button
                            type="button"
                            className="git-hunk-btn"
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              void runAction("stash-pop", async () => {
                                await api.gitStashApply(root, st.index, true);
                                onNotify("info", `Restored ${st.reference}`);
                              })
                            }
                          >
                            {busyAction === "stash-pop" && (
                              <Loader2 size={11} className="spin" aria-hidden="true" />
                            )}
                            Pop
                          </button>
                          <button
                            type="button"
                            className="git-hunk-btn is-danger"
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              void runAction("stash-drop", async () => {
                                await api.gitStashDrop(root, st.index);
                              })
                            }
                          >
                            {busyAction === "stash-drop" && (
                              <Loader2 size={11} className="spin" aria-hidden="true" />
                            )}
                            Drop
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* Workspace Content */}
        {!overview ? (
          <div className="git-empty-state">
            <Loader2 size={20} className="spin" aria-hidden="true" />
            <span>Loading repository status…</span>
          </div>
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
              {busyAction === "init" ? (
                <>
                  <Loader2 size={14} className="spin" aria-hidden="true" /> Initializing…
                </>
              ) : (
                <>
                  <Plus size={14} aria-hidden="true" /> Initialize Git Repository
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="git-workspace">
            {/* Full-Height Navigator Panel */}
            <aside className="git-nav-pane">
              {sideTab === "changes" ? (
                <>
                  <div className="git-filter-bar">
                    <label className="git-filter-field">
                      <Search size={12} aria-hidden="true" />
                      <input
                        type="search"
                        className="git-filter-input"
                        value={fileFilter}
                        placeholder="Filter files…"
                        aria-label="Filter changed files"
                        onChange={(e) => setFileFilter(e.target.value)}
                      />
                    </label>
                    <div className="git-more-wrap">
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title="More change actions"
                        aria-label="More change actions"
                        aria-expanded={moreMenuOpen}
                        onClick={() => {
                          setActiveDrawer(null);
                          setCtxMenu(null);
                          setConfirmDiscardAll(false);
                          setMoreMenuOpen((v) => !v);
                        }}
                      >
                        <MoreHorizontal size={14} aria-hidden="true" />
                      </button>
                      {moreMenuOpen && (
                        <div className="git-more-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            className="git-dropdown-item"
                            disabled={files.length === 0 || Boolean(busyAction)}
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
                                role="menuitem"
                                className="git-dropdown-item is-danger"
                                style={{ fontWeight: 600 }}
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
                              role="menuitem"
                              className="git-dropdown-item is-danger"
                              disabled={files.length === 0 || Boolean(busyAction)}
                              onClick={() => setConfirmDiscardAll(true)}
                            >
                              <span className="git-dropdown-item-main">
                                <RotateCcw size={12} aria-hidden="true" /> Discard all changes
                              </span>
                            </button>
                          )}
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
                    <span className="git-master-summary">{stagedCount} staged</span>
                  </div>

                  <div
                    className="git-file-list"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (navOrderFiles.length === 0) return;
                      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        const idx = navOrderFiles.findIndex((f) => f.path === selectedFile);
                        const nextIdx =
                          e.key === "ArrowDown"
                            ? Math.min(navOrderFiles.length - 1, idx < 0 ? 0 : idx + 1)
                            : Math.max(0, idx <= 0 ? 0 : idx - 1);
                        setSelectedFile(navOrderFiles[nextIdx].path);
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
                      <>
                        {stagedFiles.length > 0 && (
                          <section className="git-file-section" aria-label="Staged changes">
                            <div className="git-section-head">
                              <button
                                type="button"
                                className="git-section-toggle"
                                aria-expanded={!stagedCollapsed}
                                onClick={() => setStagedCollapsed((v) => !v)}
                              >
                                {stagedCollapsed ? (
                                  <ChevronRight size={12} aria-hidden="true" />
                                ) : (
                                  <ChevronDown size={12} aria-hidden="true" />
                                )}
                                <span>Staged</span>
                                <span className="git-count-pill">{stagedFiles.length}</span>
                              </button>
                              <button
                                type="button"
                                className="git-section-action"
                                disabled={Boolean(busyAction)}
                                onClick={() => setBatchStaged(stagedFiles, false)}
                              >
                                Unstage all
                              </button>
                            </div>
                            {!stagedCollapsed && stagedFiles.map(renderFileRow)}
                          </section>
                        )}

                        {unstagedFiles.length > 0 && (
                          <section className="git-file-section" aria-label="Unstaged changes">
                            <div className="git-section-head">
                              <button
                                type="button"
                                className="git-section-toggle"
                                aria-expanded={!unstagedCollapsed}
                                onClick={() => setUnstagedCollapsed((v) => !v)}
                              >
                                {unstagedCollapsed ? (
                                  <ChevronRight size={12} aria-hidden="true" />
                                ) : (
                                  <ChevronDown size={12} aria-hidden="true" />
                                )}
                                <span>Unstaged</span>
                                <span className="git-count-pill">{unstagedFiles.length}</span>
                              </button>
                              <button
                                type="button"
                                className="git-section-action"
                                disabled={Boolean(busyAction)}
                                onClick={() => setBatchStaged(unstagedFiles, true)}
                              >
                                Stage all
                              </button>
                            </div>
                            {!unstagedCollapsed && unstagedFiles.map(renderFileRow)}
                          </section>
                        )}
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="git-timeline-list">
                  {commits.length === 0 ? (
                    <div className="git-empty-state" style={{ padding: 20 }}>
                      <p>No commits yet on this branch.</p>
                    </div>
                  ) : (
                    <>
                      {commits.map((c, idx) => {
                        const isSelected = selectedCommitSha === c.sha;
                        const isFirst = idx === 0;
                        const isLast = idx === commits.length - 1;
                        return (
                          <button
                            key={c.sha}
                            type="button"
                            className={`git-timeline-row ${isSelected ? "is-selected" : ""}`}
                            onClick={() => setSelectedCommitSha(c.sha)}
                          >
                            <span className="git-timeline-track" aria-hidden="true">
                              <span
                                className={`git-timeline-line-top ${isFirst ? "is-hidden" : ""}`}
                              />
                              <span
                                className={`git-timeline-node ${c.unpushed ? "is-unpushed" : ""} ${
                                  isSelected ? "is-selected" : ""
                                }`}
                              />
                              <span
                                className={`git-timeline-line-bottom ${isLast ? "is-hidden" : ""}`}
                              />
                            </span>
                            <span className="git-timeline-copy">
                              <span className="git-timeline-summary-row">
                                <span className="git-timeline-summary" title={c.summary}>
                                  {c.summary}
                                </span>
                                {c.unpushed && (
                                  <span className="git-unpushed-tag" title="Not pushed to remote">
                                    ↑
                                  </span>
                                )}
                              </span>
                              <span className="git-timeline-meta">
                                <span className="git-timeline-author">{c.author}</span>
                                <span>·</span>
                                <span>{formatRelativeCommitTime(c.timestamp)}</span>
                                <span className="git-sha-pill">{c.shortSha}</span>
                              </span>
                            </span>
                          </button>
                        );
                      })}
                      {hasMoreCommits && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm"
                          style={{ margin: 10 }}
                          disabled={loadingMoreCommits}
                          onClick={() => void handleLoadMoreCommits()}
                        >
                          {loadingMoreCommits ? (
                            <>
                              <Loader2 size={12} className="spin" aria-hidden="true" /> Loading…
                            </>
                          ) : (
                            "Load more commits"
                          )}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </aside>

            {/* Right Main Workspace Column */}
            <main className="git-stage-column">
              {sideTab === "history" && selectedCommit && (
                <section className="git-commit-banner" aria-label="Selected commit details">
                  <div className="git-commit-banner-head">
                    <div className="git-commit-banner-title-group">
                      <strong className="git-commit-banner-summary" title={selectedCommit.summary}>
                        {selectedCommit.summary}
                      </strong>
                      {selectedCommit.unpushed && (
                        <span className="git-unpushed-badge">Unpushed</span>
                      )}
                    </div>
                    <div className="git-commit-banner-meta">
                      <span>{selectedCommit.author}</span>
                      <span>·</span>
                      <span>{formatRelativeCommitTime(selectedCommit.timestamp)}</span>
                      <button
                        type="button"
                        className="git-sha-pill is-clickable"
                        title="Click to copy full SHA"
                        onClick={() => handleCopySha(selectedCommit.sha)}
                      >
                        <Copy size={10} aria-hidden="true" />
                        {selectedCommit.shortSha}
                      </button>
                      <button
                        type="button"
                        className="git-banner-files-toggle"
                        aria-expanded={commitFilesOpen}
                        onClick={() => setCommitFilesOpen((v) => !v)}
                      >
                        {commitFilesLoading ? (
                          <Loader2 size={11} className="spin" aria-hidden="true" />
                        ) : commitFilesOpen ? (
                          <ChevronDown size={12} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={12} aria-hidden="true" />
                        )}
                        {commitFilesLoading
                          ? "Loading files…"
                          : `${commitFiles.length} ${commitFiles.length === 1 ? "file" : "files"}`}
                      </button>
                    </div>
                  </div>
                  {selectedCommit.body.trim() && (
                    <p className="git-commit-banner-body">{selectedCommit.body.trim()}</p>
                  )}
                  {commitFilesOpen && commitFiles.length > 0 && (
                    <div className="git-commit-files-tray" role="list" aria-label="Commit files">
                      {commitFiles.map((cf) => {
                        const { fileName } = splitRelPath(cf.path);
                        const badge = gitStatusBadge(cf.status);
                        return (
                          <button
                            key={cf.path}
                            type="button"
                            role="listitem"
                            title={cf.path}
                            className={`git-commit-file-chip ${
                              selectedCommitFile === cf.path ? "is-selected" : ""
                            }`}
                            onClick={() => setSelectedCommitFile(cf.path)}
                          >
                            <span
                              className={`git-status-glyph is-xs is-${cf.status}`}
                              aria-label={badge.label}
                            >
                              {badge.glyph}
                            </span>
                            <span className="git-commit-file-chip-name">{fileName}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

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

              {/* Docked Bottom Commit Ribbon (Working Tree mode only) */}
              {sideTab === "changes" && (
                <section className="git-commit-dock" aria-label="Commit composer">
                  {overview.lastCommit?.unpushed && (
                    <div className="git-undo-strip">
                      <span className="git-undo-strip-copy">
                        <span className="git-sha-pill">{overview.lastCommit.shortSha}</span>
                        <span
                          className="git-undo-strip-summary"
                          title={overview.lastCommit.summary}
                        >
                          Last commit: {overview.lastCommit.summary}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        disabled={Boolean(busyAction)}
                        onClick={handleUndoLastCommit}
                      >
                        {busyAction === "undo" ? (
                          <>
                            <Loader2 size={11} className="spin" aria-hidden="true" /> Undoing…
                          </>
                        ) : (
                          <>
                            <Undo2 size={11} aria-hidden="true" /> Undo
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {showDescInput && (
                    <textarea
                      className="git-dock-desc"
                      value={description}
                      placeholder="Optional commit description…"
                      aria-label="Commit description"
                      onChange={(e) => setDescription(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                          e.preventDefault();
                          handleCommit();
                        }
                      }}
                    />
                  )}

                  <div className="git-commit-row-bar">
                    <div className="git-summary-wrap">
                      <input
                        type="text"
                        className="git-summary-input"
                        value={summary}
                        placeholder="Commit summary (required)…"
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

                    <button
                      type="button"
                      className={`git-dock-toggle ${showDescInput ? "is-on" : ""}`}
                      aria-pressed={showDescInput}
                      title="Toggle commit description"
                      onClick={() => setDescOpen((v) => !v)}
                    >
                      <AlignLeft size={13} aria-hidden="true" />
                      <span>Notes</span>
                    </button>

                    <button
                      type="button"
                      className={`git-dock-toggle ${amend ? "is-on" : ""}`}
                      aria-pressed={amend}
                      disabled={overview.unbornHead}
                      title="Amend last commit"
                      onClick={() => {
                        const next = !amend;
                        setAmend(next);
                        if (next && !summary && overview.lastCommit) {
                          setSummary(overview.lastCommit.summary);
                          setDescription(overview.lastCommit.body);
                          if (overview.lastCommit.body.trim()) setDescOpen(true);
                        }
                      }}
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      <span>Amend</span>
                    </button>

                    <button
                      type="button"
                      className="aui-btn aui-btn-primary git-commit-btn"
                      disabled={
                        !summary.trim() || (!amend && stagedCount === 0) || Boolean(busyAction)
                      }
                      onClick={handleCommit}
                    >
                      {busyAction === "commit" ? (
                        <Loader2 size={14} className="spin" aria-hidden="true" />
                      ) : (
                        <GitCommitHorizontal size={14} aria-hidden="true" />
                      )}
                      {busyAction === "commit" ? (
                        amend ? (
                          "Amending…"
                        ) : (
                          "Committing…"
                        )
                      ) : amend ? (
                        "Amend"
                      ) : stagedCount > 0 ? (
                        <>
                          <span>Commit</span>
                          <span className="git-commit-count">{stagedCount}</span>
                        </>
                      ) : (
                        `Commit to ${overview.branch}`
                      )}
                    </button>
                  </div>
                </section>
              )}
            </main>
          </div>
        )}
      </div>

      {/* Slim 26px Luremo Bottom Status Bar */}
      <footer className="git-status-bar">
        <div className="git-status-left">
          <button
            type="button"
            className="git-status-path"
            title="Reveal repository in folder"
            onClick={() => {
              void api.openFolderInExplorer(root).catch((e) => onNotify("error", String(e)));
            }}
          >
            <FolderOpen size={11} aria-hidden="true" />
            <span>{root}</span>
          </button>

          {overview?.isGitRepo && (
            <>
              <span className="git-status-sep" aria-hidden="true">
                ·
              </span>
              <span className="git-status-branch">
                <GitBranch size={11} aria-hidden="true" />
                <span>{overview.branch}</span>
                {overview.ahead > 0 && <span className="git-status-ahead">↑{overview.ahead}</span>}
                {overview.behind > 0 && (
                  <span className="git-status-behind">↓{overview.behind}</span>
                )}
              </span>
              {overview.mergeState !== "none" && (
                <span className="git-status-warn">
                  {overview.mergeState === "merging"
                    ? "Merging"
                    : overview.mergeState === "rebasing"
                      ? "Rebasing"
                      : "Cherry-picking"}
                </span>
              )}
            </>
          )}
        </div>

        <div className="git-status-right">
          {busyStatusText ? (
            <span className="git-status-busy">
              <Loader2 size={11} className="spin" aria-hidden="true" />
              <span>{busyStatusText}</span>
            </span>
          ) : (
            overview?.isGitRepo && (
              <>
                <span>
                  {stagedCount} staged · {unstagedCount} unstaged
                </span>
                <span className="git-status-hint">Ctrl+Enter to commit</span>
              </>
            )
          )}
        </div>
      </footer>

      {ctxMenu && (
        <div
          className="git-ctx-menu"
          role="menu"
          style={{
            left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 224)),
            top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 230)),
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
              void api
                .revealProjectEntryInOs(root, path)
                .catch((e) => onNotify("error", String(e)));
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
