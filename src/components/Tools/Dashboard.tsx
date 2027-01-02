import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Gpu,
  HardDrive,
  Info,
  Loader2,
  MemoryStick,
  MoreHorizontal,
  Network,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Square,
  X,
} from "lucide-react";
import {
  buildLocalhostUrl,
  formatPortEndpoint,
  buildPerformanceChecks,
  defaultMonitorViewPrefs,
  entryBarPercent,
  entryDisplaySubtitle,
  entryPrimaryTooltip,
  filterListeningPorts,
  formatBytes,
  formatPercent,
  formatRunTime,
  formatSampleClock,
  getSectorEntries,
  nextPortSort,
  normalizeMonitorViewPrefs,
  portRowKey,
  sortListeningPorts,
  type ConsumerSector,
  type MonitorViewPrefs,
  type PortSortKey,
  type PortSortState,
} from "../../lib/monitor";
import {
  refreshMonitorNow,
  setProcessPollingEnabled,
  toggleMonitorPaused,
  useMonitorSnapshot,
} from "../../lib/monitorStore";
import {
  MONITOR_ITEMS,
  type ListeningPortEntry,
  type MonitorBarPosition,
  type MonitorItemId,
  type MonitorVisibility,
  type PortSnapshot,
  type ProcessEntry,
  type ProcessSnapshot,
} from "../../lib/preferences";
import { api } from "../../lib/tauri";
import { computeContextMenuPosition } from "../../lib/textFormat";
import { useLocal } from "../../lib/workbench";

export { Apps } from "./AppsPage";
export { Usage } from "./UsagePage";

const speed = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + " MiB/s" : (n / 1024).toFixed(1) + " KiB/s";

function Meter({ value }: { value: number }) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div className="tool-meter">
      <div
        style={{
          width: clamped + "%",
          background: clamped > 90 ? "var(--aui-warning)" : undefined,
        }}
      />
    </div>
  );
}

const METRIC_CARDS: readonly {
  id: Exclude<MonitorItemId, "storage">;
  statKey: "cpu" | "gpu" | "used" | "down" | "up";
  label: string;
  isPercent: boolean;
  sector?: ConsumerSector;
}[] = [
  { id: "cpu", statKey: "cpu", label: "CPU", isPercent: true, sector: "cpu" },
  {
    id: "gpu",
    statKey: "gpu",
    label: "GPU",
    isPercent: true,
    sector: "gpu",
  },
  { id: "memory", statKey: "used", label: "Memory", isPercent: true, sector: "memory" },
  { id: "networkDown", statKey: "down", label: "Network ↓", isPercent: false },
  { id: "networkUp", statKey: "up", label: "Network ↑", isPercent: false },
];

const SECTOR_META: readonly {
  id: ConsumerSector;
  title: string;
  shortLabel: string;
  icon: typeof MemoryStick;
}[] = [
  { id: "memory", title: "MEMORY", shortLabel: "Memory", icon: MemoryStick },
  { id: "cpu", title: "CPU", shortLabel: "CPU", icon: Cpu },
  { id: "gpu", title: "GPU", shortLabel: "GPU", icon: Gpu },
];

interface MonitorMenuState {
  x: number;
  y: number;
  row: ProcessEntry | null;
}

interface PortMenuState {
  key: string;
  x: number;
  y: number;
  alignRight: boolean;
  anchorTop?: number;
  triggerEl: HTMLElement | null;
}

