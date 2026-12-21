import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import {
  buildPillLayout,
  busiestDiskPercent,
  computeActivityBars,
  computeAudioBars,
  defaultPillConfig,
  formatPillDate,
  formatPillGiB,
  formatPillSpeed,
  formatPillTemp,
  formatPillTime,
  formatPillUptime,
  normalizePillConfig,
  weatherKindFromWmo,
  type WeatherIconKind,
} from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import { api } from "../../lib/tauri";
import type {
  PillAiUsageSummary,
  PillAudioSample,
  PillConfig,
  PillWeatherSnapshot,
  ThemeMode,
} from "../../types";

const IDLE_BARS = [0.18, 0.18, 0.18, 0.18, 0.18, 0.18];
const PANEL_ESTIMATED_HEIGHT = 330;

function WeatherGlyph({ kind, size = 16 }: { kind: WeatherIconKind; size?: number }) {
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

export function DesktopPill() {
  const [config, setConfig] = useState<PillConfig>(defaultPillConfig);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [stats, setStats] = useState<MachineStats | null>(null);
  const [weather, setWeather] = useState<PillWeatherSnapshot | null>(null);
  const [usage, setUsage] = useState<PillAiUsageSummary | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [bars, setBars] = useState<number[]>(IDLE_BARS);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelPlacement, setPanelPlacement] = useState<"above" | "below">("above");

  const stageRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<PillAudioSample>({ active: false, left: 0, right: 0, peak: 0 });
  const statsRef = useRef<MachineStats | null>(null);
  const barsRef = useRef<number[]>(IDLE_BARS);
  const phaseRef = useRef(0);
  const dragOriginRef = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const openTimerRef = useRef<number | undefined>(undefined);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const hasExpandedRef = useRef(false);
  const panelOpenRef = useRef(false);
  const placementRef = useRef<"above" | "below">("above");

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  useEffect(() => {
    panelOpenRef.current = panelOpen;
    if (panelOpen) hasExpandedRef.current = true;
  }, [panelOpen]);

  useEffect(() => {
    placementRef.current = panelPlacement;
  }, [panelPlacement]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (theme === "paper") {
      document.documentElement.dataset.palette = "paper";
      document.documentElement.dataset.theme = "light";
    } else {
      delete document.documentElement.dataset.palette;
    }
  }, [theme]);

  // Initial load + event subscriptions
  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];

    (async () => {
      try {
        const [cfg, settings, cachedUsage] = await Promise.all([
          api.getPillConfig(),
          api.getSettings(),
          api.getAiUsageSummary(),
        ]);
        if (!active) return;
        const normalized = normalizePillConfig(cfg);
        setConfig(normalized);
        setTheme(settings.theme);
        setUsage(cachedUsage);
        if (normalized.items.weather) {
          api
            .getPillWeather()
            .then((snap) => {
              if (active) setWeather(snap);
            })
            .catch(() => undefined);
        }
      } catch {
        // Keep defaults if initial IPC fails briefly
      }
    })();

    void listen<PillConfig>("pill-config-updated", (e) => {
      setConfig(normalizePillConfig(e.payload));
    }).then((fn) => unlisteners.push(fn));

    void listen<ThemeMode>("rbox-theme-updated", (e) => {
      setTheme(e.payload);
    }).then((fn) => unlisteners.push(fn));

    void listen<MachineStats>("pill-stats", (e) => {
      setStats(e.payload);
    }).then((fn) => unlisteners.push(fn));

    void listen<PillWeatherSnapshot>("pill-weather", (e) => {
      setWeather(e.payload);
    }).then((fn) => unlisteners.push(fn));

    void listen<PillAiUsageSummary | null>("pill-ai-usage-updated", (e) => {
      setUsage(e.payload);
    }).then((fn) => unlisteners.push(fn));

    void listen<PillAudioSample>("pill-audio", (e) => {
      audioRef.current = e.payload;
    }).then((fn) => unlisteners.push(fn));

    return () => {
      active = false;
      window.clearTimeout(openTimerRef.current);
      window.clearTimeout(closeTimerRef.current);
      for (const fn of unlisteners) fn();
    };
  }, []);

  // Minute-aligned clock tick
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      const current = new Date();
      setNow(current);
      const msToNextMinute = (60 - current.getSeconds()) * 1000 - current.getMilliseconds() + 50;
      timer = window.setTimeout(schedule, Math.max(250, msToNextMinute));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  // Smooth visualizer loop (real audio peak levels with activity pulse fallback)
  useEffect(() => {
    if (!config.items.visualizer) return;
    const id = window.setInterval(() => {
      phaseRef.current += 0.16;
      const useAudio = config.visualizerSource === "audio" && audioRef.current.active;
      const next = useAudio
        ? computeAudioBars(audioRef.current, barsRef.current, phaseRef.current)
        : computeActivityBars(statsRef.current, phaseRef.current);
      barsRef.current = next;
      setBars(next);
    }, 85);
    return () => window.clearInterval(id);
  }, [config.items.visualizer, config.visualizerSource]);

  const lastSentSizeRef = useRef<{ w: number; h: number; anchor: "top" | "bottom" | "center" } | null>(null);

  // Measure layout box (offsetWidth/offsetHeight ignores CSS transform animations)
  // and only resize the native window when layout structure actually changes
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let rafId = 0;
    const measureAndResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const w = Math.ceil(el.offsetWidth);
        const h = Math.ceil(el.offsetHeight);
        if (w <= 0 || h <= 0) return;
        const anchor: "top" | "bottom" | "center" = hasExpandedRef.current
          ? placementRef.current === "below"
            ? "top"
            : "bottom"
          : "center";
        const prev = lastSentSizeRef.current;
        if (
          prev &&
          Math.abs(prev.w - w) <= 1 &&
          Math.abs(prev.h - h) <= 1 &&
          prev.anchor === anchor
        ) {
          return;
        }
        lastSentSizeRef.current = { w, h, anchor };
        void api.resizePillWindow(w, h, anchor);
      });
    };
    measureAndResize();
    const observer = new ResizeObserver(measureAndResize);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [config.items, config.style, config.use24Hour, panelOpen, panelPlacement]);

  const scheduleOpenPanel = () => {
    window.clearTimeout(closeTimerRef.current);
    if (panelOpenRef.current || dragOriginRef.current?.dragged) return;
    window.clearTimeout(openTimerRef.current);
    openTimerRef.current = window.setTimeout(() => {
      void api
        .getPillPanelPlacement(PANEL_ESTIMATED_HEIGHT)
        .then((placement) => {
          setPanelPlacement(placement);
          setPanelOpen(true);
        })
        .catch(() => {
          setPanelPlacement("above");
          setPanelOpen(true);
        });
    }, 120);
  };

  const scheduleClosePanel = () => {
    window.clearTimeout(openTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setPanelOpen(false);
    }, 240);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragOriginRef.current = { x: e.screenX, y: e.screenY, dragged: false };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.dragged) return;
    if (Math.hypot(e.screenX - origin.x, e.screenY - origin.y) >= 4) {
      origin.dragged = true;
      dragOriginRef.current = null;
      window.clearTimeout(openTimerRef.current);
      window.clearTimeout(closeTimerRef.current);
      setPanelOpen(false);
      void getCurrentWindow().startDragging();
    }
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    window.clearTimeout(openTimerRef.current);
    setPanelOpen(false);
    void api.showPillContextMenu();
  };

  const handleOpenView = (view: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setPanelOpen(false);
    void api.openMainWindow(view);
  };

  const { items } = config;
  const layout = buildPillLayout(items);
  const ramPct = stats && stats.total > 0 ? Math.round((stats.used / stats.total) * 100) : null;
  const diskPct = busiestDiskPercent(stats);
  const fixedDisks = stats ? stats.disks.filter((d) => d.total > 0).slice(0, 3) : [];
  const weatherMeta = weather
    ? weatherKindFromWmo(weather.weatherCode, weather.isDay)
    : { kind: "unknown" as WeatherIconKind, label: "Loading weather" };

  const weatherTooltip = weather
    ? weather.error
      ? `${weather.location}: ${weather.error}`
      : `${weather.location} · ${weatherMeta.label} (${formatPillTemp(weather.tempC, config.tempUnit)})`
    : "Loading weather…";

  return (
    <div
      ref={stageRef}
      className={`pill-stage ${panelPlacement === "below" ? "is-below" : ""}`}
      data-pill-style={config.style}
      onMouseEnter={scheduleOpenPanel}
      onMouseLeave={scheduleClosePanel}
    >
      {panelOpen && (
        <aside className="pill-hover-panel" aria-label="Quick PC info">
          <div className="pill-panel-head">
            <div className="pill-panel-title-wrap">
              <span className="pill-panel-title">
                {formatPillTime(now, config.use24Hour)} · {formatPillDate(now)}
              </span>
              <span className="pill-panel-sub">
                {stats ? `${stats.cores} threads · Up ${formatPillUptime(stats.uptime)}` : "Reading system counters…"}
              </span>
            </div>
            <div className="pill-panel-head-actions">
              <button
                type="button"
                className="pill-panel-icon-btn"
                title="Open System monitor"
                aria-label="Open System monitor"
                onClick={handleOpenView("monitor")}
              >
                <Activity size={13} />
              </button>
              <button
                type="button"
                className="pill-panel-icon-btn"
                title="Pill settings"
                aria-label="Open Pill settings"
                onClick={handleOpenView("settings")}
              >
                <Settings size={13} />
              </button>
            </div>
          </div>

          <div className="pill-panel-meters">
            <div className="pill-panel-meter-row">
              <div className="pill-panel-meter-head">
                <span className="pill-panel-meter-label" style={{ color: "var(--pill-cpu)" }}>
                  CPU
                </span>
                <span className="pill-panel-meter-val">
                  {stats ? `${stats.cpu.toFixed(1)}%` : "—"}
                </span>
              </div>
              <div className="pill-panel-track">
                <div
                  className="pill-panel-fill"
                  style={{
                    width: `${stats ? Math.min(100, Math.max(0, stats.cpu)) : 0}%`,
                    background: "var(--pill-cpu)",
                  }}
                />
              </div>
            </div>

            {stats && stats.gpu !== null && (
              <div className="pill-panel-meter-row">
                <div className="pill-panel-meter-head">
                  <span className="pill-panel-meter-label" style={{ color: "var(--pill-gpu)" }}>
                    GPU
                  </span>
                  <span className="pill-panel-meter-val">{stats.gpu.toFixed(1)}%</span>
                </div>
                <div className="pill-panel-track">
                  <div
                    className="pill-panel-fill"
                    style={{
                      width: `${Math.min(100, Math.max(0, stats.gpu))}%`,
                      background: "var(--pill-gpu)",
                    }}
                  />
                </div>
              </div>
            )}

            <div className="pill-panel-meter-row">
              <div className="pill-panel-meter-head">
                <span className="pill-panel-meter-label" style={{ color: "var(--pill-ram)" }}>
                  RAM
                </span>
                <span className="pill-panel-meter-val">
                  {ramPct !== null ? `${ramPct}%` : "—"}
                  {stats && stats.total > 0 && (
                    <small>
                      {formatPillGiB(stats.used)} / {formatPillGiB(stats.total)}
                    </small>
                  )}
                </span>
              </div>
              <div className="pill-panel-track">
                <div
                  className="pill-panel-fill"
                  style={{
                    width: `${ramPct ?? 0}%`,
                    background: "var(--pill-ram)",
                  }}
                />
              </div>
            </div>
          </div>

          <div className="pill-panel-net-grid">
            <div className="pill-panel-stat-box">
              <small style={{ color: "var(--pill-down)" }}>Download ↓</small>
              <strong>{stats ? formatPillSpeed(stats.down) : "—"}</strong>
            </div>
            <div className="pill-panel-stat-box">
              <small style={{ color: "var(--pill-up)" }}>Upload ↑</small>
              <strong>{stats ? formatPillSpeed(stats.up) : "—"}</strong>
            </div>
          </div>

          {fixedDisks.length > 0 && (
            <div className="pill-panel-disks">
              {fixedDisks.map((d) => {
                const usedPct = Math.round((1 - d.free / d.total) * 100);
                return (
                  <div key={d.name} className="pill-panel-disk-row">
                    <div className="pill-panel-disk-head">
                      <strong>{d.name}</strong>
                      <span>
                        {formatPillGiB(d.free)} free · {usedPct}%
                      </span>
                    </div>
                    <div className="pill-panel-track">
                      <div
                        className="pill-panel-fill"
                        style={{
                          width: `${Math.min(100, Math.max(0, usedPct))}%`,
                          background: "var(--pill-disk)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {weather && (
            <div className="pill-panel-weather-row">
              <div className="pill-panel-weather-left">
                <span className={`pill-weather-icon is-${weatherMeta.kind}`}>
                  <WeatherGlyph kind={weatherMeta.kind} size={18} />
                </span>
                <div className="pill-panel-weather-meta">
                  <strong>{weather.location}</strong>
                  <small>{weather.error ?? weatherMeta.label}</small>
                </div>
              </div>
              <strong>
                {weather.weatherCode >= 0
                  ? `${formatPillTemp(weather.tempC, config.tempUnit)}${config.tempUnit}`
                  : "—"}
              </strong>
            </div>
          )}

          <div className="pill-panel-footer">
            <span>
              {usage ? `AI · ${usage.providerLabel}: ${usage.text}` : "Drag pill to reposition"}
            </span>
            <button type="button" className="pill-panel-link" onClick={handleOpenView("monitor")}>
              Open app →
            </button>
          </div>
        </aside>
      )}

      <div
        className="desktop-pill"
        role="region"
        aria-label="Dev-RBox PC info pill"
        title="Hover for details · Drag to move · Double-click to open Dev-RBox · Right-click for menu"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onContextMenu={handleContextMenu}
        onDoubleClick={() => void api.openMainWindow("monitor")}
      >
        {!layout.hasAnyVisible && <span className="pill-empty-dot">Dev-RBox</span>}

        {items.clock && <span className="pill-clock">{formatPillTime(now, config.use24Hour)}</span>}

        {items.weather && (
          <span className="pill-weather" title={weatherTooltip}>
            <span className={`pill-weather-icon is-${weatherMeta.kind}`}>
              <WeatherGlyph kind={weatherMeta.kind} />
            </span>
            <span className="pill-weather-temp">
              {weather && weather.weatherCode >= 0
                ? formatPillTemp(weather.tempC, config.tempUnit)
                : "—°"}
            </span>
          </span>
        )}

        {items.visualizer && (
          <span
            className="pill-visualizer"
            aria-hidden="true"
            title={
              config.visualizerSource === "audio" && audioRef.current.active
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
        )}

        {layout.showLeftStack && (
          <span className="pill-stack">
            {items.cpu && (
              <span className="pill-metric-line">
                <span className="pill-label is-cpu">CPU</span>
                <span className="pill-value is-pct">{stats ? `${Math.round(stats.cpu)}%` : "—"}</span>
              </span>
            )}
            {items.gpu && (
              <span className="pill-metric-line">
                <span className="pill-label is-gpu">GPU</span>
                <span className="pill-value is-pct">
                  {stats && stats.gpu !== null ? `${Math.round(stats.gpu)}%` : "—"}
                </span>
              </span>
            )}
          </span>
        )}

        {layout.showRightStack && (
          <span className="pill-stack">
            {items.memory && (
              <span className="pill-metric-line">
                <span className="pill-label is-ram">RAM</span>
                <span className="pill-value is-pct">{ramPct !== null ? `${ramPct}%` : "—"}</span>
              </span>
            )}
            {items.networkUp && (
              <span className="pill-metric-line">
                <span className="pill-label is-up" aria-label="Upload">
                  ↑
                </span>
                <span className="pill-value is-speed">{stats ? formatPillSpeed(stats.up) : "—"}</span>
              </span>
            )}
          </span>
        )}

        {items.networkDown && (
          <span className="pill-download-block">
            <span className="pill-label is-down">Download</span>
            <span className="pill-value is-speed-lg">{stats ? formatPillSpeed(stats.down) : "—"}</span>
          </span>
        )}

        {items.storage && (
          <span className="pill-single-metric">
            <span className="pill-label is-disk">Disk</span>
            <span className="pill-value is-pct">{diskPct !== null ? `${Math.round(diskPct)}%` : "—"}</span>
          </span>
        )}

        {items.uptime && (
          <span className="pill-single-metric">
            <span className="pill-label is-uptime">Up</span>
            <span className="pill-value is-uptime">{stats ? formatPillUptime(stats.uptime) : "—"}</span>
          </span>
        )}

        {items.aiUsage && (
          <span
            className="pill-ai-chip"
            title={usage?.title ?? "Double-click to open AI usage"}
            onDoubleClick={handleOpenView("usage")}
          >
            <span className="pill-label is-ai">{usage?.providerLabel ?? "AI"}</span>
            <span className={`pill-value is-ai ${usage?.hasError ? "is-error" : ""}`}>
              {usage?.text ?? "—"}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
