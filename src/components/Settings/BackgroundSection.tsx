import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, RotateCcw, Sparkles, Trash2, Upload } from "lucide-react";
import {
  BACKGROUND_ANIMATION_PRESETS,
  formatFileSize,
  isDefaultBackdropConfig,
  isSafeImageDataUrl,
  MAX_ANIM_INTENSITY,
  MAX_IMAGE_BLUR,
  MAX_IMAGE_OPACITY,
  MIN_ANIM_INTENSITY,
  MIN_IMAGE_BLUR,
  MIN_IMAGE_OPACITY,
  type BackdropConfig,
  type BackgroundAnimationSpeed,
  type BackgroundFit,
} from "../../lib/backdrop";
import type { AppBackgroundImage } from "../../types";

interface BackgroundSectionProps {
  config: BackdropConfig;
  image: AppBackgroundImage | null;
  uploading: boolean;
  error: string | null;
  onUpdateConfig: (patch: Partial<BackdropConfig>) => void;
  onPickImage: () => Promise<void>;
  onDropPath: (path: string) => Promise<void>;
  onDropFile: (file: File) => Promise<void>;
  onRemoveImage: () => Promise<void>;
  onResetBackdrop: () => Promise<void>;
}

const FIT_OPTIONS: readonly { id: BackgroundFit; label: string }[] = [
  { id: "cover", label: "Cover" },
  { id: "contain", label: "Contain" },
  { id: "tile", label: "Tile" },
];

const SPEED_OPTIONS: readonly { id: BackgroundAnimationSpeed; label: string }[] = [
  { id: "slow", label: "Slow" },
  { id: "normal", label: "Normal" },
  { id: "fast", label: "Fast" },
];

