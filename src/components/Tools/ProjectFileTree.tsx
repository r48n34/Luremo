import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
} from "lucide-react";
import { fuzzyScore } from "../../lib/fuzzy";
import { api } from "../../lib/tauri";
import type { ProjectFileEntry } from "../../types";

interface ProjectFileTreeProps {
  root: string;
  onOpenFile: (root: string, relPath: string) => void;
  onCompareEnv: (root: string) => void;
  activeRelPath?: string;
  hideHeaderExtras?: boolean;
  collapseSignal?: number;
  refreshSignal?: number;
  showIgnoredOverride?: boolean;
}

export function ProjectFileTree({
  root,
  onOpenFile,
  onCompareEnv,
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
  const [indexFiles, setIndexFiles] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const loadSeqRef = useRef(0);
  const expandedRef = useRef<Record<string, boolean>>({});
  expandedRef.current = expanded;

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
    if (root) void loadDir("", seq);
  }, [loadDir, root]);

  useEffect(() => {
    if (collapseSignal > 0) setExpanded({});
  }, [collapseSignal]);

  useEffect(() => {
    if (refreshSignal > 0 && root) {
      const seq = ++loadSeqRef.current;
      const openDirs = Object.keys(expandedRef.current).filter((d) => expandedRef.current[d]);
      setIndexFiles(null);
      setChildrenByDir({});
      void loadDir("", seq);
      for (const dir of openDirs) {
        void loadDir(dir, seq);
      }
    }
  }, [loadDir, refreshSignal, root]);

  useEffect(() => {
    const q = query.trim();
    if (!q || !root || indexFiles !== null) return;
    let cancelled = false;
    void api
      .listProjectFilesIndex(root)
      .then((list) => {
        if (!cancelled) setIndexFiles(list);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [indexFiles, query, root]);

  const toggleDir = (relPath: string) => {
    const nextOpen = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: nextOpen }));
    if (nextOpen && !(relPath in childrenByDir)) {
      void loadDir(relPath);
    }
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
      return (
        <div key={entry.relPath}>
          <button
            type="button"
            className={`proj-tree-row ${entry.isDir ? "is-dir" : "is-file"} ${
              !entry.isDir && activeRelPath === entry.relPath ? "is-active" : ""
            }`}
            style={{ paddingLeft: 10 + depth * 14 }}
            title={entry.relPath}
            onClick={() => {
              if (entry.isDir) {
                toggleDir(entry.relPath);
              } else {
                onOpenFile(root, entry.relPath);
              }
            }}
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

  return (
    <div className="proj-file-tree">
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
              onClick={() => {
                setIndexFiles(null);
                setChildrenByDir({});
                void loadDir("");
              }}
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

      <div className="proj-tree-scroll">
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
                className={`proj-tree-row is-file ${activeRelPath === relPath ? "is-active" : ""}`}
                title={relPath}
                onClick={() => onOpenFile(root, relPath)}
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
    </div>
  );
}
