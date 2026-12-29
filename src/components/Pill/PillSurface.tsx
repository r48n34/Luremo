import {
  Fragment,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Music2 } from "lucide-react";
import { AI_USAGE_ENABLED } from "../../lib/featureFlags";
import {
  buildOrderedPillSlots,
  busiestDiskPercent,
  formatPillSpeed,
  formatPillTime,
  formatPillUptime,
  loadPulseLevel,
} from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillItemId,
  PillMediaSnapshot,
  PillNoticeEvent,
} from "../../types";

export interface PillSurfaceProps {
  config: PillConfig;
  stats: MachineStats | null;
  usage: PillAiUsageSummary | null;
  media?: PillMediaSnapshot | null;
  notice?: PillNoticeEvent | null;
  now: Date;
  pillRef?: Ref<HTMLDivElement>;
  onPointerDown?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: PointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture?: (e: PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  onNoticeClick?: (notice: PillNoticeEvent) => void;
  onAiDoubleClick?: (e: MouseEvent) => void;
  interactive?: boolean;
}

export function pillStageStyleVars(_config: PillConfig, stats: MachineStats | null): CSSProperties {
  return {
    "--pill-opacity": "1",
    "--pill-load": String(loadPulseLevel(stats)),
  } as CSSProperties;
}

function loadTone(pct: number | null): "" | "is-warn" | "is-crit" {
  if (pct === null || !Number.isFinite(pct)) return "";
  if (pct >= 85) return "is-crit";
  if (pct >= 72) return "is-warn";
  return "";
}

function loadBarColor(pct: number | null): string {
  if (pct !== null && pct >= 85) return "var(--pill-crit)";
  if (pct !== null && pct >= 72) return "var(--pill-warn)";
  return "var(--pill-bar)";
}

export function PillSurface({
  config,
  stats,
  usage,
  media = null,
  notice = null,
  now,
  pillRef,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onDoubleClick,
  onNoticeClick,
  onAiDoubleClick,
  interactive = true,
}: PillSurfaceProps) {
  const ramPct = stats && stats.total > 0 ? Math.round((stats.used / stats.total) * 100) : null;
  const diskPct = busiestDiskPercent(stats);
  const peakLoad = Math.max(stats?.cpu ?? 0, ramPct ?? 0);
  const statusTone = peakLoad >= 85 ? "is-crit" : peakLoad >= 72 ? "is-warn" : "is-ok";

  const iconSize = config.size === "compact" ? 14 : config.size === "large" ? 18 : 16;
  const slots = buildOrderedPillSlots(config.items, config.itemOrder);

  const renderStackedMetric = (id: PillItemId): ReactNode => {
    switch (id) {
      case "cpu": {
        const cpuVal = stats ? Math.max(0, Math.min(100, stats.cpu)) : 0;
        const tone = loadTone(stats ? stats.cpu : null);
        return (
          <span key="cpu" className="pill-metric-wrap">
            <span className="pill-metric-line">
              <span className="pill-label is-cpu">CPU</span>
              <span className={`pill-value is-pct ${tone}`}>
                {stats ? `${Math.round(stats.cpu)}%` : "—"}
              </span>
            </span>
            {config.showMiniBars && (
              <span className="pill-mini-track" aria-hidden="true">
                <span
                  className="pill-mini-fill"
                  style={{ width: `${cpuVal}%`, background: loadBarColor(stats ? stats.cpu : null) }}
                />
              </span>
            )}
          </span>
        );
      }
      case "gpu": {
        const gpuVal = stats && stats.gpu !== null ? Math.max(0, Math.min(100, stats.gpu)) : 0;
        const tone = loadTone(stats ? stats.gpu : null);
        return (
          <span key="gpu" className="pill-metric-wrap">
            <span className="pill-metric-line">
              <span className="pill-label is-gpu">GPU</span>
              <span className={`pill-value is-pct ${tone}`}>
                {stats && stats.gpu !== null ? `${Math.round(stats.gpu)}%` : "—"}
              </span>
            </span>
            {config.showMiniBars && (
              <span className="pill-mini-track" aria-hidden="true">
                <span
                  className="pill-mini-fill"
                  style={{ width: `${gpuVal}%`, background: loadBarColor(stats ? stats.gpu : null) }}
                />
              </span>
            )}
          </span>
        );
      }
      case "memory": {
        const tone = loadTone(ramPct);
        return (
          <span key="memory" className="pill-metric-wrap">
            <span className="pill-metric-line">
              <span className="pill-label is-ram">RAM</span>
              <span className={`pill-value is-pct ${tone}`}>
                {ramPct !== null ? `${ramPct}%` : "—"}
              </span>
            </span>
            {config.showMiniBars && (
              <span className="pill-mini-track" aria-hidden="true">
                <span
                  className="pill-mini-fill"
                  style={{
                    width: `${ramPct !== null ? Math.max(0, Math.min(100, ramPct)) : 0}%`,
                    background: loadBarColor(ramPct),
                  }}
                />
              </span>
            )}
          </span>
        );
      }
      case "networkUp":
        return (
          <span key="networkUp" className="pill-metric-line">
            <span className="pill-label is-up" aria-label="Upload">
              ↑
            </span>
            <span className="pill-value is-speed">{stats ? formatPillSpeed(stats.up) : "—"}</span>
          </span>
        );
      default:
        return null;
    }
  };

  const renderSingleItem = (id: PillItemId): ReactNode => {
    switch (id) {
      case "clock":
        return <span className="pill-clock">{formatPillTime(now, config.use24Hour)}</span>;
      case "cpu":
      case "gpu":
      case "memory":
      case "networkUp":
        return <span className="pill-stack">{renderStackedMetric(id)}</span>;
      case "networkDown":
        return (
          <span className="pill-download-block">
            <span className="pill-metric-line">
              <span className="pill-label is-down" aria-label="Download">
                ↓
              </span>
              <span className="pill-value is-speed-lg">
                {stats ? formatPillSpeed(stats.down) : "—"}
              </span>
            </span>
          </span>
        );
      case "storage": {
        const dVal = diskPct !== null ? Math.max(0, Math.min(100, diskPct)) : 0;
        const tone = loadTone(diskPct);
        return (
          <span className="pill-single-metric">
            <span className="pill-label is-disk">Disk</span>
            <span className={`pill-value is-pct ${tone}`}>
              {diskPct !== null ? `${Math.round(diskPct)}%` : "—"}
            </span>
            {config.showMiniBars && (
              <span className="pill-mini-track" aria-hidden="true">
                <span
                  className="pill-mini-fill"
                  style={{ width: `${dVal}%`, background: loadBarColor(diskPct) }}
                />
              </span>
            )}
          </span>
        );
      }
      case "uptime":
        return (
          <span className="pill-single-metric">
            <span className="pill-label is-uptime">Up</span>
            <span className="pill-value is-uptime">
              {stats ? formatPillUptime(stats.uptime) : "—"}
            </span>
          </span>
        );
      case "aiUsage":
        if (!AI_USAGE_ENABLED) return null;
        return (
          <span
            className={`pill-ai-chip ${usage?.alertLevel === "critical" ? "is-critical" : usage?.alertLevel === "warning" ? "is-warning" : ""}`}
            title={usage?.title ?? "Double-click to open AI usage"}
            onDoubleClick={onAiDoubleClick}
          >
            <span className="pill-label is-ai">{usage?.providerLabel ?? "AI"}</span>
            <span className={`pill-value is-ai ${usage?.hasError ? "is-error" : ""}`}>
              {usage?.text ?? "—"}
            </span>
          </span>
        );
      case "media":
        return (
          <span
            className={`pill-media-chip ${media?.active && media.isPlaying ? "is-playing" : ""}`}
            title={
              media?.active
                ? `${media.title}${media.artist ? ` · ${media.artist}` : ""}`
                : "No media playing"
            }
          >
            {media?.thumbnailDataUrl ? (
              <img
                src={media.thumbnailDataUrl}
                alt=""
                className="pill-media-chip-art"
                draggable={false}
              />
            ) : (
              <span className="pill-media-chip-icon" aria-hidden="true">
                <Music2 size={Math.max(12, iconSize - 2)} strokeWidth={2} />
              </span>
            )}
            <span className="pill-media-chip-title">
              {media?.active ? media.title : "No media"}
            </span>
          </span>
        );
      default:
        return null;
    }
  };

  const segments: { key: string; node: ReactNode }[] = [];

  for (const slot of slots) {
    if (slot.kind === "stack") {
      segments.push({
        key: slot.key,
        node: <span className="pill-stack">{slot.items.map(renderStackedMetric)}</span>,
      });
    } else {
      segments.push({
        key: slot.id,
        node: renderSingleItem(slot.id),
      });
    }
  }

  if (segments.length === 0) {
    segments.push({ key: "empty", node: <span className="pill-empty-dot">Luremo</span> });
  }

  return (
    <div
      ref={pillRef}
      className="desktop-pill-shell"
      data-pill-shape={config.shape}
      data-pill-border={config.borderStyle}
      data-pill-animation={config.animation}
      data-pill-locked={config.locked ? "true" : "false"}
    >
      <div
        className="desktop-pill"
        role={interactive ? "region" : undefined}
        aria-label={interactive ? "Luremo PC info pill" : undefined}
        title={
          interactive
            ? config.locked
              ? "Position locked (unlock in Settings) · Hover for details · Double-click to open Luremo · Right-click for menu"
              : "Hover for details · Drag to move · Double-click to open Luremo · Right-click for menu"
            : undefined
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onDoubleClick={onDoubleClick}
      >
        <span className="pill-bg-layer" aria-hidden="true" />
        <span className="pill-fx-layer" aria-hidden="true" />
        {config.shape !== "split" && (
          <span className={`pill-status-dot ${statusTone}`} aria-hidden="true" />
        )}

        {segments.map((seg, idx) => (
          <Fragment key={seg.key}>
            {config.showDividers && idx > 0 && <span className="pill-divider" aria-hidden="true" />}
            <span className="pill-segment">{seg.node}</span>
          </Fragment>
        ))}

        {notice && (
          <span
            className={`pill-notice-chip is-${notice.kind}`}
            title={notice.detail ? `${notice.title} — ${notice.detail}` : notice.title}
            onClick={(e) => {
              e.stopPropagation();
              onNoticeClick?.(notice);
            }}
          >
            {notice.title}
          </span>
        )}
      </div>
    </div>
  );
}