export function BackgroundSection({
  config,
  image,
  uploading,
  error,
  onUpdateConfig,
  onPickImage,
  onDropPath,
  onDropFile,
  onRemoveImage,
  onResetBackdrop,
}: BackgroundSectionProps) {
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropzoneRef = useRef<HTMLDivElement>(null);
  const dropPathRef = useRef(onDropPath);
  dropPathRef.current = onDropPath;

  const canReset = Boolean(image) || !isDefaultBackdropConfig(config);
  const safeThumbUrl = useMemo(
    () => (image && isSafeImageDataUrl(image.dataUrl) ? image.dataUrl : null),
    [image?.dataUrl],
  );
  const imageControlsDisabled = !config.imageEnabled;

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const isInsideDropzone = (pos?: { x: number; y: number }) => {
      const el = dropzoneRef.current;
      if (!el || !pos) return false;
      const dpr = window.devicePixelRatio || 1;
      const x = pos.x / dpr;
      const y = pos.y / dpr;
      const rect = el.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    try {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setDragOver(isInsideDropzone(payload.position));
          } else if (payload.type === "leave") {
            setDragOver(false);
          } else if (payload.type === "drop") {
            setDragOver(false);
            if (!isInsideDropzone(payload.position)) return;
            const firstPath = payload.paths[0];
            if (firstPath) {
              void dropPathRef.current(firstPath);
            }
          }
        })
        .then((fn) => {
          if (active) unlisten = fn;
          else fn();
        })
        .catch(() => undefined);
    } catch {
      // Ignore outside Tauri runtime (e.g. plain browser)
    }
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleChooseClick = async () => {
    if (uploading) return;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      await onPickImage();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void onDropFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void onDropFile(file);
  };

  return (
    <div className="aui-card">
      <div className="aui-card-header">
        <div>
          <h3 className="aui-card-title">Background &amp; Light Animations</h3>
          <p className="aui-card-desc">
            Upload a local background image and layer subtle GPU-accelerated ambient light presets
            behind your workspace.
          </p>
        </div>
        {canReset && (
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => void onResetBackdrop()}
          >
            <RotateCcw size={13} />
            Reset
          </button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        hidden
        onChange={handleFileInputChange}
      />

      <div className="settings-row settings-row-stacked">
        <div className="settings-row-info">
          <div className="settings-row-title">Background Image</div>
          <div className="settings-row-desc">
            PNG, JPEG, WebP, GIF, or BMP up to 25 MB. Image file stays local on this device; fit,
            visibility, blur, and animation settings sync per OS.
          </div>
        </div>

        <div
          ref={dropzoneRef}
          className={`bg-upload-dropzone ${dragOver ? "is-drag-over" : ""} ${image ? "has-image" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragOver(false);
            }
          }}
          onDrop={handleDrop}
        >
          {image ? (
            <div className="bg-upload-preview">
              <div
                className="bg-upload-thumb"
                style={safeThumbUrl ? { backgroundImage: `url("${safeThumbUrl}")` } : undefined}
                aria-hidden="true"
              />
              <div className="bg-upload-meta">
                <div className="bg-upload-name" title={image.fileName}>
                  {image.fileName}
                </div>
                <div className="bg-upload-sub">
                  {image.width} × {image.height} · {formatFileSize(image.sizeBytes)}
                </div>
              </div>
              <div className="bg-upload-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.imageEnabled}
                  aria-label="Enable background image"
                  className={`aui-switch ${config.imageEnabled ? "is-on" : ""}`}
                  onClick={() => onUpdateConfig({ imageEnabled: !config.imageEnabled })}
                />
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={uploading}
                  onClick={() => void handleChooseClick()}
                >
                  <Upload size={13} />
                  {uploading ? "Uploading…" : "Change"}
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm aui-btn-danger"
                  disabled={uploading}
                  aria-label="Remove background image"
                  onClick={() => void onRemoveImage()}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="bg-upload-empty"
              disabled={uploading}
              onClick={() => void handleChooseClick()}
            >
              <span className="bg-upload-icon" aria-hidden="true">
                <ImagePlus size={18} />
              </span>
              <span className="bg-upload-empty-title">
                {uploading ? "Processing image…" : "Click to upload or drag an image here"}
              </span>
              <span className="bg-upload-empty-sub">
                Large images are automatically resized to 2560px for crisp, fast rendering
              </span>
            </button>
          )}
        </div>

        {error && (
          <div className="bg-upload-error" role="alert">
            {error}
          </div>
        )}
      </div>

      {image && (
        <>
          <div className={`settings-row ${imageControlsDisabled ? "is-disabled-row" : ""}`}>
            <div className="settings-row-info">
              <div className="settings-row-title">Image Fit</div>
              <div className="settings-row-desc">
                Choose how the background image fills the window.
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Background image fit">
              {FIT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={imageControlsDisabled}
                  className={`segmented-btn ${config.imageFit === opt.id ? "is-active" : ""}`}
                  aria-pressed={config.imageFit === opt.id}
                  onClick={() => onUpdateConfig({ imageFit: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className={`settings-row ${imageControlsDisabled ? "is-disabled-row" : ""}`}>
            <div className="settings-row-info">
              <div className="settings-row-title">
                Image Visibility ({Math.round(config.imageOpacity * 100)}%)
              </div>
              <div className="settings-row-desc">
                Balance wallpaper presence against text contrast.
              </div>
            </div>
            <input
              type="range"
              aria-label="Background image visibility"
              aria-valuetext={`${Math.round(config.imageOpacity * 100)}%`}
              disabled={imageControlsDisabled}
              min={MIN_IMAGE_OPACITY}
              max={MAX_IMAGE_OPACITY}
              step={0.01}
              value={config.imageOpacity}
              onChange={(e) => onUpdateConfig({ imageOpacity: Number(e.target.value) })}
            />
          </div>

          <div className={`settings-row ${imageControlsDisabled ? "is-disabled-row" : ""}`}>
            <div className="settings-row-info">
              <div className="settings-row-title">Background Blur ({config.imageBlur}px)</div>
              <div className="settings-row-desc">
                Soften busy photos so notes and code stay easy to read.
              </div>
            </div>
            <input
              type="range"
              aria-label="Background image blur"
              aria-valuetext={`${config.imageBlur} pixels`}
              disabled={imageControlsDisabled}
              min={MIN_IMAGE_BLUR}
              max={MAX_IMAGE_BLUR}
              step={1}
              value={config.imageBlur}
              onChange={(e) => onUpdateConfig({ imageBlur: Number(e.target.value) })}
            />
          </div>
        </>
      )}

      <div className="settings-row settings-row-stacked">
        <div className="settings-row-info">
          <div className="settings-row-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={14} aria-hidden="true" />
            Preset Light Animations
          </div>
          <div className="settings-row-desc">
            Ambient light effects adapt automatically to your active theme accent color. Respects
            system reduced-motion preferences.
          </div>
        </div>

        <div className="bg-anim-grid" role="group" aria-label="Preset light animations">
          {BACKGROUND_ANIMATION_PRESETS.map((preset) => {
            const isSelected = config.animation === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isSelected}
                className={`bg-anim-card ${isSelected ? "is-selected" : ""}`}
                onClick={() => onUpdateConfig({ animation: preset.id })}
              >
                <span className="bg-anim-preview" data-anim={preset.id} aria-hidden="true">
                  {preset.id !== "none" && (
                    <>
                      <span className="app-backdrop-layer app-backdrop-layer-1" />
                      <span className="app-backdrop-layer app-backdrop-layer-2" />
                      <span className="app-backdrop-layer app-backdrop-layer-3" />
                    </>
                  )}
                </span>
                <span className="bg-anim-label">{preset.label}</span>
                <span className="bg-anim-desc">{preset.description}</span>
              </button>
            );
          })}
        </div>
      </div>

      {config.animation !== "none" && (
        <>
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Animation Speed</div>
              <div className="settings-row-desc">
                Adjust how calmly the background light glides.
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Light animation speed">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`segmented-btn ${config.animationSpeed === opt.id ? "is-active" : ""}`}
                  aria-pressed={config.animationSpeed === opt.id}
                  onClick={() => onUpdateConfig({ animationSpeed: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">
                Light Intensity ({Math.round(config.animationIntensity * 100)}%)
              </div>
              <div className="settings-row-desc">
                Control the brightness of the ambient light preset.
              </div>
            </div>
            <input
              type="range"
              aria-label="Light animation intensity"
              aria-valuetext={`${Math.round(config.animationIntensity * 100)}%`}
              min={MIN_ANIM_INTENSITY}
              max={MAX_ANIM_INTENSITY}
              step={0.01}
              value={config.animationIntensity}
              onChange={(e) => onUpdateConfig({ animationIntensity: Number(e.target.value) })}
            />
          </div>
        </>
      )}
    </div>
  );
}
