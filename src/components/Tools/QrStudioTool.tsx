import { base64ToUint8Array } from "../../lib/base64";
import {
  Camera,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  ImagePlus,
  QrCode,
  ScanLine,
  StopCircle,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildEmailPayload,
  buildSmsPayload,
  buildVCardPayload,
  buildWifiPayload,
  parseBatchLines,
  parseDecodedQr,
  qrContrastRatio,
  type QrTemplateId,
} from "../../lib/qrPayloads";
import { api } from "../../lib/tauri";
import type { QrDecodedItem, QrEcLevel, QrGenerateResult } from "../../types";

type QrMode = "create" | "scan";

interface ScanHistoryEntry {
  id: string;
  text: string;
  source: string;
  timestamp: number;
}

interface QrStudioToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const TEMPLATES: { id: QrTemplateId; label: string }[] = [
  { id: "url", label: "URL" },
  { id: "text", label: "Text" },
  { id: "wifi", label: "Wi-Fi" },
  { id: "vcard", label: "Contact" },
  { id: "email", label: "Email" },
  { id: "sms", label: "SMS" },
  { id: "phone", label: "Phone" },
];

export function QrStudioTool({ isDragOver, registerDropHandler, onNotify }: QrStudioToolProps) {
  const [mode, setMode] = useState<QrMode>("create");
  const [template, setTemplate] = useState<QrTemplateId>("url");

  // Payload fields
  const [urlValue, setUrlValue] = useState("https://example.com");
  const [textValue, setTextValue] = useState("");
  const [phoneValue, setPhoneValue] = useState("");
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPass, setWifiPass] = useState("");
  const [wifiEnc, setWifiEnc] = useState<"WPA" | "WEP" | "nopass">("WPA");
  const [wifiHidden, setWifiHidden] = useState(false);
  const [vcard, setVcard] = useState({
    firstName: "",
    lastName: "",
    org: "",
    phone: "",
    email: "",
    url: "",
  });
  const [email, setEmail] = useState({ to: "", subject: "", body: "" });
  const [sms, setSms] = useState({ phone: "", message: "" });

  // Style options
  const [ecLevel, setEcLevel] = useState<QrEcLevel>("M");
  const [size, setSize] = useState(512);
  const [margin, setMargin] = useState(4);
  const [fgColor, setFgColor] = useState("#111111");
  const [bgColor, setBgColor] = useState("#ffffff");
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [result, setResult] = useState<QrGenerateResult | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  // Batch generator
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchText, setBatchText] = useState("");
  const [batchFormat, setBatchFormat] = useState<"png" | "svg">("png");
  const [batchBusy, setBatchBusy] = useState(false);

  // Scanner state
  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<QrDecodedItem[]>([]);
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const [camActive, setCamActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camTimerRef = useRef<number | null>(null);
  const genReqRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const payload = useMemo(() => {
    switch (template) {
      case "url":
        return urlValue.trim();
      case "text":
        return textValue;
      case "wifi":
        return wifiSsid.trim()
          ? buildWifiPayload({
              ssid: wifiSsid,
              password: wifiPass,
              encryption: wifiEnc,
              hidden: wifiHidden,
            })
          : "";
      case "vcard":
        return vcard.firstName.trim() || vcard.lastName.trim() || vcard.phone.trim()
          ? buildVCardPayload(vcard)
          : "";
      case "email":
        return email.to.trim() ? buildEmailPayload(email) : "";
      case "sms":
        return sms.phone.trim() ? buildSmsPayload(sms) : "";
      case "phone":
        return phoneValue.trim() ? `tel:${phoneValue.trim()}` : "";
    }
  }, [
    email,
    phoneValue,
    sms,
    template,
    textValue,
    urlValue,
    vcard,
    wifiEnc,
    wifiHidden,
    wifiPass,
    wifiSsid,
  ]);

  const contrast = useMemo(() => qrContrastRatio(fgColor, bgColor), [bgColor, fgColor]);

  useEffect(() => {
    if (!payload) {
      genReqRef.current += 1;
      setResult(null);
      setGenError(null);
      return;
    }
    const reqId = ++genReqRef.current;
    const handle = window.setTimeout(() => {
      void api
        .generateQrCode({
          content: payload,
          ecLevel,
          size,
          margin,
          fgColor,
          bgColor,
          logoPath,
        })
        .then((res) => {
          if (genReqRef.current === reqId) {
            setResult(res);
            setGenError(null);
          }
        })
        .catch((err) => {
          if (genReqRef.current === reqId) {
            setResult(null);
            setGenError(String(err));
          }
        });
    }, 100);
    return () => {
      window.clearTimeout(handle);
    };
  }, [bgColor, ecLevel, fgColor, logoPath, margin, payload, size]);

  const pushDecoded = useCallback(
    (items: QrDecodedItem[], source: string) => {
      setScanResults(items);
      if (items.length === 0) {
        onNotify("info", "No QR code detected in that image.");
        return;
      }
      setHistory((prev) =>
        [
          ...items.map((item) => ({
            id: crypto.randomUUID(),
            text: item.text,
            source,
            timestamp: Date.now(),
          })),
          ...prev,
        ].slice(0, 30),
      );
      onNotify("success", `Decoded ${items.length} QR code(s).`);
    },
    [onNotify],
  );

  const scanFile = useCallback(
    async (path: string) => {
      setMode("scan");
      setScanning(true);
      try {
        const items = await api.decodeQrFromFile(path);
        pushDecoded(items, path.split(/[\\/]/).pop() ?? "Image file");
      } catch (err) {
        onNotify("error", String(err));
      } finally {
        setScanning(false);
      }
    },
    [onNotify, pushDecoded],
  );

  useEffect(() => {
    registerDropHandler((paths) => {
      if (paths[0]) void scanFile(paths[0]);
    });
  }, [registerDropHandler, scanFile]);

  const stopCamera = useCallback(() => {
    if (camTimerRef.current !== null) {
      window.clearInterval(camTimerRef.current);
      camTimerRef.current = null;
    }
    if (camStreamRef.current) {
      for (const t of camStreamRef.current.getTracks()) t.stop();
      camStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      camStreamRef.current = stream;
      setCamActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      });
      let busy = false;
      camTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        if (busy || !video || video.readyState < 2) return;
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(video.videoWidth, 960);
        canvas.height = Math.round(
          (video.videoHeight / Math.max(1, video.videoWidth)) * canvas.width,
        );
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/png");
        busy = true;
        void api
          .decodeQrFromBytes(dataUrl)
          .then((items) => {
            if (items.length > 0) {
              pushDecoded(items, "Camera");
              stopCamera();
            }
          })
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
      }, 650);
    } catch (err) {
      onNotify("error", `Could not start camera: ${String(err)}`);
    }
  };

  const handleScanClipboard = useCallback(async () => {
    setScanning(true);
    try {
      const items = await api.decodeQrFromClipboard();
      pushDecoded(items, "Clipboard");
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setScanning(false);
    }
  }, [onNotify, pushDecoded]);

  // Allow Ctrl+V anywhere inside QR Scanner tab to decode a copied image immediately.
  useEffect(() => {
    const onPaste = () => {
      const el = rootRef.current;
      if (!el || el.offsetParent === null || mode !== "scan") return;
      const target = document.activeElement as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
      void handleScanClipboard();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleScanClipboard, mode]);

  const handleScanScreen = async () => {
    setScanning(true);
    try {
      const capture = await api.triggerScreenshotCapture("region", null, true);
      if (!capture) return;
      const preview = await api.getScreenshotPreview(capture.item.id);
      const items = await api.decodeQrFromBytes(preview);
      pushDecoded(items, "Screen capture");
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setScanning(false);
    }
  };

  const downloadBlob = (content: BlobPart, mime: string, name: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyPng = async () => {
    if (!result) return;
    try {
      const bytes = base64ToUint8Array(result.pngBase64);
      const blob = new Blob([bytes], { type: "image/png" });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      onNotify("success", "QR image copied to clipboard.");
    } catch {
      onNotify("error", "Could not copy PNG image to clipboard.");
    }
  };

  const handleSaveBatch = async () => {
    const items = parseBatchLines(batchText);
    if (items.length === 0) {
      onNotify("error", "Enter at least one line (e.g. label, https://...).");
      return;
    }
    const dir = await api.pickFolder("Select folder for batch QR export");
    if (!dir) return;
    setBatchBusy(true);
    try {
      const res = await api.saveQrBatch({
        items,
        outputDir: dir,
        format: batchFormat,
        ecLevel,
        size,
        margin,
        fgColor,
        bgColor,
        logoPath,
      });
      onNotify("success", `Saved ${res.saved} QR code(s) to ${dir}`);
      await api.openFolderInExplorer(dir).catch(() => undefined);
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="media-workspace" ref={rootRef}>
      <header className="media-tool-header">
        <div>
          <h2>QR Studio</h2>
          <p>Create custom QR codes or scan from files, clipboard, screen, or camera — offline.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="QR Studio mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "create"}
            className={`segmented-btn ${mode === "create" ? "is-active" : ""}`}
            onClick={() => {
              stopCamera();
              setMode("create");
            }}
          >
            <QrCode size={13} /> Create
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scan"}
            className={`segmented-btn ${mode === "scan" ? "is-active" : ""}`}
            onClick={() => setMode("scan")}
          >
            <ScanLine size={13} /> Scan
          </button>
        </div>
      </header>

      {mode === "create" ? (
        <div className="qr-workbench">
          <section className="qr-form-panel">
            <div className="segmented qr-template-bar" role="group" aria-label="Payload template">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`segmented-btn ${template === t.id ? "is-active" : ""}`}
                  onClick={() => setTemplate(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="qr-fields">
              {template === "url" && (
                <label>
                  Website URL
                  <input
                    className="aui-input"
                    value={urlValue}
                    onChange={(e) => setUrlValue(e.target.value)}
                    placeholder="https://example.com"
                  />
                </label>
              )}
              {template === "text" && (
                <label>
                  Text content
                  <textarea
                    className="aui-input"
                    rows={4}
                    value={textValue}
                    onChange={(e) => setTextValue(e.target.value)}
                    placeholder="Type any text..."
                  />
                </label>
              )}
              {template === "phone" && (
                <label>
                  Phone number
                  <input
                    className="aui-input"
                    value={phoneValue}
                    onChange={(e) => setPhoneValue(e.target.value)}
                    placeholder="+1 555 123 4567"
                  />
                </label>
              )}
              {template === "wifi" && (
                <>
                  <label>
                    Network name (SSID)
                    <input
                      className="aui-input"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="MyStudioWiFi"
                    />
                  </label>
                  <label>
                    Password
                    <input
                      className="aui-input"
                      type="text"
                      disabled={wifiEnc === "nopass"}
                      value={wifiPass}
                      onChange={(e) => setWifiPass(e.target.value)}
                      placeholder="Password"
                    />
                  </label>
                  <div className="qr-row">
                    <div className="segmented" role="group" aria-label="Wi-Fi security">
                      {(["WPA", "WEP", "nopass"] as const).map((enc) => (
                        <button
                          key={enc}
                          type="button"
                          className={`segmented-btn ${wifiEnc === enc ? "is-active" : ""}`}
                          onClick={() => setWifiEnc(enc)}
                        >
                          {enc === "nopass" ? "Open" : enc}
                        </button>
                      ))}
                    </div>
                    <label className="media-check">
                      <input
                        type="checkbox"
                        checked={wifiHidden}
                        onChange={(e) => setWifiHidden(e.target.checked)}
                      />
                      <span>Hidden network</span>
                    </label>
                  </div>
                </>
              )}
              {template === "vcard" && (
                <div className="qr-grid-2">
                  <label>
                    First name
                    <input
                      className="aui-input"
                      value={vcard.firstName}
                      onChange={(e) => setVcard((v) => ({ ...v, firstName: e.target.value }))}
                    />
                  </label>
                  <label>
                    Last name
                    <input
                      className="aui-input"
                      value={vcard.lastName}
                      onChange={(e) => setVcard((v) => ({ ...v, lastName: e.target.value }))}
                    />
                  </label>
                  <label>
                    Organization
                    <input
                      className="aui-input"
                      value={vcard.org}
                      onChange={(e) => setVcard((v) => ({ ...v, org: e.target.value }))}
                    />
                  </label>
                  <label>
                    Phone
                    <input
                      className="aui-input"
                      value={vcard.phone}
                      onChange={(e) => setVcard((v) => ({ ...v, phone: e.target.value }))}
                    />
                  </label>
                  <label>
                    Email
                    <input
                      className="aui-input"
                      value={vcard.email}
                      onChange={(e) => setVcard((v) => ({ ...v, email: e.target.value }))}
                    />
                  </label>
                  <label>
                    Website
                    <input
                      className="aui-input"
                      value={vcard.url}
                      onChange={(e) => setVcard((v) => ({ ...v, url: e.target.value }))}
                    />
                  </label>
                </div>
              )}
              {template === "email" && (
                <>
                  <label>
                    To
                    <input
                      className="aui-input"
                      value={email.to}
                      onChange={(e) => setEmail((v) => ({ ...v, to: e.target.value }))}
                      placeholder="hello@example.com"
                    />
                  </label>
                  <label>
                    Subject
                    <input
                      className="aui-input"
                      value={email.subject}
                      onChange={(e) => setEmail((v) => ({ ...v, subject: e.target.value }))}
                    />
                  </label>
                  <label>
                    Message
                    <textarea
                      className="aui-input"
                      rows={3}
                      value={email.body}
                      onChange={(e) => setEmail((v) => ({ ...v, body: e.target.value }))}
                    />
                  </label>
                </>
              )}
              {template === "sms" && (
                <>
                  <label>
                    Phone
                    <input
                      className="aui-input"
                      value={sms.phone}
                      onChange={(e) => setSms((v) => ({ ...v, phone: e.target.value }))}
                    />
                  </label>
                  <label>
                    Message
                    <textarea
                      className="aui-input"
                      rows={3}
                      value={sms.message}
                      onChange={(e) => setSms((v) => ({ ...v, message: e.target.value }))}
                    />
                  </label>
                </>
              )}
            </div>

            <div className="qr-style-grid">
              <label>
                Foreground
                <div className="qr-color-input">
                  <input
                    type="color"
                    value={fgColor}
                    onChange={(e) => setFgColor(e.target.value)}
                  />
                  <input
                    className="aui-input"
                    value={fgColor}
                    onChange={(e) => setFgColor(e.target.value)}
                  />
                </div>
              </label>
              <label>
                Background
                <div className="qr-color-input">
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                  />
                  <input
                    className="aui-input"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                  />
                </div>
              </label>
              <label>
                Error correction {logoPath ? "(H for logo)" : ""}
                <div className="segmented">
                  {(["L", "M", "Q", "H"] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      disabled={Boolean(logoPath)}
                      className={`segmented-btn ${(logoPath ? "H" : ecLevel) === lvl ? "is-active" : ""}`}
                      onClick={() => setEcLevel(lvl)}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </label>
              <label>
                Export size ({size}px)
                <input
                  className="media-range"
                  type="range"
                  min={256}
                  max={1024}
                  step={64}
                  value={size}
                  onChange={(e) => setSize(Number(e.target.value))}
                />
              </label>
              <label>
                Quiet margin ({margin})
                <input
                  className="media-range"
                  type="range"
                  min={0}
                  max={8}
                  step={1}
                  value={margin}
                  onChange={(e) => setMargin(Number(e.target.value))}
                />
              </label>
              <div className="qr-logo-row">
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    void api
                      .pickSingleImage("Choose Center Logo")
                      .then((p) => p && setLogoPath(p))
                      .catch((err) => onNotify("error", String(err)));
                  }}
                >
                  <ImagePlus size={13} /> {logoPath ? "Change logo" : "Add center logo"}
                </button>
                {logoPath && (
                  <button
                    type="button"
                    className="media-text-btn"
                    onClick={() => setLogoPath(null)}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            {contrast < 3.0 && (
              <div className="util-error" role="status">
                Low color contrast ({contrast.toFixed(1)}:1). Phones may struggle to scan this QR
                code.
              </div>
            )}

            <div className="qr-batch-box">
              <button
                type="button"
                className="media-text-btn"
                onClick={() => setBatchOpen((v) => !v)}
              >
                {batchOpen ? "Hide batch generator" : "Batch generate multiple QR codes…"}
              </button>
              {batchOpen && (
                <div className="qr-batch-body">
                  <textarea
                    className="aui-input"
                    rows={4}
                    placeholder={
                      "One per line: label, content\nmenu, https://example.com/menu\nguest-wifi, WIFI:T:WPA;S:Guest;P:pass;;"
                    }
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                  />
                  <div className="qr-row">
                    <div className="segmented">
                      {(["png", "svg"] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          className={`segmented-btn ${batchFormat === fmt ? "is-active" : ""}`}
                          onClick={() => setBatchFormat(fmt)}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="aui-btn aui-btn-primary aui-btn-sm"
                      disabled={batchBusy}
                      onClick={() => void handleSaveBatch()}
                    >
                      <FolderOpen size={13} /> {batchBusy ? "Generating…" : "Export batch"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          <aside className="qr-preview-panel">
            <div className="qr-preview-frame" style={{ background: bgColor }}>
              {result ? (
                <img src={result.pngDataUrl} alt="Generated QR code" />
              ) : genError ? (
                <span className="util-error">{genError}</span>
              ) : (
                <span className="util-pane-empty">Enter content to preview QR code.</span>
              )}
            </div>

            {result && (
              <>
                <small className="media-inspector-hint">
                  {result.moduleCount}×{result.moduleCount} modules · EC {result.ecLevel} · Contrast{" "}
                  {contrast.toFixed(1)}:1
                </small>
                <div className="qr-export-actions">
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => void handleCopyPng()}
                  >
                    <Copy size={13} /> Copy image
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => {
                      const arr = base64ToUint8Array(result.pngBase64);
                      downloadBlob(arr, "image/png", "qr-code.png");
                    }}
                  >
                    <Download size={13} /> PNG
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => downloadBlob(result.svg, "image/svg+xml", "qr-code.svg")}
                  >
                    <Download size={13} /> SVG
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(result.svg)
                        .then(() => onNotify("info", "SVG markup copied."));
                    }}
                  >
                    <Copy size={13} /> Copy SVG
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      ) : (
        <div className="qr-scan-shell">
          <div className={`qr-scan-actions ${isDragOver ? "is-drag-over" : ""}`}>
            <button
              type="button"
              className="aui-btn aui-btn-primary"
              disabled={scanning}
              onClick={() => {
                void api
                  .pickSingleImage("Select Image Containing QR Code")
                  .then((p) => {
                    if (p) void scanFile(p);
                  })
                  .catch((err) => onNotify("error", String(err)));
              }}
            >
              <Upload size={14} /> Open image
            </button>
            <button
              type="button"
              className="aui-btn"
              disabled={scanning}
              onClick={() => void handleScanClipboard()}
            >
              <ClipboardPaste size={14} /> Paste clipboard
            </button>
            <button
              type="button"
              className="aui-btn"
              disabled={scanning}
              onClick={() => void handleScanScreen()}
            >
              <ScanLine size={14} /> Capture screen region
            </button>
            <button
              type="button"
              className={`aui-btn ${camActive ? "aui-btn-danger" : ""}`}
              onClick={() => (camActive ? stopCamera() : void startCamera())}
            >
              {camActive ? <StopCircle size={14} /> : <Camera size={14} />}
              {camActive ? "Stop camera" : "Use camera"}
            </button>
          </div>

          {camActive && (
            <div className="qr-cam-preview">
              <video ref={videoRef} muted playsInline />
            </div>
          )}

          {scanResults.length > 0 && (
            <div className="qr-decoded-list">
              {scanResults.map((item, idx) => {
                const parsed = parseDecodedQr(item.text);
                return (
                  <div className="qr-decoded-card" key={`${idx}-${item.text.slice(0, 24)}`}>
                    <div className="qr-decoded-head">
                      <span className="qr-type-badge">{parsed.kind.toUpperCase()}</span>
                      <small>Version {item.version}</small>
                    </div>
                    <code className="qr-decoded-text">{item.text}</code>
                    <div className="qr-row">
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(item.text)
                            .then(() => onNotify("info", "Copied decoded text."));
                        }}
                      >
                        <Copy size={12} /> Copy
                      </button>
                      {parsed.kind === "url" && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-primary aui-btn-sm"
                          onClick={() => {
                            void api
                              .openExternalUrl(parsed.url)
                              .catch((err) => onNotify("error", String(err)));
                          }}
                        >
                          <ExternalLink size={12} /> Open URL
                        </button>
                      )}
                      {parsed.kind === "geo" && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-primary aui-btn-sm"
                          onClick={() => {
                            void api
                              .openExternalUrl(parsed.mapsUrl)
                              .catch((err) => onNotify("error", String(err)));
                          }}
                        >
                          <ExternalLink size={12} /> Open Map
                        </button>
                      )}
                      {parsed.kind === "wifi" && parsed.password && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-primary aui-btn-sm"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(parsed.password)
                              .then(() =>
                                onNotify("success", `Copied password for ${parsed.ssid}`),
                              );
                          }}
                        >
                          <Copy size={12} /> Copy Wi-Fi password
                        </button>
                      )}
                      {parsed.kind === "vcard" && (
                        <button
                          type="button"
                          className="aui-btn aui-btn-primary aui-btn-sm"
                          onClick={() =>
                            downloadBlob(
                              parsed.raw,
                              "text/vcard",
                              `${parsed.name || "contact"}.vcf`,
                            )
                          }
                        >
                          <Download size={12} /> Save .vcf
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {history.length > 0 && (
            <div className="qr-history">
              <div className="media-label-row">
                <strong>Recent scans ({history.length})</strong>
                <button type="button" className="media-text-btn" onClick={() => setHistory([])}>
                  <Trash2 size={12} /> Clear
                </button>
              </div>
              {history.map((h) => (
                <div className="qr-history-row" key={h.id}>
                  <code title={h.text}>{h.text}</code>
                  <small>
                    {h.source} · {new Date(h.timestamp).toLocaleTimeString()}
                  </small>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Copy"
                    onClick={() => void navigator.clipboard.writeText(h.text)}
                  >
                    <Copy size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
