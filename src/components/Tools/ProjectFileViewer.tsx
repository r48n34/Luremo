import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileCode2,
  Lock,
  ShieldCheck,
  WrapText,
  X,
} from "lucide-react";
import { tokenizeCodeLine } from "../../lib/codeHighlight";
import { ProjectIdeMenu } from "./ProjectIdeMenu";
import type { IdeEntry } from "../../lib/ides";
import { api } from "../../lib/tauri";
import type { EnvComparison, ProjectFilePreview } from "../../types";

export interface ProjectFileViewRequest {
  root: string;
  relPath: string;
  line?: number;
  col?: number;
  mode?: "file" | "env";
}

interface ProjectFileViewerProps {
  inline?: boolean;
  onIdeSettings: () => void;
  request: ProjectFileViewRequest;
  ides: IdeEntry[];
  onClose: () => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function ProjectFileViewer({
  inline = false,
  onIdeSettings,
  request,
  ides,
  onClose,
  onNotify,
}: ProjectFileViewerProps) {
  const viewerRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"file" | "env">(request.mode ?? "file");
  const [preview, setPreview] = useState<ProjectFilePreview | null>(null);
  const [envDiff, setEnvDiff] = useState<EnvComparison | null>(null);
  const [envRel, setEnvRel] = useState(".env");
  const [exampleRel, setExampleRel] = useState(".env.example");
  const [debouncedEnvRel, setDebouncedEnvRel] = useState(".env");
  const [debouncedExampleRel, setDebouncedExampleRel] = useState(".env.example");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMode(request.mode ?? "file");
    lineRefs.current.clear();
  }, [request]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedEnvRel(envRel);
      setDebouncedExampleRel(exampleRel);
    }, 200);
    return () => window.clearTimeout(t);
  }, [envRel, exampleRel]);

  useEffect(() => {
    let cancelled = false;
    if (mode === "env") {
      setLoading(true);
      setError("");
      void api
        .compareEnvFiles(request.root, debouncedEnvRel, debouncedExampleRel)
        .then((res) => {
          if (!cancelled) setEnvDiff(res);
        })
        .catch((err) => {
          if (!cancelled) setError(String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    setError("");
    void api
      .readProjectFilePreview(request.root, request.relPath)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedEnvRel, debouncedExampleRel, mode, request.relPath, request.root]);

  const lines = useMemo(() => {
    if (!preview || preview.isBinary) return [];
    return preview.content.split(/\r?\n/);
  }, [preview]);

  const tokenizedLines = useMemo(() => {
    const lang = preview?.language ?? "plain";
    return lines.map((line) =>
      line.length > 16_000 ? [{ kind: "plain" as const, text: line }] : tokenizeCodeLine(line, lang),
    );
  }, [lines, preview?.language]);

  const matchLines = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(q)) hits.push(i + 1);
    }
    return hits;
  }, [findQuery, lines]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery]);

  useEffect(() => {
    const targetLine =
      matchLines.length > 0 ? matchLines[activeMatchIdx % matchLines.length] : request.line;
    if (!targetLine || mode !== "file") return;
    requestAnimationFrame(() => {
      const el = lineRefs.current.get(targetLine);
      el?.scrollIntoView({ block: "center" });
    });
  }, [activeMatchIdx, lines, matchLines, mode, request.line]);

  useEffect(() => {
    if (inline) viewerRef.current?.focus({ preventScroll: true });
  }, [inline, request]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (inline && !viewerRef.current?.contains(e.target as Node)) return;
      if (e.key === "Escape") {
        if (findOpen) {
          e.preventDefault();
          setFindOpen(false);
          if (inline) viewerRef.current?.focus({ preventScroll: true });
        } else {
          e.preventDefault();
          onClose();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && mode === "file") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.select());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [findOpen, inline, mode, onClose]);

  const fullPath = `${request.root.replace(/[/\\]+$/, "")}/${request.relPath}`.replace(
    /\//g,
    navigator.userAgent.includes("Windows") ? "\\" : "/",
  );
  const isEnvFile = request.relPath.endsWith(".env") || request.relPath.includes(".env.");

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => onNotify("info", `${label} copied`))
      .catch(() => onNotify("error", `Could not copy ${label.toLowerCase()}`));
  };

  const activeHighlightedLine =
    matchLines.length > 0 ? matchLines[activeMatchIdx % matchLines.length] : request.line;

  return (
    <div
      ref={viewerRef}
      className={inline ? "pfv-inline" : "pfv-backdrop"}
      role={inline ? "region" : "dialog"}
      tabIndex={inline ? -1 : undefined}
      aria-modal={inline ? undefined : true}
      aria-label="Project file preview"
    >
      <div className={inline ? "pfv-panel" : "pfv-modal"}>
        <header className="pfv-header">
          <div className="pfv-title">
            <FileCode2 size={15} />
            <strong title={fullPath}>{mode === "env" ? ".env Comparison" : request.relPath}</strong>
            {mode === "file" && preview && (
              <span className="term-badge">
                {preview.language} · {formatBytes(preview.size)}
                {preview.truncated ? " · truncated" : ""}
              </span>
            )}
            {mode === "file" && request.line && (
              <span className="term-badge">
                L{request.line}
                {request.col ? `:${request.col}` : ""}
              </span>
            )}
            <span className="term-badge">read-only</span>
          </div>

          <div className="pfv-actions">
            {(isEnvFile || mode === "env") && (
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() => setMode((m) => (m === "env" ? "file" : "env"))}
              >
                <ShieldCheck size={13} />
                {mode === "env" ? "File view" : "Compare .env"}
              </button>
            )}
            {mode === "file" && (
              <>
                <button
                  type="button"
                  className={`aui-icon-btn ${wrap ? "is-active" : ""}`}
                  title="Toggle word wrap"
                  aria-pressed={wrap}
                  onClick={() => setWrap((v) => !v)}
                >
                  <WrapText size={14} />
                </button>
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Copy path"
                  onClick={() => copyText(fullPath, "Path")}
                >
                  <Copy size={14} />
                </button>
                {preview && !preview.isBinary && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => copyText(preview.content, "File contents")}
                  >
                    Copy
                  </button>
                )}
              </>
            )}
            <ProjectIdeMenu
              ides={ides}
              onSettings={onIdeSettings}
              onOpen={(ide) =>
                void api
                  .openProjectFileInIde(
                    request.root,
                    mode === "env" ? envRel : request.relPath,
                    ide.command,
                    ide.args,
                  )
                  .catch((err) => onNotify("error", String(err)))
              }
            />
            <button
              type="button"
              className="aui-icon-btn"
              title="Open project folder"
              onClick={() =>
                void api
                  .openFolderInExplorer(request.root)
                  .catch((err) => onNotify("error", String(err)))
              }
            >
              <ExternalLink size={14} />
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Close (Esc)"
              aria-label="Close file preview"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {mode === "file" && findOpen && (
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

        <div className="pfv-body">
          {loading ? (
            <div className="pfv-state">Loading…</div>
          ) : error ? (
            <div className="pfv-state is-error">{error}</div>
          ) : mode === "env" ? (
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
              {envDiff && (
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
                              <span className={`pfv-env-status ${statusClass}`}>{status}</span>
                            </td>
                            <td>
                              {row.inEnv ? (
                                <span className="pfv-env-masked">
                                  <code>
                                    {row.isEmptyInEnv ? "(empty)" : row.maskedValue || "••••"}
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
              )}
            </div>
          ) : preview?.isBinary ? (
            <div className="pfv-state">
              Binary file ({formatBytes(preview.size)}) — preview disabled.
            </div>
          ) : (
            <div className={`pfv-code ${wrap ? "is-wrap" : ""}`}>
              {isEnvFile && (
                <div className="pfv-truncated-banner">
                  Raw environment file preview — avoid sharing screenshots or copying secrets into
                  web tools. Use Compare .env for masked key diffs.
                </div>
              )}
              {preview?.truncated && (
                <div className="pfv-truncated-banner">
                  Showing first 512 KiB of {formatBytes(preview.size)}. Open in your editor to view
                  the full file.
                </div>
              )}
              {tokenizedLines.map((tokens, idx) => {
                const lineNum = idx + 1;
                const isTarget = activeHighlightedLine === lineNum;
                return (
                  <div
                    key={lineNum}
                    ref={(el) => {
                      if (el) lineRefs.current.set(lineNum, el);
                      else lineRefs.current.delete(lineNum);
                    }}
                    className={`pfv-line ${isTarget ? "is-target" : ""}`}
                  >
                    <span className="pfv-gutter">{lineNum}</span>
                    <span className="pfv-line-text">
                      {tokens.length === 0
                        ? "\u00a0"
                        : tokens.map((t, ti) => (
                            <span
                              key={ti}
                              className={t.kind === "plain" ? undefined : `tok-${t.kind}`}
                            >
                              {t.text}
                            </span>
                          ))}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
