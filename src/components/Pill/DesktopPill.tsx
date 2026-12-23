import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  computeActivityBars,
  computeAudioBars,
  defaultPillConfig,
  normalizePillConfig,
} from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import { api } from "../../lib/tauri";
import type {
  PillAiUsageSummary,
  PillAudioSample,
  PillConfig,
  PillNoticeEvent,
  PillPanelPlacement,
  PillPanelSnapshot,
  PillWeatherSnapshot,
  ThemeMode,
} from "../../types";
import { PillHoverCarousel } from "./PillHoverCarousel";
import { PillSurface, pillStageStyleVars } from "./PillSurface";

const IDLE_BARS = [0.18, 0.18, 0.18, 0.18, 0.18, 0.18];
const PANEL_ESTIMATED_HEIGHT = 330;
const PANEL_ESTIMATED_WIDTH = 340;

type ResizeAnchor = "top" | "bottom" | "left" | "right" | "center";

export function DesktopPill() {
  const [config, setConfig] = useState<PillConfig>(defaultPillConfig);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [stats, setStats] = useState<MachineStats | null>(null);
  const [weather, setWeather] = useState<PillWeatherSnapshot | null>(null);
  const [usage, setUsage] = useState<PillAiUsageSummary | null>(null);
  const [snapshot, setSnapshot] = useState<PillPanelSnapshot | null>(null);
  const [notice, setNotice] = useState<PillNoticeEvent | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const [now, setNow] = useState(() => new Date());
  const [bars, setBars] = useState<number[]>(IDLE_BARS);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelPlacement, setPanelPlacement] = useState<PillPanelPlacement>("above");

  const stageRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<PillAudioSample>({ active: false, left: 0, right: 0, peak: 0 });
  const statsRef = useRef<MachineStats | null>(null);
  const barsRef = useRef<number[]>(IDLE_BARS);
  const phaseRef = useRef(0);
  const orientationRef = useRef(config.orientation);
  const lockedRef = useRef(config.locked);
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
  const placementRef = useRef<PillPanelPlacement>("above");

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  useEffect(() => {
    orientationRef.current = config.orientation;
  }, [config.orientation]);

  useEffect(() => {
    lockedRef.current = config.locked;
  }, [config.locked]);

  useEffect(() => {
    if (!panelOpenRef.current) {
      hasExpandedRef.current = false;
    }
  }, [config.orientation, config.shape, config.size, config.dock]);

  useEffect(() => {
    panelOpenRef.current = panelOpen;
    if (panelOpen) {
      hasExpandedRef.current = true;
      api
        .getPillPanelSnapshot()
        .then((snap) => setSnapshot(snap))
        .catch(() => undefined);
    }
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

  const lastSentSizeRef = useRef<{ w: number; h: number; anchor: ResizeAnchor } | null>(null);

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
        const anchor: ResizeAnchor = hasExpandedRef.current
          ? placementRef.current === "below"
            ? "top"
            : placementRef.current === "above"
              ? "bottom"
              : placementRef.current === "right"
                ? "left"
                : "right"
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
  }, [
    config.items,
    config.style,
    config.shape,
    config.orientation,
    config.dock,
    config.size,
    config.fontStyle,
    config.borderStyle,
    config.showDividers,
    config.showMiniBars,
    config.use24Hour,
    panelOpen,
    panelPlacement,
  ]);

  const openSeqRef = useRef(0);

  const scheduleOpenPanel = () => {
    window.clearTimeout(closeTimerRef.current);
    if (panelOpenRef.current || dragStateRef.current?.dragging) return;
    window.clearTimeout(openTimerRef.current);
    const seq = ++openSeqRef.current;
    openTimerRef.current = window.setTimeout(() => {
      const orientation = orientationRef.current;
      void api
        .getPillPanelPlacement(PANEL_ESTIMATED_HEIGHT, PANEL_ESTIMATED_WIDTH, orientation)
        .then((placement) => {
          if (openSeqRef.current !== seq || dragStateRef.current?.dragging) return;
          setPanelPlacement(placement);
          setPanelOpen(true);
        })
        .catch(() => {
          if (openSeqRef.current !== seq || dragStateRef.current?.dragging) return;
          setPanelPlacement(orientation === "vertical" ? "left" : "above");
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
    if (e.button !== 0 || lockedRef.current) return;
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
    if (lockedRef.current) return;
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

  const openMainTarget = (view: string) => {
    setPanelOpen(false);
    void api.openMainWindow(view);
  };

  return (
    <div
      ref={stageRef}
      className={`pill-stage is-${panelPlacement}`}
      data-pill-style={config.style}
      data-pill-orientation={config.orientation}
      data-pill-size={config.size}
      data-pill-font={config.fontStyle}
      data-pill-anim-speed={config.animationSpeed}
      style={pillStageStyleVars(config, stats)}
      onMouseEnter={scheduleOpenPanel}
      onMouseLeave={scheduleClosePanel}
    >
      {panelOpen && (
        <PillHoverCarousel
          config={config}
          stats={stats}
          weather={weather}
          usage={usage}
          snapshot={snapshot}
          now={now}
          onOpenView={openMainTarget}
        />
      )}

      <PillSurface
        config={config}
        stats={stats}
        weather={weather}
        usage={usage}
        notice={notice}
        now={now}
        bars={bars}
        audioActive={audioRef.current.active}
        pillRef={pillRef}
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
        onNoticeClick={(n) => {
          const view = n.kind.startsWith("quota-") ? "usage" : "terminal";
          setNotice(null);
          void api.openMainWindow(view);
        }}
        onAiDoubleClick={(e) => {
          e.stopPropagation();
          openMainTarget("usage");
        }}
      />
    </div>
  );
}
