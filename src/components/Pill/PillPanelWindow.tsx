import "../../styles/pill.css";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/tauri";
import { useLocal } from "../../lib/workbench";
import type { PillMediaControlAction, PillPanelSectionId, ThemeMode } from "../../types";
import { PillHoverCarousel, type PillHoverCarouselProps } from "./PillHoverCarousel";
import { pillStageStyleVars } from "./PillSurface";

type BridgeProps = PillHoverCarouselProps & {
  theme: ThemeMode;
  onEnter: () => void;
  onLeave: () => void;
  onContext: () => void;
  onClose: () => void;
};
type PanelData = Pick<
  BridgeProps,
  "theme" | "config" | "stats" | "processes" | "usage" | "snapshot" | "media"
> & { now: number };
type Action =
  | { type: "ready" | "enter" | "leave" | "context" | "close" }
  | { type: "media"; action: PillMediaControlAction }
  | { type: "seek"; position: number }
  | { type: "open"; view: string }
  | { type: "setTopApps"; show: boolean };

function send(action: Action) {
  void emitTo("pill", "pill-panel-action", action);
}

// Keep the compact window as the single owner of live data and media commands.
export function PillPanelBridge(props: BridgeProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [revision, setRevision] = useState(0);
  const { config, theme, stats, processes, usage, snapshot, media, now, mediaPositionMs } = props;
  const vertical = config.orientation === "vertical";

  useEffect(() => {
    let active = true;
    const subscriptions = Promise.all([
      listen<Action>(
        "pill-panel-action",
        ({ payload }) => {
          if (!active) return;
          const p = latest.current;
          switch (payload.type) {
            case "ready":
              setRevision((v) => v + 1);
              break;
            case "enter":
              p.onEnter();
              break;
            case "leave":
              p.onLeave();
              break;
            case "context":
              p.onContext();
              break;
            case "close":
              p.onClose();
              break;
            case "media":
              p.onMediaControl?.(payload.action);
              break;
            case "seek":
              p.onMediaSeek?.(payload.position);
              break;
            case "open":
              p.onOpenView?.(payload.view);
              break;
            case "setTopApps":
              p.onToggleTopApps?.(payload.show);
              break;
          }
        },
        { target: "pill" },
      ),
      listen(
        "pill-panel-closed",
        () => {
          if (active) latest.current.onClose();
        },
        { target: "pill" },
      ),
    ]);
    void subscriptions.then(() => {
      if (active) void api.setPillPanelVisible(true, vertical);
    });
    return () => {
      active = false;
      void subscriptions.then((stops) => stops.forEach((stop) => stop()));
      void api.setPillPanelVisible(false, vertical);
      void emitTo("pill-panel", "pill-panel-data", null);
    };
  }, [vertical]);

  useEffect(() => {
    const data: PanelData = {
      config,
      theme,
      stats: latest.current.stats,
      processes: latest.current.processes,
      usage,
      snapshot,
      media,
      now: now.getTime(),
    };
    void emitTo("pill-panel", "pill-panel-data", data);
  }, [config, theme, usage, snapshot, media, now, revision, vertical]);

  useEffect(() => {
    void emitTo("pill-panel", "pill-panel-stats", stats);
  }, [stats, revision]);

  useEffect(() => {
    void emitTo("pill-panel", "pill-panel-processes", processes);
  }, [processes, revision]);

  // Playback ticks should not resend the entire dashboard.
  useEffect(() => {
    void emitTo("pill-panel", "pill-panel-time", mediaPositionMs ?? 0);
  }, [mediaPositionMs, revision]);
  return null;
}

export function PillPanelWindow() {
  const [lastSection, setLastSection] = useLocal<PillPanelSectionId | null>(
    "pill.lastSection",
    null,
  );
  const [data, setData] = useState<PanelData | null>(null);
  const [position, setPosition] = useState(0);
  useEffect(() => {
    let active = true;
    const options = { target: "pill-panel" };
    const subscriptions = Promise.all([
      listen<PanelData | null>("pill-panel-data", ({ payload }) => setData(payload), options),
      listen<PanelData["stats"]>(
        "pill-panel-stats",
        ({ payload }) => setData((prev) => (prev ? { ...prev, stats: payload } : prev)),
        options,
      ),
      listen<PanelData["processes"]>(
        "pill-panel-processes",
        ({ payload }) => setData((prev) => (prev ? { ...prev, processes: payload } : prev)),
        options,
      ),
      listen<number>("pill-panel-time", ({ payload }) => setPosition(payload), options),
    ]);
    void subscriptions.then(() => {
      if (active) send({ type: "ready" });
    });
    return () => {
      active = false;
      void subscriptions.then((stops) => stops.forEach((stop) => stop()));
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") send({ type: "close" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const theme = data?.theme;
  useLayoutEffect(() => {
    if (!theme) return;
    document.documentElement.dataset.theme = theme === "paper" ? "light" : theme;
    document.documentElement.dataset.palette = theme;
  }, [theme]);
  if (!data) return null;
  const { config, stats, now, ...rest } = data;
  return (
    <div
      className="pill-stage"
      data-pill-style={config.style}
      data-pill-orientation={config.orientation}
      data-pill-size={config.size}
      data-pill-font={config.fontStyle}
      data-pill-anim-speed={config.animationSpeed}
      style={pillStageStyleVars(config, stats)}
      onMouseEnter={() => send({ type: "enter" })}
      onMouseLeave={() => send({ type: "leave" })}
      onContextMenu={(e) => {
        e.preventDefault();
        send({ type: "context" });
      }}
    >
      <PillHoverCarousel
        {...rest}
        initialSection={lastSection}
        onSectionChange={setLastSection}
        config={config}
        stats={stats}
        now={new Date(now)}
        mediaPositionMs={position}
        onMediaControl={(action) => send({ type: "media", action })}
        onMediaSeek={(position) => send({ type: "seek", position })}
        onOpenView={(view) => send({ type: "open", view })}
        onToggleTopApps={(show) => send({ type: "setTopApps", show })}
        onClose={() => send({ type: "close" })}
      />
    </div>
  );
}
