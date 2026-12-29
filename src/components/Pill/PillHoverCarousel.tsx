import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AppWindow,
  ArrowUpRight,
  Bookmark,
  Check,
  Clock3,
  FileText,
  Gauge,
  MoreHorizontal,
  Music2,
  RefreshCw,
  Settings,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { AI_USAGE_ENABLED, SCHEDULED_JOBS_ENABLED } from "../../lib/featureFlags";
import {
  formatPillCompactBytes,
  formatPillDate,
  formatPillGiB,
  formatPillSpeed,
  formatPillTime,
  formatPillUptime,
  normalizePillPanelSections,
  pillPanelSectionIndex,
  PILL_PANEL_SECTIONS,
  topAppBarWidth,
} from "../../lib/pill";
import { entryPrimaryTooltip, formatPercent } from "../../lib/monitor";
import type { MachineStats, ProcessSnapshot } from "../../lib/preferences";
import type {
  PillAiUsageSummary,
  PillConfig,
  PillMediaControlAction,
  PillMediaSnapshot,
  PillPanelSectionId,
  PillPanelSnapshot,
} from "../../types";
import { PillMediaCard } from "./PillMediaCard";
import {
  PillAppsGrid,
  PillBookmarksGrid,
  PillToolsGrid,
  PillNotesGrid,
  PillTerminalGrid,
} from "./PillPinnedGrid";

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

function meterColor(pct: number | null): string {
  if (pct !== null && pct >= 85) return "var(--pill-crit)";
  if (pct !== null && pct >= 72) return "var(--pill-warn)";
  return "var(--pill-bar)";
}

function formatShortTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export interface PillHoverCarouselProps {
  initialSection?: PillPanelSectionId | null;
  onSectionChange?: (section: PillPanelSectionId) => void;
  config: PillConfig;
  stats: MachineStats | null;
  processes?: ProcessSnapshot | null;
  usage: PillAiUsageSummary | null;
  snapshot: PillPanelSnapshot | null;
  media?: PillMediaSnapshot | null;
  mediaPositionMs?: number;
  onMediaControl?: (action: PillMediaControlAction) => void;
  onMediaSeek?: (positionMs: number) => void;
  now: Date;
  onOpenView?: (view: string) => void;
  onToggleTopApps?: (show: boolean) => void;
  onClose?: () => void;
  isPreview?: boolean;
}

type MonitorSubView = "overview" | "top" | "netStorage";

