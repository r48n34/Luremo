import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileCode2, FileText, Folder, Search, X } from "lucide-react";
import { isMdxPath } from "../../lib/noteFormat";
import {
  collectVaultFolders,
  collectVaultNotes,
  mergeSearchResults,
  splitHighlightParts,
  type NoteSearchScopeMode,
  type NoteSearchScopeSelection,
} from "../../lib/noteSearch";
import { api } from "../../lib/tauri";
import type { NoteSearchResult, OpenTab, VaultEntry } from "../../types";

interface NoteSearchPanelProps {
  entries: VaultEntry[];
  dirtyTabs: Pick<OpenTab, "path" | "content">[];
  activePath: string | null;
  initialQuery?: string;
  initialScope?: NoteSearchScopeSelection | null;
  focusSeq?: number;
  onOpenNote: (path: string) => void;
  onOpenMatch: (path: string, line: number, query: string, matchCase: boolean) => void;
  onClose: () => void;
}

function HighlightedText({
  text,
  query,
  matchCase,
}: {
  text: string;
  query: string;
  matchCase: boolean;
}) {
  const parts = useMemo(
    () => splitHighlightParts(text, query, matchCase),
    [text, query, matchCase],
  );
  return (
    <>
      {parts.map((part, idx) =>
        part.matched ? (
          <mark key={idx} className="note-search-mark">
            {part.text}
          </mark>
        ) : (
          <span key={idx}>{part.text}</span>
        ),
      )}
    </>
  );
}