function SectorTable({
  sector,
  snapshot,
  groupMode,
  showDetails,
  selectedPid,
  onInspectRow,
  onRowContextMenu,
}: {
  sector: ConsumerSector;
  snapshot: ProcessSnapshot | null;
  groupMode: MonitorViewPrefs["groupMode"];
  showDetails: boolean;
  selectedPid: number | null;
  onInspectRow: (entry: ProcessEntry) => void;
  onRowContextMenu: (e: React.MouseEvent, entry: ProcessEntry) => void;
}) {
  const meta = SECTOR_META.find((item) => item.id === sector)!;
  const Icon = meta.icon;
  const entries = getSectorEntries(snapshot, sector, groupMode);

  const summary = useMemo(() => {
    if (!snapshot) return { text: "Sampling…", pct: 0, unavailable: false };
    if (sector === "memory") {
      const pct = snapshot.totalMemory > 0 ? (snapshot.usedMemory / snapshot.totalMemory) * 100 : 0;
      return {
        text: `${formatBytes(snapshot.usedMemory)} / ${formatBytes(snapshot.totalMemory)}`,
        pct,
        unavailable: false,
      };
    }
    if (sector === "cpu") {
      return {
        text: `${snapshot.cpuUsage.toFixed(1)}%`,
        pct: snapshot.cpuUsage,
        unavailable: false,
      };
    }
    if (snapshot.gpuUsage === null) {
      return {
        text: "Unavailable",
        pct: 0,
        unavailable: true,
      };
    }
    return {
      text: `${snapshot.gpuUsage.toFixed(1)}%`,
      pct: snapshot.gpuUsage,
      unavailable: false,
    };
  }, [sector, snapshot]);

  const emptyMessage = useMemo(() => {
    if (!snapshot) return "Collecting live process counters…";
    if (sector === "gpu") {
      if (!snapshot.gpuPerProcessAvailable) {
        return snapshot.gpuPerProcessNote ?? "Per-app GPU telemetry is unavailable on this OS.";
      }
      if (snapshot.warmingUp) {
        return snapshot.gpuPerProcessNote ?? "Measuring initial GPU usage delta…";
      }
      return "All processes are idle (0.0% GPU) right now.";
    }
    if (sector === "cpu" && snapshot.warmingUp) {
      return "Measuring initial CPU usage delta…";
    }
    return "No running processes reported.";
  }, [sector, snapshot]);

  const nameHeading = groupMode === "apps" ? "APPLICATION" : "PROCESS";

  return (
    <section
      className={`monitor-sector is-${sector}`}
      aria-label={`Top 5 ${meta.shortLabel} consumers`}
    >
      <div className="monitor-sector-head">
        <div className="monitor-sector-title">
          <Icon size={14} aria-hidden="true" />
          <span className="monitor-sector-code">{meta.title}</span>
          <span className="monitor-sector-tag">TOP 5</span>
        </div>
        <div className="monitor-sector-summary">
          <span className="monitor-sector-reading">{summary.text}</span>
          {!summary.unavailable && (
            <span className="monitor-sector-meter" aria-hidden="true">
              <span
                className={summary.pct >= 90 ? "is-warn" : undefined}
                style={{ width: `${Math.min(100, Math.max(0, summary.pct))}%` }}
              />
            </span>
          )}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="monitor-sector-empty">{emptyMessage}</div>
      ) : (
        <div className="monitor-table-wrap">
          <table className={`monitor-table ${showDetails ? "is-detailed" : "is-simple"}`}>
            <thead>
              <tr>
                <th scope="col" className="col-rank">
                  #
                </th>
                <th scope="col" className="col-name">
                  {nameHeading}
                </th>
                {sector === "memory" ? (
                  <>
                    <th scope="col" className="col-primary">
                      MEMORY
                    </th>
                    {showDetails && (
                      <>
                        <th scope="col" className="col-metric">
                          CPU
                        </th>
                        <th scope="col" className="col-metric">
                          GPU
                        </th>
                      </>
                    )}
                  </>
                ) : sector === "cpu" ? (
                  <>
                    <th scope="col" className="col-primary">
                      CPU
                    </th>
                    {showDetails && (
                      <>
                        <th scope="col" className="col-metric">
                          MEMORY
                        </th>
                        <th scope="col" className="col-metric">
                          GPU
                        </th>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <th scope="col" className="col-primary">
                      GPU
                    </th>
                    {showDetails && (
                      <>
                        <th scope="col" className="col-metric">
                          CPU
                        </th>
                        <th scope="col" className="col-metric">
                          MEMORY
                        </th>
                      </>
                    )}
                  </>
                )}
                {showDetails && (
                  <th scope="col" className="col-time">
                    UPTIME
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, idx) => {
                const barPct = entryBarPercent(entry, sector);
                const isHigh = barPct >= 75;
                const isSelected = selectedPid === entry.pid;
                const rowKey = `${sector}-${groupMode}-${entry.pid}-${entry.name}`;
                return (
                  <tr
                    key={rowKey}
                    className={`monitor-table-row ${isSelected ? "is-selected" : ""}`}
                    title={entryPrimaryTooltip(entry)}
                    onClick={() => onInspectRow(entry)}
                    onContextMenu={(e) => onRowContextMenu(e, entry)}
                  >
                    <td className="col-rank">{String(idx + 1).padStart(2, "0")}</td>
                    <td className="col-name">
                      <div className="monitor-proc-cell">
                        <span className="monitor-proc-name">{entry.name}</span>
                        {showDetails && (
                          <span className="monitor-proc-meta">
                            {groupMode === "apps" && entry.processCount > 1 && (
                              <span className="monitor-proc-count">×{entry.processCount}</span>
                            )}
                            <span className="monitor-proc-pid">
                              {entryDisplaySubtitle(entry, groupMode)}
                            </span>
                          </span>
                        )}
                      </div>
                    </td>
                    {sector === "memory" ? (
                      <>
                        <td className="col-primary">
                          <div className="monitor-bar-cell">
                            <span className="monitor-bar-values">
                              <strong>{formatBytes(entry.memory)}</strong>
                              <small>{formatPercent(entry.memoryPercent)}</small>
                            </span>
                            <span className="monitor-inline-bar" aria-hidden="true">
                              <span
                                className={isHigh ? "is-warn" : undefined}
                                style={{ width: `${Math.max(2, barPct)}%` }}
                              />
                            </span>
                          </div>
                        </td>
                        {showDetails && (
                          <>
                            <td className="col-metric">{formatPercent(entry.cpu)}</td>
                            <td className="col-metric">{formatPercent(entry.gpu)}</td>
                          </>
                        )}
                      </>
                    ) : sector === "cpu" ? (
                      <>
                        <td className="col-primary">
                          <div className="monitor-bar-cell">
                            <span className="monitor-bar-values">
                              <strong>{formatPercent(entry.cpu)}</strong>
                            </span>
                            <span className="monitor-inline-bar" aria-hidden="true">
                              <span
                                className={isHigh ? "is-warn" : undefined}
                                style={{ width: `${Math.max(entry.cpu > 0 ? 2 : 0, barPct)}%` }}
                              />
                            </span>
                          </div>
                        </td>
                        {showDetails && (
                          <>
                            <td className="col-metric">{formatBytes(entry.memory)}</td>
                            <td className="col-metric">{formatPercent(entry.gpu)}</td>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <td className="col-primary">
                          <div className="monitor-bar-cell">
                            <span className="monitor-bar-values">
                              <strong>{formatPercent(entry.gpu)}</strong>
                            </span>
                            <span className="monitor-inline-bar" aria-hidden="true">
                              <span
                                className={isHigh ? "is-warn" : undefined}
                                style={{
                                  width: `${Math.max((entry.gpu ?? 0) > 0 ? 2 : 0, barPct)}%`,
                                }}
                              />
                            </span>
                          </div>
                        </td>
                        {showDetails && (
                          <>
                            <td className="col-metric">{formatPercent(entry.cpu)}</td>
                            <td className="col-metric">{formatBytes(entry.memory)}</td>
                          </>
                        )}
                      </>
                    )}
                    {showDetails && <td className="col-time">{formatRunTime(entry.runTime)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function MonitorContextMenu({
  menu,
  prefs,
  barPosition,
  paused,
  onClose,
  onUpdatePrefs,
  onChangeBarPosition,
  onTogglePause,
  onInspectRow,
  onResetView,
}: {
  menu: MonitorMenuState;
  prefs: MonitorViewPrefs;
  barPosition: MonitorBarPosition;
  paused: boolean;
  onClose: () => void;
  onUpdatePrefs: (patch: Partial<MonitorViewPrefs>) => void;
  onChangeBarPosition: (pos: MonitorBarPosition) => void;
  onTogglePause: () => void;
  onInspectRow: (entry: ProcessEntry) => void;
  onResetView: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { left, top } = computeContextMenuPosition(
      menu.x,
      menu.y,
      el.offsetWidth,
      el.offsetHeight,
      window.innerWidth,
      window.innerHeight,
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;

    const onOutside = (event: Event) => {
      if (!el.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      const items = Array.from(el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[idx <= 0 ? items.length - 1 : idx - 1].focus();
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onOutside, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onOutside, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [menu, onClose]);

  const act = (fn: () => void) => {
    fn();
    onClose();
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  return (
    <div ref={ref} className="monitor-context-menu" role="menu" aria-label="System monitor options">
      {menu.row && (
        <>
          <div className="monitor-menu-section-label">{menu.row.name}</div>
          <button
            type="button"
            role="menuitem"
            className="monitor-menu-item"
            onClick={() => act(() => onInspectRow(menu.row!))}
          >
            <span className="monitor-menu-check" />
            <span>Inspect details</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="monitor-menu-item"
            onClick={() => act(() => copyText(menu.row!.name))}
          >
            <span className="monitor-menu-check">
              <Copy size={12} aria-hidden="true" />
            </span>
            <span>Copy name</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="monitor-menu-item"
            onClick={() => act(() => copyText(String(menu.row!.pid)))}
          >
            <span className="monitor-menu-check">
              <Copy size={12} aria-hidden="true" />
            </span>
            <span>Copy PID ({menu.row.pid})</span>
          </button>
          <div className="monitor-menu-sep" role="separator" />
        </>
      )}

      <div className="monitor-menu-section-label">Show details</div>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={prefs.showDetails}
        className="monitor-menu-item"
        onClick={() => act(() => onUpdatePrefs({ showDetails: !prefs.showDetails }))}
      >
        <span className="monitor-menu-check">
          {prefs.showDetails && <Check size={12} aria-hidden="true" />}
        </span>
        <span>Metric columns &amp; PIDs</span>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={prefs.showChecks}
        className="monitor-menu-item"
        onClick={() => act(() => onUpdatePrefs({ showChecks: !prefs.showChecks }))}
      >
        <span className="monitor-menu-check">
          {prefs.showChecks && <Check size={12} aria-hidden="true" />}
        </span>
        <span>Performance checks</span>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={prefs.showStorage}
        className="monitor-menu-item"
        onClick={() => act(() => onUpdatePrefs({ showStorage: !prefs.showStorage }))}
      >
        <span className="monitor-menu-check">
          {prefs.showStorage && <Check size={12} aria-hidden="true" />}
        </span>
        <span>Storage volumes</span>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={prefs.showToggles}
        className="monitor-menu-item"
        onClick={() => act(() => onUpdatePrefs({ showToggles: !prefs.showToggles }))}
      >
        <span className="monitor-menu-check">
          {prefs.showToggles && <Check size={12} aria-hidden="true" />}
        </span>
        <span>Status bar item toggles</span>
      </button>

      <div className="monitor-menu-sep" role="separator" />
      <div className="monitor-menu-section-label">Top 5 sector</div>
      {(
        [
          ["memory", "Memory"],
          ["cpu", "CPU"],
          ["gpu", "GPU"],
          ["ports", "Listening ports"],
          ["all", "All 3 sectors"],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="menuitemradio"
          aria-checked={prefs.sector === id}
          className="monitor-menu-item"
          onClick={() => act(() => onUpdatePrefs({ sector: id }))}
        >
          <span className="monitor-menu-check">
            {prefs.sector === id && <Check size={12} aria-hidden="true" />}
          </span>
          <span>{label}</span>
        </button>
      ))}

      <div className="monitor-menu-sep" role="separator" />
      <div className="monitor-menu-section-label">Grouping</div>
      {(
        [
          ["apps", "Group by apps"],
          ["processes", "Individual processes"],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="menuitemradio"
          aria-checked={prefs.groupMode === id}
          className="monitor-menu-item"
          onClick={() => act(() => onUpdatePrefs({ groupMode: id }))}
        >
          <span className="monitor-menu-check">
            {prefs.groupMode === id && <Check size={12} aria-hidden="true" />}
          </span>
          <span>{label}</span>
        </button>
      ))}

      <div className="monitor-menu-sep" role="separator" />
      <div className="monitor-menu-section-label">Status bar readout</div>
      {(
        [
          ["left", "Bottom left"],
          ["right", "Bottom right"],
        ] as const
      ).map(([pos, label]) => (
        <button
          key={pos}
          type="button"
          role="menuitemradio"
          aria-checked={barPosition === pos}
          className="monitor-menu-item"
          onClick={() => act(() => onChangeBarPosition(pos))}
        >
          <span className="monitor-menu-check">
            {barPosition === pos && <Check size={12} aria-hidden="true" />}
          </span>
          <span>{label}</span>
        </button>
      ))}

      <div className="monitor-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="monitor-menu-item"
        onClick={() => act(() => void refreshMonitorNow())}
      >
        <span className="monitor-menu-check">
          <RefreshCw size={12} aria-hidden="true" />
        </span>
        <span>Refresh now</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="monitor-menu-item"
        onClick={() => act(onTogglePause)}
      >
        <span className="monitor-menu-check">
          {paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
        </span>
        <span>{paused ? "Resume monitoring" : "Pause monitoring"}</span>
      </button>
      <button type="button" role="menuitem" className="monitor-menu-item" onClick={() => act(onResetView)}>
        <span className="monitor-menu-check">
          <RotateCcw size={12} aria-hidden="true" />
        </span>
        <span>Reset to simple view</span>
      </button>
    </div>
  );
}

function PortActionMenu({
  menu,
  entry,
  isKilling,
  onClose,
  onInspectPort,
  onOpenBrowser,
  onOpenApiUrl,
  onCopyUrl,
  onKillPort,
  onRevealExe,
  onNotify,
}: {
  menu: PortMenuState;
  entry: ListeningPortEntry;
  isKilling: boolean;
  onClose: () => void;
  onInspectPort: (entry: ListeningPortEntry) => void;
  onOpenBrowser: (entry: ListeningPortEntry) => void;
  onOpenApiUrl?: (url: string) => void;
  onCopyUrl: (entry: ListeningPortEntry) => void;
  onKillPort: (entry: ListeningPortEntry, force: boolean) => void;
  onRevealExe: (path: string) => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [confirmingKill, setConfirmingKill] = useState(false);

  useEffect(() => {
    setConfirmingKill(false);
  }, [menu.key, menu.x, menu.y]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const anchorX = menu.alignRight ? menu.x - el.offsetWidth : menu.x;
    const pos = computeContextMenuPosition(
      Math.max(8, anchorX),
      menu.y,
      el.offsetWidth,
      el.offsetHeight,
      window.innerWidth,
      window.innerHeight,
    );
    let top = pos.top;
    if (menu.anchorTop !== undefined && top < menu.y && menu.anchorTop - el.offsetHeight - 4 >= 8) {
      top = menu.anchorTop - el.offsetHeight - 4;
    }
    el.style.left = `${pos.left}px`;
    el.style.top = `${top}px`;

    const onOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (el.contains(target)) return;
      if (menu.triggerEl && menu.triggerEl.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      const items = Array.from(el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[idx <= 0 ? items.length - 1 : idx - 1].focus();
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onOutside, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onOutside, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [menu, onClose, confirmingKill]);

  const act = (fn: () => void) => {
    fn();
    onClose();
  };

  const copyPid = () => {
    void navigator.clipboard
      ?.writeText(String(entry.pid))
      .then(() => onNotify?.("success", `Copied PID ${entry.pid}`))
      .catch(() => undefined);
  };

  return (
    <div
      ref={ref}
      className="monitor-context-menu monitor-port-context-menu"
      role="menu"
      aria-label={`Actions for port ${entry.port}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="monitor-menu-section-label">
        :{entry.port} · {entry.name}
      </div>
      {entry.protocol === "tcp" && (
        <button
          type="button"
          role="menuitem"
          className="monitor-menu-item"
          onClick={() => act(() => onOpenBrowser(entry))}
        >
          <span className="monitor-menu-check">
            <ExternalLink size={12} aria-hidden="true" />
          </span>
          <span>Open in browser</span>
        </button>
      )}
      {entry.protocol === "tcp" && onOpenApiUrl && (
        <button
          type="button"
          role="menuitem"
          className="monitor-menu-item"
          onClick={() => act(() => onOpenApiUrl(buildLocalhostUrl(entry.port, entry.address)))}
        >
          <span className="monitor-menu-check">
            <Send size={12} aria-hidden="true" />
          </span>
          <span>Test in Local API Client</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="monitor-menu-item"
        onClick={() => act(() => onCopyUrl(entry))}
      >
        <span className="monitor-menu-check">
          <Copy size={12} aria-hidden="true" />
        </span>
        <span>{entry.protocol === "tcp" ? "Copy URL" : "Copy endpoint"}</span>
      </button>
      <div className="monitor-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="monitor-menu-item"
        onClick={() => act(copyPid)}
      >
        <span className="monitor-menu-check">
          <Copy size={12} aria-hidden="true" />
        </span>
        <span>Copy PID ({entry.pid})</span>
      </button>
      {entry.exePath && (
        <button
          type="button"
          role="menuitem"
          className="monitor-menu-item"
          onClick={() => act(() => onRevealExe(entry.exePath!))}
        >
          <span className="monitor-menu-check">
            <FolderOpen size={12} aria-hidden="true" />
          </span>
          <span>Reveal executable</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="monitor-menu-item"
        onClick={() => act(() => onInspectPort(entry))}
      >
        <span className="monitor-menu-check">
          <Info size={12} aria-hidden="true" />
        </span>
        <span>Inspect details</span>
      </button>
      <div className="monitor-menu-sep" role="separator" />
      {confirmingKill ? (
        <div
          className="monitor-menu-kill-confirm"
          role="group"
          aria-label={`Confirm terminate PID ${entry.pid}`}
        >
          <span className="monitor-menu-kill-label">Terminate PID {entry.pid}?</span>
          <div className="monitor-kill-confirm">
            <button
              type="button"
              className="monitor-kill-btn is-danger"
              disabled={isKilling}
              onClick={() => act(() => onKillPort(entry, false))}
            >
              {isKilling ? <Loader2 size={11} className="spin" aria-hidden="true" /> : "Kill"}
            </button>
            <button
              type="button"
              className="monitor-kill-btn is-force"
              disabled={isKilling}
              title="Force terminate"
              onClick={() => act(() => onKillPort(entry, true))}
            >
              Force
            </button>
            <button
              type="button"
              className="monitor-kill-btn"
              disabled={isKilling}
              onClick={() => setConfirmingKill(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          role="menuitem"
          className="monitor-menu-item is-danger"
          disabled={!entry.canTerminate || isKilling}
          title={
            entry.canTerminate
              ? `Kill ${entry.name} (PID ${entry.pid})`
              : "Protected system process or Luremo"
          }
          onClick={() => setConfirmingKill(true)}
        >
          <span className="monitor-menu-check">
            <Square size={11} aria-hidden="true" />
          </span>
          <span>Kill process (PID {entry.pid})</span>
        </button>
      )}
    </div>
  );
}

function portCategoryLabel(cat: ListeningPortEntry["category"]): string {
  if (cat === "database") return "DB";
  if (cat === "dev") return "DEV";
  if (cat === "system") return "SYS";
  return "APP";
}

const PORT_SORT_COLUMNS: readonly {
  key: PortSortKey;
  label: string;
  title: string;
  className: string;
  align: "left" | "right";
}[] = [
  { key: "port", label: "PORT", title: "port", className: "col-port", align: "right" },
  {
    key: "name",
    label: "PROCESS / COMMAND",
    title: "process name",
    className: "col-name",
    align: "left",
  },
  { key: "pid", label: "PID", title: "PID", className: "col-pid", align: "right" },
  { key: "memory", label: "MEMORY", title: "memory", className: "col-metric", align: "right" },
  { key: "uptime", label: "UPTIME", title: "uptime", className: "col-time", align: "right" },
];

export function PortsTable({
  snapshot,
  loading,
  error,
  filter,
  includeUdp,
  query,
  sort,
  selectedKey,
  activeMenuKey,
  killingKey,
  onChangeFilter,
  onToggleUdp,
  onChangeQuery,
  onToggleSort,
  onSelect,
  onOpenActionMenu,
  onRowContextMenu,
}: {
  snapshot: PortSnapshot | null;
  loading: boolean;
  error: string;
  filter: "dev" | "all";
  includeUdp: boolean;
  query: string;
  sort: PortSortState | null;
  selectedKey: string | null;
  activeMenuKey: string | null;
  killingKey: string | null;
  onChangeFilter: (next: "dev" | "all") => void;
  onToggleUdp: () => void;
  onChangeQuery: (next: string) => void;
  onToggleSort: (key: PortSortKey) => void;
  onSelect: (entry: ListeningPortEntry) => void;
  onOpenActionMenu: (entry: ListeningPortEntry, anchorEl: HTMLButtonElement) => void;
  onRowContextMenu: (e: React.MouseEvent, entry: ListeningPortEntry) => void;
}) {
  const rows = useMemo(
    () => sortListeningPorts(filterListeningPorts(snapshot?.entries ?? [], filter, query), sort),
    [snapshot, filter, query, sort],
  );

  return (
    <section className="monitor-sector is-ports" aria-label="Local listening ports">
      <div className="monitor-sector-head monitor-ports-head">
        <div className="monitor-sector-title">
          <Network size={14} aria-hidden="true" />
          <span className="monitor-sector-code">LISTENING PORTS</span>
          <span className="monitor-sector-tag">
            {rows.length}
            {snapshot ? ` / ${snapshot.totalCount}` : ""}
          </span>
        </div>

        <div className="monitor-ports-controls">
          <div className="segmented monitor-ports-filter" role="group" aria-label="Port filter">
            <button
              type="button"
              className={`segmented-btn ${filter === "dev" ? "is-active" : ""}`}
              aria-pressed={filter === "dev"}
              onClick={() => onChangeFilter("dev")}
            >
              Dev &amp; DBs
            </button>
            <button
              type="button"
              className={`segmented-btn ${filter === "all" ? "is-active" : ""}`}
              aria-pressed={filter === "all"}
              onClick={() => onChangeFilter("all")}
            >
              All listening
            </button>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={includeUdp}
            className={`monitor-toggle-chip ${includeUdp ? "is-on" : ""}`}
            onClick={onToggleUdp}
            title="Include UDP sockets"
          >
            UDP
          </button>
          <label className="monitor-ports-search">
            <Search size={12} aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Filter port, app, cmd…"
              aria-label="Filter listening ports"
              onChange={(e) => onChangeQuery(e.target.value)}
            />
          </label>
        </div>
      </div>

      {error && <div className="monitor-sector-empty">{error}</div>}
      {!error && snapshot?.note && (
        <div className="monitor-ports-note">{snapshot.note}</div>
      )}

      {!error && rows.length === 0 ? (
        <div className="monitor-sector-empty">
          {loading && !snapshot ? (
            <span className="monitor-inline-loading">
              <Loader2 size={14} className="spin" aria-hidden="true" />
              Scanning local listening ports…
            </span>
          ) : query.trim()
            ? `No listening ports match "${query.trim()}".`
            : filter === "dev"
              ? "No dev servers or databases detected. Switch to All listening to see system sockets."
              : "No listening sockets reported."}
        </div>
      ) : (
        !error && (
          <div className="monitor-table-wrap">
            <table className="monitor-table monitor-ports-table">
              <thead>
                <tr>
                  {PORT_SORT_COLUMNS.map((col) => {
                    const isActive = sort?.key === col.key;
                    const ariaSort = isActive
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : "none";
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        className={`${col.className} is-sortable ${isActive ? "is-sorted" : ""}`}
                        aria-sort={ariaSort}
                      >
                        <button
                          type="button"
                          className={`monitor-sort-btn ${col.align === "left" ? "is-left" : "is-right"}`}
                          title={`Sort by ${col.title}`}
                          onClick={() => onToggleSort(col.key)}
                        >
                          <span>{col.label}</span>
                          <span className="monitor-sort-icon" aria-hidden="true">
                            {isActive ? (
                              sort.direction === "asc" ? (
                                <ArrowUp size={11} />
                              ) : (
                                <ArrowDown size={11} />
                              )
                            ) : (
                              <ArrowUpDown size={10} />
                            )}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="col-actions">
                    ACTIONS
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entry) => {
                  const key = portRowKey(entry);
                  const isSelected = selectedKey === key;
                  const isMenuOpen = activeMenuKey === key;
                  const isKilling = killingKey === key;
                  const wildcard = entry.address === "0.0.0.0" || entry.address === "::";
                  const scopeLabel = entry.isLoopback ? "localhost" : wildcard ? "*" : "interface";
                  const ipBadge = entry.ipVersions.join("+");
                  return (
                    <tr
                      key={key}
                      className={`monitor-table-row ${isSelected || isMenuOpen ? "is-selected" : ""}`}
                      onClick={() => onSelect(entry)}
                      onContextMenu={(e) => onRowContextMenu(e, entry)}
                    >
                      <td className="col-port">
                        <div className="monitor-port-cell">
                          <span className="monitor-port-num">:{entry.port}</span>
                          <span className="monitor-port-meta">
                            <span>{entry.protocol.toUpperCase()}</span>
                            <span>{ipBadge}</span>
                            <span title={entry.address}>{scopeLabel}</span>
                          </span>
                        </div>
                      </td>
                      <td className="col-name">
                        <div className="monitor-proc-cell">
                          <span className="monitor-proc-title-row">
                            <span className="monitor-proc-name">{entry.name}</span>
                            <span className={`monitor-port-cat is-${entry.category}`}>
                              {portCategoryLabel(entry.category)}
                            </span>
                            {entry.isSelf && <span className="monitor-port-cat is-self">Luremo</span>}
                          </span>
                          {entry.cmdline && (
                            <span className="monitor-port-cmd" title={entry.cmdline}>
                              {entry.cmdline}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="col-pid">{entry.pid}</td>
                      <td className="col-metric">{entry.memory > 0 ? formatBytes(entry.memory) : "—"}</td>
                      <td className="col-time">{formatRunTime(entry.runTime)}</td>
                      <td
                        className="col-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="monitor-port-actions">
                          <button
                            type="button"
                            className={`monitor-port-icon-btn monitor-port-menu-btn ${isMenuOpen ? "is-active" : ""}`}
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            aria-label={`Actions for port ${entry.port} (${entry.name})`}
                            title="Actions"
                            disabled={isKilling}
                            onClick={(e) => onOpenActionMenu(entry, e.currentTarget)}
                          >
                            {isKilling ? (
                              <Loader2 size={13} className="spin" aria-hidden="true" />
                            ) : (
                              <MoreHorizontal size={14} aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}

export function Monitor({
  visibility,
  barPosition,
  onChangeBarPosition,
  onToggleItem,
  onShowAll,
  onOpenApiUrl,
  onNotify,
}: {
  visibility: MonitorVisibility;
  barPosition: MonitorBarPosition;
  onChangeBarPosition: (pos: MonitorBarPosition) => void;
  onToggleItem: (id: MonitorItemId) => void;
  onShowAll: () => void;
  onOpenApiUrl?: (url: string) => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}) {
  const { samples, error, paused, processes, processError, processRefreshing } =
    useMonitorSnapshot();
  const [prefs, setPrefs] = useLocal<MonitorViewPrefs>(
    "monitorViewPrefs",
    defaultMonitorViewPrefs(),
    normalizeMonitorViewPrefs,
  );
  const [menu, setMenu] = useState<MonitorMenuState | null>(null);
  const [portMenu, setPortMenu] = useState<PortMenuState | null>(null);
  const [inspected, setInspected] = useState<ProcessEntry | null>(null);
  const [portsSnapshot, setPortsSnapshot] = useState<PortSnapshot | null>(null);
  const [portsLoading, setPortsLoading] = useState(false);
  const [portsError, setPortsError] = useState("");
  const [portsFilter, setPortsFilter] = useState<"dev" | "all">("dev");
  const [portsIncludeUdp, setPortsIncludeUdp] = useState(false);
  const [portsQuery, setPortsQuery] = useState("");
  const [portsSort, setPortsSort] = useState<PortSortState | null>(null);
  const [inspectedPortKey, setInspectedPortKey] = useState<string | null>(null);
  const [killingKey, setKillingKey] = useState<string | null>(null);
  const portsSeqRef = useRef(0);
  const portsInFlightRef = useRef(false);
  const killRefreshTimerRef = useRef<number | undefined>(undefined);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const inspectedPort = useMemo(() => {
    if (!inspectedPortKey || !portsSnapshot) return null;
    return (
      portsSnapshot.entries.find((e) => portRowKey(e) === inspectedPortKey) ?? null
    );
  }, [inspectedPortKey, portsSnapshot]);

  const activePortMenuEntry = useMemo(() => {
    if (!portMenu) return null;
    return (
      portsSnapshot?.entries.find((e) => portRowKey(e) === portMenu.key) ?? null
    );
  }, [portMenu, portsSnapshot]);

  useEffect(() => {
    if (portMenu && !activePortMenuEntry) setPortMenu(null);
    if (inspectedPortKey && !inspectedPort) setInspectedPortKey(null);
  }, [portMenu, activePortMenuEntry, inspectedPortKey, inspectedPort]);

  const refreshPorts = useCallback(
    async (includeUdp = portsIncludeUdp, silent = false) => {
      if (silent && portsInFlightRef.current) return;
      const seq = ++portsSeqRef.current;
      portsInFlightRef.current = true;
      if (!silent) setPortsLoading(true);
      try {
        const snap = await api.machineListeningPorts(includeUdp);
        if (seq !== portsSeqRef.current) return;
        setPortsSnapshot(snap);
        setPortsError("");
      } catch (err) {
        if (seq !== portsSeqRef.current) return;
        setPortsError(String(err));
      } finally {
        if (seq === portsSeqRef.current) {
          portsInFlightRef.current = false;
          if (!silent) setPortsLoading(false);
        }
      }
    },
    [portsIncludeUdp],
  );

  useEffect(() => {
    return () => {
      if (killRefreshTimerRef.current !== undefined) {
        window.clearTimeout(killRefreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setProcessPollingEnabled(true);
    return () => setProcessPollingEnabled(false);
  }, []);

  // Fetch ports once on mount / UDP toggle for the badge count.
  useEffect(() => {
    if (paused) return;
    void refreshPorts(portsIncludeUdp, false);
  }, [paused, portsIncludeUdp, refreshPorts]);

  // Silently poll every 3s only while the Ports tab is active.
  useEffect(() => {
    if (paused || prefs.sector !== "ports") return;
    void refreshPorts(portsIncludeUdp, true);
    const id = window.setInterval(() => {
      if (!document.hidden) void refreshPorts(portsIncludeUdp, true);
    }, 3000);
    return () => window.clearInterval(id);
  }, [paused, portsIncludeUdp, prefs.sector, refreshPorts]);

  const handleKillPort = useCallback(
    async (entry: ListeningPortEntry, force: boolean) => {
      const key = portRowKey(entry);
      const prevSnapshot = portsSnapshot;
      // Invalidate any in-flight pre-kill poll so it cannot overwrite the optimistic removal.
      ++portsSeqRef.current;
      portsInFlightRef.current = false;
      setPortsLoading(false);
      setKillingKey(key);
      if (inspectedPort?.pid === entry.pid) {
        setInspectedPortKey(null);
      }
      if (prevSnapshot) {
        const remaining = prevSnapshot.entries.filter((e) => e.pid !== entry.pid);
        setPortsSnapshot({
          ...prevSnapshot,
          entries: remaining,
          devCount: remaining.filter((e) => e.category === "dev" || e.category === "database")
            .length,
          totalCount: remaining.length,
        });
      }
      try {
        await api.terminateLocalProcess(entry.pid, force);
        onNotify?.("success", `Terminated ${entry.name} (PID ${entry.pid}).`);
        if (killRefreshTimerRef.current !== undefined) {
          window.clearTimeout(killRefreshTimerRef.current);
        }
        killRefreshTimerRef.current = window.setTimeout(() => {
          killRefreshTimerRef.current = undefined;
          void refreshPorts(portsIncludeUdp, true);
        }, 350);
      } catch (err) {
        setPortsSnapshot(prevSnapshot);
        onNotify?.("error", String(err));
      } finally {
        setKillingKey(null);
      }
    },
    [inspectedPort, onNotify, portsIncludeUdp, portsSnapshot, refreshPorts],
  );

  const handleCopyPortUrl = useCallback(
    (entry: ListeningPortEntry) => {
      const url = entry.protocol === "tcp"
        ? buildLocalhostUrl(entry.port, entry.address)
        : formatPortEndpoint(entry.address, entry.port);
      void navigator.clipboard
        ?.writeText(url)
        .then(() => onNotify?.("success", `Copied ${url}`))
        .catch(() => undefined);
    },
    [onNotify],
  );

  const handleOpenPortBrowser = useCallback(
    (entry: ListeningPortEntry) => {
      const url = buildLocalhostUrl(entry.port, entry.address);
      void api.openExternalUrl(url).catch((err) => onNotify?.("error", String(err)));
    },
    [onNotify],
  );

  const handleRevealExe = useCallback(
    (exePath: string) => {
      void api.revealProcessExecutable(exePath).catch((err) => onNotify?.("error", String(err)));
    },
    [onNotify],
  );

  const updatePrefs = (patch: Partial<MonitorViewPrefs>) => {
    setPrefs((prev) => normalizeMonitorViewPrefs({ ...prev, ...patch }));
  };

  const resetView = () => {
    setPrefs(defaultMonitorViewPrefs());
    setInspected(null);
    setInspectedPortKey(null);
    setPortsSort(null);
    setPortMenu(null);
  };

  const s = samples.at(-1);
  const visibleMetrics = METRIC_CARDS.filter((m) => visibility[m.id]);
  const anyHidden = MONITOR_ITEMS.some((item) => !visibility[item.id]);
  const allHidden = visibleMetrics.length === 0 && !visibility.storage;
  const onTogglePause = () => toggleMonitorPaused(true);

  const peakCpu = useMemo(
    () => (samples.length > 0 ? Math.max(...samples.map((x) => x.cpu)) : null),
    [samples],
  );
  const performanceChecks = useMemo(
    () => buildPerformanceChecks(s, processes, peakCpu),
    [s, processes, peakCpu],
  );
  const visibleSectors: ConsumerSector[] =
    prefs.sector === "all"
      ? ["memory", "cpu", "gpu"]
      : prefs.sector === "ports"
        ? []
        : [prefs.sector];

  const openMenuAt = (
    x: number,
    y: number,
    row: ProcessEntry | null = null,
  ) => {
    setPortMenu(null);
    setMenu({ x, y, row });
  };

  const handlePageContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(e.clientX, e.clientY, null);
  };

  const handleRowContextMenu = (e: React.MouseEvent, entry: ProcessEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setInspected(entry);
    setInspectedPortKey(null);
    openMenuAt(e.clientX, e.clientY, entry);
  };

  const handlePortContextMenu = (e: React.MouseEvent, entry: ListeningPortEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    setPortMenu({
      key: portRowKey(entry),
      x: e.clientX,
      y: e.clientY,
      alignRight: false,
      triggerEl: null,
    });
  };

  const handleOpenPortActionMenu = (entry: ListeningPortEntry, anchorEl: HTMLButtonElement) => {
    const key = portRowKey(entry);
    if (portMenu && portMenu.key === key && portMenu.triggerEl === anchorEl) {
      setPortMenu(null);
      return;
    }
    setMenu(null);
    const rect = anchorEl.getBoundingClientRect();
    setPortMenu({
      key,
      x: rect.right,
      y: rect.bottom + 4,
      alignRight: true,
      anchorTop: rect.top,
      triggerEl: anchorEl,
    });
  };

  const handleMenuButtonClick = () => {
    if (menu) {
      setMenu(null);
      return;
    }
    const rect = menuBtnRef.current?.getBoundingClientRect();
    if (rect) {
      openMenuAt(rect.right - 220, rect.bottom + 6, null);
    } else {
      openMenuAt(24, 60, null);
    }
  };

  return (
    <div className="tools panel-scroll" onContextMenu={handlePageContextMenu}>
      <div className="tool-page monitor-page">
        <header>
          <div>
            <h1>System monitor</h1>
            <p className="monitor-subtitle">
              <span
                className={`monitor-live-dot ${paused ? "is-paused" : ""}`}
                aria-hidden="true"
              />
              {s
                ? s.cores +
                  " cores" +
                  (processes ? " · " + processes.processCount + " processes" : "") +
                  " · " +
                  Math.floor(s.uptime / 3600) +
                  "h " +
                  Math.floor((s.uptime % 3600) / 60) +
                  "m up"
                : paused
                  ? "Paused"
                  : "Reading counters…"}
            </p>
          </div>
          <div className="monitor-header-actions">
            <button
              ref={menuBtnRef}
              type="button"
              className={`aui-btn monitor-view-btn ${menu ? "is-active" : ""}`}
              aria-haspopup="menu"
              aria-expanded={Boolean(menu)}
              title="Open view & details menu (or right-click)"
              onClick={handleMenuButtonClick}
            >
              <MoreHorizontal size={15} aria-hidden="true" />
              <span>View</span>
            </button>
            <button
              type="button"
              className="aui-btn monitor-header-icon-btn"
              aria-label="Refresh monitor snapshot"
              title="Refresh now"
              onClick={() => {
                void refreshMonitorNow();
                void refreshPorts(portsIncludeUdp);
              }}
              disabled={processRefreshing || portsLoading}
            >
              <RefreshCw
                size={15}
                className={processRefreshing || portsLoading ? "spin" : undefined}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              className="aui-btn monitor-header-icon-btn"
              aria-label={paused ? "Resume monitoring" : "Pause monitoring"}
              title={paused ? "Resume monitoring" : "Pause monitoring"}
              onClick={onTogglePause}
            >
              {paused ? (
                <Play size={15} aria-hidden="true" />
              ) : (
                <Pause size={15} aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        {prefs.showToggles && (
          <div className="monitor-toggles" role="group" aria-label="Visible system monitor items">
            <span className="monitor-toggles-label">Show:</span>
            {MONITOR_ITEMS.map((item) => {
              const on = visibility[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className={`monitor-toggle-chip ${on ? "is-on" : ""}`}
                  onClick={() => onToggleItem(item.id)}
                >
                  {on ? <Eye size={12} /> : <EyeOff size={12} />}
                  <span>{item.label}</span>
                </button>
              );
            })}
            {anyHidden && (
              <button
                type="button"
                className="monitor-toggle-chip"
                onClick={onShowAll}
                title="Show all monitor items"
              >
                <Eye size={12} />
                <span>Show all</span>
              </button>
            )}
          </div>
        )}

        {(error || processError) && <p role="alert">{error || processError}</p>}

        {s && !allHidden && visibleMetrics.length > 0 && (
          <div className="tool-grid stats">
            {visibleMetrics.map(({ id, statKey, label, isPercent, sector: linkedSector }) => {
              const values = samples.map((x) =>
                statKey === "used" ? (x.total > 0 ? (x.used / x.total) * 100 : 0) : (x[statKey] ?? 0),
              );
              const scale = isPercent ? 100 : Math.max(1, ...values);
              const isSelected = linkedSector && prefs.sector === linkedSector;
              const peak = values.length > 0 ? Math.max(...values) : 0;
              return (
                <div
                  className={`tool-card monitor-stat-card ${linkedSector ? "is-interactive" : ""} ${
                    isSelected ? "is-selected" : ""
                  }`}
                  key={id}
                  onClick={linkedSector ? () => updatePrefs({ sector: linkedSector }) : undefined}
                  role={linkedSector ? "button" : undefined}
                  tabIndex={linkedSector ? 0 : undefined}
                  onKeyDown={
                    linkedSector
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            updatePrefs({ sector: linkedSector });
                          }
                        }
                      : undefined
                  }
                  title={
                    linkedSector ? `Show top 5 ${label} consumers` : undefined
                  }
                >
                  <h2>{label}</h2>
                  <b>
                    {s[statKey] === null
                      ? "Unavailable"
                      : !isPercent
                        ? speed(s[statKey] ?? 0)
                        : values.at(-1)!.toFixed(1) + "%"}
                  </b>
                  {s[statKey] !== null && values.length === 1 && (
                    <Meter value={(values[0] / scale) * 100} />
                  )}
                  {s[statKey] !== null && values.length > 1 && (
                    <svg viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden="true">
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        points={values
                          .map(
                            (v, j) =>
                              (j * 200) / (values.length - 1) + "," + (42 - (v / scale) * 40),
                          )
                          .join(" ")}
                      />
                    </svg>
                  )}
                  {id === "memory" && (
                    <small>
                      {formatBytes(s.used)} of {formatBytes(s.total)}
                      {prefs.showDetails && processes && processes.swapTotal > 0
                        ? ` · swap ${formatBytes(processes.swapUsed)}`
                        : ""}
                    </small>
                  )}
                  {prefs.showDetails && id === "cpu" && (
                    <small>
                      Peak {peak.toFixed(1)}% · {s.cores} cores
                    </small>
                  )}
                  {prefs.showDetails && id === "gpu" && (
                    <small>
                      {s.gpu === null
                        ? (processes?.gpuSource ?? "No counter")
                        : `Peak ${peak.toFixed(1)}% · ${processes?.gpuSource ?? "Live"}`}
                    </small>
                  )}
                  {prefs.showDetails && !isPercent && <small>Peak {speed(peak)}</small>}
                </div>
              );
            })}
          </div>
        )}

        {prefs.showChecks && (
          <div className="monitor-checks" aria-label="Performance health checks">
            {performanceChecks.map((check) => (
              <div className={`monitor-check-card is-${check.level}`} key={check.id}>
                <div className="monitor-check-top">
                  <span className="monitor-check-label">{check.label}</span>
                  <span className={`monitor-check-badge is-${check.level}`}>{check.status}</span>
                </div>
                <small>{check.detail}</small>
              </div>
            ))}
          </div>
        )}

        <div className="monitor-console-shell">
          <div className="monitor-console-toolbar">
            <div className="monitor-console-left">
              <div className="segmented monitor-sector-tabs" role="group" aria-label="Consumer sector">
                {SECTOR_META.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`segmented-btn ${prefs.sector === item.id ? "is-active" : ""}`}
                    aria-pressed={prefs.sector === item.id}
                    onClick={() => updatePrefs({ sector: item.id })}
                  >
                    {item.shortLabel}
                  </button>
                ))}
                <button
                  type="button"
                  className={`segmented-btn ${prefs.sector === "ports" ? "is-active" : ""}`}
                  aria-pressed={prefs.sector === "ports"}
                  onClick={() => updatePrefs({ sector: "ports" })}
                >
                  <span>Ports</span>
                  {portsSnapshot && portsSnapshot.devCount > 0 && (
                    <span className="monitor-tab-badge">{portsSnapshot.devCount}</span>
                  )}
                </button>
              </div>
            </div>

            <div className="monitor-console-right">
              <span className="monitor-sample-clock" title="Last sample time">
                {prefs.sector === "ports"
                  ? portsLoading && !portsSnapshot
                    ? "scanning…"
                    : formatSampleClock(portsSnapshot?.timestamp)
                  : processes?.warmingUp
                    ? "warming up…"
                    : formatSampleClock(processes?.timestamp)}
              </span>
            </div>
          </div>

          <div className="monitor-sectors-stack">
            {prefs.sector === "ports" ? (
              <PortsTable
                snapshot={portsSnapshot}
                loading={portsLoading}
                error={portsError}
                filter={portsFilter}
                includeUdp={portsIncludeUdp}
                query={portsQuery}
                sort={portsSort}
                selectedKey={inspectedPortKey}
                activeMenuKey={portMenu?.key ?? null}
                killingKey={killingKey}
                onChangeFilter={setPortsFilter}
                onToggleUdp={() => setPortsIncludeUdp((prev) => !prev)}
                onChangeQuery={setPortsQuery}
                onToggleSort={(key) => setPortsSort((prev) => nextPortSort(prev, key))}
                onSelect={(entry) => {
                  const key = portRowKey(entry);
                  setInspected(null);
                  setInspectedPortKey((prev) => (prev === key ? null : key));
                }}
                onOpenActionMenu={handleOpenPortActionMenu}
                onRowContextMenu={handlePortContextMenu}
              />
            ) : (
              visibleSectors.map((sec) => (
                <SectorTable
                  key={sec}
                  sector={sec}
                  snapshot={processes}
                  groupMode={prefs.groupMode}
                  showDetails={prefs.showDetails}
                  selectedPid={inspected?.pid ?? null}
                  onInspectRow={(entry) => {
                    setInspectedPortKey(null);
                    setInspected((prev) => (prev && prev.pid === entry.pid ? null : entry));
                  }}
                  onRowContextMenu={handleRowContextMenu}
                />
              ))
            )}
          </div>

          {prefs.sector === "ports" && inspectedPort && (
            <div className="monitor-row-inspector" role="region" aria-label="Selected port details">
              <div className="monitor-inspector-head">
                <strong>
                  :{inspectedPort.port} · {inspectedPort.name}
                </strong>
                <span className="monitor-inspector-raw">
                  {inspectedPort.protocol.toUpperCase()} {inspectedPort.ipVersions.join("+")} ·{" "}
                  {formatPortEndpoint(inspectedPort.address, inspectedPort.port)}
                </span>
                <button
                  type="button"
                  className="monitor-inspector-close"
                  aria-label="Close port details"
                  onClick={() => setInspectedPortKey(null)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
              <div className="monitor-inspector-grid">
                <div>
                  <span>PID</span>
                  <b>{inspectedPort.pid}</b>
                </div>
                <div>
                  <span>Category</span>
                  <b>{portCategoryLabel(inspectedPort.category)}</b>
                </div>
                <div>
                  <span>Memory</span>
                  <b>{inspectedPort.memory > 0 ? formatBytes(inspectedPort.memory) : "—"}</b>
                </div>
                <div>
                  <span>CPU</span>
                  <b>{formatPercent(inspectedPort.cpu)}</b>
                </div>
                <div>
                  <span>Uptime</span>
                  <b>{formatRunTime(inspectedPort.runTime)}</b>
                </div>
                {inspectedPort.cwd && (
                  <div className="is-wide">
                    <span>Working dir</span>
                    <b className="monitor-inspector-path" title={inspectedPort.cwd}>
                      {inspectedPort.cwd}
                    </b>
                  </div>
                )}
                {inspectedPort.cmdline && (
                  <div className="is-wide">
                    <span>Command</span>
                    <b className="monitor-inspector-path" title={inspectedPort.cmdline}>
                      {inspectedPort.cmdline}
                    </b>
                  </div>
                )}
                {inspectedPort.exePath && (
                  <div className="is-wide">
                    <span>Executable</span>
                    <b className="monitor-inspector-path" title={inspectedPort.exePath}>
                      {inspectedPort.exePath}
                    </b>
                  </div>
                )}
              </div>
              <div className="monitor-inspector-actions">
                {inspectedPort.protocol === "tcp" && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => handleOpenPortBrowser(inspectedPort)}
                  >
                    <ExternalLink size={12} aria-hidden="true" /> Open in browser
                  </button>
                )}
                {inspectedPort.protocol === "tcp" && onOpenApiUrl && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => onOpenApiUrl(buildLocalhostUrl(inspectedPort.port, inspectedPort.address))}
                  >
                    <Send size={12} aria-hidden="true" /> Test in API Client
                  </button>
                )}
                {inspectedPort.exePath && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => handleRevealExe(inspectedPort.exePath!)}
                  >
                    <FolderOpen size={12} aria-hidden="true" /> Reveal executable
                  </button>
                )}
              </div>
            </div>
          )}

          {prefs.sector !== "ports" && inspected && (
            <div className="monitor-row-inspector" role="region" aria-label="Selected item details">
              <div className="monitor-inspector-head">
                <strong>{inspected.name}</strong>
                <span className="monitor-inspector-raw">
                  {inspected.rawName !== inspected.name ? inspected.rawName : `PID ${inspected.pid}`}
                </span>
                <button
                  type="button"
                  className="monitor-inspector-close"
                  aria-label="Close item details"
                  onClick={() => setInspected(null)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
              <div className="monitor-inspector-grid">
                <div>
                  <span>PID</span>
                  <b>{inspected.pid}</b>
                </div>
                {inspected.processCount > 1 && (
                  <div>
                    <span>Processes</span>
                    <b>{inspected.processCount}</b>
                  </div>
                )}
                <div>
                  <span>Memory</span>
                  <b>
                    {formatBytes(inspected.memory)} ({formatPercent(inspected.memoryPercent)})
                  </b>
                </div>
                <div>
                  <span>CPU</span>
                  <b>{formatPercent(inspected.cpu)}</b>
                </div>
                <div>
                  <span>GPU</span>
                  <b>{inspected.gpu === null ? "Unavailable" : formatPercent(inspected.gpu)}</b>
                </div>
                <div>
                  <span>Uptime</span>
                  <b>{formatRunTime(inspected.runTime)}</b>
                </div>
              </div>
            </div>
          )}

          <div className="monitor-subtle-hint">
            <span>Right-click or open View for columns, health checks, storage &amp; grouping</span>
          </div>
        </div>

        {allHidden && (
          <div className="tool-card monitor-empty">
            <p>All overview cards are hidden. Right-click or open View → Status bar item toggles to restore them.</p>
          </div>
        )}

        {s && prefs.showStorage && (
          <>
            <h2 className="monitor-storage-heading">
              <HardDrive size={14} aria-hidden="true" />
              <span>Storage</span>
            </h2>
            <div className="tool-grid">
              {s.disks
                .filter((d) => d.total > 0)
                .map((d) => {
                  const usedPct = Math.max(0, Math.min(100, 100 * (1 - d.free / d.total)));
                  return (
                    <div key={d.name} className="tool-card monitor-disk-card">
                      <div className="monitor-disk-head">
                        <strong>{d.name}</strong>
                        <span className={usedPct >= 90 ? "is-warn" : undefined}>
                          {usedPct.toFixed(0)}%
                        </span>
                      </div>
                      <Meter value={usedPct} />
                      <small>
                        {formatBytes(d.free)} free of {formatBytes(d.total)}
                      </small>
                    </div>
                  );
                })}
            </div>
          </>
        )}
      </div>

      {menu && (
        <MonitorContextMenu
          menu={menu}
          prefs={prefs}
          barPosition={barPosition}
          paused={paused}
          onClose={() => setMenu(null)}
          onUpdatePrefs={updatePrefs}
          onChangeBarPosition={onChangeBarPosition}
          onTogglePause={onTogglePause}
          onInspectRow={(entry) => setInspected(entry)}
          onResetView={resetView}
        />
      )}

      {portMenu && activePortMenuEntry && (
        <PortActionMenu
          menu={portMenu}
          entry={activePortMenuEntry}
          isKilling={killingKey === portMenu.key}
          onClose={() => setPortMenu(null)}
          onInspectPort={(entry) => {
            setInspected(null);
            setInspectedPortKey(portRowKey(entry));
          }}
          onOpenBrowser={handleOpenPortBrowser}
          onOpenApiUrl={onOpenApiUrl}
          onCopyUrl={handleCopyPortUrl}
          onKillPort={(entry, force) => void handleKillPort(entry, force)}
          onRevealExe={handleRevealExe}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