export function PillHoverCarousel({
  initialSection,
  onSectionChange,
  config,
  stats,
  processes = null,
  usage,
  snapshot,
  media = null,
  mediaPositionMs = 0,
  onMediaControl,
  onMediaSeek,
  now,
  onOpenView,
  onToggleTopApps,
  onClose,
  isPreview = false,
}: PillHoverCarouselProps) {
  const sections = normalizePillPanelSections(config.panelSections);
  const [selected, setSelected] = useState(initialSection);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const [monitorView, setMonitorView] = useState<MonitorSubView>("overview");
  const [monitorMenuOpen, setMonitorMenuOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const wheelLockRef = useRef(0);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  const safeIndex = pillPanelSectionIndex(sections, selected);
  const activeId = sections[safeIndex] ?? "monitor";
  const activeMeta = SECTION_META.get(activeId) ?? PILL_PANEL_SECTIONS[0];
  const ActiveIcon = SECTION_ICON[activeId];

  useEffect(() => {
    onSectionChange?.(activeId);
    if (activeId !== "monitor") setMonitorMenuOpen(false);
  }, [activeId, onSectionChange]);

  useEffect(() => {
    if (!monitorMenuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMonitorMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMonitorMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [monitorMenuOpen]);

  const stepPage = (delta: -1 | 1) => {
    const pages = sectionsRef.current;
    if (pages.length <= 1) return;
    setSlideDir(delta > 0 ? "next" : "prev");
    setSelected((prev) => {
      const index = pillPanelSectionIndex(pages, prev);
      return pages[(index + delta + pages.length) % pages.length];
    });
  };

  const jumpToPage = (targetIdx: number) => {
    if (targetIdx === safeIndex || targetIdx < 0 || targetIdx >= sections.length) return;
    setSlideDir(targetIdx > safeIndex ? "next" : "prev");
    setSelected(sections[targetIdx]);
  };

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest(".pill-volume")) return;
      if (sectionsRef.current.length <= 1) return;
      const grid = e.target instanceof Element && e.target.closest(".pill-pins-grid");
      if (grid && grid.scrollHeight > grid.clientHeight && Math.abs(e.deltaY) > Math.abs(e.deltaX))
        return;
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

  const openTarget = (view: string) => {
    if (isPreview) return;
    const mapped = view === "media" ? "settings" : view;
    onOpenView?.(mapped);
  };

  const closePanel = () => {
    if (isPreview) return;
    onClose?.();
  };

  const cpuPct = stats ? Math.min(100, Math.max(0, stats.cpu)) : 0;
  const gpuPct = stats && stats.gpu !== null ? Math.min(100, Math.max(0, stats.gpu)) : null;
  const showTopApps = Boolean(config.showTopApps);
  const topCpuApps = processes ? processes.topCpu.slice(0, 3) : [];
  const topMemApps = processes ? processes.topMemory.slice(0, 3) : [];
  const topCpuMax = Math.max(10, ...topCpuApps.map((e) => e.cpu));
  const topMemMax = Math.max(1, ...topMemApps.map((e) => e.memory));
  const visibleDisks = showTopApps ? fixedDisks.slice(0, 2) : fixedDisks;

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
          {activeId === "monitor" && (
            <button
              type="button"
              className={`pill-panel-icon-btn ${monitorMenuOpen ? "is-active" : ""}`}
              title="Monitor view & details (or right-click)"
              aria-label="Monitor view menu"
              aria-haspopup="menu"
              aria-expanded={monitorMenuOpen}
              onClick={() => setMonitorMenuOpen((v) => !v)}
            >
              <MoreHorizontal size={13} />
            </button>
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
          <button
            type="button"
            className="pill-panel-icon-btn"
            title="Close panel"
            aria-label="Close panel"
            onClick={closePanel}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div key={activeId} className={`pill-carousel-body is-${slideDir}`}>
        {activeId === "monitor" && (
          <div
            className="pill-sq-monitor"
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMonitorMenuOpen(true);
            }}
          >
            {monitorView !== "top" && (
              <div className="pill-sq-kpi-grid">
                <div className="pill-sq-kpi">
                  <div className="pill-sq-kpi-head">
                    <span className="pill-sq-label">CPU</span>
                  </div>
                  <strong className="pill-sq-value">
                    {stats ? `${Math.round(stats.cpu)}%` : "—"}
                  </strong>
                  <div className="pill-sq-bar-track">
                    <div
                      className="pill-sq-bar-fill"
                      style={{
                        width: `${cpuPct}%`,
                        background: meterColor(stats ? stats.cpu : null),
                      }}
                    />
                  </div>
                </div>

                <div className="pill-sq-kpi">
                  <div className="pill-sq-kpi-head">
                    <span className="pill-sq-label">RAM</span>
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
                      style={{ width: `${ramPct ?? 0}%`, background: meterColor(ramPct) }}
                    />
                  </div>
                </div>

                <div className="pill-sq-kpi">
                  <div className="pill-sq-kpi-head">
                    <span className="pill-sq-label">GPU</span>
                  </div>
                  <strong className="pill-sq-value">
                    {gpuPct !== null ? `${Math.round(gpuPct)}%` : "—"}
                  </strong>
                  <div className="pill-sq-bar-track">
                    <div
                      className="pill-sq-bar-fill"
                      style={{ width: `${gpuPct ?? 0}%`, background: meterColor(gpuPct) }}
                    />
                  </div>
                </div>
              </div>
            )}

            {(monitorView === "top" || (monitorView === "overview" && showTopApps)) && (
              <div
                className={`pill-sq-top-stacks ${monitorView === "top" ? "is-expanded" : ""}`}
                aria-label="Top CPU and memory applications"
              >
                <div className="pill-sq-top-col">
                  <div className="pill-sq-top-head">
                    <span className="pill-sq-top-title">TOP CPU</span>
                    <span className="pill-sq-top-hint">%</span>
                  </div>
                  {topCpuApps.length === 0 ? (
                    <span className="pill-sq-top-empty">
                      {processes?.warmingUp ? "Measuring…" : "Sampling…"}
                    </span>
                  ) : (
                    topCpuApps.map((entry) => (
                      <div
                        key={`cpu-${entry.pid}-${entry.name}`}
                        className="pill-sq-top-row"
                        title={entryPrimaryTooltip(entry)}
                      >
                        <div
                          className="pill-sq-top-fill"
                          style={{
                            width: `${topAppBarWidth(entry.cpu, topCpuMax)}%`,
                            background: meterColor(entry.cpu),
                          }}
                          aria-hidden="true"
                        />
                        <div className="pill-sq-top-line">
                          <span className="pill-sq-top-name">{entry.name}</span>
                          <span className="pill-sq-top-val">{formatPercent(entry.cpu)}</span>
                        </div>
                        {monitorView === "top" && (
                          <div className="pill-sq-top-sub">
                            {entry.processCount > 1
                              ? `${entry.processCount} procs · PID ${entry.pid}`
                              : `PID ${entry.pid}`}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="pill-sq-top-col">
                  <div className="pill-sq-top-head">
                    <span className="pill-sq-top-title">TOP RAM</span>
                    <span className="pill-sq-top-hint">RSS</span>
                  </div>
                  {topMemApps.length === 0 ? (
                    <span className="pill-sq-top-empty">Sampling…</span>
                  ) : (
                    topMemApps.map((entry) => (
                      <div
                        key={`mem-${entry.pid}-${entry.name}`}
                        className="pill-sq-top-row"
                        title={entryPrimaryTooltip(entry)}
                      >
                        <div
                          className="pill-sq-top-fill"
                          style={{
                            width: `${topAppBarWidth(entry.memory, topMemMax)}%`,
                            background: meterColor(ramPct),
                          }}
                          aria-hidden="true"
                        />
                        <div className="pill-sq-top-line">
                          <span className="pill-sq-top-name">{entry.name}</span>
                          <span className="pill-sq-top-val">
                            {formatPillCompactBytes(entry.memory)}
                          </span>
                        </div>
                        {monitorView === "top" && (
                          <div className="pill-sq-top-sub">
                            {formatPercent(entry.memoryPercent)} ·{" "}
                            {entry.processCount > 1 ? `${entry.processCount} procs` : `PID ${entry.pid}`}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {(monitorView === "netStorage" || (monitorView === "overview" && !showTopApps)) && (
              <>
                <div className="pill-sq-net-row">
                  <div className="pill-sq-net-cell">
                    <span className="pill-sq-label" aria-label="Download">
                      ↓
                    </span>
                    <strong className="pill-sq-net-val">
                      {stats ? formatPillSpeed(stats.down) : "—"}
                    </strong>
                  </div>
                  <span className="pill-sq-net-sep" aria-hidden="true" />
                  <div className="pill-sq-net-cell">
                    <span className="pill-sq-label" aria-label="Upload">
                      ↑
                    </span>
                    <strong className="pill-sq-net-val">
                      {stats ? formatPillSpeed(stats.up) : "—"}
                    </strong>
                  </div>
                </div>

                <div className="pill-sq-detail-list">
                  {visibleDisks.map((d) => {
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
                              background: meterColor(usedPct),
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {visibleDisks.length === 0 && (
                    <div className="pill-sq-kv-row">
                      <span className="pill-sq-kv-key">Storage</span>
                      <span className="pill-sq-kv-val">No fixed drives reported</span>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="pill-sq-quick-strip">
              {monitorView === "overview" && showTopApps ? (
                <span className="pill-sq-quick-net">
                  <span>↓ {stats ? formatPillSpeed(stats.down) : "—"}</span>
                  <span>↑ {stats ? formatPillSpeed(stats.up) : "—"}</span>
                </span>
              ) : (
                <span className="pill-sq-quick-net">
                  {monitorView === "top"
                    ? "Top 3 CPU & Memory"
                    : monitorView === "netStorage"
                      ? "Network & Storage"
                      : "Right-click for more"}
                </span>
              )}
              <button
                type="button"
                className="pill-sq-details-btn"
                onClick={() =>
                  setMonitorView((prev) =>
                    prev === "overview" ? (showTopApps ? "netStorage" : "top") : "overview",
                  )
                }
              >
                {monitorView === "overview" ? (showTopApps ? "Details ›" : "Top apps ›") : "‹ Overview"}
              </button>
            </div>

            {monitorMenuOpen && (
              <div ref={menuRef} className="pill-sq-menu" role="menu" aria-label="Monitor panel menu">
                {(
                  [
                    ["overview", "Overview"],
                    ["top", "Top 3 CPU & RAM"],
                    ["netStorage", "Network & Storage"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={monitorView === id}
                    className="pill-sq-menu-item"
                    onClick={() => {
                      setMonitorView(id);
                      setMonitorMenuOpen(false);
                    }}
                  >
                    <span className="pill-sq-menu-check">
                      {monitorView === id && <Check size={11} aria-hidden="true" />}
                    </span>
                    <span>{label}</span>
                  </button>
                ))}
                {onToggleTopApps && (
                  <>
                    <div className="pill-sq-menu-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={showTopApps}
                      className="pill-sq-menu-item"
                      onClick={() => {
                        onToggleTopApps(!showTopApps);
                        setMonitorMenuOpen(false);
                      }}
                    >
                      <span className="pill-sq-menu-check">
                        {showTopApps && <Check size={11} aria-hidden="true" />}
                      </span>
                      <span>Show top apps</span>
                    </button>
                  </>
                )}
                {!isPreview && (
                  <>
                    <div className="pill-sq-menu-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      className="pill-sq-menu-item"
                      onClick={() => {
                        setMonitorMenuOpen(false);
                        openTarget("monitor");
                      }}
                    >
                      <span className="pill-sq-menu-check">
                        <ArrowUpRight size={11} aria-hidden="true" />
                      </span>
                      <span>Open System monitor</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {activeId === "media" && (
          <PillMediaCard
            media={media}
            positionMs={mediaPositionMs}
            onControl={onMediaControl}
            onSeek={onMediaSeek}
            isPreview={isPreview}
          />
        )}

        {AI_USAGE_ENABLED && activeId === "usage" && (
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
            <PillNotesGrid
              paths={snapshot?.pinnedNotes}
              isPreview={isPreview}
              onOpen={openTarget}
            />
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("notes")}>
              Open Note Vault
            </button>
          </div>
        )}

        {activeId === "bookmarks" && (
          <div className="pill-sq-stack">
            <PillBookmarksGrid bookmarks={snapshot?.bookmarks} isPreview={isPreview} />
            <button
              type="button"
              className="pill-carousel-cta"
              onClick={() => openTarget("bookmarks")}
            >
              Open Bookmarks
            </button>
          </div>
        )}

        {activeId === "terminal" && (
          <div className="pill-sq-stack">
            <PillTerminalGrid isPreview={isPreview} onOpen={openTarget} />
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
            <PillAppsGrid isPreview={isPreview} />
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("apps")}>
              Open Applications
            </button>
          </div>
        )}

        {SCHEDULED_JOBS_ENABLED && activeId === "jobs" && (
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
            <PillToolsGrid isPreview={isPreview} onOpen={openTarget} />
            <button type="button" className="pill-carousel-cta" onClick={() => openTarget("tools")}>
              Open Tools
            </button>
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
        <div className="pill-carousel-rail" role="tablist" aria-label="Hover panel sections">
          {sections.map((id, idx) => {
            const meta = SECTION_META.get(id);
            const Icon = SECTION_ICON[id];
            const active = idx === safeIndex;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                title={meta?.label ?? id}
                aria-label={meta?.label ?? id}
                className={`pill-rail-btn ${active ? "is-active" : ""}`}
                onClick={() => jumpToPage(idx)}
              >
                <Icon size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </footer>
    </aside>
  );
}
