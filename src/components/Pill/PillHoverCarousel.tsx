import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AppWindow,
  ArrowUpRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  Gauge,
  Music2,
  RefreshCw,
  Settings,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  formatPillDate,
  formatPillGiB,
  formatPillSpeed,
  formatPillTemp,
  formatPillTime,
  formatPillUptime,
  normalizePillPanelSections,
  PILL_PANEL_SECTIONS,
  weatherKindFromWmo,
  type WeatherIconKind,
} from "../../lib/pill";
import type { MachineStats } from "../../lib/preferences";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillLyricsResult,
  PillMediaControlAction,
  PillMediaSnapshot,
  PillPanelSectionId,
  PillPanelSnapshot,
  PillWeatherSnapshot,
} from "../../types";
import { PillMediaCard } from "./PillMediaCard";
import { WeatherGlyph } from "./PillSurface";

const SECTION_ICON: Record<PillPanelSectionId, LucideIcon> = {
  monitor: Activity,
  media: Music2,
  usage: Gauge,
  notes: FileText,
  bookmarks: Bookmark,
  terminal: SquareTerminal,
  apps: AppWindow,
  jobs: Clock3,
  tools: Wrench,
  sync: RefreshCw,
};

const SECTION_META = new Map(PILL_PANEL_SECTIONS.map((s) => [s.id, s]));

function formatShortTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export interface PillHoverCarouselProps {
  config: PillConfig;
  stats: MachineStats | null;
  weather: PillWeatherSnapshot | null;
  usage: PillAiUsageSummary | null;
  snapshot: PillPanelSnapshot | null;
  media?: PillMediaSnapshot | null;
  mediaPositionMs?: number;
  lyrics?: PillLyricsResult | null;
  lyricsLoading?: boolean;
  onMediaControl?: (action: PillMediaControlAction) => void;
  onMediaSeek?: (positionMs: number) => void;
  onToggleMediaLyrics?: () => void;
  onToggleIslandLyrics?: () => void;
  now: Date;
  onOpenView?: (view: string) => void;
  isPreview?: boolean;
}

