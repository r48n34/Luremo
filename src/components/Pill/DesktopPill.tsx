import "../../styles/pill.css";
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AI_USAGE_ENABLED } from "../../lib/featureFlags";
import { defaultPillConfig, normalizePillConfig } from "../../lib/pill";
import type { MachineStats, ProcessSnapshot } from "../../lib/preferences";
import { api } from "../../lib/tauri";
import { NOTE_PINS_KEY, readNotePins } from "../../lib/notePins";
import { latestRefresh } from "../../lib/refresh";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillMediaControlAction,
  PillMediaSnapshot,
  PillNoticeEvent,
  PillPanelSnapshot,
  ThemeMode,
} from "../../types";
import { PillPanelBridge } from "./PillPanelWindow";
import { PillSurface, pillStageStyleVars } from "./PillSurface";

export function DesktopPill() {
  const [config, setConfig] = useState<PillConfig>(defaultPillConfig);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [stats, setStats] = useState<MachineStats | null>(null);
  const [processes, setProcesses] = useState<ProcessSnapshot | null>(null);
  const [usage, setUsage] = useState<PillAiUsageSummary | null>(null);
  const [snapshot, setSnapshot] = useState<PillPanelSnapshot | null>(null);
  const [media, setMedia] = useState<PillMediaSnapshot | null>(null);
  const [mediaPosMs, setMediaPosMs] = useState(0);
  const [notice, setNotice] = useState<PillNoticeEvent | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const [now, setNow] = useState(() => new Date());
  const [panelOpen, setPanelOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const lockedRef = useRef(config.locked);
  const mediaAnchorRef = useRef<{ posMs: number; atMs: number }>({ posMs: 0, atMs: Date.now() });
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
  const overPillRef = useRef(false);
  const overPanelRef = useRef(false);
  useEffect(() => {
    lockedRef.current = config.locked;
  }, [config.locked]);

  useEffect(() => {
    overPanelRef.current = false;
    let active = true;
    if (!panelOpen) {
      setSnapshot(null);
      return;
    }
    const load = latestRefresh(
      () => api.getPillPanelSnapshot(readNotePins()),
      (snap) => {
        if (active) setSnapshot(snap);
      },
    );
    const refresh = (event?: StorageEvent) => {
      if (event?.key && event.key !== "rbox." + NOTE_PINS_KEY) return;
      void load().catch(() => undefined);
    };
    refresh();
    window.addEventListener("storage", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", refresh);
    };
  }, [panelOpen]);

  useEffect(() => {
    if (!panelOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panelOpen]);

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
          AI_USAGE_ENABLED ? api.getAiUsageSummary() : Promise.resolve(null),
        ]);
        if (!active) return;
        const normalized = normalizePillConfig(cfg);
        setConfig(normalized);
        setTheme(settings.theme);
        setUsage(cachedUsage);
        if (normalized.items.media || normalized.panelSections.includes("media")) {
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
        if (next.items.media || next.panelSections.includes("media")) {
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
      listen<ProcessSnapshot>("pill-processes", (e) => {
        setProcesses(e.payload);
      }),
    );

    register(
      listen<PillMediaSnapshot>("pill-media", (e) => {
        if (active) applyMediaSnapshot(e.payload);
      }),
    );

    if (AI_USAGE_ENABLED) {
      register(
        listen<PillAiUsageSummary | null>("pill-ai-usage-updated", (e) => {
          setUsage(e.payload);
        }),
      );
    }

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
  const shouldTickMedia = Boolean(media?.active && media.isPlaying) && panelOpen;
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

  const lastSentSizeRef = useRef<{ w: number; h: number } | null>(null);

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
        const prev = lastSentSizeRef.current;
        if (prev && Math.abs(prev.w - w) <= 1 && Math.abs(prev.h - h) <= 1) {
          return;
        }
        lastSentSizeRef.current = { w, h };
        void api.resizePillWindow(w, h);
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
  ]);

  const closePanel = (resetPillHover = false) => {
    window.clearTimeout(openTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
    overPanelRef.current = false;
    if (resetPillHover) overPillRef.current = false;
    setPanelOpen(false);
  };

  const scheduleOpenPanel = () => {
    overPillRef.current = true;
    window.clearTimeout(closeTimerRef.current);
    if (panelOpen || dragStateRef.current?.dragging) return;
    window.clearTimeout(openTimerRef.current);
    openTimerRef.current = window.setTimeout(() => setPanelOpen(true), 120);
  };

  const scheduleClosePanel = () => {
    overPillRef.current = false;
    window.clearTimeout(openTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
    // Mouse events from the two webviews can arrive in either order.
    // Track hover explicitly instead of relying on :hover, which can stay stale on macOS WKWebView.
    closeTimerRef.current = window.setTimeout(() => {
      if (!overPanelRef.current && !overPillRef.current) setPanelOpen(false);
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
      lastSentSizeRef.current = { w: state.compactW, h: state.compactH };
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
          .resizePillWindow(state.compactW, state.compactH)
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

  const showContextMenu = () => {
    closePanel();
    void api.showPillContextMenu();
  };

  const openMainTarget = (view: string) => {
    closePanel(true);
    void api.openMainWindow(view);
  };

  const mediaRequest = useRef(0);
  const handleMediaControl = (action: PillMediaControlAction) => {
    const seq = ++mediaRequest.current;
    const optimistic =
      action === "toggle" && media ? { ...media, isPlaying: !media.isPlaying } : null;
    if (optimistic) {
      mediaAnchorRef.current = { posMs: mediaPosMs, atMs: Date.now() };
      setMedia(optimistic);
    }
    void api
      .pillMediaControl(action)
      .then((snapshot) => {
        if (seq === mediaRequest.current) applyMediaSnapshot(snapshot);
      })
      .catch(() => {
        if (optimistic && seq === mediaRequest.current)
          setMedia((current) => (current === optimistic ? media : current));
      });
  };

  const handleMediaSeek = (posMs: number) => {
    mediaAnchorRef.current = { posMs, atMs: Date.now() };
    setMediaPosMs(posMs);
    api
      .pillMediaSeek(posMs)
      .then((snap) => applyMediaSnapshot(snap))
      .catch(() => undefined);
  };

  return (
    <div
      ref={stageRef}
      className="pill-stage"
      data-pill-style={config.style}
      data-pill-orientation={config.orientation}
      data-pill-size={config.size}
      data-pill-font={config.fontStyle}
      data-pill-anim-speed={config.animationSpeed}
      style={pillStageStyleVars(config, stats)}
      onContextMenu={(e) => {
        e.preventDefault();
        showContextMenu();
      }}
      onMouseEnter={scheduleOpenPanel}
      onMouseLeave={scheduleClosePanel}
    >
      {panelOpen && (
        <PillPanelBridge
          theme={theme}
          onEnter={() => {
            overPanelRef.current = true;
            window.clearTimeout(closeTimerRef.current);
          }}
          onLeave={() => {
            overPanelRef.current = false;
            window.clearTimeout(openTimerRef.current);
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = window.setTimeout(() => {
              if (!overPanelRef.current && !overPillRef.current) setPanelOpen(false);
            }, 240);
          }}
          onContext={showContextMenu}
          onClose={() => closePanel(true)}
          config={config}
          stats={stats}
          processes={processes}
          usage={usage}
          snapshot={snapshot}
          media={media}
          mediaPositionMs={mediaPosMs}
          onMediaControl={handleMediaControl}
          onMediaSeek={handleMediaSeek}
          now={now}
          onOpenView={openMainTarget}
          onToggleTopApps={(show) => {
            void api.setPillShowTopApps(show).catch(() => undefined);
          }}
        />
      )}

      <PillSurface
        config={config}
        stats={stats}
        usage={usage}
        media={media}
        notice={notice}
        now={now}
        pillRef={pillRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onLostPointerCapture={finishPointerDrag}
        onDoubleClick={() => {
          if (justDraggedRef.current) return;
          void api.openMainWindow("monitor");
        }}
        onNoticeClick={(n) => {
          const isQuota = n.kind.startsWith("quota-");
          if (isQuota && !AI_USAGE_ENABLED) {
            setNotice(null);
            return;
          }
          const view = isQuota ? "usage" : "terminal";
          setNotice(null);
          void api.openMainWindow(view);
        }}
        onAiDoubleClick={(e) => {
          e.stopPropagation();
          if (AI_USAGE_ENABLED) openMainTarget("usage");
        }}
      />
    </div>
  );
}
