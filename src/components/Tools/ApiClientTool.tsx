import { useModalFocusTrap } from "../../lib/useModalFocusTrap";
import {
  Braces,
  Clock3,
  Copy,
  Download,
  FolderPlus,
  KeyRound,
  Lock,
  Plus,
  Save,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  HTTP_METHODS,
  applyQueryParamsToUrl,
  createBlankRequest,
  exportAsCurl,
  exportAsFetch,
  extractUrlQueryParams,
  makeKv,
  parseCurlCommand,
  prettyFormatBody,
} from "../../lib/apiClient";
import { formatBytes } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import { promptDialog } from "../../lib/dialogs";
import type {
  ApiCollection,
  ApiEnvironment,
  ApiKeyValue,
  ApiSavedRequest,
  ApiSendResponse,
  ApiWorkspace,
} from "../../types";

interface ApiClientToolProps {
  initialUrl?: { url: string; seq: number } | null;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

type ReqTab = "params" | "headers" | "auth" | "body" | "settings";
type RespTab = "body" | "headers" | "code";
type SideTab = "collections" | "history";

function ElapsedMsBadge() {
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - start));
    }, 50);
    return () => window.clearInterval(id);
  }, []);
  return <>{elapsedMs}ms</>;
}

export function ApiClientTool({ initialUrl = null, onBusyChange, onNotify }: ApiClientToolProps) {
  const [workspace, setWorkspace] = useState<ApiWorkspace>({
    collections: [],
    environments: [],
    activeEnvId: null,
    history: [],
  });
  const [loaded, setLoaded] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>("collections");
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [request, setRequest] = useState<ApiSavedRequest>(() => createBlankRequest());
  const [reqTab, setReqTab] = useState<ReqTab>("params");
  const [respTab, setRespTab] = useState<RespTab>("body");
  const [response, setResponse] = useState<ApiSendResponse | null>(null);
  const [prettyMode, setPrettyMode] = useState(true);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sendingRef = useRef<string | null>(null);
  const workspaceRef = useRef<ApiWorkspace>(workspace);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  // Modals
  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const curlRef = useModalFocusTrap(curlModalOpen, () => setCurlModalOpen(false));
  const [curlInput, setCurlInput] = useState("");
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const envRef = useModalFocusTrap(envModalOpen, () => setEnvModalOpen(false));
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [storedSecretIds, setStoredSecretIds] = useState<Set<string>>(new Set());

  const isBusy = Boolean(sendingId);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  const appliedUrlSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!initialUrl || appliedUrlSeqRef.current === initialUrl.seq) return;
    appliedUrlSeqRef.current = initialUrl.seq;
    const nextReq = createBlankRequest();
    nextReq.method = "GET";
    nextReq.url = initialUrl.url;
    nextReq.name = initialUrl.url;
    nextReq.params = extractUrlQueryParams(initialUrl.url);
    setRequest(nextReq);
    setResponse(null);
    setReqTab("params");
    setRespTab("body");
  }, [initialUrl]);

  useEffect(() => {
    let active = true;
    void api
      .apiClientLoadWorkspace()
      .then((ws) => {
        if (!active) return;
        setWorkspace(ws);
        if (ws.collections[0]) {
          setActiveCollectionId(ws.collections[0].id);
          if (ws.collections[0].requests[0]) {
            setRequest(ws.collections[0].requests[0]);
          }
        }
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateWorkspace = useCallback(
    (updater: (prev: ApiWorkspace) => ApiWorkspace) => {
      const next = updater(workspaceRef.current);
      workspaceRef.current = next;
      setWorkspace(next);
      saveChainRef.current = saveChainRef.current
        .catch(() => undefined)
        .then(() =>
          api.apiClientSaveWorkspace(next).catch((err) => {
            onNotify("error", String(err));
          }),
        );
    },
    [onNotify],
  );

  const persistWorkspace = useCallback(
    async (next: ApiWorkspace) => {
      updateWorkspace(() => next);
      await saveChainRef.current;
    },
    [updateWorkspace],
  );

  const debouncedSaveTimerRef = useRef<number | null>(null);
  const pendingDebouncedRef = useRef<ApiWorkspace | null>(null);
  const flushDebouncedWorkspace = useCallback(() => {
    if (debouncedSaveTimerRef.current !== null) {
      window.clearTimeout(debouncedSaveTimerRef.current);
      debouncedSaveTimerRef.current = null;
    }
    const pending = pendingDebouncedRef.current;
    if (!pending) return;
    pendingDebouncedRef.current = null;
    saveChainRef.current = saveChainRef.current
      .catch(() => undefined)
      .then(() =>
        api.apiClientSaveWorkspace(pending).catch((err) => {
          onNotify("error", String(err));
        }),
      );
  }, [onNotify]);

  const schedulePersistWorkspace = useCallback(
    (next: ApiWorkspace) => {
      workspaceRef.current = next;
      setWorkspace(next);
      pendingDebouncedRef.current = next;
      if (debouncedSaveTimerRef.current !== null) {
        window.clearTimeout(debouncedSaveTimerRef.current);
      }
      debouncedSaveTimerRef.current = window.setTimeout(() => {
        debouncedSaveTimerRef.current = null;
        flushDebouncedWorkspace();
      }, 300);
    },
    [flushDebouncedWorkspace],
  );

  useEffect(() => flushDebouncedWorkspace, [flushDebouncedWorkspace]);

  const savedSnapshot = useMemo(() => {
    for (const c of workspace.collections) {
      const found = c.requests.find((r) => r.id === request.id);
      if (found) return JSON.stringify(found);
    }
    return null;
  }, [request.id, workspace.collections]);

  const isDirty = useMemo(
    () => savedSnapshot === null || savedSnapshot !== JSON.stringify(request),
    [request, savedSnapshot],
  );

  const activeEnv = useMemo(
    () => workspace.environments.find((e) => e.id === workspace.activeEnvId) ?? null,
    [workspace.activeEnvId, workspace.environments],
  );

  useEffect(() => {
    if (!envModalOpen) {
      flushDebouncedWorkspace();
      return;
    }
    if (!activeEnv) return;
    const secretIds = activeEnv.variables.filter((v) => v.secret).map((v) => v.id);
    if (secretIds.length === 0) {
      setStoredSecretIds(new Set());
      return;
    }
    void api
      .apiClientListEnvSecretIds(activeEnv.id, secretIds)
      .then((ids) => setStoredSecretIds(new Set(ids)))
      .catch(() => undefined);
  }, [activeEnv, envModalOpen, flushDebouncedWorkspace]);

  const handleSend = async () => {
    if (sendingRef.current) return;
    const reqId = crypto.randomUUID();
    sendingRef.current = reqId;
    setSendingId(reqId);
    // Strip query string from url when sending params table so query keys are never duplicated
    const cleanRequest: ApiSavedRequest =
      request.params.length > 0 ? { ...request, url: request.url.split("?")[0] } : request;
    try {
      const resp = await api.apiClientSend({
        requestId: reqId,
        request: cleanRequest,
        envId: activeEnv?.id ?? null,
        envVariables: activeEnv?.variables ?? [],
      });
      setResponse(resp);
      setRespTab("body");
      const entry = {
        id: crypto.randomUUID().slice(0, 10),
        timestamp: Date.now(),
        status: resp.status,
        durationMs: resp.durationMs,
        request: { ...request },
      };
      updateWorkspace((prev) => ({
        ...prev,
        history: [entry, ...prev.history].slice(0, 50),
      }));
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      sendingRef.current = null;
      setSendingId(null);
    }
  };

  const handleSaveToCollection = useCallback(() => {
    updateWorkspace((prev) => {
      if (prev.collections.length === 0) {
        const col: ApiCollection = {
          id: crypto.randomUUID().slice(0, 10),
          name: "My Collection",
          requests: [request],
        };
        setActiveCollectionId(col.id);
        return { ...prev, collections: [col] };
      }
      const targetId = activeCollectionId ?? prev.collections[0].id;
      return {
        ...prev,
        collections: prev.collections.map((c) => {
          if (c.id !== targetId) return c;
          const exists = c.requests.some((r) => r.id === request.id);
          return {
            ...c,
            requests: exists
              ? c.requests.map((r) => (r.id === request.id ? request : r))
              : [...c.requests, request],
          };
        }),
      };
    });
    onNotify("success", `Saved "${request.name}"`);
  }, [activeCollectionId, onNotify, request, updateWorkspace]);

  const handleRenameCollection = async (colId: string, currentName: string) => {
    const raw = await promptDialog({
      title: "Rename collection",
      label: "Collection name",
      defaultValue: currentName,
      confirmLabel: "Rename",
    });
    const nextName = raw?.trim();
    if (!nextName || nextName === currentName) return;
    updateWorkspace((prev) => ({
      ...prev,
      collections: prev.collections.map((c) => (c.id === colId ? { ...c, name: nextName } : c)),
    }));
  };

  const handleRenameEnv = async (envId: string, currentName: string) => {
    const raw = await promptDialog({
      title: "Rename environment",
      label: "Environment name",
      defaultValue: currentName,
      confirmLabel: "Rename",
    });
    const nextName = raw?.trim();
    if (!nextName || nextName === currentName) return;
    updateWorkspace((prev) => ({
      ...prev,
      environments: prev.environments.map((e) => (e.id === envId ? { ...e, name: nextName } : e)),
    }));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveToCollection();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSaveToCollection]);

  const handleNewCollection = () => {
    const col: ApiCollection = {
      id: crypto.randomUUID().slice(0, 10),
      name: `Collection ${workspace.collections.length + 1}`,
      requests: [],
    };
    setActiveCollectionId(col.id);
    void persistWorkspace({ ...workspace, collections: [...workspace.collections, col] });
  };

  const handleNewEnv = () => {
    const env: ApiEnvironment = {
      id: crypto.randomUUID().slice(0, 10),
      name: `Env ${workspace.environments.length + 1}`,
      variables: [makeKv("BASE_URL", "http://localhost:3000", true, false)],
    };
    void persistWorkspace({
      ...workspace,
      environments: [...workspace.environments, env],
      activeEnvId: env.id,
    });
  };

  const updateKvList = (
    list: ApiKeyValue[],
    id: string,
    patch: Partial<ApiKeyValue>,
  ): ApiKeyValue[] => list.map((row) => (row.id === id ? { ...row, ...patch } : row));

  const statusTone = response
    ? response.status < 300
      ? "is-2xx"
      : response.status < 400
        ? "is-3xx"
        : response.status < 500
          ? "is-4xx"
          : "is-5xx"
    : "";

  const displayBody = useMemo(
    () =>
      response
        ? prettyMode && !response.isBinary
          ? prettyFormatBody(response.bodyText, response.contentType)
          : response.bodyText
        : "",
    [prettyMode, response],
  );

  return (
    <div ref={rootRef} className="media-workspace api-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Local API Client</h2>
          <p>
            Powered by Rust reqwest (no CORS). Collections stay local; secrets live in OS Credential
            Manager.
          </p>
        </div>
        <div className="pdf-panel-toolbar">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => setCurlModalOpen(true)}
          >
            Import cURL
          </button>
          <select
            className="aui-input api-env-select"
            value={workspace.activeEnvId ?? ""}
            aria-label="Active environment"
            onChange={(e) =>
              void persistWorkspace({
                ...workspace,
                activeEnvId: e.target.value || null,
              })
            }
          >
            <option value="">No environment</option>
            {workspace.environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => setEnvModalOpen(true)}
          >
            <KeyRound size={13} /> Envs
          </button>
        </div>
      </header>

      <div className="api-layout">
        <aside className="api-sidebar">
          <div className="segmented api-side-tabs">
            <button
              type="button"
              className={`segmented-btn ${sideTab === "collections" ? "is-active" : ""}`}
              onClick={() => setSideTab("collections")}
            >
              Collections
            </button>
            <button
              type="button"
              className={`segmented-btn ${sideTab === "history" ? "is-active" : ""}`}
              onClick={() => setSideTab("history")}
            >
              <Clock3 size={12} /> History
            </button>
          </div>

          {sideTab === "collections" ? (
            <div className="api-side-list">
              <div className="api-side-actions">
                <button type="button" className="aui-btn aui-btn-sm" onClick={handleNewCollection}>
                  <FolderPlus size={12} /> New
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setRequest(createBlankRequest("New Request"))}
                >
                  <Plus size={12} /> Req
                </button>
              </div>
              {!loaded ? (
                <small className="api-empty">Loading…</small>
              ) : workspace.collections.length === 0 ? (
                <small className="api-empty">Save a request to start your first collection.</small>
              ) : (
                workspace.collections.map((col) => (
                  <div key={col.id} className="api-col-group">
                    <div className="api-col-head">
                      <button
                        type="button"
                        className={`api-col-title ${activeCollectionId === col.id ? "is-active" : ""}`}
                        title="Click to select, double-click to rename"
                        onClick={() => setActiveCollectionId(col.id)}
                        onDoubleClick={() => handleRenameCollection(col.id, col.name)}
                      >
                        {col.name}
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn danger"
                        title="Delete collection"
                        onClick={() =>
                          void persistWorkspace({
                            ...workspace,
                            collections: workspace.collections.filter((c) => c.id !== col.id),
                          })
                        }
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    {col.requests.map((r) => (
                      <div key={r.id} className="api-req-item-wrap">
                        <button
                          type="button"
                          className={`api-req-item ${request.id === r.id ? "is-active" : ""}`}
                          onClick={() => {
                            setActiveCollectionId(col.id);
                            setRequest(r);
                          }}
                        >
                          <span className={`api-method-tag is-${r.method.toLowerCase()}`}>
                            {r.method.slice(0, 4)}
                          </span>
                          <span className="truncate">{r.name}</span>
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn danger api-req-del"
                          onClick={() =>
                            void persistWorkspace({
                              ...workspace,
                              collections: workspace.collections.map((c) =>
                                c.id === col.id
                                  ? { ...c, requests: c.requests.filter((x) => x.id !== r.id) }
                                  : c,
                              ),
                            })
                          }
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="api-side-list">
              {workspace.history.length === 0 ? (
                <small className="api-empty">No requests sent yet.</small>
              ) : (
                workspace.history.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className="api-req-item"
                    onClick={() => setRequest(h.request)}
                  >
                    <span className={`api-method-tag is-${h.request.method.toLowerCase()}`}>
                      {h.request.method.slice(0, 4)}
                    </span>
                    <span className="truncate grow">{h.request.url}</span>
                    {h.status && <small>{h.status}</small>}
                  </button>
                ))
              )}
            </div>
          )}
        </aside>

        <section className="api-main">
          <div className="api-name-row">
            <input
              className="api-name-input"
              value={request.name}
              aria-label="Request name"
              onChange={(e) => setRequest((r) => ({ ...r, name: e.target.value }))}
            />
            {isDirty && (
              <span
                className="media-tab-dot"
                title="Unsaved changes (Ctrl+S)"
                aria-label="Unsaved changes"
              />
            )}
            <button type="button" className="aui-btn aui-btn-sm" onClick={handleSaveToCollection}>
              <Save size={13} /> Save
            </button>
          </div>

          <div className="api-url-bar">
            <select
              className={`aui-input api-method-select is-${request.method.toLowerCase()}`}
              value={request.method}
              onChange={(e) => setRequest((r) => ({ ...r, method: e.target.value }))}
            >
              {HTTP_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              className="aui-input term-mono-input grow"
              placeholder="https://api.example.com/v1/items or {{BASE_URL}}/health"
              value={request.url}
              onChange={(e) => {
                const nextUrl = e.target.value;
                setRequest((r) => ({
                  ...r,
                  url: nextUrl,
                  params: nextUrl.includes("?") ? extractUrlQueryParams(nextUrl) : r.params,
                }));
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            {isBusy ? (
              <button
                type="button"
                className="aui-btn aui-btn-danger"
                onClick={() => sendingId && void api.apiClientCancel(sendingId)}
              >
                <Square size={13} /> Cancel (<ElapsedMsBadge />)
              </button>
            ) : (
              <button
                type="button"
                className="aui-btn aui-btn-primary"
                onClick={() => void handleSend()}
              >
                <Send size={13} /> Send
              </button>
            )}
          </div>

          <div className="segmented api-req-tabs">
            {(["params", "headers", "auth", "body", "settings"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`segmented-btn ${reqTab === t ? "is-active" : ""}`}
                onClick={() => setReqTab(t)}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="api-req-editor">
            {reqTab === "params" && (
              <div className="api-kv-table">
                {request.params.map((p) => (
                  <div className="api-kv-row" key={p.id}>
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={(e) =>
                        setRequest((r) => {
                          const params = updateKvList(r.params, p.id, {
                            enabled: e.target.checked,
                          });
                          return { ...r, params, url: applyQueryParamsToUrl(r.url, params) };
                        })
                      }
                    />
                    <input
                      className="aui-input"
                      placeholder="Key"
                      value={p.key}
                      onChange={(e) =>
                        setRequest((r) => {
                          const params = updateKvList(r.params, p.id, { key: e.target.value });
                          return { ...r, params, url: applyQueryParamsToUrl(r.url, params) };
                        })
                      }
                    />
                    <input
                      className="aui-input"
                      placeholder="Value"
                      value={p.value}
                      onChange={(e) =>
                        setRequest((r) => {
                          const params = updateKvList(r.params, p.id, { value: e.target.value });
                          return { ...r, params, url: applyQueryParamsToUrl(r.url, params) };
                        })
                      }
                    />
                    <button
                      type="button"
                      className="aui-icon-btn danger"
                      onClick={() =>
                        setRequest((r) => {
                          const params = r.params.filter((x) => x.id !== p.id);
                          return { ...r, params, url: applyQueryParamsToUrl(r.url, params) };
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setRequest((r) => ({ ...r, params: [...r.params, makeKv()] }))}
                >
                  <Plus size={12} /> Add param
                </button>
              </div>
            )}

            {reqTab === "headers" && (
              <div className="api-kv-table">
                {request.headers.map((h) => (
                  <div className="api-kv-row" key={h.id}>
                    <input
                      type="checkbox"
                      checked={h.enabled}
                      onChange={(e) =>
                        setRequest((r) => ({
                          ...r,
                          headers: updateKvList(r.headers, h.id, { enabled: e.target.checked }),
                        }))
                      }
                    />
                    <input
                      className="aui-input"
                      placeholder="Header"
                      value={h.key}
                      onChange={(e) =>
                        setRequest((r) => ({
                          ...r,
                          headers: updateKvList(r.headers, h.id, { key: e.target.value }),
                        }))
                      }
                    />
                    <input
                      className="aui-input"
                      placeholder="Value"
                      value={h.value}
                      onChange={(e) =>
                        setRequest((r) => ({
                          ...r,
                          headers: updateKvList(r.headers, h.id, { value: e.target.value }),
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="aui-icon-btn danger"
                      onClick={() =>
                        setRequest((r) => ({
                          ...r,
                          headers: r.headers.filter((x) => x.id !== h.id),
                        }))
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setRequest((r) => ({ ...r, headers: [...r.headers, makeKv()] }))}
                >
                  <Plus size={12} /> Add header
                </button>
              </div>
            )}

            {reqTab === "auth" && (
              <div className="api-auth-panel">
                <div className="segmented">
                  {(["none", "bearer", "basic", "apiKey"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`segmented-btn ${request.auth.kind === k ? "is-active" : ""}`}
                      onClick={() => setRequest((r) => ({ ...r, auth: { ...r.auth, kind: k } }))}
                    >
                      {k === "apiKey" ? "API Key" : k}
                    </button>
                  ))}
                </div>
                {request.auth.kind === "bearer" && (
                  <input
                    className="aui-input term-mono-input"
                    placeholder="Token or {{API_TOKEN}}"
                    value={request.auth.token}
                    onChange={(e) =>
                      setRequest((r) => ({ ...r, auth: { ...r.auth, token: e.target.value } }))
                    }
                  />
                )}
                {request.auth.kind === "basic" && (
                  <div className="qr-grid-2">
                    <input
                      className="aui-input"
                      placeholder="Username"
                      value={request.auth.username}
                      onChange={(e) =>
                        setRequest((r) => ({ ...r, auth: { ...r.auth, username: e.target.value } }))
                      }
                    />
                    <input
                      className="aui-input"
                      type="password"
                      placeholder="Password or {{PASS}}"
                      value={request.auth.password}
                      onChange={(e) =>
                        setRequest((r) => ({ ...r, auth: { ...r.auth, password: e.target.value } }))
                      }
                    />
                  </div>
                )}
                {request.auth.kind === "apiKey" && (
                  <div className="qr-grid-2">
                    <input
                      className="aui-input"
                      placeholder="Header / Query name"
                      value={request.auth.keyName}
                      onChange={(e) =>
                        setRequest((r) => ({ ...r, auth: { ...r.auth, keyName: e.target.value } }))
                      }
                    />
                    <input
                      className="aui-input"
                      placeholder="Value or {{API_KEY}}"
                      value={request.auth.keyValue}
                      onChange={(e) =>
                        setRequest((r) => ({ ...r, auth: { ...r.auth, keyValue: e.target.value } }))
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {reqTab === "body" && (
              <div className="api-body-panel">
                <div className="pdf-panel-toolbar">
                  <div className="segmented">
                    {(["none", "json", "text", "form", "multipart"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`segmented-btn ${request.body.mode === m ? "is-active" : ""}`}
                        onClick={() => setRequest((r) => ({ ...r, body: { ...r.body, mode: m } }))}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  {request.body.mode === "json" && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        setRequest((r) => ({
                          ...r,
                          body: { ...r.body, raw: prettyFormatBody(r.body.raw, "json") },
                        }))
                      }
                    >
                      <Braces size={12} /> Format JSON
                    </button>
                  )}
                </div>

                {(request.body.mode === "json" || request.body.mode === "text") && (
                  <textarea
                    className="util-pane-textarea"
                    rows={7}
                    spellCheck={false}
                    placeholder={
                      request.body.mode === "json" ? '{\n  "hello": "world"\n}' : "Raw body…"
                    }
                    value={request.body.raw}
                    onChange={(e) =>
                      setRequest((r) => ({ ...r, body: { ...r.body, raw: e.target.value } }))
                    }
                  />
                )}
                {request.body.mode === "form" && (
                  <div className="api-kv-table">
                    {request.body.form.map((f) => (
                      <div className="api-kv-row" key={f.id}>
                        <input
                          type="checkbox"
                          checked={f.enabled}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                form: updateKvList(r.body.form, f.id, {
                                  enabled: e.target.checked,
                                }),
                              },
                            }))
                          }
                        />
                        <input
                          className="aui-input"
                          placeholder="Field"
                          value={f.key}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                form: updateKvList(r.body.form, f.id, { key: e.target.value }),
                              },
                            }))
                          }
                        />
                        <input
                          className="aui-input"
                          placeholder="Value"
                          value={f.value}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                form: updateKvList(r.body.form, f.id, { value: e.target.value }),
                              },
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="aui-icon-btn danger"
                          onClick={() =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                form: r.body.form.filter((x) => x.id !== f.id),
                              },
                            }))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        setRequest((r) => ({
                          ...r,
                          body: { ...r.body, form: [...r.body.form, makeKv()] },
                        }))
                      }
                    >
                      <Plus size={12} /> Add field
                    </button>
                  </div>
                )}
                {request.body.mode === "multipart" && (
                  <div className="api-kv-table">
                    {request.body.multipart.map((part) => (
                      <div className="api-kv-row" key={part.id}>
                        <input
                          type="checkbox"
                          checked={part.enabled}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                multipart: r.body.multipart.map((x) =>
                                  x.id === part.id ? { ...x, enabled: e.target.checked } : x,
                                ),
                              },
                            }))
                          }
                        />
                        <input
                          className="aui-input"
                          placeholder="Field"
                          value={part.key}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                multipart: r.body.multipart.map((x) =>
                                  x.id === part.id ? { ...x, key: e.target.value } : x,
                                ),
                              },
                            }))
                          }
                        />
                        <select
                          className="aui-input"
                          style={{ maxWidth: 88 }}
                          value={part.kind}
                          onChange={(e) =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                multipart: r.body.multipart.map((x) =>
                                  x.id === part.id
                                    ? {
                                        ...x,
                                        kind: e.target.value as "text" | "file",
                                        value: "",
                                      }
                                    : x,
                                ),
                              },
                            }))
                          }
                        >
                          <option value="text">text</option>
                          <option value="file">file</option>
                        </select>
                        {part.kind === "file" ? (
                          <div className="api-secret-wrap">
                            <input
                              className="aui-input"
                              readOnly
                              placeholder="Choose a local file…"
                              value={part.value}
                            />
                            <button
                              type="button"
                              className="aui-btn aui-btn-sm"
                              onClick={() =>
                                void api.pickAnyFiles(false, "Choose file").then((paths) => {
                                  if (!paths[0]) return;
                                  setRequest((r) => ({
                                    ...r,
                                    body: {
                                      ...r.body,
                                      multipart: r.body.multipart.map((x) =>
                                        x.id === part.id ? { ...x, value: paths[0] } : x,
                                      ),
                                    },
                                  }));
                                })
                              }
                            >
                              Browse
                            </button>
                          </div>
                        ) : (
                          <input
                            className="aui-input"
                            placeholder="Value"
                            value={part.value}
                            onChange={(e) =>
                              setRequest((r) => ({
                                ...r,
                                body: {
                                  ...r.body,
                                  multipart: r.body.multipart.map((x) =>
                                    x.id === part.id ? { ...x, value: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="aui-icon-btn danger"
                          onClick={() =>
                            setRequest((r) => ({
                              ...r,
                              body: {
                                ...r.body,
                                multipart: r.body.multipart.filter((x) => x.id !== part.id),
                              },
                            }))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        setRequest((r) => ({
                          ...r,
                          body: {
                            ...r.body,
                            multipart: [
                              ...r.body.multipart,
                              {
                                id: crypto.randomUUID().slice(0, 10),
                                key: "",
                                value: "",
                                kind: "text",
                                enabled: true,
                              },
                            ],
                          },
                        }))
                      }
                    >
                      <Plus size={12} /> Add part
                    </button>
                  </div>
                )}
              </div>
            )}

            {reqTab === "settings" && (
              <div className="qr-grid-2">
                <label className="pdf-field">
                  Timeout (seconds)
                  <input
                    className="aui-input"
                    type="number"
                    min={1}
                    max={120}
                    value={Math.round(request.timeoutMs / 1000)}
                    onChange={(e) =>
                      setRequest((r) => ({
                        ...r,
                        timeoutMs: Math.max(1, Math.min(120, Number(e.target.value) || 30)) * 1000,
                      }))
                    }
                  />
                </label>
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={request.followRedirects}
                    onChange={(e) =>
                      setRequest((r) => ({ ...r, followRedirects: e.target.checked }))
                    }
                  />
                  <span>Follow HTTP redirects</span>
                </label>
              </div>
            )}
          </div>

          <div className="api-response-panel">
            <div className="api-resp-head">
              <div className="segmented">
                {(["body", "headers", "code"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`segmented-btn ${respTab === t ? "is-active" : ""}`}
                    onClick={() => setRespTab(t)}
                  >
                    {t === "code" ? "cURL / fetch" : t}
                  </button>
                ))}
              </div>
              {response && (
                <div className="api-resp-stats">
                  <span className={`api-status-badge ${statusTone}`}>
                    {response.status} {response.statusText}
                  </span>
                  <small>{response.durationMs} ms</small>
                  <small>{formatBytes(response.sizeBytes)}</small>
                </div>
              )}
            </div>

            {respTab === "body" && (
              <>
                {response ? (
                  <>
                    <div className="pdf-panel-toolbar">
                      <button
                        type="button"
                        className={`aui-btn aui-btn-sm ${prettyMode ? "aui-btn-primary" : ""}`}
                        onClick={() => setPrettyMode((v) => !v)}
                      >
                        {prettyMode ? "Pretty" : "Raw"}
                      </button>
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(displayBody)
                            .then(() => onNotify("info", "Response copied"))
                            .catch((err) => onNotify("error", String(err)))
                        }
                      >
                        <Copy size={12} /> Copy
                      </button>
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() =>
                          void api
                            .pickSaveFile("Save Response", "response.json")
                            .then((p) =>
                              p
                                ? api
                                    .apiClientSaveResponse(p, displayBody)
                                    .then(() => onNotify("success", "Saved response"))
                                : undefined,
                            )
                            .catch((err) => onNotify("error", String(err)))
                        }
                      >
                        <Download size={12} /> Save
                      </button>
                      {response.truncated && <small>Preview truncated to 5 MiB</small>}
                    </div>
                    <textarea
                      className="util-pane-textarea is-output"
                      rows={10}
                      readOnly
                      value={displayBody}
                    />
                  </>
                ) : (
                  <div className="util-pane-empty">
                    Hit <strong>Send</strong> (or <code>Ctrl+Enter</code>) to inspect the response.
                  </div>
                )}
              </>
            )}

            {respTab === "headers" && (
              <div className="opt-meta-table">
                {response?.headers.map((h, i) => (
                  <div className="opt-meta-row" key={`${h.key}-${i}`}>
                    <strong>{h.key}</strong>
                    <code className="grow">{h.value}</code>
                  </div>
                )) ?? <div className="util-pane-empty">No response headers yet.</div>}
              </div>
            )}

            {respTab === "code" && (
              <div className="api-code-export">
                <div className="pdf-panel-toolbar">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(exportAsCurl(request, true))
                        .then(() => onNotify("info", "cURL copied (secrets masked)"))
                        .catch((err) => onNotify("error", String(err)))
                    }
                  >
                    <Copy size={12} /> Copy cURL
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(exportAsFetch(request, true))
                        .then(() => onNotify("info", "fetch() copied"))
                        .catch((err) => onNotify("error", String(err)))
                    }
                  >
                    <Copy size={12} /> Copy fetch()
                  </button>
                </div>
                <textarea
                  className="util-pane-textarea is-output"
                  rows={8}
                  readOnly
                  value={exportAsCurl(request, true)}
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {curlModalOpen && (
        <div className="api-modal-backdrop" onClick={() => setCurlModalOpen(false)}>
          <div
            ref={curlRef}
            role="dialog"
            aria-modal="true"
            aria-label="Import cURL"
            tabIndex={-1}
            className="api-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="color-strip-head">
              <strong>Import cURL command</strong>
              <button
                type="button"
                className="aui-icon-btn"
                onClick={() => setCurlModalOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <textarea
              className="util-pane-textarea"
              rows={6}
              placeholder="curl -X POST 'https://api.example.com' -H 'Authorization: Bearer ...' -d '{&quot;a&quot;:1}'"
              value={curlInput}
              onChange={(e) => setCurlInput(e.target.value)}
            />
            <div className="pdf-panel-toolbar">
              <div className="grow" />
              <button
                type="button"
                className="aui-btn aui-btn-primary aui-btn-sm"
                onClick={() => {
                  const parsed = parseCurlCommand(curlInput);
                  if (!parsed) {
                    onNotify("error", "Could not parse cURL command.");
                    return;
                  }
                  setRequest(parsed);
                  setCurlInput("");
                  setCurlModalOpen(false);
                  onNotify("success", "Imported cURL request.");
                }}
              >
                Import
              </button>
            </div>
          </div>
        </div>
      )}

      {envModalOpen && (
        <div className="api-modal-backdrop" onClick={() => setEnvModalOpen(false)}>
          <div
            ref={envRef}
            role="dialog"
            aria-modal="true"
            aria-label="Environment"
            tabIndex={-1}
            className="api-modal api-env-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="color-strip-head">
              <strong>Environments &amp; Secrets</strong>
              <div className="pdf-panel-toolbar">
                <button type="button" className="aui-btn aui-btn-sm" onClick={handleNewEnv}>
                  <Plus size={12} /> New Env
                </button>
                <button
                  type="button"
                  className="aui-icon-btn"
                  onClick={() => setEnvModalOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {workspace.environments.length === 0 ? (
              <small className="api-empty">
                Create an environment for <code>{"{{BASE_URL}}"}</code> or secret API keys.
              </small>
            ) : (
              <>
                <div className="pdf-panel-toolbar">
                  <select
                    className="aui-input grow"
                    value={activeEnv?.id ?? ""}
                    onChange={(e) =>
                      void persistWorkspace({ ...workspace, activeEnvId: e.target.value || null })
                    }
                  >
                    {workspace.environments.map((env) => (
                      <option key={env.id} value={env.id}>
                        {env.name}
                      </option>
                    ))}
                  </select>
                  {activeEnv && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => handleRenameEnv(activeEnv.id, activeEnv.name)}
                    >
                      Rename
                    </button>
                  )}
                </div>

                {activeEnv && (
                  <div className="api-kv-table">
                    {activeEnv.variables.map((v) => (
                      <div className="api-kv-row" key={v.id}>
                        <input
                          type="checkbox"
                          checked={v.enabled}
                          onChange={(e) =>
                            void persistWorkspace({
                              ...workspace,
                              environments: workspace.environments.map((env) =>
                                env.id === activeEnv.id
                                  ? {
                                      ...env,
                                      variables: updateKvList(env.variables, v.id, {
                                        enabled: e.target.checked,
                                      }),
                                    }
                                  : env,
                              ),
                            })
                          }
                        />
                        <input
                          className="aui-input"
                          placeholder="KEY"
                          value={v.key}
                          onChange={(e) =>
                            schedulePersistWorkspace({
                              ...workspace,
                              environments: workspace.environments.map((env) =>
                                env.id === activeEnv.id
                                  ? {
                                      ...env,
                                      variables: updateKvList(env.variables, v.id, {
                                        key: e.target.value,
                                      }),
                                    }
                                  : env,
                              ),
                            })
                          }
                        />
                        {v.secret ? (
                          <div className="api-secret-wrap">
                            <input
                              className="aui-input"
                              type="password"
                              placeholder={
                                storedSecretIds.has(v.id)
                                  ? "Stored in OS Keychain"
                                  : "Enter secret value"
                              }
                              value={secretDrafts[v.id] ?? ""}
                              onChange={(e) =>
                                setSecretDrafts((d) => ({ ...d, [v.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className="aui-btn aui-btn-sm"
                              onClick={() => {
                                const val = secretDrafts[v.id] ?? "";
                                void api
                                  .apiClientSetEnvSecret(activeEnv.id, v.id, val || null)
                                  .then(() => {
                                    setSecretDrafts((d) => ({ ...d, [v.id]: "" }));
                                    setStoredSecretIds((prev) => {
                                      const next = new Set(prev);
                                      if (val) next.add(v.id);
                                      else next.delete(v.id);
                                      return next;
                                    });
                                    onNotify(
                                      "success",
                                      val ? "Secret stored in OS keyring" : "Secret cleared",
                                    );
                                  })
                                  .catch((err) => onNotify("error", String(err)));
                              }}
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <input
                            className="aui-input"
                            placeholder="Value"
                            value={v.value}
                            onChange={(e) =>
                              schedulePersistWorkspace({
                                ...workspace,
                                environments: workspace.environments.map((env) =>
                                  env.id === activeEnv.id
                                    ? {
                                        ...env,
                                        variables: updateKvList(env.variables, v.id, {
                                          value: e.target.value,
                                        }),
                                      }
                                    : env,
                                ),
                              })
                            }
                          />
                        )}
                        <button
                          type="button"
                          className={`aui-icon-btn ${v.secret ? "is-pinned" : ""}`}
                          title={v.secret ? "Secret (stored in OS Keychain)" : "Mark as secret"}
                          onClick={() =>
                            void persistWorkspace({
                              ...workspace,
                              environments: workspace.environments.map((env) =>
                                env.id === activeEnv.id
                                  ? {
                                      ...env,
                                      variables: updateKvList(env.variables, v.id, {
                                        secret: !v.secret,
                                        value: !v.secret ? "" : v.value,
                                      }),
                                    }
                                  : env,
                              ),
                            })
                          }
                        >
                          <Lock size={12} />
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn danger"
                          onClick={() => {
                            if (v.secret) {
                              void api
                                .apiClientSetEnvSecret(activeEnv.id, v.id, null)
                                .catch((err) => onNotify("error", String(err)));
                            }
                            void persistWorkspace({
                              ...workspace,
                              environments: workspace.environments.map((env) =>
                                env.id === activeEnv.id
                                  ? {
                                      ...env,
                                      variables: env.variables.filter((x) => x.id !== v.id),
                                    }
                                  : env,
                              ),
                            });
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        void persistWorkspace({
                          ...workspace,
                          environments: workspace.environments.map((env) =>
                            env.id === activeEnv.id
                              ? { ...env, variables: [...env.variables, makeKv()] }
                              : env,
                          ),
                        })
                      }
                    >
                      <Plus size={12} /> Add variable
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
