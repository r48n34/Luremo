import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderTree,
  GitCommitHorizontal,
  ListTree,
  Lock,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  WrapText,
  X,
} from "lucide-react";
import {
  handleTitleBarDoubleClick,
  handleTitleBarMouseDown,
  WindowControls,
} from "../Layout/WindowControls";
import { ProjectFileTree } from "../Tools/ProjectFileTree";
import { CodeEditorTerminal } from "./CodeEditorTerminal";
import { useLook } from "../../lib/appearance";
import { tokenizeCodeLine, type CodeToken } from "../../lib/codeHighlight";
import { extractCodeOutline, type OutlineSymbol } from "../../lib/codeOutline";
import { fuzzyScore } from "../../lib/fuzzy";
import { api } from "../../lib/tauri";
import { pathBaseName } from "../../lib/workbench";
import { resolveZoomAction, useAppZoom } from "../../lib/zoom";
import type {
  EnvComparison,
  ProjectFilePreview,
  ProjectGitBlameLine,
  ProjectGlobalSearchResult,
  ProjectTextMatch,
  ThemeMode,
  ToastMessage,
} from "../../types";

interface CodeEditorWindowProps {
  root: string;
}

interface EditorTab {
  id: string;
  relPath: string;
  name: string;
  kind: "file" | "env";
  targetLine?: number;
  targetCol?: number;
  jumpSeq: number;
}

type SidebarMode = "files" | "search" | "outline";
type SearchScope = "all" | "files" | "content";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function initialsForFolder(name: string): string {
  const parts = name.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "PR";
}

function fileNameOf(relPath: string): string {
  const idx = Math.max(relPath.lastIndexOf("/"), relPath.lastIndexOf("\\"));
  return idx >= 0 ? relPath.slice(idx + 1) : relPath;
}

function readStoredNumber(key: string, fallback: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredNumber(key: string, value: number) {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Ignore storage errors
  }
}

