import "../../styles/pill.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { defaultPillConfig, findActiveLyricIndex, normalizePillConfig } from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import { api } from "../../lib/tauri";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillLyricsResult,
  PillMediaControlAction,
  PillMediaSnapshot,
  PillNoticeEvent,
  PillPanelPlacement,
  PillPanelSnapshot,
  PillWeatherSnapshot,
  ThemeMode,
} from "../../types";
import { PillHoverCarousel } from "./PillHoverCarousel";
import { PillSurface, pillStageStyleVars } from "./PillSurface";

const PANEL_ESTIMATED_HEIGHT = 356;
const PANEL_ESTIMATED_WIDTH = 356;

type ResizeAnchor = "top" | "bottom" | "left" | "right" | "center";

export function DesktopPill() {
  const [config, setConfig] = useState<PillConfig>(defaultPillConfig);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [stats, setStats] = useState<MachineStats | null>(null);
  const [weather, setWeather] = useState<PillWeatherSnapshot | null>(null);
  const [usage, setUsage] = useState<PillAiUsageSummary | null>(null);
  const [snapshot, setSnapshot] = useState<PillPanelSnapshot | null>(null);
  const [media, setMedia] = useState<PillMediaSnapshot | null>(null);
  const [mediaPosMs, setMediaPosMs] = useState(0);
  const [lyrics, setLyrics] = useState<PillLyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [notice, setNotice] = useState<PillNoticeEvent | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const [now, setNow] = useState(() => new Date());
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelPlacement, setPanelPlacement] = useState<PillPanelPlacement>("above");

  const stageRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const orientationRef = useRef(config.orientation);
  const lockedRef = useRef(config.locked);
  const mediaAnchorRef = useRef<{ posMs: number; atMs: number }>({ posMs: 0, atMs: Date.now() });
  const lyricsTrackRef = useRef("");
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
    orientationRef.current = config.orientation;
  }, [config.orientation]);

  useEffect(() => {
    lockedRef.current = config.locked;
  }, [config.locked]);

  useEffect(() => {
    if (!panelOpenRef.current) {
      hasExpandedRef.current = false;
    }
  }, [
    config.orientation,
    config.shape,
    config.size,
    config.dock,
    config.items,
    config.itemOrder,
    config.islandLyricsEnabled,
  ]);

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

  const applyMediaSnapshot = (snap: PillMediaSnapshot) => {
    setMedia(snap);
    const pos = Number.isFinite(snap.positionMs) ? Math.max(0, snap.positionMs) : 0;
    mediaAnchorRef.current = { posMs: pos, atMs: Date.now() };
    setMediaPosMs(pos);
  };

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
        if (normalized.items.weather || normalized.panelSections.includes("monitor")) {
          api
            .getPillWeather()
            .then((snap) => {
              if (active) setWeather(snap);
            })
            .catch(() => undefined);
        }
        if (
          normalized.items.media ||
          normalized.islandLyricsEnabled ||
          normalized.panelSections.includes("media")
        ) {
          api
            .getPillMedia()
            .then((snap) => {
              if (active) applyMediaSnapshot(snap);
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
        const next = normalizePillConfig(e.payload);
        setConfig(next);
        if (next.items.media || next.islandLyricsEnabled || next.panelSections.includes("media")) {
          api
            .getPillMedia()
            .then((snap) => {
              if (active) applyMediaSnapshot(snap);
            })
            .catch(() => undefined);
        }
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
      listen<PillMediaSnapshot>("pill-media", (e) => {
        if (active) applyMediaSnapshot(e.payload);
      }),
    );

    register(
      listen<PillAiUsageSummary | null>("pill-ai-usage-updated", (e) => {
        setUsage(e.payload);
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

  // Smooth playback position extrapolation only while actively playing
  const shouldTickMedia =
    Boolean(media?.active && media.isPlaying) &&
    (panelOpen || config.islandLyricsEnabled);
  useEffect(() => {
    if (!shouldTickMedia || !media) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const elapsed = Date.now() - mediaAnchorRef.current.atMs;
      const nextPos = mediaAnchorRef.current.posMs + Math.max(0, elapsed);
      const capped = media.durationMs > 0 ? Math.min(media.durationMs, nextPos) : nextPos;
      setMediaPosMs(capped);
    }, 250);
    return () => window.clearInterval(id);
  }, [shouldTickMedia, media]);

  // Fetch synced lyrics whenever track changes and lyrics are enabled
  const wantsLyrics =
    config.lyricsOnlineLookup && (config.mediaLyricsEnabled || config.islandLyricsEnabled);
  const trackKey = media?.active
    ? `${media.title.trim().toLowerCase()}|${media.artist.trim().toLowerCase()}|${Math.floor(media.durationMs / 2000)}`
    : "";

  useEffect(() => {
    if (!trackKey || !media?.active || !wantsLyrics) {
      if (!trackKey) {
        lyricsTrackRef.current = "";
        setLyrics(null);
      }
      setLyricsLoading(false);
      return;
    }
    if (lyricsTrackRef.current === trackKey) return;
    lyricsTrackRef.current = trackKey;
    let cancelled = false;
    setLyricsLoading(true);
    api
      .getPillLyrics(media.title, media.artist, media.durationMs)
      .then((res) => {
        if (!cancelled) {
          setLyrics(res);
          setLyricsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyrics(null);
          setLyricsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [trackKey, wantsLyrics, media]);

  const activeLyric = useMemo(() => {
    if (!lyrics || lyrics.synced.length === 0) return null;
    const idx = findActiveLyricIndex(lyrics.synced, mediaPosMs);
    return idx >= 0 ? lyrics.synced[idx]?.text ?? null : null;
  }, [lyrics, mediaPosMs]);

  const lastSentSizeRef = useRef<{ w: number; h: number; anchor: ResizeAnchor } | null>(null);

  // Measure layout box (offsetWidth/offsetHeight ignores CSS transform animations)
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
    config.itemOrder,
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
    config.islandLyricsEnabled,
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

  const handleMediaControl = (action: PillMediaControlAction) => {
    api
      .pillMediaControl(action)
      .then((snap) => applyMediaSnapshot(snap))
      .catch(() => undefined);
  };

  const handleMediaSeek = (posMs: number) => {
    mediaAnchorRef.current = { posMs, atMs: Date.now() };
    setMediaPosMs(posMs);
    api
      .pillMediaSeek(posMs)
      .then((snap) => applyMediaSnapshot(snap))
      .catch(() => undefined);
  };

  const handleToggleMediaLyrics = () => {
    const next = !config.mediaLyricsEnabled;
    setConfig((prev) => ({ ...prev, mediaLyricsEnabled: next }));
    void api
      .setPillMediaPrefs({ mediaLyricsEnabled: next })
      .then((saved) => setConfig(normalizePillConfig(saved)))
      .catch(() => undefined);
  };

  const handleToggleIslandLyrics = () => {
    const next = !config.islandLyricsEnabled;
    setConfig((prev) => ({ ...prev, islandLyricsEnabled: next }));
    void api
      .setPillMediaPrefs({ islandLyricsEnabled: next })
      .then((saved) => setConfig(normalizePillConfig(saved)))
      .catch(() => undefined);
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
          media={media}
          mediaPositionMs={mediaPosMs}
          lyrics={lyrics}
          lyricsLoading={lyricsLoading}
          onMediaControl={handleMediaControl}
          onMediaSeek={handleMediaSeek}
          onToggleMediaLyrics={handleToggleMediaLyrics}
          onToggleIslandLyrics={handleToggleIslandLyrics}
          now={now}
          onOpenView={openMainTarget}
        />
      )}

      <PillSurface
        config={config}
        stats={stats}
        weather={weather}
        usage={usage}
        media={media}
        activeLyric={activeLyric}
        notice={notice}
        now={now}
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