export function NoteSearchPanel({
  entries,
  dirtyTabs,
  activePath,
  initialQuery = "",
  initialScope,
  focusSeq = 0,
  onOpenNote,
  onOpenMatch,
  onClose,
}: NoteSearchPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [matchCase, setMatchCase] = useState(false);
  const [scopeMode, setScopeMode] = useState<NoteSearchScopeMode>(initialScope?.mode ?? "all");
  const [selectedFolders, setSelectedFolders] = useState<string[]>(initialScope?.folders ?? []);
  const [selectedFiles, setSelectedFiles] = useState<string[]>(initialScope?.files ?? []);
  const [scopeFilter, setScopeFilter] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const [backendResults, setBackendResults] = useState<NoteSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedPaths, setCollapsedPaths] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusSeq]);

  useEffect(() => {
    if (!initialScope) return;
    setScopeMode(initialScope.mode);
    setSelectedFolders(initialScope.folders);
    setSelectedFiles(initialScope.files);
    setPickerOpen(false);
  }, [initialScope]);

  const allFolders = useMemo(() => collectVaultFolders(entries), [entries]);
  const allNotes = useMemo(() => collectVaultNotes(entries), [entries]);

  const needsScopePick =
    (scopeMode === "folders" && selectedFolders.length === 0) ||
    (scopeMode === "files" && selectedFiles.length === 0);

  const scopeFolders = useMemo(
    () => (scopeMode === "folders" ? selectedFolders : []),
    [scopeMode, selectedFolders],
  );
  const scopeFiles = useMemo(
    () => (scopeMode === "files" ? selectedFiles : []),
    [scopeMode, selectedFiles],
  );

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      const mySeq = ++seqRef.current;

      if (!trimmed || needsScopePick) {
        setBackendResults([]);
        setSearching(false);
        setError(null);
        return;
      }

      setSearching(true);
      setError(null);
      try {
        const backend = await api.searchNotes({
          query: trimmed,
          matchCase,
          scopeFolders,
          scopeFiles,
          maxResults: 200,
          maxMatchesPerNote: 40,
        });
        if (mySeq !== seqRef.current) return;
        setBackendResults(backend);
      } catch (err) {
        if (mySeq !== seqRef.current) return;
        setError(String(err));
        setBackendResults([]);
      } finally {
        if (mySeq === seqRef.current) {
          setSearching(false);
        }
      }
    },
    [matchCase, needsScopePick, scopeFiles, scopeFolders],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || needsScopePick) {
      ++seqRef.current;
      setBackendResults([]);
      setSearching(false);
      setError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void runSearch(trimmed);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [needsScopePick, query, runSearch]);

  const results = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed || needsScopePick) return [];
    return mergeSearchResults(
      backendResults,
      dirtyTabs,
      trimmed,
      matchCase,
      scopeFolders,
      scopeFiles,
      200,
      40,
    );
  }, [backendResults, dirtyTabs, matchCase, needsScopePick, query, scopeFiles, scopeFolders]);

  const totalMatches = useMemo(
    () => results.reduce((sum, r) => sum + Math.max(r.matchCount, r.titleMatched ? 1 : 0), 0),
    [results],
  );

  const toggleFolder = (folder: string) => {
    setSelectedFolders((prev) =>
      prev.includes(folder) ? prev.filter((f) => f !== folder) : [...prev, folder],
    );
  };

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) =>
      prev.includes(path) ? prev.filter((f) => f !== path) : [...prev, path],
    );
  };

  const filteredScopeFolders = useMemo(() => {
    const q = scopeFilter.trim().toLowerCase();
    return q ? allFolders.filter((f) => f.toLowerCase().includes(q)) : allFolders;
  }, [allFolders, scopeFilter]);

  const filteredScopeNotes = useMemo(() => {
    const q = scopeFilter.trim().toLowerCase();
    return q
      ? allNotes.filter((n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q))
      : allNotes;
  }, [allNotes, scopeFilter]);

  const activeScopeCount =
    scopeMode === "folders"
      ? selectedFolders.length
      : scopeMode === "files"
        ? selectedFiles.length
        : 0;

  return (
    <div className="note-search-panel">
      <div className="sidebar-search note-search-controls">
        <div className="note-search-input-row">
          <div className="aui-input-wrap" style={{ flex: 1, minWidth: 0 }}>
            <span className="aui-input-icon">
              <Search size={13} />
            </span>
            <input
              ref={inputRef}
              className="aui-input has-icon note-search-input"
              placeholder="Search inside notes..."
              aria-label="Search note contents and titles"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runSearch(query);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  if (query) setQuery("");
                  else onClose();
                }
              }}
            />
            {query && (
              <button
                type="button"
                className="note-search-clear-btn"
                title="Clear search"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className={`aui-btn aui-btn-sm note-search-case-btn ${matchCase ? "aui-btn-primary" : ""}`}
            title="Match case"
            aria-label="Match case"
            aria-pressed={matchCase}
            onClick={() => setMatchCase((v) => !v)}
          >
            Aa
          </button>
        </div>

        <div className="note-search-scope-bar">
          <div className="segmented tree-segmented" role="group" aria-label="Search scope">
            {(
              [
                ["all", "All"],
                ["folders", "Folders"],
                ["files", "Files"],
              ] as [NoteSearchScopeMode, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`segmented-btn ${scopeMode === id ? "is-active" : ""}`}
                onClick={() => {
                  setScopeMode(id);
                  if (id === "all") {
                    setPickerOpen(false);
                  } else {
                    setPickerOpen(true);
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {scopeMode !== "all" && (
            <button
              type="button"
              className="tree-filter-clear"
              onClick={() => setPickerOpen((o) => !o)}
            >
              {pickerOpen
                ? "Done"
                : activeScopeCount > 0
                  ? `${activeScopeCount} selected`
                  : `Pick ${scopeMode}`}
            </button>
          )}
        </div>

        {scopeMode !== "all" && activeScopeCount > 0 && (
          <div className="note-search-chips">
            {scopeMode === "folders"
              ? selectedFolders.map((folder) => (
                  <span key={folder} className="note-search-chip" title={folder}>
                    <Folder size={11} />
                    <span className="note-search-chip-label">{folder}</span>
                    <button
                      type="button"
                      aria-label={`Remove folder ${folder} from scope`}
                      onClick={() => toggleFolder(folder)}
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))
              : selectedFiles.map((file) => {
                  const label = file.split("/").pop() ?? file;
                  return (
                    <span key={file} className="note-search-chip" title={file}>
                      {isMdxPath(file) ? <FileCode2 size={11} /> : <FileText size={11} />}
                      <span className="note-search-chip-label">{label}</span>
                      <button
                        type="button"
                        aria-label={`Remove file ${file} from scope`}
                        onClick={() => toggleFile(file)}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  );
                })}
          </div>
        )}

        {scopeMode !== "all" && pickerOpen && (
          <div
            className="note-search-picker"
            role="region"
            aria-label={`Select ${scopeMode} to search`}
          >
            <input
              className="aui-input note-search-picker-filter"
              placeholder={scopeMode === "folders" ? "Filter folders..." : "Filter files..."}
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
            />
            <div className="note-search-picker-list">
              {scopeMode === "folders" ? (
                filteredScopeFolders.length === 0 ? (
                  <div className="note-search-picker-empty">No folders found.</div>
                ) : (
                  filteredScopeFolders.map((folder) => (
                    <label key={folder} className="note-search-picker-item">
                      <input
                        type="checkbox"
                        checked={selectedFolders.includes(folder)}
                        onChange={() => toggleFolder(folder)}
                      />
                      <Folder size={12} style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }} />
                      <span className="note-search-picker-label" title={folder}>
                        {folder}
                      </span>
                    </label>
                  ))
                )
              ) : filteredScopeNotes.length === 0 ? (
                <div className="note-search-picker-empty">No notes found.</div>
              ) : (
                filteredScopeNotes.map((note) => (
                  <label key={note.path} className="note-search-picker-item">
                    <input
                      type="checkbox"
                      checked={selectedFiles.includes(note.path)}
                      onChange={() => toggleFile(note.path)}
                    />
                    {isMdxPath(note.path) ? (
                      <FileCode2 size={12} style={{ flexShrink: 0, color: "var(--aui-accent)" }} />
                    ) : (
                      <FileText
                        size={12}
                        style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }}
                      />
                    )}
                    <span className="note-search-picker-label" title={note.path}>
                      {note.name}
                    </span>
                  </label>
                ))
              )}
            </div>
            <div className="note-search-picker-footer">
              <button
                type="button"
                className="tree-filter-clear"
                onClick={() => {
                  if (scopeMode === "folders") setSelectedFolders([]);
                  else setSelectedFiles([]);
                }}
              >
                Clear
              </button>
              <button
                type="button"
                className="tree-filter-clear"
                onClick={() => setPickerOpen(false)}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {query.trim() && !needsScopePick && (
          <div className="tree-filter-strip">
            <span>
              {searching
                ? "Searching..."
                : `${totalMatches} ${totalMatches === 1 ? "match" : "matches"} in ${results.length} ${results.length === 1 ? "note" : "notes"}`}
            </span>
            {!searching && results.length > 0 && (
              <button
                type="button"
                className="tree-filter-clear"
                onClick={() => {
                  const anyExpanded = results.some((r) => !collapsedPaths[r.path]);
                  const next: Record<string, boolean> = {};
                  for (const r of results) next[r.path] = anyExpanded;
                  setCollapsedPaths(next);
                }}
              >
                {results.some((r) => !collapsedPaths[r.path]) ? "Collapse" : "Expand"}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="sidebar-content note-search-results">
        {error && <div className="note-search-empty note-search-error">Search failed: {error}</div>}

        {!error && needsScopePick && (
          <div className="note-search-empty">
            Select one or more {scopeMode} above to search inside.
          </div>
        )}

        {!error && !needsScopePick && !query.trim() && (
          <div className="note-search-empty">
            Type a word or phrase to search note titles and content
            {scopeMode === "all" ? " across your vault." : ` in selected ${scopeMode}.`}
          </div>
        )}

        {!error && !needsScopePick && query.trim() && !searching && results.length === 0 && (
          <div className="note-search-empty">No matches for &ldquo;{query.trim()}&rdquo;.</div>
        )}

        {!error &&
          results.map((item) => {
            const isMdx = isMdxPath(item.path);
            const isExpanded = !collapsedPaths[item.path];
            const hasLineMatches = item.matches.length > 0;
            const badgeCount = item.matchCount > 0 ? item.matchCount : 1;
            return (
              <div key={item.path} className="note-search-group">
                <div
                  className={`note-search-file-row ${activePath === item.path ? "is-active" : ""}`}
                  onClick={() => {
                    if (hasLineMatches) {
                      setCollapsedPaths((prev) => ({ ...prev, [item.path]: !prev[item.path] }));
                    } else {
                      onOpenNote(item.path);
                    }
                  }}
                >
                  {hasLineMatches ? (
                    <span className="note-search-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  ) : (
                    <span className="note-search-chevron" aria-hidden="true" />
                  )}
                  {isMdx ? (
                    <FileCode2 size={13} style={{ flexShrink: 0, color: "var(--aui-accent)" }} />
                  ) : (
                    <FileText size={13} style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }} />
                  )}
                  <button
                    type="button"
                    className="note-search-file-link"
                    title={`Open ${item.path}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (item.matches[0]) {
                        onOpenMatch(item.path, item.matches[0].line, query.trim(), matchCase);
                      } else {
                        onOpenNote(item.path);
                      }
                    }}
                  >
                    <span className="note-search-file-name">
                      <HighlightedText text={item.name} query={query} matchCase={matchCase} />
                    </span>
                    {item.parentDir && (
                      <span className="note-search-file-dir">{item.parentDir}</span>
                    )}
                  </button>
                  {item.titleMatched && (
                    <span className="note-search-title-badge" title="Matched note title">
                      Title
                    </span>
                  )}
                  <span className="note-search-count">{badgeCount}</span>
                </div>

                {hasLineMatches && isExpanded && (
                  <div className="note-search-match-list">
                    {item.matches.map((m) => (
                      <button
                        key={`${item.path}:${m.line}`}
                        type="button"
                        className="note-search-match-row"
                        title={`Open ${item.name} at line ${m.line}`}
                        onClick={() => onOpenMatch(item.path, m.line, query.trim(), matchCase)}
                      >
                        <span className="note-search-line-num">L{m.line}</span>
                        <span className="note-search-snippet">
                          <HighlightedText text={m.text} query={query} matchCase={matchCase} />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}