function renderHighlightedSnippet(text: string, col?: number, matchLen?: number) {
  if (!col || !matchLen || col < 1 || matchLen < 1) return text;
  const start = col - 1;
  const end = Math.min(text.length, start + matchLen);
  if (start >= text.length) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark className="ce-match-mark">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

interface CodeViewerProps {
  tabId: string;
  preview: ProjectFilePreview;
  tokenizedLines: CodeToken[][];
  wrap: boolean;
  isEnvFile: boolean;
  activeLine: number;
  highlightLine: number;
  highlightQuery: string;
  activeBlame: ProjectGitBlameLine | null;
  jumpSeq: number;
  onSelectLine: (tabId: string, line: number) => void;
}

const CodeViewer = memo(function CodeViewer({
  tabId,
  preview,
  tokenizedLines,
  wrap,
  isEnvFile,
  activeLine,
  highlightLine,
  highlightQuery,
  activeBlame,
  jumpSeq,
  onSelectLine,
}: CodeViewerProps) {
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    lineRefs.current.clear();
  }, [tabId]);

  useEffect(() => {
    if (highlightLine <= 0) return;
    const raf = requestAnimationFrame(() => {
      lineRefs.current.get(highlightLine)?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(raf);
  }, [highlightLine, jumpSeq, tabId]);

  const lowerQuery = highlightQuery.trim().toLowerCase();

  return (
    <div className={`pfv-code ce-code ${wrap ? "is-wrap" : ""}`}>
      {isEnvFile && (
        <div className="pfv-truncated-banner">
          Raw environment file preview — avoid sharing screenshots or copying secrets into web
          tools. Use Compare .env for masked key diffs.
        </div>
      )}
      {preview.truncated && (
        <div className="pfv-truncated-banner">
          Showing first 512 KiB of {formatBytes(preview.size)}.
        </div>
      )}
      {tokenizedLines.map((tokens, idx) => {
        const lineNum = idx + 1;
        const isActiveLine = activeLine === lineNum;
        const isTarget = highlightLine === lineNum;
        const showInlineMatch = Boolean(isTarget && lowerQuery);

        return (
          <div
            key={lineNum}
            ref={(el) => {
              if (el) lineRefs.current.set(lineNum, el);
              else lineRefs.current.delete(lineNum);
            }}
            className={`pfv-line ce-line ${isTarget ? "is-target" : ""} ${
              isActiveLine ? "is-active-line" : ""
            }`}
            onClick={() => onSelectLine(tabId, lineNum)}
          >
            <span className="pfv-gutter">{lineNum}</span>
            <span className="pfv-line-text">
              {tokens.length === 0
                ? "\u00a0"
                : showInlineMatch
                  ? renderTokenLineWithMatch(tokens, lowerQuery)
                  : tokens.map((t, ti) => (
                      <span key={ti} className={t.kind === "plain" ? undefined : `tok-${t.kind}`}>
                        {t.text}
                      </span>
                    ))}
              {isActiveLine && activeBlame && (
                <span
                  className="ce-blame-hint"
                  title={`${activeBlame.commitSha} · ${activeBlame.author}${
                    activeBlame.date ? ` (${activeBlame.date})` : ""
                  }\n${activeBlame.summary}`}
                >
                  <GitCommitHorizontal size={11} aria-hidden="true" />
                  {activeBlame.author}
                  {activeBlame.date ? `, ${activeBlame.date}` : ""}
                  {activeBlame.summary ? ` · ${activeBlame.summary}` : ""}
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
});

function renderTokenLineWithMatch(tokens: CodeToken[], lowerQuery: string) {
  if (!lowerQuery) return null;
  const full = tokens.map((t) => t.text).join("");
  const lower = full.toLowerCase();
  const ranges: [number, number][] = [];
  let from = 0;
  while (from < lower.length) {
    const idx = lower.indexOf(lowerQuery, from);
    if (idx === -1) break;
    ranges.push([idx, idx + lowerQuery.length]);
    from = idx + lowerQuery.length;
  }
  if (ranges.length === 0) {
    return tokens.map((t, ti) => (
      <span key={ti} className={t.kind === "plain" ? undefined : `tok-${t.kind}`}>
        {t.text}
      </span>
    ));
  }
  const nodes: React.ReactNode[] = [];
  let pos = 0;
  let rIdx = 0;
  for (let ti = 0; ti < tokens.length; ti += 1) {
    const tok = tokens[ti];
    const tokEnd = pos + tok.text.length;
    const cls = tok.kind === "plain" ? undefined : `tok-${tok.kind}`;
    let cursor = pos;
    while (rIdx < ranges.length && ranges[rIdx][0] < tokEnd) {
      const [mStart, mEnd] = ranges[rIdx];
      if (mEnd <= cursor) {
        rIdx += 1;
        continue;
      }
      if (mStart > cursor) {
        nodes.push(
          <span key={`${ti}-${cursor}`} className={cls}>
            {full.slice(cursor, mStart)}
          </span>,
        );
      }
      const hiStart = Math.max(cursor, mStart);
      const hiEnd = Math.min(tokEnd, mEnd);
      nodes.push(
        <mark key={`${ti}-m-${hiStart}`} className="ce-match-mark">
          {full.slice(hiStart, hiEnd)}
        </mark>,
      );
      cursor = hiEnd;
      if (mEnd <= tokEnd) rIdx += 1;
      else break;
    }
    if (cursor < tokEnd) {
      nodes.push(
        <span key={`${ti}-e-${cursor}`} className={cls}>
          {full.slice(cursor, tokEnd)}
        </span>,
      );
    }
    pos = tokEnd;
  }
  return nodes;
}

export function CodeEditorWindow({ root }: CodeEditorWindowProps) {
  const folderName = pathBaseName(root) || root;
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("files");
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredNumber("rbox.editor.sidebarWidth", 272),
  );
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;

  const [showIgnored, setShowIgnored] = useState(false);
  const [collapseSignal, setCollapseSignal] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [envRefreshSeq, setEnvRefreshSeq] = useState(0);

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const tabsRef = useRef<EditorTab[]>([]);
  tabsRef.current = tabs;
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [previewCache, setPreviewCache] = useState<Record<string, ProjectFilePreview>>({});
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState("");
  const [activeLineByTab, setActiveLineByTab] = useState<Record<string, number>>({});
  const [wrap, setWrap] = useState(false);

  // Env compare state
  const [envRel, setEnvRel] = useState(".env");
  const [exampleRel, setExampleRel] = useState(".env.example");
  const [envDiff, setEnvDiff] = useState<EnvComparison | null>(null);
  const [envLoading, setEnvLoading] = useState(false);

  // In-file Find
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [jumpHighlightQuery, setJumpHighlightQuery] = useState("");

  // Global search (files + inside content)
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [searchCase, setSearchCase] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchIncludeIgnored, setSearchIncludeIgnored] = useState(false);
  const [searchFiltersOpen, setSearchFiltersOpen] = useState(false);
  const [searchInclude, setSearchInclude] = useState("");
  const [searchExclude, setSearchExclude] = useState("");
  const [searchResult, setSearchResult] = useState<ProjectGlobalSearchResult | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [collapsedSearchFiles, setCollapsedSearchFiles] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Quick Open (Ctrl+P)
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickIndex, setQuickIndex] = useState<string[] | null>(null);
  const [quickCursor, setQuickCursor] = useState(0);
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  // Inline git blame cache
  const [blameCache, setBlameCache] = useState<Record<string, ProjectGitBlameLine | null>>({});

  // Bottom integrated terminal drawer
  // A hidden drawer keeps shells alive. Closing the last tab unmounts it.
  const [termOpen, setTermOpen] = useState<boolean | null>(true);
  const [termHeight, setTermHeight] = useState(() =>
    readStoredNumber("rbox.editor.termHeight", 220),
  );
  const termHeightRef = useRef(termHeight);
  termHeightRef.current = termHeight;
  const [termMaximized, setTermMaximized] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Set<number>>(new Set());
  const resizeModeRef = useRef<"x" | "y" | null>(null);
  const resizeRafRef = useRef<number | null>(null);

  useLook(theme);
  const { applyAction: applyZoomAction } = useAppZoom();

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
    toastTimersRef.current.add(timer);
  }, []);

  useEffect(() => {
    document.title = `${folderName} — Luremo Editor`;
    let active = true;
    void api
      .getSettings()
      .then((s) => {
        if (active) setTheme(s.theme);
      })
      .catch(() => undefined);

    const timers = toastTimersRef.current;
    return () => {
      active = false;
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, [folderName]);

  // Sync live theme updates without blocking native window close.
  // PTY cleanup is handled in Rust on WindowEvent::Destroyed so close can never hang.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<ThemeMode>("rbox-theme-updated", (e) => setTheme(e.payload)).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // rAF-throttled drag resizers (persist to localStorage only on mouseup)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const mode = resizeModeRef.current;
      if (!mode) return;
      const clientX = e.clientX;
      const clientY = e.clientY;
      if (resizeRafRef.current !== null) return;
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = null;
        if (mode === "x") {
          setSidebarWidth(Math.max(190, Math.min(520, clientX)));
        } else {
          setTermHeight(
            Math.max(120, Math.min(window.innerHeight - 200, window.innerHeight - clientY)),
          );
        }
      });
    };
    const onUp = () => {
      const mode = resizeModeRef.current;
      if (!mode) return;
      resizeModeRef.current = null;
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      document.body.classList.remove("is-ce-resizing-x", "is-ce-resizing-y");
      if (mode === "x") writeStoredNumber("rbox.editor.sidebarWidth", sidebarWidthRef.current);
      else writeStoredNumber("rbox.editor.termHeight", termHeightRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (resizeRafRef.current !== null) window.cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [activeTabId, tabs],
  );

  const activePreview = useMemo(() => {
    if (!activeTab || activeTab.kind !== "file") return null;
    return previewCache[activeTab.relPath] ?? null;
  }, [activeTab, previewCache]);

  const openFileTab = useCallback(
    (relPath: string, line?: number, col?: number, highlightTerm?: string) => {
      const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!clean) return;
      const existing = tabsRef.current.find((t) => t.kind === "file" && t.relPath === clean);
      if (existing) {
        setActiveTabId(existing.id);
        if (line && line > 0) {
          setActiveLineByTab((m) => ({ ...m, [existing.id]: line }));
          setTabs((prev) =>
            prev.map((t) =>
              t.id === existing.id
                ? { ...t, targetLine: line, targetCol: col, jumpSeq: t.jumpSeq + 1 }
                : t,
            ),
          );
          setJumpHighlightQuery(highlightTerm ?? "");
        } else if (highlightTerm !== undefined) {
          setJumpHighlightQuery(highlightTerm);
        }
        return;
      }

      const id = `file:${clean}`;
      const next: EditorTab = {
        id,
        relPath: clean,
        name: fileNameOf(clean),
        kind: "file",
        targetLine: line,
        targetCol: col,
        jumpSeq: 1,
      };
      setTabs((prev) => [...prev, next]);
      setActiveTabId(id);
      if (line && line > 0) {
        setActiveLineByTab((m) => ({ ...m, [id]: line }));
      }
      setJumpHighlightQuery(highlightTerm ?? "");
    },
    [],
  );

  const openEnvCompareTab = useCallback(() => {
    const id = "env:compare";
    if (!tabsRef.current.some((t) => t.id === id)) {
      setTabs((prev) => [
        ...prev,
        { id, relPath: ".env", name: ".env diff", kind: "env", jumpSeq: 1 },
      ]);
    }
    setActiveTabId(id);
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      const cur = tabsRef.current;
      const idx = cur.findIndex((t) => t.id === id);
      if (idx === -1) return;
      const next = cur.filter((t) => t.id !== id);
      setTabs(next);
      if (activeTabId === id) {
        const fallback = next[Math.min(idx, next.length - 1)];
        setActiveTabId(fallback?.id ?? "");
      }
    },
    [activeTabId],
  );

  // Load active file preview
  useEffect(() => {
    if (!activeTab || activeTab.kind !== "file") return;
    if (previewCache[activeTab.relPath]) {
      setFileError("");
      setLoadingFile(false);
      return;
    }
    let cancelled = false;
    setLoadingFile(true);
    setFileError("");
    void api
      .readProjectFilePreview(root, activeTab.relPath)
      .then((res) => {
        if (!cancelled) {
          setPreviewCache((prev) => ({ ...prev, [activeTab.relPath]: res }));
        }
      })
      .catch((err) => {
        if (!cancelled) setFileError(String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingFile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, previewCache, root]);

  // Load env comparison when active tab is env compare
  useEffect(() => {
    if (!activeTab || activeTab.kind !== "env") return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      setEnvLoading(true);
      setFileError("");
      void api
        .compareEnvFiles(root, envRel, exampleRel)
        .then((res) => {
          if (!cancelled) setEnvDiff(res);
        })
        .catch((err) => {
          if (!cancelled) setFileError(String(err));
        })
        .finally(() => {
          if (!cancelled) setEnvLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [activeTab, envRefreshSeq, envRel, exampleRel, root]);

  // Debounced global search (code files + inside content)
  useEffect(() => {
    if (!sidebarOpen || sidebarMode !== "search") return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResult(null);
      setSearchError("");
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    setSearchError("");
    const timer = window.setTimeout(() => {
      void api
        .searchProjectGlobal({
          root,
          query: q,
          matchCase: searchCase,
          wholeWord: searchWholeWord,
          includeIgnored: searchIncludeIgnored,
          includePattern: searchInclude,
          excludePattern: searchExclude,
          maxResults: 300,
          maxFileResults: 100,
        })
        .then((res) => {
          if (!cancelled) {
            setSearchResult(res);
            setCollapsedSearchFiles({});
          }
        })
        .catch((err) => {
          if (!cancelled) setSearchError(String(err));
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    root,
    searchCase,
    searchExclude,
    searchInclude,
    searchIncludeIgnored,
    searchQuery,
    searchWholeWord,
    sidebarMode,
    sidebarOpen,
  ]);

  const groupedContentMatches = useMemo(() => {
    const groups: { relPath: string; matches: ProjectTextMatch[] }[] = [];
    if (!searchResult) return groups;
    const byFile = new Map<string, ProjectTextMatch[]>();
    for (const hit of searchResult.contentMatches) {
      const list = byFile.get(hit.relPath);
      if (list) list.push(hit);
      else byFile.set(hit.relPath, [hit]);
    }
    for (const [relPath, matches] of byFile) {
      groups.push({ relPath, matches });
    }
    return groups;
  }, [searchResult]);

  // Quick open file index
  useEffect(() => {
    if (!quickOpen || quickIndex !== null) return;
    let cancelled = false;
    void api
      .listProjectFilesIndex(root)
      .then((list) => {
        if (!cancelled) setQuickIndex(list);
      })
      .catch(() => {
        if (!cancelled) setQuickIndex([]);
      });
    return () => {
      cancelled = true;
    };
  }, [quickIndex, quickOpen, root]);

  useEffect(() => {
    if (quickOpen) {
      setQuickCursor(0);
      requestAnimationFrame(() => quickInputRef.current?.select());
    }
  }, [quickOpen]);

  const quickMatches = useMemo(() => {
    if (!quickIndex) return [];
    const q = quickQuery.trim();
    if (!q) return quickIndex.slice(0, 60);
    return quickIndex
      .map((path) => ({ path, score: fuzzyScore(q, path) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.path);
  }, [quickIndex, quickQuery]);

  const lines = useMemo(() => {
    if (!activePreview || activePreview.isBinary) return [];
    return activePreview.content.split(/\r?\n/);
  }, [activePreview]);

  const tokenizedLines = useMemo(() => {
    const lang = activePreview?.language ?? "plain";
    return lines.map((line) => tokenizeCodeLine(line, lang));
  }, [activePreview?.language, lines]);

  // Lazy: only parse outline when Outline sidebar is actually visible
  const outlineSymbols: OutlineSymbol[] = useMemo(() => {
    if (!sidebarOpen || sidebarMode !== "outline" || !activePreview || activePreview.isBinary) {
      return [];
    }
    return extractCodeOutline(activePreview.content, activePreview.language);
  }, [activePreview, sidebarMode, sidebarOpen]);

  const matchLines = useMemo(() => {
    if (!findOpen) return [];
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(q)) hits.push(i + 1);
    }
    return hits;
  }, [findOpen, findQuery, lines]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery]);

  const activeLine = activeTab ? (activeLineByTab[activeTab.id] ?? activeTab.targetLine ?? 0) : 0;

  // Fetch inline git blame for active line (debounced + cached)
  const blameKey =
    activeTab?.kind === "file" && activeLine > 0 ? `${activeTab.relPath}:${activeLine}` : "";
  useEffect(() => {
    if (!blameKey || !activeTab || activeTab.kind !== "file" || activeLine <= 0) return;
    if (blameKey in blameCache) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .getProjectGitBlameLine(root, activeTab.relPath, activeLine)
        .then((res) => {
          if (!cancelled) setBlameCache((prev) => ({ ...prev, [blameKey]: res }));
        })
        .catch(() => {
          if (!cancelled) setBlameCache((prev) => ({ ...prev, [blameKey]: null }));
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeLine, activeTab, blameCache, blameKey, root]);

  const activeBlame = blameKey ? (blameCache[blameKey] ?? null) : null;

  const openGlobalSearch = useCallback(() => {
    setSidebarOpen(true);
    setSidebarMode("search");
    requestAnimationFrame(() => searchInputRef.current?.select());
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (quickOpen) {
          e.preventDefault();
          setQuickOpen(false);
        } else if (findOpen) {
          e.preventDefault();
          setFindOpen(false);
        }
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.isComposing) return;
      const zoomAction = resolveZoomAction(e);
      if (zoomAction) {
        e.preventDefault();
        applyZoomAction(zoomAction);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "p" && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        openGlobalSearch();
      } else if (key === "f" && !e.shiftKey && activeTab?.kind === "file") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.select());
      } else if (key === "w" && activeTabId) {
        e.preventDefault();
        closeTab(activeTabId);
      } else if (key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key === "`") {
        e.preventDefault();
        setTermOpen((v) => !v);
      } else if (e.key === "Tab" && tabs.length > 1) {
        e.preventDefault();
        const cur = tabs.findIndex((t) => t.id === activeTabId);
        const nextIdx = e.shiftKey
          ? (cur - 1 + tabs.length) % tabs.length
          : (cur + 1) % tabs.length;
        setActiveTabId(tabs[nextIdx].id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTab?.kind,
    activeTabId,
    applyZoomAction,
    closeTab,
    findOpen,
    openGlobalSearch,
    quickOpen,
    tabs,
  ]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => notify("info", `${label} copied`))
      .catch(() => notify("error", `Could not copy ${label.toLowerCase()}`));
  };

  const handleRefresh = () => {
    setRefreshSignal((s) => s + 1);
    setEnvRefreshSeq((s) => s + 1);
    setQuickIndex(null);
    setBlameCache({});
    setPreviewCache({});
  };

  const handleSelectLine = useCallback((tabId: string, lineNum: number) => {
    setActiveLineByTab((prev) => ({ ...prev, [tabId]: lineNum }));
  }, []);

  const handleOpenFileLink = useCallback(
    (relPath: string, line: number, col?: number) => {
      openFileTab(relPath, line, col);
    },
    [openFileTab],
  );

  const activeFullPath = activeTab
    ? `${root.replace(/[/\\]+$/, "")}/${activeTab.relPath}`.replace(
        /\//g,
        navigator.userAgent.includes("Windows") ? "\\" : "/",
      )
    : root;

  const isEnvFile = Boolean(
    activeTab?.kind === "file" &&
    (activeTab.relPath.endsWith(".env") || activeTab.relPath.includes(".env.")),
  );

  const highlightLine =
    findOpen && matchLines.length > 0 ? matchLines[activeMatchIdx % matchLines.length] : activeLine;

  const effectiveHighlightQuery = findOpen ? findQuery : jumpHighlightQuery;
  const visibleFileMatches = searchScope === "content" ? [] : (searchResult?.fileMatches ?? []);
  const visibleContentGroups = searchScope === "files" ? [] : groupedContentMatches;

  return (
    <div className="ce-shell">
      <header
        className="ce-topbar"
        onMouseDown={handleTitleBarMouseDown}
        onDoubleClick={handleTitleBarDoubleClick}
      >
        <div className="ce-topbar-left">
          <button
            type="button"
            className={`aui-icon-btn ${sidebarOpen ? "is-active" : ""}`}
            title="Toggle sidebar (Ctrl+B)"
            aria-label="Toggle sidebar"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <PanelLeft size={15} />
          </button>
        </div>

        <div className="ce-tabs" role="tablist" aria-label="Open files">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`ce-tab ${isActive ? "is-active" : ""}`}
                title={tab.relPath}
                onClick={() => setActiveTabId(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.id);
                  }
                }}
              >
                {tab.kind === "env" ? (
                  <ShieldCheck size={12} className="ce-tab-icon" />
                ) : (
                  <FileCode2 size={12} className="ce-tab-icon" />
                )}
                <span className="ce-tab-name">{tab.name}</span>
                <button
                  type="button"
                  className="ce-tab-close"
                  aria-label={`Close ${tab.name}`}
                  title="Close (Ctrl+W)"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="aui-icon-btn ce-tab-add"
            title="Quick Open file (Ctrl+P)"
            aria-label="Quick Open file"
            onClick={() => setQuickOpen(true)}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="ce-topbar-right">
          <button
            type="button"
            className={`aui-icon-btn ${sidebarOpen && sidebarMode === "search" ? "is-active" : ""}`}
            title="Global Search — files & content (Ctrl+Shift+F)"
            aria-label="Global Search"
            onClick={openGlobalSearch}
          >
            <Search size={14} />
          </button>
          <button
            type="button"
            className={`aui-icon-btn ${termOpen ? "is-active" : ""}`}
            title="Toggle terminal (Ctrl+`)"
            aria-label="Toggle terminal"
            onClick={() => setTermOpen((v) => !v)}
          >
            <SquareTerminal size={14} />
          </button>
          <WindowControls />
        </div>
      </header>

      <div className="ce-workspace">
        {sidebarOpen && (
          <>
            <aside className="ce-sidebar" style={{ width: sidebarWidth }}>
              <div className="ce-sidebar-header">
                <div className="ce-workspace-title" title={root}>
                  <span className="ce-workspace-badge">{initialsForFolder(folderName)}</span>
                  <span className="ce-workspace-name">{folderName}</span>
                </div>
                <div className="ce-sidebar-actions">
                  <button
                    type="button"
                    className={`aui-icon-btn ${showIgnored ? "is-active" : ""}`}
                    title={showIgnored ? "Hide ignored folders" : "Show ignored folders"}
                    aria-pressed={showIgnored}
                    onClick={() => setShowIgnored((v) => !v)}
                  >
                    {showIgnored ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Refresh files & open tabs"
                    aria-label="Refresh files"
                    onClick={handleRefresh}
                  >
                    <RefreshCw size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Collapse all folders"
                    aria-label="Collapse all folders"
                    onClick={() => setCollapseSignal((s) => s + 1)}
                  >
                    <ChevronsDownUp size={13} />
                  </button>
                </div>
              </div>

              <div className="ce-sidebar-mode-bar" role="tablist" aria-label="Sidebar panels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "files"}
                  className={`ce-mode-btn ${sidebarMode === "files" ? "is-active" : ""}`}
                  title="Files"
                  onClick={() => setSidebarMode("files")}
                >
                  <FolderTree size={13} />
                  <span>Files</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "search"}
                  className={`ce-mode-btn ${sidebarMode === "search" ? "is-active" : ""}`}
                  title="Global Search (Ctrl+Shift+F)"
                  onClick={openGlobalSearch}
                >
                  <Search size={13} />
                  <span>Search</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "outline"}
                  className={`ce-mode-btn ${sidebarMode === "outline" ? "is-active" : ""}`}
                  title="Outline"
                  onClick={() => setSidebarMode("outline")}
                >
                  <ListTree size={13} />
                  <span>Outline</span>
                </button>
              </div>

              <div className="ce-sidebar-body">
                {sidebarMode === "files" && (
                  <ProjectFileTree
                    root={root}
                    activeRelPath={activeTab?.kind === "file" ? activeTab.relPath : undefined}
                    hideHeaderExtras
                    collapseSignal={collapseSignal}
                    refreshSignal={refreshSignal}
                    showIgnoredOverride={showIgnored}
                    onOpenFile={(_r, relPath) => openFileTab(relPath)}
                    onCompareEnv={openEnvCompareTab}
                  />
                )}

                {sidebarMode === "search" && (
                  <div className="ce-search-panel">
                    <div className="ce-search-input-row">
                      <input
                        ref={searchInputRef}
                        className="aui-input"
                        placeholder="Search files & code…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchCase ? "is-active" : ""}`}
                        title="Match case"
                        aria-pressed={searchCase}
                        onClick={() => setSearchCase((v) => !v)}
                      >
                        Aa
                      </button>
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchWholeWord ? "is-active" : ""}`}
                        title="Match whole word"
                        aria-pressed={searchWholeWord}
                        onClick={() => setSearchWholeWord((v) => !v)}
                      >
                        ab
                      </button>
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchFiltersOpen ? "is-active" : ""}`}
                        title="Include / exclude filters"
                        aria-pressed={searchFiltersOpen}
                        onClick={() => setSearchFiltersOpen((v) => !v)}
                      >
                        <SlidersHorizontal size={12} />
                      </button>
                    </div>

                    <div className="ce-search-scope-row">
                      <div className="ce-scope-pills" role="group" aria-label="Search scope">
                        {(["all", "files", "content"] as SearchScope[]).map((scope) => (
                          <button
                            key={scope}
                            type="button"
                            className={`ce-scope-pill ${searchScope === scope ? "is-active" : ""}`}
                            onClick={() => setSearchScope(scope)}
                          >
                            {scope === "all" ? "All" : scope === "files" ? "Files" : "Content"}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={`ce-toggle-inline ${searchIncludeIgnored ? "is-active" : ""}`}
                        title="Include ignored folders (node_modules, target, dist…)"
                        aria-pressed={searchIncludeIgnored}
                        onClick={() => setSearchIncludeIgnored((v) => !v)}
                      >
                        {searchIncludeIgnored ? <Eye size={11} /> : <EyeOff size={11} />}
                        <span>Ignored</span>
                      </button>
                    </div>

                    {searchFiltersOpen && (
                      <div className="ce-search-filters">
                        <input
                          className="aui-input"
                          placeholder="Include (e.g. *.ts, src/)"
                          value={searchInclude}
                          onChange={(e) => setSearchInclude(e.target.value)}
                        />
                        <input
                          className="aui-input"
                          placeholder="Exclude (e.g. *.test.ts, dist/)"
                          value={searchExclude}
                          onChange={(e) => setSearchExclude(e.target.value)}
                        />
                      </div>
                    )}

                    {searchResult && searchQuery.trim() && !searchLoading && (
                      <div className="ce-search-summary">
                        <span>
                          {visibleFileMatches.length} files ·{" "}
                          {visibleContentGroups.reduce((sum, g) => sum + g.matches.length, 0)}{" "}
                          matches
                          {searchResult.truncated ? " (capped)" : ""}
                        </span>
                        {visibleContentGroups.length > 0 && (
                          <button
                            type="button"
                            className="ce-link-btn"
                            onClick={() => {
                              const allCollapsed = visibleContentGroups.every(
                                (g) => collapsedSearchFiles[g.relPath],
                              );
                              if (allCollapsed) {
                                setCollapsedSearchFiles({});
                              } else {
                                const next: Record<string, boolean> = {};
                                for (const g of visibleContentGroups) next[g.relPath] = true;
                                setCollapsedSearchFiles(next);
                              }
                            }}
                          >
                            {visibleContentGroups.every((g) => collapsedSearchFiles[g.relPath])
                              ? "Expand"
                              : "Collapse"}
                          </button>
                        )}
                      </div>
                    )}

                    {searchError && <div className="proj-tree-error">{searchError}</div>}

                    <div className="ce-search-results">
                      {searchLoading ? (
                        <div className="ce-panel-empty">Searching project…</div>
                      ) : !searchQuery.trim() ? (
                        <div className="ce-panel-empty">
                          Type to search code file names and contents across the entire directory.
                        </div>
                      ) : visibleFileMatches.length === 0 && visibleContentGroups.length === 0 ? (
                        <div className="ce-panel-empty">
                          No matches found
                          {searchResult
                            ? ` (${searchResult.totalFilesScanned} files scanned).`
                            : "."}
                        </div>
                      ) : (
                        <>
                          {visibleFileMatches.length > 0 && (
                            <div className="ce-search-section">
                              <div className="ce-search-section-title">
                                Files ({visibleFileMatches.length})
                              </div>
                              {visibleFileMatches.map((relPath) => (
                                <button
                                  key={`file-${relPath}`}
                                  type="button"
                                  className="ce-search-file-hit"
                                  title={relPath}
                                  onClick={() => openFileTab(relPath)}
                                >
                                  <FileCode2 size={12} />
                                  <span className="ce-search-file-name">{fileNameOf(relPath)}</span>
                                  <span className="ce-search-file-dir">{relPath}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {visibleContentGroups.length > 0 && (
                            <div className="ce-search-section">
                              <div className="ce-search-section-title">
                                Content ({visibleContentGroups.length} files)
                              </div>
                              {visibleContentGroups.map((group) => {
                                const isCollapsed = Boolean(collapsedSearchFiles[group.relPath]);
                                return (
                                  <div key={group.relPath} className="ce-search-group">
                                    <button
                                      type="button"
                                      className="ce-search-group-header"
                                      title={group.relPath}
                                      onClick={() =>
                                        setCollapsedSearchFiles((prev) => ({
                                          ...prev,
                                          [group.relPath]: !prev[group.relPath],
                                        }))
                                      }
                                    >
                                      {isCollapsed ? (
                                        <ChevronRight size={12} />
                                      ) : (
                                        <ChevronDown size={12} />
                                      )}
                                      <span className="ce-search-group-name">
                                        {fileNameOf(group.relPath)}
                                      </span>
                                      <span className="ce-search-group-count">
                                        {group.matches.length}
                                      </span>
                                    </button>
                                    {!isCollapsed &&
                                      group.matches.map((hit, idx) => (
                                        <button
                                          key={`${hit.relPath}:${hit.line}:${idx}`}
                                          type="button"
                                          className="ce-search-hit"
                                          title={`${hit.relPath}:${hit.line}`}
                                          onClick={() =>
                                            openFileTab(
                                              hit.relPath,
                                              hit.line,
                                              hit.col,
                                              searchQuery.trim(),
                                            )
                                          }
                                        >
                                          <span className="ce-search-hit-lineno">{hit.line}</span>
                                          <code className="ce-search-hit-text">
                                            {renderHighlightedSnippet(
                                              hit.text,
                                              hit.col,
                                              hit.matchLen,
                                            )}
                                          </code>
                                        </button>
                                      ))}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {sidebarMode === "outline" && (
                  <div className="ce-outline-panel">
                    {activeTab?.kind !== "file" ? (
                      <div className="ce-panel-empty">Open a file to inspect its outline.</div>
                    ) : outlineSymbols.length === 0 ? (
                      <div className="ce-panel-empty">No symbols detected in this file.</div>
                    ) : (
                      outlineSymbols.map((sym, idx) => (
                        <button
                          key={`${sym.name}:${sym.line}:${idx}`}
                          type="button"
                          className="ce-outline-row"
                          onClick={() => openFileTab(activeTab.relPath, sym.line)}
                          title={`${sym.kind} ${sym.name} (line ${sym.line})`}
                        >
                          <span className={`ce-outline-kind kind-${sym.kind}`}>
                            {sym.kind.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="ce-outline-name">{sym.name}</span>
                          <span className="ce-outline-line">{sym.line}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="ce-sidebar-footer">
                <button
                  type="button"
                  className="ce-footer-btn"
                  onClick={() => setSidebarMode("outline")}
                  title="Show outline"
                >
                  <ListTree size={12} />
                  <span>Outline</span>
                </button>
                <button
                  type="button"
                  className="ce-footer-btn"
                  onClick={openEnvCompareTab}
                  title="Compare .env vs .env.example (values masked)"
                >
                  <ShieldCheck size={12} />
                  <span>.env diff</span>
                </button>
              </div>
            </aside>
            <div
              className="ce-resizer-x"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={(e) => {
                if (e.button === 0) {
                  resizeModeRef.current = "x";
                  document.body.classList.add("is-ce-resizing-x");
                }
              }}
            />
          </>
        )}

        <main className="ce-main">
          {(!termOpen || !termMaximized) && (
            <section className="ce-editor-area">
              {activeTab && (
                <div className="ce-breadcrumb">
                  <div className="ce-breadcrumb-path" title={activeFullPath}>
                    {activeTab.kind === "env" ? (
                      <span>.env vs .env.example</span>
                    ) : (
                      activeTab.relPath.split("/").map((seg, i, arr) => (
                        <span key={i} className="ce-crumb">
                          {i > 0 && <ChevronRight size={11} className="ce-crumb-sep" />}
                          <span className={i === arr.length - 1 ? "is-leaf" : ""}>{seg}</span>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="ce-breadcrumb-meta">
                    {activeTab.kind === "file" && activePreview && (
                      <span className="term-badge">
                        {activePreview.language} · {formatBytes(activePreview.size)}
                        {activePreview.truncated ? " · truncated" : ""}
                      </span>
                    )}
                    {activeTab.kind === "file" && activeLine > 0 && (
                      <span className="term-badge">L{activeLine}</span>
                    )}
                    <span className="term-badge">read-only</span>
                    {isEnvFile && (
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={openEnvCompareTab}
                      >
                        <ShieldCheck size={12} />
                        Compare .env
                      </button>
                    )}
                    {activeTab.kind === "file" && (
                      <>
                        <button
                          type="button"
                          className={`aui-icon-btn ${findOpen ? "is-active" : ""}`}
                          title="Find in file (Ctrl+F)"
                          aria-label="Find in file"
                          onClick={() => {
                            setFindOpen(true);
                            requestAnimationFrame(() => findInputRef.current?.select());
                          }}
                        >
                          <Search size={13} />
                        </button>
                        <button
                          type="button"
                          className={`aui-icon-btn ${wrap ? "is-active" : ""}`}
                          title="Toggle word wrap"
                          aria-pressed={wrap}
                          onClick={() => setWrap((v) => !v)}
                        >
                          <WrapText size={13} />
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title="Copy file path"
                          onClick={() => copyText(activeFullPath, "Path")}
                        >
                          <Copy size={13} />
                        </button>
                        {activePreview && !activePreview.isBinary && (
                          <button
                            type="button"
                            className="aui-btn aui-btn-sm"
                            onClick={() => copyText(activePreview.content, "File contents")}
                          >
                            Copy
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="Open project folder in Explorer"
                      onClick={() =>
                        void api
                          .openFolderInExplorer(root)
                          .catch((err) => notify("error", String(err)))
                      }
                    >
                      <ExternalLink size={13} />
                    </button>
                  </div>
                </div>
              )}

              {activeTab?.kind === "file" && findOpen && (
                <div className="pfv-find-bar">
                  <input
                    ref={findInputRef}
                    className="aui-input"
                    placeholder="Find in file…"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && matchLines.length > 0) {
                        e.preventDefault();
                        setActiveMatchIdx((i) =>
                          e.shiftKey
                            ? (i - 1 + matchLines.length) % matchLines.length
                            : (i + 1) % matchLines.length,
                        );
                      }
                    }}
                  />
                  <span className="pfv-find-count">
                    {findQuery.trim()
                      ? matchLines.length === 0
                        ? "0 matches"
                        : `${(activeMatchIdx % matchLines.length) + 1} / ${matchLines.length} lines`
                      : ""}
                  </span>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    disabled={matchLines.length === 0}
                    onClick={() =>
                      setActiveMatchIdx((i) => (i - 1 + matchLines.length) % matchLines.length)
                    }
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    disabled={matchLines.length === 0}
                    onClick={() => setActiveMatchIdx((i) => (i + 1) % matchLines.length)}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button type="button" className="aui-icon-btn" onClick={() => setFindOpen(false)}>
                    <X size={13} />
                  </button>
                </div>
              )}

              <div className="ce-code-scroll">
                {!activeTab ? (
                  <div className="ce-empty-state">
                    <span className="ce-empty-badge">{initialsForFolder(folderName)}</span>
                    <h2>{folderName}</h2>
                    <p>Lightweight read-only code reader for this project directory.</p>
                    <div className="ce-shortcuts">
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => setQuickOpen(true)}
                      >
                        <Search size={13} /> Quick Open <kbd>Ctrl+P</kbd>
                      </button>
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={openGlobalSearch}
                      >
                        <Search size={13} /> Global Search <kbd>Ctrl+Shift+F</kbd>
                      </button>
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => setTermOpen(true)}
                      >
                        <SquareTerminal size={13} /> Terminal <kbd>Ctrl+`</kbd>
                      </button>
                    </div>
                  </div>
                ) : activeTab.kind === "env" ? (
                  <div className="pfv-env-wrap">
                    <div className="pfv-env-controls">
                      <label>
                        Local file
                        <input
                          className="aui-input"
                          value={envRel}
                          onChange={(e) => setEnvRel(e.target.value)}
                        />
                      </label>
                      <label>
                        Example file
                        <input
                          className="aui-input"
                          value={exampleRel}
                          onChange={(e) => setExampleRel(e.target.value)}
                        />
                      </label>
                    </div>
                    <p className="pfv-env-note">
                      Values are masked by default and never leave your machine or sync to GitHub.
                    </p>
                    {envLoading ? (
                      <div className="pfv-state">Comparing environment keys…</div>
                    ) : fileError ? (
                      <div className="pfv-state is-error">{fileError}</div>
                    ) : (
                      envDiff && (
                        <table className="pfv-env-table">
                          <thead>
                            <tr>
                              <th>Key</th>
                              <th>Status</th>
                              <th>Local value</th>
                              <th>Example hint</th>
                            </tr>
                          </thead>
                          <tbody>
                            {envDiff.keys.length === 0 ? (
                              <tr>
                                <td colSpan={4}>No keys found in either file.</td>
                              </tr>
                            ) : (
                              envDiff.keys.map((row) => {
                                const status = !row.inEnv
                                  ? "Missing in .env"
                                  : !row.inExample
                                    ? "Extra"
                                    : row.isEmptyInEnv
                                      ? "Empty"
                                      : "Present";
                                const statusClass = !row.inEnv
                                  ? "is-miss"
                                  : row.isEmptyInEnv
                                    ? "is-warn"
                                    : !row.inExample
                                      ? "is-extra"
                                      : "is-ok";
                                return (
                                  <tr key={row.key}>
                                    <td>
                                      <code>{row.key}</code>
                                    </td>
                                    <td>
                                      <span className={`pfv-env-status ${statusClass}`}>
                                        {status}
                                      </span>
                                    </td>
                                    <td>
                                      {row.inEnv ? (
                                        <span className="pfv-env-masked">
                                          <code>
                                            {row.isEmptyInEnv
                                              ? "(empty)"
                                              : row.maskedValue || "••••"}
                                          </code>
                                          {!row.isEmptyInEnv && (
                                            <span
                                              className="pfv-env-lock"
                                              title="Raw secret values are never sent to the UI"
                                            >
                                              <Lock size={11} aria-hidden="true" />
                                            </span>
                                          )}
                                        </span>
                                      ) : (
                                        "—"
                                      )}
                                    </td>
                                    <td>
                                      <code>{row.exampleHint ?? "—"}</code>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      )
                    )}
                  </div>
                ) : loadingFile ? (
                  <div className="pfv-state">Loading file…</div>
                ) : fileError ? (
                  <div className="pfv-state is-error">{fileError}</div>
                ) : activePreview?.isBinary ? (
                  <div className="pfv-state">
                    Binary file ({formatBytes(activePreview.size)}) — preview disabled.
                  </div>
                ) : activePreview ? (
                  <CodeViewer
                    tabId={activeTab.id}
                    preview={activePreview}
                    tokenizedLines={tokenizedLines}
                    wrap={wrap}
                    isEnvFile={isEnvFile}
                    activeLine={activeLine}
                    highlightLine={highlightLine}
                    highlightQuery={effectiveHighlightQuery}
                    activeBlame={activeBlame}
                    jumpSeq={activeTab.jumpSeq}
                    onSelectLine={handleSelectLine}
                  />
                ) : null}
              </div>
            </section>
          )}

          {termOpen !== null && (
            <>
              {termOpen && !termMaximized && (
                <div
                  className="ce-resizer-y"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize terminal panel"
                  onMouseDown={(e) => {
                    if (e.button === 0) {
                      resizeModeRef.current = "y";
                      document.body.classList.add("is-ce-resizing-y");
                    }
                  }}
                />
              )}
              <div
                className="ce-term-wrap"
                style={
                  !termOpen
                    ? { display: "none" }
                    : termMaximized
                      ? { flex: 1, minHeight: 0 }
                      : { height: termHeight }
                }
              >
                <CodeEditorTerminal
                  root={root}
                  theme={theme}
                  visible={termOpen}
                  maximized={termMaximized}
                  onToggleMaximize={() => setTermMaximized((v) => !v)}
                  onClosePanel={() => {
                    setTermMaximized(false);
                    setTermOpen(false);
                  }}
                  onCloseLastTab={() => {
                    setTermMaximized(false);
                    setTermOpen(null);
                  }}
                  onOpenFileLink={handleOpenFileLink}
                />
              </div>
            </>
          )}
        </main>
      </div>

      {quickOpen && (
        <div
          className="ce-quick-open-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Quick open file"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setQuickOpen(false);
          }}
        >
          <div className="ce-quick-open">
            <div className="ce-quick-open-input-wrap">
              <Search size={14} />
              <input
                ref={quickInputRef}
                className="ce-quick-open-input"
                placeholder="Open file by name…"
                value={quickQuery}
                onChange={(e) => {
                  setQuickQuery(e.target.value);
                  setQuickCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setQuickCursor((c) => Math.min(Math.max(0, quickMatches.length - 1), c + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setQuickCursor((c) => Math.max(0, c - 1));
                  } else if (e.key === "Enter" && quickMatches[quickCursor]) {
                    e.preventDefault();
                    openFileTab(quickMatches[quickCursor]);
                    setQuickOpen(false);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setQuickOpen(false);
                  }
                }}
              />
            </div>
            <div className="ce-quick-open-list">
              {quickIndex === null ? (
                <div className="ce-panel-empty">Indexing project files…</div>
              ) : quickMatches.length === 0 ? (
                <div className="ce-panel-empty">No matching files.</div>
              ) : (
                quickMatches.map((relPath, idx) => (
                  <button
                    key={relPath}
                    type="button"
                    className={`ce-quick-open-row ${idx === quickCursor ? "is-selected" : ""}`}
                    onMouseEnter={() => setQuickCursor(idx)}
                    onClick={() => {
                      openFileTab(relPath);
                      setQuickOpen(false);
                    }}
                  >
                    <FileCode2 size={13} />
                    <span className="ce-quick-open-name">{fileNameOf(relPath)}</span>
                    <span className="ce-quick-open-path">{relPath}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
