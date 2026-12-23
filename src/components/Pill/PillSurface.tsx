import { Fragment, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  Moon,
  Sun,
} from "lucide-react";
import {
  buildPillLayout,
  busiestDiskPercent,
  formatPillSpeed,
  formatPillTemp,
  formatPillTime,
  formatPillUptime,
  loadPulseLevel,
  weatherKindFromWmo,
  type WeatherIconKind,
} from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillNoticeEvent,
  PillWeatherSnapshot,
} from "../../types";

export function WeatherGlyph({ kind, size = 16 }: { kind: WeatherIconKind; size?: number }) {
  const props = { size, strokeWidth: 2, "aria-hidden": true as const };
  switch (kind) {
    case "clear-day":
      return <Sun {...props} />;
    case "clear-night":
      return <Moon {...props} />;
    case "partly-cloudy-day":
      return <CloudSun {...props} />;
    case "partly-cloudy-night":
      return <CloudMoon {...props} />;
    case "fog":
      return <CloudFog {...props} />;
    case "rain":
      return <CloudRain {...props} />;
    case "snow":
      return <CloudSnow {...props} />;
    case "storm":
      return <CloudLightning {...props} />;
    default:
      return <Cloud {...props} />;
  }
}

export interface PillSurfaceProps {
  config: PillConfig;
  stats: MachineStats | null;
  weather: PillWeatherSnapshot | null;
  usage: PillAiUsageSummary | null;
  notice?: PillNoticeEvent | null;
  now: Date;
  bars: readonly number[];
  audioActive?: boolean;
  pillRef?: Ref<HTMLDivElement>;
  onPointerDown?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: PointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture?: (e: PointerEvent<HTMLDivElement>) => void;
  onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  onNoticeClick?: (notice: PillNoticeEvent) => void;
  onAiDoubleClick?: (e: MouseEvent) => void;
  interactive?: boolean;
}

export function pillStageStyleVars(config: PillConfig, stats: MachineStats | null): CSSProperties {
  return {
    "--pill-opacity": (Math.max(55, Math.min(100, config.opacity)) / 100).toFixed(2),
    "--pill-load": String(loadPulseLevel(stats)),
  } as CSSProperties;
}

