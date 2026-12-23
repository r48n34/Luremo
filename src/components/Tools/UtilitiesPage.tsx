import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Braces,
  ClipboardList,
  Copy,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wrench,
} from "lucide-react";
import {
  decodeBase64Utf8,
  decodeJwt,
  decodeUrlSafe,
  encodeBase64Utf8,
  encodeUrlSafe,
  formatJson,
  minifyJson,
  parseTimestamp,
  sha256Hex,
  testRegex,
} from "../../lib/devUtils";
import { api } from "../../lib/tauri";
import type { ClipboardEntry } from "../../types";

export type UtilityToolId = "json" | "jwt" | "base64" | "url" | "time" | "regex" | "hash";
export type UtilitiesTab = "transforms" | "clipboard";

interface UtilitiesPageProps {
  initialTab?: UtilitiesTab;
  initialTool?: UtilityToolId;
  embedded?: boolean;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const TOOL_LABELS: { id: UtilityToolId; label: string }[] = [
  { id: "json", label: "JSON" },
  { id: "jwt", label: "JWT" },
  { id: "base64", label: "Base64" },
  { id: "url", label: "URL" },
  { id: "time", label: "Timestamp" },
  { id: "regex", label: "Regex" },
  { id: "hash", label: "UUID / SHA-256" },
];

export function UtilitiesPage({
  initialTab = "transforms",
  initialTool = "json",
  embedded = false,
  onNotify,
}: UtilitiesPageProps) {
  const [tab, setTab] = useState<UtilitiesTab>(initialTab);
  const [tool, setTool] = useState<UtilityToolId>(initialTool);
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [regexPattern, setRegexPattern] = useState("");
  const [regexFlags, setRegexFlags] = useState("gi");

  const [clips, setClips] = useState<ClipboardEntry[]>([]);
  const [clipPaused, setClipPaused] = useState(false);
  const [clipQuery, setClipQuery] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setTool(initialTool);
  }, [initialTool]);

  const loadClips = useCallback(async () => {
    try {
      const [list, paused] = await Promise.all([
        api.getClipboardHistory(),
        api.getClipboardPaused(),
      ]);
      setClips(list);
      setClipPaused(paused);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [onNotify]);

  useEffect(() => {
    if (tab !== "clipboard") return;
    void loadClips();
    const id = window.setInterval(() => {
      if (!document.hidden && !clipPaused) {
        void loadClips();
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [clipPaused, loadClips, tab]);

  const filteredClips = useMemo(() => {
    const q = clipQuery.trim().toLowerCase();
    return clips.filter((c) => {
      if (pinnedOnly && !c.pinned) return false;
      if (!q) return true;
      return c.text.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q);
    });
  }, [clipQuery, clips, pinnedOnly]);

  const applyResult = (res: { ok: true; value: string } | { ok: false; error: string }) => {
    if (res.ok) {
      setError("");
      setOutput(res.value);
    } else {
      setError(res.error);
      setOutput("");
    }
  };

  const regexPreview = useMemo(() => {
    if (tool !== "regex") return null;
    return testRegex(regexPattern, regexFlags, input);
  }, [input, regexFlags, regexPattern, tool]);

  const copyOut = (text: string, label = "Result") => {
    if (!text) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => onNotify("info", `${label} copied`))
      .catch(() => onNotify("error", `Could not copy ${label.toLowerCase()}`));
  };

  const body = (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          {embedded ? <h2>Dev utilities</h2> : <h1>Dev utilities</h1>}
          <p>Local transforms and in-memory clipboard history. Nothing syncs to GitHub.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="Utilities sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "transforms"}
            className={`segmented-btn ${tab === "transforms" ? "is-active" : ""}`}
            onClick={() => setTab("transforms")}
          >
            <Wrench size={13} /> Transforms
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "clipboard"}
            className={`segmented-btn ${tab === "clipboard" ? "is-active" : ""}`}
            onClick={() => setTab("clipboard")}
          >
            <ClipboardList size={13} /> Clipboard
          </button>
        </div>
      </header>

      {tab === "transforms" ? (
        <div className="util-shell">
          <div className="util-toolbar">
            <div className="segmented util-tool-segmented" role="group" aria-label="Transform tools">
              {TOOL_LABELS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={tool === item.id}
                  className={`segmented-btn ${tool === item.id ? "is-active" : ""}`}
                  onClick={() => {
                    setTool(item.id);
                    setError("");
                    setOutput("");
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="util-actions">
              {tool === "json" && (
                <>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => applyResult(formatJson(input, 2))}
                  >
                    <Braces size={13} /> Format 2
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => applyResult(formatJson(input, 4))}
                  >
                    Format 4
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => applyResult(minifyJson(input))}
                  >
                    Minify
                  </button>
                </>
              )}
              {tool === "jwt" && (
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  onClick={() => {
                    const res = decodeJwt(input);
                    if (!res.ok) {
                      setError(res.error);
                      setOutput("");
                    } else {
                      setError("");
                      const meta = [
                        res.value.issuedAt ? `iat: ${res.value.issuedAt}` : null,
                        res.value.expiresAt
                          ? `exp: ${res.value.expiresAt}${res.value.isExpired ? " (EXPIRED)" : " (valid window)"}`
                          : null,
                        "Note: decode only — signature NOT verified.",
                      ]
                        .filter(Boolean)
                        .join("\n");
                      setOutput(
                        `${meta}\n\n// Header\n${JSON.stringify(res.value.header, null, 2)}\n\n// Payload\n${JSON.stringify(res.value.payload, null, 2)}`,
                      );
                    }
                  }}
                >
                  Decode JWT
                </button>
              )}
              {tool === "base64" && (
                <>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => applyResult(encodeBase64Utf8(input))}
                  >
                    Encode
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => applyResult(decodeBase64Utf8(input))}
                  >
                    Decode
                  </button>
                </>
              )}
              {tool === "url" && (
                <>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => applyResult(encodeUrlSafe(input))}
                  >
                    Encode
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => applyResult(decodeUrlSafe(input))}
                  >
                    Decode
                  </button>
                </>
              )}
              {tool === "time" && (
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  onClick={() => applyResult(parseTimestamp(input))}
                >
                  Convert / Now
                </button>
              )}
              {tool === "hash" && (
                <>
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => {
                      setError("");
                      setOutput(crypto.randomUUID());
                    }}
                  >
                    Generate UUID
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => {
                      void sha256Hex(input)
                        .then((hex) => {
                          setError("");
                          setOutput(hex);
                        })
                        .catch((err) => setError(String(err)));
                    }}
                  >
                    SHA-256
                  </button>
                </>
              )}
              {(input || output) && (
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() => {
                    setInput("");
                    setOutput("");
                    setError("");
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {tool === "regex" && (
            <div className="util-regex-bar">
              <label className="grow">
                Pattern
                <input
                  className="aui-input term-mono-input"
                  spellCheck={false}
                  placeholder="(error|warn)\s+\w+"
                  value={regexPattern}
                  onChange={(e) => setRegexPattern(e.target.value)}
                />
              </label>
              <label className="util-flags-field">
                Flags
                <input
                  className="aui-input term-mono-input"
                  spellCheck={false}
                  value={regexFlags}
                  onChange={(e) => setRegexFlags(e.target.value)}
                />
              </label>
            </div>
          )}

          {error && (
            <div className="util-error" role="alert">
              {error}
            </div>
          )}

          <div className="util-split">
            <div className="util-pane">
              <div className="util-pane-head">
                <label htmlFor="util-input-area">Input</label>
              </div>
              <textarea
                id="util-input-area"
                className="util-pane-textarea"
                rows={12}
                spellCheck={false}
                placeholder={
                  tool === "time"
                    ? "Leave blank for current time, or paste Unix seconds/ms or ISO date..."
                    : tool === "jwt"
                      ? "Paste a JWT (decode only, signature is not verified)..."
                      : "Paste input text..."
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </div>

            <div className="util-pane">
              <div className="util-pane-head">
                <label htmlFor="util-output-area">
                  {tool === "regex"
                    ? `Matches (${regexPreview?.ok ? regexPreview.matches.length : 0})`
                    : "Output"}
                </label>
                {tool !== "regex" && output && (
                  <button
                    type="button"
                    className="media-text-btn util-copy-btn"
                    onClick={() => copyOut(output)}
                  >
                    <Copy size={12} /> Copy
                  </button>
                )}
              </div>

              {tool === "regex" ? (
                <div className="util-regex-results">
                  {regexPreview && !regexPreview.ok ? (
                    <div className="util-error">{regexPreview.error}</div>
                  ) : regexPreview && regexPreview.matches.length > 0 ? (
                    regexPreview.matches.map((m, i) => (
                      <div className="util-regex-row" key={`${m.index}-${i}`}>
                        <span className="util-regex-idx">@{m.index}</span>
                        <code>{m.match}</code>
                        {m.groups.length > 0 && (
                          <small>groups: {JSON.stringify(m.groups)}</small>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="util-pane-empty">Matches appear here as you type.</div>
                  )}
                </div>
              ) : (
                <textarea
                  id="util-output-area"
                  className="util-pane-textarea is-output"
                  rows={12}
                  readOnly
                  spellCheck={false}
                  value={output}
                  placeholder="Output appears here..."
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="util-clip-shell">
          <div className="util-clip-toolbar">
            <div className="aui-input-wrap grow">
              <span className="aui-input-icon">
                <Search size={13} />
              </span>
              <input
                className="aui-input has-icon"
                placeholder="Search clipboard history..."
                value={clipQuery}
                onChange={(e) => setClipQuery(e.target.value)}
              />
            </div>
            <button
              type="button"
              className={`aui-btn aui-btn-sm ${pinnedOnly ? "aui-btn-primary" : ""}`}
              onClick={() => setPinnedOnly((v) => !v)}
            >
              <Pin size={12} /> Pinned
            </button>
            <button
              type="button"
              className={`aui-btn aui-btn-sm ${clipPaused ? "aui-btn-primary" : ""}`}
              onClick={() => {
                void api
                  .setClipboardPaused(!clipPaused)
                  .then((next) => setClipPaused(next))
                  .catch((err) => onNotify("error", String(err)));
              }}
            >
              {clipPaused ? <Play size={12} /> : <Pause size={12} />}
              {clipPaused ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              onClick={() => void loadClips()}
              title="Refresh"
              aria-label="Refresh clipboard history"
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => {
                void api
                  .clearClipboardHistory(true)
                  .then(() => loadClips())
                  .catch((err) => onNotify("error", String(err)));
              }}
            >
              <Trash2 size={12} /> Clear unpinned
            </button>
          </div>

          <p className="util-clip-note">
            Kept in memory only (max 100 items). Tokens like <code>ghp_</code>, <code>sk-</code>,{" "}
            <code>AKIA</code>, and private keys are skipped automatically.
          </p>

          <div className="util-clip-list">
            {filteredClips.length === 0 ? (
              <div className="util-pane-empty">
                {clipPaused
                  ? "Clipboard capture is paused."
                  : "No matching clipboard entries yet."}
              </div>
            ) : (
              filteredClips.map((entry) => (
                <div className={`util-clip-row ${entry.pinned ? "is-pinned" : ""}`} key={entry.id}>
                  <div className="grow">
                    <code className="util-clip-preview">
                      {entry.redacted && <ShieldAlert size={12} />} {entry.preview}
                    </code>
                    <small>
                      {entry.charCount} chars · {new Date(entry.createdAt).toLocaleTimeString()}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={`aui-icon-btn ${entry.pinned ? "is-pinned" : ""}`}
                    title={entry.pinned ? "Unpin" : "Pin"}
                    aria-label={entry.pinned ? "Unpin entry" : "Pin entry"}
                    onClick={() => {
                      void api
                        .pinClipboardEntry(entry.id, !entry.pinned)
                        .then(() => loadClips())
                        .catch((err) => onNotify("error", String(err)));
                    }}
                  >
                    <Pin size={13} />
                  </button>
                  {!entry.redacted && (
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="Copy back to clipboard"
                      aria-label="Copy entry to clipboard"
                      onClick={() => {
                        void api
                          .copyClipboardEntry(entry.id)
                          .then(() => onNotify("info", "Copied to clipboard"))
                          .catch((err) => onNotify("error", String(err)));
                      }}
                    >
                      <Copy size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="aui-icon-btn danger"
                    title="Delete entry"
                    aria-label="Delete entry"
                    onClick={() => {
                      void api
                        .deleteClipboardEntry(entry.id)
                        .then(() => loadClips())
                        .catch((err) => onNotify("error", String(err)));
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return body;
  }

  return (
    <div className="tools panel-scroll">
      <div className="tool-page">{body}</div>
    </div>
  );
}
