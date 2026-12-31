import "../../styles/screenshot.css";
import { listen } from "@tauri-apps/api/event";
import {
  Copy,
  Crop,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Pin,
  QrCode,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyRadiusToRoot, readStoredBorderRadius } from "../../lib/appearance";
import { formatBytes } from "../../lib/mediaTools";
import { api, isSafeHttpUrl } from "../../lib/tauri";
import { AppContextMenu } from "../Layout/AppContextMenu";
import type { QrDecodedItem, ScreenshotToastPayload, ThemeMode } from "../../types";

export function ScreenshotToastWindow() {
  const [payload, setPayload] = useState<ScreenshotToastPayload | null>(null);
  const [hovered, setHovered] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [qrResults, setQrResults] = useState<QrDecodedItem[]>([]);
  const [scanningQr, setScanningQr] = useState(false);
  const [beautifying, setBeautifying] = useState(false);
  const hoveredRef = useRef(false);
  const dismissedRef = useRef(false);
  const hideCalledForSeqRef = useRef<number | null>(null);
  const remainingRef = useRef(0);
  const lastTickRef = useRef<number>(Date.now());
  const statusTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    hoveredRef.current = hovered;
    lastTickRef.current = Date.now();
  }, [hovered]);

  useEffect(() => {
    applyRadiusToRoot(document.documentElement, readStoredBorderRadius());
    const onStorage = (event: StorageEvent) => {
      if (event.key === "rbox.look") {
        applyRadiusToRoot(document.documentElement, readStoredBorderRadius());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const showStatus = useCallback((msg: string) => {
    setStatusMsg(msg);
    window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setStatusMsg(null), 1600);
  }, []);

  const dismiss = useCallback((seq?: number) => {
    if (seq !== undefined) {
      if (hideCalledForSeqRef.current === seq) return;
      hideCalledForSeqRef.current = seq;
    }
    dismissedRef.current = true;
    hoveredRef.current = false;
    setHovered(false);
    setPayload(null);
    remainingRef.current = 0;
    setRemainingMs(0);
    void api.hideScreenshotToast();
  }, []);

  const applyPayload = useCallback((next: ScreenshotToastPayload) => {
    dismissedRef.current = false;
    hideCalledForSeqRef.current = null;
    hoveredRef.current = false;
    setHovered(false);
    setPayload(next);
    setQrResults(next.qrCodes ?? []);
    setStatusMsg(null);
    remainingRef.current = next.durationMs;
    setRemainingMs(next.durationMs);
    lastTickRef.current = Date.now();
  }, []);

  useEffect(() => {
    let active = true;
    let unlistenShow: (() => void) | undefined;
    let unlistenTheme: (() => void) | undefined;

    const applyTheme = (theme: ThemeMode) => {
      document.documentElement.dataset.theme = theme === "paper" ? "light" : theme;
      document.documentElement.dataset.palette = theme;
    };

    void api
      .getSettings()
      .then((s) => {
        if (active) applyTheme(s.theme);
      })
      .catch(() => undefined);

    void api
      .getLatestScreenshotToast()
      .then((initial) => {
        if (active && initial) applyPayload(initial);
      })
      .catch(() => undefined);

    void listen<ThemeMode>("rbox-theme-updated", (e) => {
      if (active) applyTheme(e.payload);
    }).then((fn) => {
      if (!active) return fn();
      unlistenTheme = fn;
    });

    void listen<ScreenshotToastPayload>("screenshot-toast-show", (e) => {
      if (active) applyPayload(e.payload);
    }).then((fn) => {
      if (!active) return fn();
      unlistenShow = fn;
    });

    return () => {
      active = false;
      unlistenShow?.();
      unlistenTheme?.();
      window.clearTimeout(statusTimerRef.current);
    };
  }, [applyPayload]);

  const payloadSeq = payload?.seq;
  const durationMs = payload?.durationMs ?? 0;
  useEffect(() => {
    if (payloadSeq === undefined || durationMs <= 0) return;
    lastTickRef.current = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      const dt = now - lastTickRef.current;
      lastTickRef.current = now;
      if (dismissedRef.current) {
        window.clearInterval(id);
        return;
      }
      if (hoveredRef.current) return;
      const next = Math.max(0, remainingRef.current - dt);
      remainingRef.current = next;
      setRemainingMs(next);
      if (next === 0) {
        window.clearInterval(id);
        dismiss(payloadSeq);
      }
    }, 60);
    return () => window.clearInterval(id);
  }, [dismiss, durationMs, payloadSeq]);

  useEffect(() => {
    if (!payload) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss(payload.seq);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismiss, payload]);

  if (!payload) return null;

  const { item, thumbnailDataUrl, warning } = payload;
  const pct = durationMs > 0 ? Math.max(0, Math.min(100, (remainingMs / durationMs) * 100)) : 0;
  const firstQr = qrResults[0] ?? null;

  const handleScanQr = () => {
    if (scanningQr) return;
    setScanningQr(true);
    void api
      .scanScreenshotQr(item.id)
      .then((codes) => {
        setQrResults(codes);
        if (codes.length === 0) {
          showStatus("No QR code found");
        } else {
          void api
            .copyScreenshotText(codes[0].text)
            .then(() => showStatus("QR copied"))
            .catch((err) => showStatus(String(err)));
        }
      })
      .catch((err) => showStatus(String(err)))
      .finally(() => setScanningQr(false));
  };

  const openHistory = () => {
    void api
      .openScreenshotInHistory(item.id)
      .then(() => dismiss(payload.seq))
      .catch((err) => showStatus(String(err)));
  };

  const handleCopyBeautified = () => {
    if (beautifying || !item.filePath || !item.fileExists) return;
    setBeautifying(true);
    void api
      .copyScreenshotBeautified(item.id)
      .then(() => showStatus("Beautified copied"))
      .catch((err) => showStatus(String(err)))
      .finally(() => setBeautifying(false));
  };

  return (
    <div
      className="ss-toast-shell"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <AppContextMenu
        key={payload.seq}
        actions={[
          { label: "Open in history", icon: ImageIcon, run: openHistory },
          ...(item.filePath && item.fileExists
            ? [{ label: "Copy beautified", icon: Sparkles, run: handleCopyBeautified }]
            : []),
          { label: "Scan QR code", icon: QrCode, run: handleScanQr },
          { label: "Dismiss", icon: X, run: () => dismiss(payload.seq) },
        ]}
      />
      <div className="ss-toast-card" role="status" aria-label="Screenshot captured">
        <button
          type="button"
          className="ss-toast-thumb"
          title="Open in Screenshots history"
          onClick={openHistory}
        >
          {thumbnailDataUrl ? (
            <img src={thumbnailDataUrl} alt={item.fileName} />
          ) : (
            <ImageIcon size={20} strokeWidth={1.5} />
          )}
        </button>

        <div className="ss-toast-body">
          <div className="ss-toast-head">
            <strong className="ss-toast-name" title={item.fileName}>
              {item.fileName}
            </strong>
            <button
              type="button"
              className="ss-toast-close"
              aria-label="Dismiss notification"
              onClick={() => dismiss(payload.seq)}
            >
              <X size={13} />
            </button>
          </div>

          <div className="ss-toast-meta">
            {statusMsg ? (
              <span className="ss-toast-status">{statusMsg}</span>
            ) : firstQr ? (
              <button
                type="button"
                className="ss-toast-qr-pill"
                title={firstQr.text}
                onClick={() => {
                  if (isSafeHttpUrl(firstQr.text)) {
                    void api.openExternalUrl(firstQr.text);
                  } else {
                    void api
                      .copyScreenshotText(firstQr.text)
                      .then(() => showStatus("QR copied"))
                      .catch((err) => showStatus(String(err)));
                  }
                }}
              >
                <QrCode size={11} />
                <span>{firstQr.text}</span>
                {isSafeHttpUrl(firstQr.text) && <ExternalLink size={10} />}
              </button>
            ) : (
              <span>
                {item.width}×{item.height}
                {item.sizeBytes > 0 ? ` · ${formatBytes(item.sizeBytes)}` : ""}
                {warning
                  ? ` · ${warning}`
                  : item.copiedToClipboard && item.filePath
                    ? " · Saved & copied"
                    : item.copiedToClipboard
                      ? " · Copied"
                      : " · Saved"}
              </span>
            )}
          </div>

          <div className="ss-toast-actions">
            {item.filePath && item.fileExists && (
              <>
                <button
                  type="button"
                  className="ss-toast-btn"
                  title="Copy image"
                  aria-label="Copy image"
                  onClick={() =>
                    void api
                      .copyScreenshotImage(item.id)
                      .then(() => showStatus("Image copied"))
                      .catch((err) => showStatus(String(err)))
                  }
                >
                  <Copy size={13} />
                </button>
                <button
                  type="button"
                  className="ss-toast-btn"
                  title="Copy beautified"
                  aria-label="Copy beautified"
                  disabled={beautifying}
                  onClick={handleCopyBeautified}
                >
                  {beautifying ? (
                    <Loader2 size={13} className="spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={13} />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              className="ss-toast-btn"
              title="Pin to screen"
              aria-label="Pin to screen"
              onClick={() =>
                void api
                  .pinScreenshotEntry(item.id)
                  .then(() => dismiss(payload.seq))
                  .catch((err) => showStatus(String(err)))
              }
            >
              <Pin size={13} />
            </button>
            <button
              type="button"
              className="ss-toast-btn"
              title="Edit in Fast Image Editor"
              aria-label="Edit screenshot"
              onClick={() => {
                void api
                  .openScreenshotInEditor(item.id)
                  .then(() => dismiss(payload.seq))
                  .catch((err) => showStatus(String(err)));
              }}
            >
              <Crop size={13} />
            </button>
            <button
              type="button"
              className="ss-toast-btn"
              title="Scan QR code"
              aria-label="Scan QR code"
              disabled={scanningQr}
              onClick={handleScanQr}
            >
              <QrCode size={13} />
            </button>
            {item.filePath && item.fileExists && (
              <button
                type="button"
                className="ss-toast-btn"
                title="Reveal in folder"
                aria-label="Reveal in folder"
                onClick={() => void api.revealScreenshotInOs(item.id)}
              >
                <FolderOpen size={13} />
              </button>
            )}
            <button
              type="button"
              className="ss-toast-btn is-danger"
              title="Delete screenshot"
              aria-label="Delete screenshot"
              onClick={() =>
                void api
                  .deleteScreenshotEntry(item.id, Boolean(item.filePath))
                  .then(() => dismiss(payload.seq))
                  .catch((err) => showStatus(String(err)))
              }
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {durationMs > 0 && (
          <div className="ss-toast-progress">
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}