export function PillSurface({
  config,
  stats,
  weather,
  usage,
  notice = null,
  now,
  bars,
  audioActive = false,
  pillRef,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onContextMenu,
  onDoubleClick,
  onNoticeClick,
  onAiDoubleClick,
  interactive = true,
}: PillSurfaceProps) {
  const { items } = config;
  const layout = buildPillLayout(items);
  const ramPct = stats && stats.total > 0 ? Math.round((stats.used / stats.total) * 100) : null;
  const diskPct = busiestDiskPercent(stats);
  const weatherMeta = weather
    ? weatherKindFromWmo(weather.weatherCode, weather.isDay)
    : { kind: "unknown" as WeatherIconKind, label: "Loading weather" };
  const weatherTooltip = weather
    ? weather.error
      ? `${weather.location}: ${weather.error}`
      : `${weather.location} · ${weatherMeta.label} (${formatPillTemp(weather.tempC, config.tempUnit)})`
    : "Loading weather…";

  const iconSize = config.size === "compact" ? 14 : config.size === "large" ? 18 : 16;

  const segments: { key: string; node: ReactNode }[] = [];

  if (!layout.hasAnyVisible) {
    segments.push({ key: "empty", node: <span className="pill-empty-dot">Luremo</span> });
  }

  if (items.clock) {
    segments.push({
      key: "clock",
      node: <span className="pill-clock">{formatPillTime(now, config.use24Hour)}</span>,
    });
  }

  if (items.weather) {
    segments.push({
      key: "weather",
      node: (
        <span className="pill-weather" title={weatherTooltip}>
          <span className={`pill-weather-icon is-${weatherMeta.kind}`}>
            <WeatherGlyph kind={weatherMeta.kind} size={iconSize} />
          </span>
          <span className="pill-weather-temp">
            {weather && weather.weatherCode >= 0
              ? formatPillTemp(weather.tempC, config.tempUnit)
              : "—°"}
          </span>
        </span>
      ),
    });
  }

  if (items.visualizer) {
    segments.push({
      key: "visualizer",
      node: (
        <span
          className="pill-visualizer"
          aria-hidden="true"
          title={
            config.visualizerSource === "audio" && audioActive
              ? "System audio meter"
              : "CPU & network activity"
          }
        >
          {bars.map((val, idx) => (
            <span
              key={idx}
              className="pill-bar"
              style={{ transform: `scaleY(${val.toFixed(3)})` }}
            />
          ))}
        </span>
      ),
    });
  }

  if (layout.showLeftStack) {
    const cpuVal = stats ? Math.max(0, Math.min(100, stats.cpu)) : 0;
    const gpuVal = stats && stats.gpu !== null ? Math.max(0, Math.min(100, stats.gpu)) : 0;
    segments.push({
      key: "left-stack",
      node: (
        <span className="pill-stack">
          {items.cpu && (
            <span className="pill-metric-wrap">
              <span className="pill-metric-line">
                <span className="pill-label is-cpu">CPU</span>
                <span className="pill-value is-pct">
                  {stats ? `${Math.round(stats.cpu)}%` : "—"}
                </span>
              </span>
              {config.showMiniBars && (
                <span className="pill-mini-track" aria-hidden="true">
                  <span
                    className="pill-mini-fill"
                    style={{ width: `${cpuVal}%`, background: "var(--pill-cpu)" }}
                  />
                </span>
              )}
            </span>
          )}
          {items.gpu && (
            <span className="pill-metric-wrap">
              <span className="pill-metric-line">
                <span className="pill-label is-gpu">GPU</span>
                <span className="pill-value is-pct">
                  {stats && stats.gpu !== null ? `${Math.round(stats.gpu)}%` : "—"}
                </span>
              </span>
              {config.showMiniBars && (
                <span className="pill-mini-track" aria-hidden="true">
                  <span
                    className="pill-mini-fill"
                    style={{ width: `${gpuVal}%`, background: "var(--pill-gpu)" }}
                  />
                </span>
              )}
            </span>
          )}
        </span>
      ),
    });
  }

  if (layout.showRightStack) {
    segments.push({
      key: "right-stack",
      node: (
        <span className="pill-stack">
          {items.memory && (
            <span className="pill-metric-wrap">
              <span className="pill-metric-line">
                <span className="pill-label is-ram">RAM</span>
                <span className="pill-value is-pct">{ramPct !== null ? `${ramPct}%` : "—"}</span>
              </span>
              {config.showMiniBars && (
                <span className="pill-mini-track" aria-hidden="true">
                  <span
                    className="pill-mini-fill"
                    style={{
                      width: `${ramPct !== null ? Math.max(0, Math.min(100, ramPct)) : 0}%`,
                      background: "var(--pill-ram)",
                    }}
                  />
                </span>
              )}
            </span>
          )}
          {items.networkUp && (
            <span className="pill-metric-line">
              <span className="pill-label is-up" aria-label="Upload">
                ↑
              </span>
              <span className="pill-value is-speed">
                {stats ? formatPillSpeed(stats.up) : "—"}
              </span>
            </span>
          )}
        </span>
      ),
    });
  }

  if (items.networkDown) {
    segments.push({
      key: "down",
      node: (
        <span className="pill-download-block">
          <span className="pill-label is-down">Download</span>
          <span className="pill-value is-speed-lg">
            {stats ? formatPillSpeed(stats.down) : "—"}
          </span>
        </span>
      ),
    });
  }

  if (items.storage) {
    const dVal = diskPct !== null ? Math.max(0, Math.min(100, diskPct)) : 0;
    segments.push({
      key: "storage",
      node: (
        <span className="pill-single-metric">
          <span className="pill-label is-disk">Disk</span>
          <span className="pill-value is-pct">
            {diskPct !== null ? `${Math.round(diskPct)}%` : "—"}
          </span>
          {config.showMiniBars && (
            <span className="pill-mini-track" aria-hidden="true">
              <span
                className="pill-mini-fill"
                style={{ width: `${dVal}%`, background: "var(--pill-disk)" }}
              />
            </span>
          )}
        </span>
      ),
    });
  }

  if (items.uptime) {
    segments.push({
      key: "uptime",
      node: (
        <span className="pill-single-metric">
          <span className="pill-label is-uptime">Up</span>
          <span className="pill-value is-uptime">
            {stats ? formatPillUptime(stats.uptime) : "—"}
          </span>
        </span>
      ),
    });
  }

  if (items.aiUsage) {
    segments.push({
      key: "ai",
      node: (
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
      ),
    });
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
        onContextMenu={onContextMenu}
        onDoubleClick={onDoubleClick}
      >
        <span className="pill-bg-layer" aria-hidden="true" />
        <span className="pill-fx-layer" aria-hidden="true" />

        {segments.map((seg, idx) => (
          <Fragment key={seg.key}>
            {config.showDividers && idx > 0 && (
              <span className="pill-divider" aria-hidden="true" />
            )}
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
