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
  PillNoticeEvent,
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
  const [notice, setNotice] = useState<PillNoticeEvent | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const [now, setNow] = useState(() => new Date());
  const [bars, setBars] = useState<number[]>(IDLE_BARS);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelPlacement, setPanelPlacement] = useState<"above" | "below">("above");

  const stageRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<PillAudioSample>({ active: false, left: 0, right: 0, peak: 0 });
  const statsRef = useRef<MachineStats | null>(null);
  const barsRef = useRef<number[]>(IDLE_BARS);
  const phaseRef = useRef(0);
  const dragStateRef = useRef<{
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    offsetX: number;
    offsetY: number;
    compactW: number;
    compactH: number;
    dragging: boolean;
  } | null>(null);
  const dragRafRef = useRef(0);
  const justDraggedRef = useRef(false);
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
    document.documentElement.dataset.pillPlacement = panelPlacement;
  }, [panelPlacement]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme === "paper" ? "light" : theme;
    root.dataset.palette = theme;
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

    const register = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlisteners.push(fn);
      });
    };

    register(
      listen<PillConfig>("pill-config-updated", (e) => {
        setConfig(normalizePillConfig(e.payload));
      }),
    );

    register(
      listen<ThemeMode>("rbox-theme-updated", (e) => {
        setTheme(e.payload);
      }),
    );

    register(
      listen<MachineStats>("pill-stats", (e) => {
        setStats(e.payload);
      }),
    );

    register(
      listen<PillWeatherSnapshot>("pill-weather", (e) => {
        setWeather(e.payload);
      }),
    );

    register(
      listen<PillAiUsageSummary | null>("pill-ai-usage-updated", (e) => {
        setUsage(e.payload);
      }),
    );

    register(
      listen<PillAudioSample>("pill-audio", (e) => {
        audioRef.current = e.payload;
      }),
    );

    register(
      listen<PillNoticeEvent>("rbox-pill-notice", (e) => {
        setNotice(e.payload);
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = window.setTimeout(
          () => setNotice(null),
          Math.max(1500, Math.min(15000, e.payload.durationMs || 5000)),
        );
      }),
    );

    return () => {
      active = false;
      cancelAnimationFrame(dragRafRef.current);
      window.clearTimeout(openTimerRef.current);
      window.clearTimeout(closeTimerRef.current);
      window.clearTimeout(noticeTimerRef.current);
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
      if (document.hidden) return;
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
        if (dragStateRef.current?.dragging) return;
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

  const openSeqRef = useRef(0);

  const scheduleOpenPanel = () => {
    window.clearTimeout(closeTimerRef.current);
    if (panelOpenRef.current || dragStateRef.current?.dragging) return;
    window.clearTimeout(openTimerRef.current);
    const seq = ++openSeqRef.current;
    openTimerRef.current = window.setTimeout(() => {
      void api
        .getPillPanelPlacement(PANEL_ESTIMATED_HEIGHT)
        .then((placement) => {
          if (openSeqRef.current !== seq || dragStateRef.current?.dragging) return;
          setPanelPlacement(placement);
          setPanelOpen(true);
        })
        .catch(() => {
          if (openSeqRef.current !== seq || dragStateRef.current?.dragging) return;
          setPanelPlacement("above");
          setPanelOpen(true);
        });
    }, 120);
  };

  const scheduleClosePanel = () => {
    openSeqRef.current += 1;
    window.clearTimeout(openTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setPanelOpen(false);
    }, 240);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    justDraggedRef.current = false;
    const pillEl = pillRef.current;
    const stageEl = stageRef.current;
    if (!pillEl || !stageEl) return;
    const pillRect = pillEl.getBoundingClientRect();
    const stageStyle = getComputedStyle(stageEl);
    const padLeft = parseFloat(stageStyle.paddingLeft) || 0;
    const padTop = parseFloat(stageStyle.paddingTop) || 0;
    const padRight = parseFloat(stageStyle.paddingRight) || 0;
    const padBottom = parseFloat(stageStyle.paddingBottom) || 0;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      // Grab offset inside the collapsed .pill-stage (pill rect + stage padding)
      offsetX: e.clientX - pillRect.left + padLeft,
      offsetY: e.clientY - pillRect.top + padTop,
      compactW: Math.ceil(pillEl.offsetWidth + padLeft + padRight),
      compactH: Math.ceil(pillEl.offsetHeight + padTop + padBottom),
      dragging: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const isWindows = navigator.userAgent.includes("Windows");

    if (!state.dragging) {
      if (Math.hypot(e.screenX - state.startScreenX, e.screenY - state.startScreenY) < 4) return;
      state.dragging = true;
      justDraggedRef.current = true;
      window.clearTimeout(openTimerRef.current);
      window.clearTimeout(closeTimerRef.current);
      hasExpandedRef.current = false;
      lastSentSizeRef.current = { w: state.compactW, h: state.compactH, anchor: "center" };
      setPanelOpen(false);

      if (isWindows) {
        // Atomically collapse the window and lock the grab point under the Win32 cursor
        void api.dragPillWindow(state.offsetX, state.offsetY, state.compactW, state.compactH);
      } else {
        dragStateRef.current = null;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        void api
          .resizePillWindow(state.compactW, state.compactH, "center")
          .finally(() => void getCurrentWindow().startDragging());
      }
      return;
    }

    if (isWindows && !dragRafRef.current) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = 0;
        const current = dragStateRef.current;
        if (!current?.dragging) return;
        void api.dragPillWindow(current.offsetX, current.offsetY);
      });
    }
  };

  const finishPointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    cancelAnimationFrame(dragRafRef.current);
    dragRafRef.current = 0;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (state.dragging && navigator.userAgent.includes("Windows")) {
      void api.endPillDrag(state.offsetX, state.offsetY);
    }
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
        ref={pillRef}
        className="desktop-pill"
        role="region"
        aria-label="Luremo PC info pill"
        title="Hover for details · Drag to move · Double-click to open Luremo · Right-click for menu"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onLostPointerCapture={finishPointerDrag}
        onContextMenu={handleContextMenu}
        onDoubleClick={() => {
          if (justDraggedRef.current) return;
          void api.openMainWindow("monitor");
        }}
      >
        {!layout.hasAnyVisible && <span className="pill-empty-dot">Luremo</span>}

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

        {notice && (
          <span
            className={`pill-notice-chip is-${notice.kind}`}
            title={notice.detail ? `${notice.title} — ${notice.detail}` : notice.title}
            onClick={(e) => {
              e.stopPropagation();
              const view = notice.kind.startsWith("quota-") ? "usage" : "terminal";
              setNotice(null);
              void api.openMainWindow(view);
            }}
          >
            {notice.title}
          </span>
        )}

        {items.aiUsage && (
          <span
            className={`pill-ai-chip ${usage?.alertLevel === "critical" ? "is-critical" : usage?.alertLevel === "warning" ? "is-warning" : ""}`}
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
