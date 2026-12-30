import {
  ArrowLeftRight,
  Check,
  Copy,
  Image as ImageIcon,
  Palette,
  Pin,
  Pipette,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  contrastRatio,
  evaluateWcag,
  formatColorStrings,
  formatScaleAsCss,
  formatScaleAsJson,
  formatScaleAsTailwind,
  generateHarmonies,
  generateShadeScale,
  hexToRgb,
  parseColor,
  rgbToHex,
  suggestAccessibleColor,
} from "../../lib/colorUtils";
import { api } from "../../lib/tauri";
import { useLocal } from "../../lib/workbench";
import type { CursorPixelSample, ExtractedSwatch } from "../../types";

type ColorTab = "convert" | "contrast" | "scale" | "image";

interface ColorStudioToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

declare global {
  interface Window {
    EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
  }
}

export function ColorStudioTool({
  isDragOver,
  registerDropHandler,
  onNotify,
}: ColorStudioToolProps) {
  const [tab, setTab] = useState<ColorTab>("convert");
  const [hex, setHex] = useState("#3b82f6");
  const [rawInput, setRawInput] = useState("#3b82f6");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pinned, setPinned] = useLocal<string[]>("colorStudio.pinned", [
    "#3b82f6",
    "#10b981",
    "#f59e0b",
    "#ef4444",
    "#8b5cf6",
  ]);
  const [recent, setRecent] = useLocal<string[]>("colorStudio.recent", []);

  // Rust loupe fallback
  const [loupeActive, setLoupeActive] = useState(false);
  const [loupeSample, setLoupeSample] = useState<CursorPixelSample | null>(null);
  const loupeSampleRef = useRef<CursorPixelSample | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeTmpCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Contrast tab
  const [fgHex, setFgHex] = useState("#f8fafc");
  const [bgHex, setBgHex] = useState("#1e293b");

  // Gradient builder
  const [gradType, setGradType] = useState<"linear" | "radial">("linear");
  const [gradAngle, setGradAngle] = useState(135);
  const [gradStopA, setGradStopA] = useState("#3b82f6");
  const [gradStopB, setGradStopB] = useState("#8b5cf6");

  // Image palette tab
  const [extracted, setExtracted] = useState<ExtractedSwatch[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [sourceImageName, setSourceImageName] = useState<string | null>(null);

  const rgb = useMemo(() => hexToRgb(hex) ?? { r: 59, g: 130, b: 246 }, [hex]);
  const formats = useMemo(() => formatColorStrings(rgb), [rgb]);
  const scale = useMemo(() => generateShadeScale(rgb), [rgb]);
  const harmonies = useMemo(() => generateHarmonies(rgb), [rgb]);

  const fgRgb = useMemo(() => parseColor(fgHex) ?? { r: 248, g: 250, b: 252 }, [fgHex]);
  const bgRgb = useMemo(() => parseColor(bgHex) ?? { r: 30, g: 41, b: 59 }, [bgHex]);
  const fgPickerHex = useMemo(() => rgbToHex(fgRgb), [fgRgb]);
  const bgPickerHex = useMemo(() => rgbToHex(bgRgb), [bgRgb]);
  const wcag = useMemo(() => evaluateWcag(fgRgb, bgRgb), [fgRgb, bgRgb]);

  const commitColor = useCallback(
    (nextHex: string) => {
      const parsed = hexToRgb(nextHex);
      if (!parsed) return;
      const norm = rgbToHex(parsed);
      setHex(norm);
      setRawInput(norm);
      setRecent((prev) => [norm, ...prev.filter((c) => c !== norm)].slice(0, 12));
    },
    [setRecent],
  );

  const copyValue = useCallback(
    (key: string, value: string) => {
      void navigator.clipboard
        .writeText(value)
        .then(() => {
          setCopiedKey(key);
          onNotify("info", `Copied ${value}`);
          window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
        })
        .catch(() => onNotify("error", "Could not copy to clipboard"));
    },
    [onNotify],
  );

  const handleNativePick = async () => {
    if (window.EyeDropper) {
      try {
        const res = await new window.EyeDropper().open();
        if (res?.sRGBHex) {
          commitColor(res.sRGBHex);
          copyValue("hex", res.sRGBHex.toLowerCase());
        }
      } catch {
        // User cancelled Escape
      }
      return;
    }
    setLoupeActive(true);
  };

  useEffect(() => {
    if (!loupeActive) return;
    let active = true;
    let inFlight = false;
    const id = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void api
        .getCursorPixel()
        .then((sample) => {
          if (!active) return;
          loupeSampleRef.current = sample;
          setLoupeSample(sample);
          const canvas = loupeCanvasRef.current;
          const ctx = canvas?.getContext("2d");
          if (canvas && ctx && sample.patchRgba.length === sample.patchSize * sample.patchSize * 4) {
            const imgData = new ImageData(
              new Uint8ClampedArray(sample.patchRgba),
              sample.patchSize,
              sample.patchSize,
            );
            ctx.imageSmoothingEnabled = false;
            if (!loupeTmpCanvasRef.current) {
              loupeTmpCanvasRef.current = document.createElement("canvas");
            }
            const tmp = loupeTmpCanvasRef.current;
            if (tmp.width !== sample.patchSize || tmp.height !== sample.patchSize) {
              tmp.width = sample.patchSize;
              tmp.height = sample.patchSize;
            }
            tmp.getContext("2d")?.putImageData(imgData, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
            const cell = canvas.width / sample.patchSize;
            const mid = Math.floor(sample.patchSize / 2) * cell;
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2;
            ctx.strokeRect(mid, mid, cell, cell);
            ctx.strokeStyle = "#000000";
            ctx.lineWidth = 1;
            ctx.strokeRect(mid - 1, mid - 1, cell + 2, cell + 2);
          }
        })
        .catch((err) => {
          if (active) {
            setLoupeActive(false);
            onNotify("error", String(err));
          }
        })
        .finally(() => {
          inFlight = false;
        });
    }, 65);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLoupeActive(false);
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        const latest = loupeSampleRef.current;
        if (latest) {
          commitColor(latest.hex);
          copyValue("hex", latest.hex);
        }
        setLoupeActive(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      active = false;
      window.clearInterval(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [commitColor, copyValue, loupeActive, onNotify]);

  const extractFromPath = useCallback(
    async (path: string) => {
      setExtracting(true);
      try {
        const swatches = await api.extractImagePalette({ path, count: 8 });
        setExtracted(swatches);
        setSourceImageName(path.split(/[\\/]/).pop() ?? path);
        setTab("image");
        if (swatches[0]) commitColor(swatches[0].hex);
      } catch (err) {
        onNotify("error", String(err));
      } finally {
        setExtracting(false);
      }
    },
    [commitColor, onNotify],
  );

  useEffect(() => {
    registerDropHandler((paths) => {
      if (paths[0]) void extractFromPath(paths[0]);
    });
  }, [extractFromPath, registerDropHandler]);

  const handlePasteImage = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (imgType) {
          const blob = await item.getType(imgType);
          const reader = new FileReader();
          reader.onload = async () => {
            if (typeof reader.result !== "string") return;
            setExtracting(true);
            try {
              const swatches = await api.extractImagePalette({
                imageBase64: reader.result,
                count: 8,
              });
              setExtracted(swatches);
              setSourceImageName("Clipboard image");
              if (swatches[0]) commitColor(swatches[0].hex);
            } catch (err) {
              onNotify("error", String(err));
            } finally {
              setExtracting(false);
            }
          };
          reader.readAsDataURL(blob);
          return;
        }
      }
      onNotify("info", "No image found in clipboard.");
    } catch {
      onNotify("error", "Clipboard image read failed.");
    }
  };

  const gradientCss =
    gradType === "linear"
      ? `linear-gradient(${gradAngle}deg, ${gradStopA}, ${gradStopB})`
      : `radial-gradient(circle, ${gradStopA}, ${gradStopB})`;

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Color Studio</h2>
          <p>Screen eyedropper, OKLCH/Tailwind conversion, WCAG contrast, and image palettes.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="Color Studio sections">
          {(
            [
              ["convert", "Converter", Pipette],
              ["contrast", "Contrast", ArrowLeftRight],
              ["scale", "Scale & Grad", Sparkles],
              ["image", "From Image", ImageIcon],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`segmented-btn ${tab === id ? "is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
      </header>

      <div className="color-picker-bar">
        <div className="color-swatch-preview" style={{ background: hex }}>
          <input
            type="color"
            value={hex}
            aria-label="Pick active color"
            onChange={(e) => commitColor(e.target.value)}
          />
        </div>
        <input
          className="aui-input term-mono-input color-raw-input"
          value={rawInput}
          placeholder="#3b82f6, rgb(...), hsl(...), oklch(...)"
          onChange={(e) => {
            setRawInput(e.target.value);
            const parsed = parseColor(e.target.value);
            if (parsed) setHex(rgbToHex(parsed));
          }}
          onBlur={() => setRawInput(hex)}
        />
        <button
          type="button"
          className="aui-btn aui-btn-primary aui-btn-sm"
          onClick={() => void handleNativePick()}
        >
          <Pipette size={13} /> Pick from screen
        </button>
        <button
          type="button"
          className={`aui-btn aui-btn-sm ${loupeActive ? "aui-btn-danger" : ""}`}
          onClick={() => setLoupeActive((v) => !v)}
          title="Sample pixel under cursor with zoomed Rust loupe (Space to pick)"
        >
          {loupeActive ? "Stop loupe (Esc)" : "Rust loupe"}
        </button>
        <button
          type="button"
          className="aui-btn aui-btn-sm"
          onClick={() =>
            setPinned((prev) => (prev.includes(hex) ? prev.filter((c) => c !== hex) : [hex, ...prev]))
          }
        >
          <Pin size={13} /> {pinned.includes(hex) ? "Unpin" : "Pin"}
        </button>
      </div>

      {loupeActive && (
        <div className="color-loupe-banner">
          <canvas ref={loupeCanvasRef} width={110} height={110} className="color-loupe-canvas" />
          <div>
            <strong>{loupeSample?.hex ?? "Move cursor…"}</strong>
            <small>
              {loupeSample ? `(${loupeSample.x}, ${loupeSample.y}) · ` : ""}Press Space or Enter to
              pick · Esc to cancel
            </small>
            {loupeSample && (
              <button
                type="button"
                className="aui-btn aui-btn-primary aui-btn-sm"
                onClick={() => {
                  commitColor(loupeSample.hex);
                  copyValue("hex", loupeSample.hex);
                  setLoupeActive(false);
                }}
              >
                Capture {loupeSample.hex}
              </button>
            )}
          </div>
        </div>
      )}

      {tab === "convert" && (
        <div className="color-panel">
          <div className="color-format-grid">
            {(
              [
                ["hex", "HEX", formats.hex],
                ["rgb", "RGB", formats.rgb],
                ["hsl", "HSL", formats.hsl],
                ["oklch", "OKLCH", formats.oklch],
                ["cmyk", "CMYK", formats.cmyk],
                ["tw", "Nearest Tailwind", formats.tailwind.name],
              ] as const
            ).map(([key, label, value]) => (
              <button
                key={key}
                type="button"
                className="color-format-card"
                onClick={() => copyValue(key, value)}
              >
                <div className="color-format-head">
                  <small>{label}</small>
                  {copiedKey === key ? <Check size={12} /> : <Copy size={12} />}
                </div>
                <code>
                  {key === "tw" && (
                    <span
                      className="color-inline-dot"
                      style={{ background: formats.tailwind.hex }}
                    />
                  )}
                  {value}
                </code>
              </button>
            ))}
          </div>

          <div className="pdf-options-card">
            <div className="color-strip-head">
              <strong>Pinned swatches</strong>
              <small>Click to select · saved locally</small>
            </div>
            <div className="color-swatch-strip">
              {pinned.map((c) => (
                <div key={c} className="color-chip-wrap">
                  <button
                    type="button"
                    className={`color-chip ${hex === c ? "is-active" : ""}`}
                    style={{ background: c }}
                    title={c}
                    onClick={() => commitColor(c)}
                  />
                  <button
                    type="button"
                    className="color-chip-remove"
                    aria-label={`Unpin ${c}`}
                    onClick={() => setPinned((prev) => prev.filter((x) => x !== c))}
                  >
                    <Trash2 size={9} />
                  </button>
                </div>
              ))}
            </div>

            {recent.length > 0 && (
              <>
                <div className="color-strip-head">
                  <strong>Recent</strong>
                  <button type="button" className="media-text-btn" onClick={() => setRecent([])}>
                    Clear
                  </button>
                </div>
                <div className="color-swatch-strip">
                  {recent.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="color-chip"
                      style={{ background: c }}
                      title={c}
                      onClick={() => commitColor(c)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === "contrast" && (
        <div className="color-panel">
          <div className="pdf-options-card">
            <div className="color-contrast-controls">
              <label className="pdf-field">
                Foreground (text)
                <div className="color-mini-input">
                  <input
                    type="color"
                    value={fgPickerHex}
                    onChange={(e) => setFgHex(e.target.value)}
                  />
                  <input
                    className="aui-input term-mono-input"
                    value={fgHex}
                    placeholder="#f8fafc or rgb(...)"
                    onChange={(e) => setFgHex(e.target.value)}
                    onBlur={() => setFgHex(fgPickerHex)}
                  />
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => setFgHex(hex)}
                  >
                    Use active
                  </button>
                </div>
              </label>

              <button
                type="button"
                className="aui-icon-btn color-swap-btn"
                title="Swap colors"
                onClick={() => {
                  setFgHex(bgPickerHex);
                  setBgHex(fgPickerHex);
                }}
              >
                <ArrowLeftRight size={15} />
              </button>

              <label className="pdf-field">
                Background
                <div className="color-mini-input">
                  <input
                    type="color"
                    value={bgPickerHex}
                    onChange={(e) => setBgHex(e.target.value)}
                  />
                  <input
                    className="aui-input term-mono-input"
                    value={bgHex}
                    placeholder="#1e293b or oklch(...)"
                    onChange={(e) => setBgHex(e.target.value)}
                    onBlur={() => setBgHex(bgPickerHex)}
                  />
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => setBgHex(hex)}
                  >
                    Use active
                  </button>
                </div>
              </label>
            </div>

            <div
              className="color-contrast-preview"
              style={{ background: bgPickerHex, color: fgPickerHex }}
            >
              <span className="color-contrast-ratio">{wcag.ratio.toFixed(2)}:1</span>
              <h3>Readable heading sample</h3>
              <p>
                Body text preview at normal size. Good contrast keeps interfaces effortless to read
                in daylight and late at night.
              </p>
              <button
                type="button"
                className="color-contrast-sample-btn"
                style={{ borderColor: fgPickerHex, color: fgPickerHex }}
              >
                UI Component Outline
              </button>
            </div>

            <div className="color-wcag-badges">
              <span className={`wcag-pill ${wcag.aaNormal ? "is-pass" : "is-fail"}`}>
                AA Normal (4.5:1) · {wcag.aaNormal ? "Pass" : "Fail"}
              </span>
              <span className={`wcag-pill ${wcag.aaaNormal ? "is-pass" : "is-fail"}`}>
                AAA Normal (7:1) · {wcag.aaaNormal ? "Pass" : "Fail"}
              </span>
              <span className={`wcag-pill ${wcag.aaLarge ? "is-pass" : "is-fail"}`}>
                AA Large (3:1) · {wcag.aaLarge ? "Pass" : "Fail"}
              </span>
              <span className={`wcag-pill ${wcag.aaUi ? "is-pass" : "is-fail"}`}>
                UI (3:1) · {wcag.aaUi ? "Pass" : "Fail"}
              </span>
            </div>

            {!wcag.aaaNormal && (
              <div className="pdf-panel-toolbar">
                {!wcag.aaNormal && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => {
                      const fixed = suggestAccessibleColor(fgRgb, bgRgb, 4.5);
                      setFgHex(rgbToHex(fixed));
                      onNotify(
                        "success",
                        `Adjusted FG to ${rgbToHex(fixed)} (${contrastRatio(fixed, bgRgb).toFixed(2)}:1)`,
                      );
                    }}
                  >
                    Auto-fix FG to AA (4.5:1)
                  </button>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    const fixed = suggestAccessibleColor(fgRgb, bgRgb, 7.0);
                    setFgHex(rgbToHex(fixed));
                    onNotify(
                      "success",
                      `Adjusted FG to ${rgbToHex(fixed)} (${contrastRatio(fixed, bgRgb).toFixed(2)}:1)`,
                    );
                  }}
                >
                  Auto-fix FG to AAA (7:1)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "scale" && (
        <div className="color-panel">
          <div className="pdf-options-card">
            <div className="color-strip-head">
              <strong>
                <Palette size={14} /> OKLCH Shade Ramp (50–950)
              </strong>
              <div className="pdf-panel-toolbar">
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => copyValue("css", formatScaleAsCss(scale))}
                >
                  Copy CSS
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => copyValue("tw-theme", formatScaleAsTailwind(scale))}
                >
                  Copy Tailwind v4
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => copyValue("json", formatScaleAsJson(scale))}
                >
                  Copy JSON
                </button>
              </div>
            </div>
            <div className="color-ramp-grid">
              {scale.map((s) => (
                <button
                  key={s.step}
                  type="button"
                  className="color-ramp-cell"
                  style={{ background: s.hex }}
                  onClick={() => {
                    commitColor(s.hex);
                    copyValue(`ramp-${s.step}`, s.hex);
                  }}
                >
                  <span style={{ color: s.step >= 500 ? "#fff" : "#0f172a" }}>{s.step}</span>
                  <small style={{ color: s.step >= 500 ? "#e2e8f0" : "#334155" }}>{s.hex}</small>
                </button>
              ))}
            </div>

            <div className="color-harmonies-grid">
              {harmonies.map((h) => (
                <div key={h.label} className="color-harmony-card">
                  <small>{h.label}</small>
                  <div className="color-harmony-row">
                    {h.hexes.map((c, idx) => (
                      <button
                        key={`${h.label}-${idx}`}
                        type="button"
                        style={{ background: c }}
                        title={`Copy ${c}`}
                        onClick={() => {
                          commitColor(c);
                          copyValue(`harm-${h.label}-${idx}`, c);
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pdf-options-card">
            <div className="color-strip-head">
              <strong>CSS Gradient Builder</strong>
              <button
                type="button"
                className="aui-btn aui-btn-primary aui-btn-sm"
                onClick={() => copyValue("grad", `background: ${gradientCss};`)}
              >
                <Copy size={12} /> Copy CSS
              </button>
            </div>
            <div className="color-gradient-preview" style={{ background: gradientCss }} />
            <div className="pdf-panel-toolbar">
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${gradType === "linear" ? "is-active" : ""}`}
                  onClick={() => setGradType("linear")}
                >
                  Linear
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${gradType === "radial" ? "is-active" : ""}`}
                  onClick={() => setGradType("radial")}
                >
                  Radial
                </button>
              </div>
              <input
                type="color"
                value={gradStopA}
                onChange={(e) => setGradStopA(e.target.value)}
              />
              <input
                type="color"
                value={gradStopB}
                onChange={(e) => setGradStopB(e.target.value)}
              />
              {gradType === "linear" && (
                <label className="pdf-inline-slider">
                  {gradAngle}°
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={gradAngle}
                    onChange={(e) => setGradAngle(Number(e.target.value))}
                  />
                </label>
              )}
              <code className="grow">{gradientCss}</code>
            </div>
          </div>
        </div>
      )}

      {tab === "image" && (
        <div className="color-panel">
          <div className="pdf-panel-toolbar">
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={extracting}
              onClick={() =>
                void api.pickSingleImage("Pick image to extract palette").then((p) => {
                  if (p) void extractFromPath(p);
                })
              }
            >
              <Upload size={13} /> Choose image
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={extracting}
              onClick={() => void handlePasteImage()}
            >
              Paste from clipboard
            </button>
            <div className="grow" />
            {extracted.length > 0 && (
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() =>
                  copyValue(
                    "img-pal",
                    `:root {\n${extracted.map((s, i) => `  --palette-${i + 1}: ${s.hex};`).join("\n")}\n}`,
                  )
                }
              >
                <Copy size={12} /> Copy CSS vars
              </button>
            )}
          </div>

          {extracted.length === 0 ? (
            <button
              type="button"
              className={`media-dropzone pdf-compact-drop ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() =>
                void api.pickSingleImage("Pick image to extract palette").then((p) => {
                  if (p) void extractFromPath(p);
                })
              }
            >
              <span className="media-dropzone-icon">
                <ImageIcon size={26} />
              </span>
              <span className="media-dropzone-copy">
                <strong>{extracting ? "Extracting palette…" : "Drop or choose an image"}</strong>
                <small>Pure-Rust median-cut quantization runs offline in milliseconds</small>
              </span>
            </button>
          ) : (
            <div className="pdf-options-card">
              <div className="color-strip-head">
                <strong>{sourceImageName ?? "Extracted Palette"}</strong>
                <small>Click any swatch to select &amp; copy</small>
              </div>
              <div className="color-extracted-grid">
                {extracted.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    className="color-extracted-card"
                    onClick={() => {
                      commitColor(s.hex);
                      copyValue(`ext-${s.hex}`, s.hex);
                    }}
                  >
                    <span className="color-extracted-swatch" style={{ background: s.hex }} />
                    <code>{s.hex}</code>
                    <small>{s.percent.toFixed(1)}%</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
