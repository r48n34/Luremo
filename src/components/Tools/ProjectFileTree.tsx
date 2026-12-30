import { useCallback, useReducer, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Code2,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FileSearch,
  Folder,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Search,
  ShieldCheck,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { fuzzyScore } from "../../lib/fuzzy";
import { api, pendingProjectIndex } from "../../lib/tauri";
import { confirmDialog } from "../../lib/dialogs";
import { localOsLabel } from "../../lib/platform";
import type { ProjectFileEntry } from "../../types";

interface ProjectFileTreeProps {
  root: string;
  onOpenFile: (root: string, relPath: string) => void;
  onOpenToSide?: (root: string, relPath: string) => void;
  onCompareEnv: (root: string) => void;
  onFindInFolder?: (relFolder: string) => void;
  onEntryDeleted?: (relPath: string, isDir: boolean) => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
  activeRelPath?: string;
  hideHeaderExtras?: boolean;
  collapseSignal?: number;
  refreshSignal?: number;
  showIgnoredOverride?: boolean;
}

interface TreeMenuState {
  target: "file" | "dir" | "root";
  relPath: string;
  name: string;
  isExpanded?: boolean;
  top: number;
  left: number;
}

function baseNameOf(relPath: string): string {
  const clean = relPath.replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function parentDirOf(relPath: string): string {
  const clean = relPath.replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(0, idx) : "";
}

function joinOsPath(root: string, relPath: string): string {
  const useBackslash = root.includes("\\") || /^[a-zA-Z]:/.test(root);
  const sep = useBackslash ? "\\" : "/";
  const base = root.replace(/[\\/]+$/, "");
  if (!relPath) return base || root;
  const sub = relPath.replace(/[\\/]+/g, sep).replace(/^[\\/]+/, "");
  return base ? `${base}${sep}${sub}` : sub;
}

function isEnvFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === ".env" || lower.startsWith(".env.") || lower.endsWith(".env");
}

export function ProjectFileTree({
  root,
  onOpenFile,
  onOpenToSide,
  onCompareEnv,
  onFindInFolder,
  onEntryDeleted,
  onNotify,
  activeRelPath,
  hideHeaderExtras = false,
  collapseSignal = 0,
  refreshSignal = 0,
  showIgnoredOverride,
}: ProjectFileTreeProps) {
  const [query, setQuery] = useState("");
  const [localShowIgnored, setLocalShowIgnored] = useState(false);
  const showIgnored = showIgnoredOverride ?? localShowIgnored;
  const [childrenByDir, setChildrenByDir] = useState<Record<string, ProjectFileEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [indexRevision, invalidateIndex] = useReducer((n: number) => n + 1, 0);
  const [indexFiles, setIndexFiles] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [menu, setMenu] = useState<TreeMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const expandedRef = useRef<Record<string, boolean>>({});
  expandedRef.current = expanded;

  const notify = useCallback(
    (kind: "info" | "success" | "error", text: string) => {
      if (onNotify) onNotify(kind, text);
      else if (kind === "error") setError(text);
    },
    [onNotify],
  );

  const loadDir = useCallback(
    async (relDir: string, seqOverride?: number) => {
      if (!root) return;
      const seq = seqOverride ?? loadSeqRef.current;
      if (relDir === "") setLoading(true);
      setError("");
      try {
        const list = await api.listProjectDir(root, relDir, showIgnored);
        if (loadSeqRef.current !== seq) return;
        setChildrenByDir((prev) => ({ ...prev, [relDir]: list }));
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setError(String(err));
      } finally {
        if (loadSeqRef.current === seq && relDir === "") setLoading(false);
      }
    },
    [root, showIgnored],
  );

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    setChildrenByDir({});
    setExpanded({});
    setIndexFiles(null);
    setMenu(null);
    if (root) void loadDir("", seq);
  }, [loadDir, root]);

  useEffect(() => {
    if (collapseSignal > 0) setExpanded({});
  }, [collapseSignal]);

  const refreshAll = useCallback(() => {
    if (!root) return;
    const seq = ++loadSeqRef.current;
    const openDirs = Object.keys(expandedRef.current).filter((d) => expandedRef.current[d]);
    setIndexFiles(null);
    pendingProjectIndex.invalidate(root);
    invalidateIndex();
    setChildrenByDir({});
    void loadDir("", seq);
    for (const dir of openDirs) {
      void loadDir(dir, seq);
    }
  }, [loadDir, root]);

  useEffect(() => {
    if (refreshSignal > 0) refreshAll();
  }, [refreshAll, refreshSignal]);

  // Filter locally as the query changes. Only a new root or refresh needs another walk.
  const searching = Boolean(query.trim());
  useEffect(() => {
    if (!searching || !root || indexFiles !== null) return;
    let cancelled = false;
    void pendingProjectIndex
      .list(root)
      .then((list) => {
        if (!cancelled) setIndexFiles(list);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [indexFiles, searching, root, indexRevision]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
      }
    };
    const onClose = () => setMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [menu]);

  const toggleDir = (relPath: string) => {
    const nextOpen = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: nextOpen }));
    if (nextOpen && !(relPath in childrenByDir)) {
      void loadDir(relPath);
    }
  };

  const openMenuAt = (
    e: ReactMouseEvent,
    target: "file" | "dir" | "root",
    relPath: string,
    name: string,
    isExpanded?: boolean,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ target, relPath, name, isExpanded, top: e.clientY, left: e.clientX });
  };

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const clampedLeft = Math.max(8, Math.min(menu.left, window.innerWidth - rect.width - 8));
    const clampedTop = Math.max(8, Math.min(menu.top, window.innerHeight - rect.height - 8));
    if (clampedLeft !== menu.left || clampedTop !== menu.top) {
      setMenu((prev) => (prev ? { ...prev, left: clampedLeft, top: clampedTop } : prev));
    }
  }, [menu]);

  const runDelete = async (relPath: string, name: string, isDir: boolean) => {
    const usesRecycleBin = localOsLabel === "Windows";
    const label = usesRecycleBin
      ? isDir
        ? `Move folder "${name}" and its contents to the Recycle Bin?`
        : `Move "${name}" to the Recycle Bin?`
      : isDir
        ? `Permanently delete folder "${name}" and its contents? This cannot be undone.`
        : `Permanently delete "${name}"? This cannot be undone.`;
    const ok = await confirmDialog({
      title: isDir ? "Delete folder?" : "Delete file?",
      message: label,
      confirmLabel: usesRecycleBin ? "Move to Recycle Bin" : "Delete Permanently",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.deleteProjectEntry(root, relPath);
      if (isDir) {
        setExpanded((prev) => {
          const next: Record<string, boolean> = {};
          const prefix = `${relPath}/`;
          for (const [k, v] of Object.entries(prev)) {
            if (k !== relPath && !k.startsWith(prefix)) next[k] = v;
          }
          return next;
        });
      }
      setIndexFiles(null);
      pendingProjectIndex.invalidate(root);
      invalidateIndex();
      const parent = parentDirOf(relPath);
      await loadDir(parent);
      onEntryDeleted?.(relPath, isDir);
      notify("success", usesRecycleBin ? `Moved "${name}" to Recycle Bin` : `Deleted "${name}"`);
    } catch (err) {
      notify("error", String(err));
    }
  };

  const copyValue = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => notify("info", `${label} copied`))
      .catch(() => notify("error", `Could not copy ${label.toLowerCase()}`));
  };

  const runReveal = (relPath: string) => {
    if (!relPath) {
      void api.openFolderInExplorer(root).catch((err) => notify("error", String(err)));
      return;
    }
    void api
      .revealProjectEntryInOs(root, relPath)
      .catch((err) => notify("error", String(err)));
  };

  const runOpenTerminal = (relDir: string) => {
    const full = joinOsPath(root, relDir);
    void api.openExternalTerminal(full).catch((err) => notify("error", String(err)));
  };

  const filteredIndex = useMemo(() => {
    const q = query.trim();
    if (!q || !indexFiles) return [];
    return indexFiles
      .map((path) => ({ path, score: fuzzyScore(q, path) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.path);
  }, [indexFiles, query]);

  if (!root) {
    return (
      <div className="term-sidebar-empty">
        <p>Select a project directory in the Directories tab to browse its files read-only.</p>
      </div>
    );
  }

  const renderNodes = (relDir: string, depth: number) => {
    const items = childrenByDir[relDir] ?? [];
    return items.map((entry) => {
      const isOpen = Boolean(expanded[entry.relPath]);
      const isMenuTarget = menu?.target !== "root" && menu?.relPath === entry.relPath;
      return (
        <div key={entry.relPath}>
          <button
            type="button"
            className={`proj-tree-row ${entry.isDir ? "is-dir" : "is-file"} ${
              !entry.isDir && activeRelPath === entry.relPath ? "is-active" : ""
            } ${isMenuTarget ? "is-context-target" : ""}`}
            style={{ paddingLeft: 10 + depth * 14 }}
            title={entry.relPath}
            onClick={() => {
              if (entry.isDir) {
                toggleDir(entry.relPath);
              } else {
                onOpenFile(root, entry.relPath);
              }
            }}
            onContextMenu={(e) =>
              openMenuAt(e, entry.isDir ? "dir" : "file", entry.relPath, entry.name, isOpen)
            }
          >
            {entry.isDir ? (
              <>
                <span className="proj-tree-chevron">
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </span>
                {isOpen ? <FolderOpen size={13} /> : <Folder size={13} />}
              </>
            ) : (
              <>
                <span className="proj-tree-chevron-spacer" />
                <FileCode2 size={13} />
              </>
            )}
            <span className="proj-tree-name">{entry.name}</span>
          </button>
          {entry.isDir && isOpen && renderNodes(entry.relPath, depth + 1)}
        </div>
      );
    });
  };

  const menuFullPath = menu ? joinOsPath(root, menu.relPath) : "";
  const menuFolderRel =
    menu?.target === "dir" ? menu.relPath : menu?.target === "file" ? parentDirOf(menu.relPath) : "";

  return (
    <div
      className="proj-file-tree"
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) {
          openMenuAt(e, "root", "", baseNameOf(root));
        }
      }}
    >
      {!hideHeaderExtras && (
        <>
          <div className="proj-tree-toolbar">
            <div className="aui-input-wrap grow">
              <span className="aui-input-icon">
                <Search size={12} />
              </span>
              <input
                className="aui-input has-icon"
                placeholder="Filter files…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <button
              type="button"
              className={`aui-icon-btn ${showIgnored ? "is-active" : ""}`}
              title={showIgnored ? "Hide ignored folders" : "Show ignored folders"}
              aria-pressed={showIgnored}
              onClick={() => setLocalShowIgnored((v) => !v)}
            >
              {showIgnored ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Refresh files"
              onClick={refreshAll}
            >
              <RefreshCw size={13} />
            </button>
          </div>

          <div className="proj-tree-env-bar">
            <button
              type="button"
              className="aui-btn aui-btn-sm proj-tree-env-btn"
              onClick={() => onCompareEnv(root)}
              title="Compare .env vs .env.example (values masked by default)"
            >
              Compare .env keys
            </button>
          </div>
        </>
      )}

      {error && <div className="proj-tree-error">{error}</div>}

      <div
        className="proj-tree-scroll"
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            openMenuAt(e, "root", "", baseNameOf(root));
          }
        }}
      >
        {query.trim() ? (
          indexFiles === null ? (
            <div className="term-sidebar-no-match">Indexing files…</div>
          ) : filteredIndex.length === 0 ? (
            <div className="term-sidebar-no-match">No files match "{query}".</div>
          ) : (
            filteredIndex.map((relPath) => (
              <button
                type="button"
                key={relPath}
                className={`proj-tree-row is-file ${activeRelPath === relPath ? "is-active" : ""} ${
                  menu?.target === "file" && menu.relPath === relPath ? "is-context-target" : ""
                }`}
                title={relPath}
                onClick={() => onOpenFile(root, relPath)}
                onContextMenu={(e) => openMenuAt(e, "file", relPath, baseNameOf(relPath))}
              >
                <FileCode2 size={13} />
                <span className="proj-tree-name">{relPath}</span>
              </button>
            ))
          )
        ) : loading ? (
          <div className="term-sidebar-no-match">Loading directory…</div>
        ) : (
          renderNodes("", 0)
        )}
      </div>

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="term-menu-popover proj-tree-menu"
            role="menu"
            aria-label={menu.name || "Project actions"}
            style={{ top: menu.top, left: menu.left }}
          >
            {menu.target === "file" && (onOpenToSide || isEnvFileName(menu.name)) && (
              <>
                {onOpenToSide && (
                  <button
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      const target = menu.relPath;
                      setMenu(null);
                      onOpenToSide(root, target);
                    }}
                  >
                    <Columns2 size={14} aria-hidden="true" />
                    <span>Open to the Side</span>
                  </button>
                )}
                {isEnvFileName(menu.name) && (
                  <button
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      onCompareEnv(root);
                    }}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>Compare .env keys</span>
                  </button>
                )}
                <div className="term-menu-divider" role="separator" />
              </>
            )}

            {menu.target === "dir" && (
              <>
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = menu.relPath;
                    setMenu(null);
                    toggleDir(target);
                  }}
                >
                  {menu.isExpanded ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )}
                  <span>{menu.isExpanded ? "Collapse" : "Expand"}</span>
                </button>
                <div className="term-menu-divider" role="separator" />
              </>
            )}

            <button
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                const target = menu.relPath;
                setMenu(null);
                runReveal(target);
              }}
            >
              <FolderSearch size={14} aria-hidden="true" />
              <span>
                {menu.target === "root" ? "Reveal Root in Explorer" : "Reveal in File Explorer"}
              </span>
            </button>

            <button
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                runOpenTerminal(menuFolderRel);
              }}
            >
              <SquareTerminal size={14} aria-hidden="true" />
              <span>
                {menu.target === "file" ? "Open Containing Folder in Terminal" : "Open in Terminal"}
              </span>
            </button>

            {onFindInFolder && (
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onFindInFolder(menuFolderRel);
                }}
              >
                <FileSearch size={14} aria-hidden="true" />
                <span>{menuFolderRel ? "Find in Folder…" : "Find in Project…"}</span>
              </button>
            )}

            {menu.target === "dir" && (
              <>
                <div className="term-menu-divider" role="separator" />
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const targetFull = menuFullPath;
                    setMenu(null);
                    void api
                      .openCodeEditorWindow(targetFull)
                      .catch((err) => notify("error", String(err)));
                  }}
                >
                  <Code2 size={14} aria-hidden="true" />
                  <span>Open Folder in Luremo Editor</span>
                </button>
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const targetFull = menuFullPath;
                    setMenu(null);
                    void api
                      .openMainTerminalForRoot(targetFull)
                      .catch((err) => notify("error", String(err)));
                  }}
                >
                  <SquareTerminal size={14} aria-hidden="true" />
                  <span>Open Folder in Luremo Terminals</span>
                </button>
              </>
            )}

            <div className="term-menu-divider" role="separator" />

            <button
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                const value = menuFullPath;
                setMenu(null);
                copyValue(value, menu.target === "root" ? "Root path" : "Path");
              }}
            >
              <Copy size={14} aria-hidden="true" />
              <span>{menu.target === "root" ? "Copy Root Path" : "Copy Path"}</span>
            </button>

            {menu.target !== "root" && (
              <>
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const value = menu.relPath;
                    setMenu(null);
                    copyValue(value, "Relative path");
                  }}
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>Copy Relative Path</span>
                </button>
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const value = menu.name;
                    setMenu(null);
                    copyValue(value, menu.target === "dir" ? "Folder name" : "File name");
                  }}
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>{menu.target === "dir" ? "Copy Folder Name" : "Copy File Name"}</span>
                </button>
              </>
            )}

            <div className="term-menu-divider" role="separator" />

            <button
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                const target = menu.target === "dir" ? menu.relPath : "";
                setMenu(null);
                if (target) {
                  setExpanded((prev) => ({ ...prev, [target]: true }));
                  void loadDir(target);
                } else {
                  refreshAll();
                }
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{menu.target === "dir" ? "Refresh Folder" : "Refresh"}</span>
            </button>

            <button
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                setExpanded({});
              }}
            >
              <ChevronsDownUp size={14} aria-hidden="true" />
              <span>Collapse All Folders</span>
            </button>

            {menu.target !== "root" && (
              <>
                <div className="term-menu-divider" role="separator" />
                <button
                  type="button"
                  className="term-menu-item danger"
                  role="menuitem"
                  onClick={() => {
                    const { relPath, name, target } = menu;
                    setMenu(null);
                    void runDelete(relPath, name, target === "dir");
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