export function PillHoverCarousel({
  config,
  stats,
  weather,
  usage,
  snapshot,
  media = null,
  mediaPositionMs = 0,
  lyrics = null,
  lyricsLoading = false,
  onMediaControl,
  onMediaSeek,
  onToggleMediaLyrics,
  onToggleIslandLyrics,
  now,
  onOpenView,
  isPreview = false,
}: PillHoverCarouselProps) {
  const sections = normalizePillPanelSections(config.panelSections);
  const [activeIndex, setActiveIndex] = useState(0);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const panelRef = useRef<HTMLElement>(null);
  const wheelLockRef = useRef(0);
  const countRef = useRef(sections.length);
  countRef.current = sections.length;

  const safeIndex = activeIndex < sections.length ? activeIndex : 0;
  const activeId = sections[safeIndex] ?? "monitor";
  const activeMeta = SECTION_META.get(activeId) ?? PILL_PANEL_SECTIONS[0];
  const ActiveIcon = SECTION_ICON[activeId];

  useEffect(() => {
    if (activeIndex >= sections.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, sections.length]);

  const stepPage = (delta: -1 | 1) => {
    if (countRef.current <= 1) return;
    setSlideDir(delta > 0 ? "next" : "prev");
    setActiveIndex((prev) => {
      const len = countRef.current;
      return (prev + delta + len) % len;
    });
  };

  const jumpToPage = (targetIdx: number) => {
    if (targetIdx === safeIndex || targetIdx < 0 || targetIdx >= sections.length) return;
    setSlideDir(targetIdx > safeIndex ? "next" : "prev");
    setActiveIndex(targetIdx);
  };

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (countRef.current <= 1) return;
      const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(dominant) < 6) return;
      e.preventDefault();
      e.stopPropagation();
      const nowMs = Date.now();
      if (nowMs - wheelLockRef.current < 180) return;
      wheelLockRef.current = nowMs;
      stepPage(dominant > 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const ramPct = stats && stats.total > 0 ? Math.round((stats.used / stats.total) * 100) : null;
  const fixedDisks = stats ? stats.disks.filter((d) => d.total > 0).slice(0, 2) : [];
  const weatherMeta = weather
    ? weatherKindFromWmo(weather.weatherCode, weather.isDay)
    : { kind: "unknown" as WeatherIconKind, label: "Loading weather" };

  const openTarget = (view: string) => {
    if (isPreview) return;
    const mapped = view === "media" ? "settings" : view;
    onOpenView?.(mapped);
  };

  const cpuPct = stats ? Math.min(100, Math.max(0, stats.cpu)) : 0;
  const gpuPct = stats && stats.gpu !== null ? Math.min(100, Math.max(0, stats.gpu)) : null;

  return (
    <aside
      ref={panelRef}
      className={`pill-hover-panel pill-carousel ${isPreview ? "is-preview" : ""}`}
      aria-label="Desktop pill quick panel"
    >
      <header className="pill-panel-head">
        <div className="pill-panel-title-wrap">
          <div className="pill-carousel-heading">
            <ActiveIcon size={13} strokeWidth={2} aria-hidden="true" />
            <span className="pill-panel-title">{activeMeta.label}</span>
          </div>
          <span className="pill-panel-sub">
            {activeId === "monitor"
              ? `${formatPillTime(now, config.use24Hour)} · ${formatPillDate(now)}${stats ? ` · Up ${formatPillUptime(stats.uptime)}` : ""}`
              : activeId === "media" && media?.active
                ? media.isPlaying
                  ? "Playing now"
                  : "Paused"
                : activeMeta.description}
          </span>
        </div>
        <div className="pill-panel-head-actions">
          {sections.length > 1 && (
            <span className="pill-carousel-index" aria-hidden="true">
              {safeIndex + 1}/{sections.length}
            </span>
          )}
          {activeId !== "media" && (
            <button
              type="button"
              className="pill-panel-icon-btn"
              title={`Open ${activeMeta.label}`}
              aria-label={`Open ${activeMeta.label}`}
              onClick={() => openTarget(activeId)}
            >
              <ArrowUpRight size={13} />
            </button>
          )}
          <button
            type="button"
            className="pill-panel-icon-btn"
            title="Pill settings"
            aria-label="Open Pill settings"
            onClick={() => openTarget("settings")}
          >
            <Settings size={12} />
          </button>
        </div>
      </header>

      <div key={activeId} className={`pill-carousel-body is-${slideDir}`}>
        {activeId === "monitor" && (
          <div className="pill-sq-monitor">
            <div className="pill-sq-kpi-grid">
              <div className="pill-sq-kpi">
                <div className="pill-sq-kpi-head">
                  <span className="pill-sq-label" style={{ color: "var(--pill-cpu)" }}>
                    CPU
                  </span>
                </div>
                <strong className="pill-sq-value">
                  {stats ? `${Math.round(stats.cpu)}%` : "—"}
                </strong>
                <div className="pill-sq-bar-track">
                  <div
                    className="pill-sq-bar-fill"
                    style={{ width: `${cpuPct}%`, background: "var(--pill-cpu)" }}
                  />
                </div>
              </div>

              <div className="pill-sq-kpi">
                <div className="pill-sq-kpi-head">
                  <span className="pill-sq-label" style={{ color: "var(--pill-ram)" }}>
                    RAM
                  </span>
                  {stats && stats.total > 0 && (
                    <span className="pill-sq-kpi-sub">
                      {Math.round(stats.used / 1073741824)}/{Math.round(stats.total / 1073741824)}G
                    </span>
                  )}
                </div>
                <strong className="pill-sq-value">{ramPct !== null ? `${ramPct}%` : "—"}</strong>
                <div className="pill-sq-bar-track">
                  <div
                    className="pill-sq-bar-fill"
                    style={{ width: `${ramPct ?? 0}%`, background: "var(--pill-ram)" }}
                  />
                </div>
              </div>

              <div className="pill-sq-kpi">
                <div className="pill-sq-kpi-head">
                  <span className="pill-sq-label" style={{ color: "var(--pill-gpu)" }}>
                    GPU
                  </span>
                </div>
                <strong className="pill-sq-value">
                  {gpuPct !== null ? `${Math.round(gpuPct)}%` : "—"}
                </strong>
                <div className="pill-sq-bar-track">
                  <div
                    className="pill-sq-bar-fill"
                    style={{ width: `${gpuPct ?? 0}%`, background: "var(--pill-gpu)" }}
                  />
                </div>
              </div>
            </div>

            <div className="pill-sq-net-row">
              <div className="pill-sq-net-cell">
                <span className="pill-sq-label" style={{ color: "var(--pill-down)" }}>
                  Download ↓
                </span>
                <strong className="pill-sq-net-val">
                  {stats ? formatPillSpeed(stats.down) : "—"}
                </strong>
              </div>
              <div className="pill-sq-net-cell">
                <span className="pill-sq-label" style={{ color: "var(--pill-up)" }}>
                  Upload ↑
                </span>
                <strong className="pill-sq-net-val">
                  {stats ? formatPillSpeed(stats.up) : "—"}
                </strong>
              </div>
            </div>

            <div className="pill-sq-detail-list">
              {fixedDisks.map((d) => {
                const usedPct = Math.round((1 - d.free / d.total) * 100);
                return (
                  <div key={d.name} className="pill-sq-disk-row">
                    <div className="pill-sq-kv-row">
                      <span className="pill-sq-kv-key">{d.name}</span>
                      <span className="pill-sq-kv-val">
                        {formatPillGiB(d.free)} free · {usedPct}%
                      </span>
                    </div>
                    <div className="pill-sq-bar-track">
                      <div
                        className="pill-sq-bar-fill"
                        style={{
                          width: `${Math.min(100, Math.max(0, usedPct))}%`,
                          background: "var(--pill-disk)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
              {fixedDisks.length === 0 && (
                <div className="pill-sq-kv-row">
                  <span className="pill-sq-kv-key">Storage</span>
                  <span className="pill-sq-kv-val">No fixed drives reported</span>
                </div>
              )}
            </div>

            {weather && (
              <div className="pill-sq-weather-strip">
                <div className="pill-panel-weather-left">
                  <span className={`pill-weather-icon is-${weatherMeta.kind}`}>
                    <WeatherGlyph kind={weatherMeta.kind} size={15} />
                  </span>
                  <div className="pill-panel-weather-meta">
                    <strong>{weather.location}</strong>
                    <small>{weather.error ?? weatherMeta.label}</small>
                  </div>
                </div>
                <strong className="pill-sq-weather-temp">
                  {weather.weatherCode >= 0
                    ? `${formatPillTemp(weather.tempC, config.tempUnit)}${config.tempUnit}`
                    : "—"}
                </strong>
              </div>
            )}
          </div>
        )}

        {activeId === "media" && (
          <PillMediaCard
            media={media}
            positionMs={mediaPositionMs}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            lyricsEnabled={config.mediaLyricsEnabled}
            islandLyricsEnabled={config.islandLyricsEnabled}
            onlineLookupEnabled={config.lyricsOnlineLookup}
            onControl={onMediaControl}
            onSeek={onMediaSeek}
            onToggleLyrics={onToggleMediaLyrics}
            onToggleIslandLyrics={onToggleIslandLyrics}
            isPreview={isPreview}
          />
        )}

        {activeId === "usage" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-feature">
              <div className="pill-carousel-kpi-row">
                <span className="pill-sq-label" style={{ color: "var(--pill-ai)" }}>
                  {usage?.providerLabel ?? "No active provider"}
                </span>
                {usage?.alertLevel && usage.alertLevel !== "none" && (
                  <span className={`pill-sq-status is-${usage.alertLevel}`}>
                    {usage.alertLevel}
                  </span>
                )}
              </div>
              <div className="pill-sq-hero-num">{usage?.text ?? "—"}</div>
              <div className="pill-panel-sub">
                {usage?.title ?? "Refresh AI usage inside Luremo to display live quota details."}
              </div>
              {typeof usage?.peakPercent === "number" && Number.isFinite(usage.peakPercent) && (
                <div className="pill-sq-bar-track" style={{ marginTop: 10 }}>
                  <div
                    className="pill-sq-bar-fill"
                    style={{
                      width: `${Math.min(100, Math.max(0, usage.peakPercent))}%`,
                      background:
                        usage.alertLevel === "critical"
                          ? "#ef4444"
                          : usage.alertLevel === "warning"
                            ? "#f59e0b"
                            : "var(--pill-ai)",
                    }}
                  />
                </div>
              )}
            </div>
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("usage")}>
              Open AI usage dashboard
            </button>
          </div>
        )}

        {activeId === "notes" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-section-head">
              <span>{snapshot ? `${snapshot.noteCount} notes in vault` : "Loading vault…"}</span>
              <button type="button" className="pill-panel-link" onClick={() => openTarget("notes")}>
                Open Vault
              </button>
            </div>
            <div className="pill-sq-list">
              {snapshot && snapshot.recentNotes.length > 0 ? (
                snapshot.recentNotes.slice(0, 5).map((note) => (
                  <button
                    key={note.path}
                    type="button"
                    className="pill-sq-list-row"
                    title={note.path}
                    onClick={() => openTarget("notes")}
                  >
                    <span className="pill-carousel-item-title">{note.title}</span>
                    <span className="pill-carousel-item-meta">
                      {formatShortTimestamp(note.modifiedAt)}
                    </span>
                  </button>
                ))
              ) : (
                <div className="pill-carousel-empty">
                  No recent notes found yet. Open Vault to create one.
                </div>
              )}
            </div>
          </div>
        )}

        {activeId === "bookmarks" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-section-head">
              <span>
                {snapshot ? `${snapshot.bookmarkCount} saved bookmarks` : "Loading bookmarks…"}
              </span>
              <button
                type="button"
                className="pill-panel-link"
                onClick={() => openTarget("bookmarks")}
              >
                Open
              </button>
            </div>
            <div className="pill-sq-list">
              {snapshot && snapshot.bookmarks.length > 0 ? (
                snapshot.bookmarks.slice(0, 5).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="pill-sq-list-row"
                    title={b.url}
                    onClick={() => openTarget("bookmarks")}
                  >
                    <span className="pill-carousel-item-title">
                      {b.pinned ? "★ " : ""}
                      {b.title}
                    </span>
                    <span className="pill-carousel-item-meta">{b.host}</span>
                  </button>
                ))
              ) : (
                <div className="pill-carousel-empty">
                  No bookmarks saved yet. Add favorites inside Luremo.
                </div>
              )}
            </div>
          </div>
        )}

        {activeId === "terminal" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-section-head">
              <span>
                {snapshot
                  ? `${snapshot.terminalProfileCount} saved profile${snapshot.terminalProfileCount === 1 ? "" : "s"}`
                  : "Terminals"}
              </span>
              <button
                type="button"
                className="pill-panel-link"
                onClick={() => openTarget("terminal")}
              >
                Open
              </button>
            </div>
            <div className="pill-sq-list">
              {snapshot && snapshot.terminalProfiles.length > 0 ? (
                snapshot.terminalProfiles.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="pill-sq-list-row"
                    onClick={() => openTarget("terminal")}
                  >
                    <span className="pill-carousel-item-title">{name}</span>
                    <span className="pill-carousel-item-meta">Launch</span>
                  </button>
                ))
              ) : (
                <div className="pill-carousel-empty">
                  Launch multi-pane shells and snippets directly in Terminals.
                </div>
              )}
            </div>
            <button
              type="button"
              className="pill-carousel-cta"
              onClick={() => openTarget("terminal")}
            >
              Open Terminals
            </button>
          </div>
        )}

        {activeId === "apps" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-feature">
              <span className="pill-sq-label" style={{ color: "var(--pill-cpu)" }}>
                Applications
              </span>
              <p className="pill-sq-copy">
                Quick-launch your pinned desktop applications and shortcuts from Luremo.
              </p>
            </div>
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("apps")}>
              Open Applications
            </button>
          </div>
        )}

        {activeId === "jobs" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-feature">
              <span className="pill-sq-label" style={{ color: "var(--pill-uptime)" }}>
                Scheduled jobs
              </span>
              <p className="pill-sq-copy">
                Review and manage recurring automation scripts and background timers.
              </p>
            </div>
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("jobs")}>
              Open Scheduled jobs
            </button>
          </div>
        )}

        {activeId === "tools" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-section-head">
              <span>Built-in utilities</span>
            </div>
            <div className="pill-sq-list">
              {["Media Converter", "Audio Extractor", "PDF Studio", "Dev Utilities"].map(
                (label) => (
                  <button
                    key={label}
                    type="button"
                    className="pill-sq-list-row"
                    onClick={() => openTarget("tools")}
                  >
                    <span className="pill-carousel-item-title">{label}</span>
                    <span className="pill-carousel-item-meta">Open</span>
                  </button>
                ),
              )}
            </div>
          </div>
        )}

        {activeId === "sync" && (
          <div className="pill-sq-stack">
            <div className="pill-sq-feature">
              <div className="pill-carousel-kpi-row">
                <span className="pill-sq-label" style={{ color: "var(--pill-down)" }}>
                  GitHub Sync
                </span>
                <span
                  className={`pill-sq-status ${snapshot?.syncConnected ? "is-ok" : "is-muted"}`}
                >
                  {snapshot?.syncConnected ? "Connected" : "Offline"}
                </span>
              </div>
              <div className="pill-sq-repo">{snapshot?.syncRepo ?? "No repo linked"}</div>
              <div className="pill-panel-sub">
                {snapshot?.syncConnected
                  ? `Branch ${snapshot.syncBranch ?? "main"} · Last sync ${formatShortTimestamp(snapshot.lastSyncedAt)}`
                  : "Connect a private GitHub repository inside Luremo to back up notes and settings."}
              </div>
            </div>
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("sync")}>
              Open GitHub Sync
            </button>
          </div>
        )}
      </div>

      <footer className="pill-carousel-nav">
        <button
          type="button"
          className="pill-carousel-arrow"
          disabled={sections.length <= 1}
          aria-label="Previous section"
          title="Previous section (or scroll up)"
          onClick={() => stepPage(-1)}
        >
          <ChevronLeft size={13} />
        </button>

        <div className="pill-carousel-dots" role="tablist" aria-label="Hover panel sections">
          {sections.map((id, idx) => {
            const meta = SECTION_META.get(id);
            const active = idx === safeIndex;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                title={meta?.label ?? id}
                aria-label={meta?.label ?? id}
                className={`pill-carousel-dot ${active ? "is-active" : ""}`}
                onClick={() => jumpToPage(idx)}
              />
            );
          })}
        </div>

        <button
          type="button"
          className="pill-carousel-arrow"
          disabled={sections.length <= 1}
          aria-label="Next section"
          title="Next section (or scroll down)"
          onClick={() => stepPage(1)}
        >
          <ChevronRight size={13} />
        </button>
      </footer>
    </aside>
  );
}
