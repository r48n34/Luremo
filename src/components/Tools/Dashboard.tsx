import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Eye,
  EyeOff,
  Pause,
  Play,
} from "lucide-react";
import { toggleMonitorPaused, useMonitorSnapshot } from "../../lib/monitorStore";
import {
  MONITOR_ITEMS,
  type MonitorBarPosition,
  type MonitorItemId,
  type MonitorVisibility,
} from "../../lib/preferences";

export { Apps } from "./AppsPage";
export { Usage } from "./UsagePage";

const gb = (n: number) => (n / 1073741824).toFixed(1) + " GiB";
const speed = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + " MiB/s" : (n / 1024).toFixed(1) + " KiB/s";

function Meter({ value }: { value: number }) {
  return (
    <div className="tool-meter">
      <div
        style={{
          width: Math.min(100, Math.max(0, value)) + "%",
          background: value > 90 ? "var(--aui-warning)" : undefined,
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
}[] = [
  { id: "cpu", statKey: "cpu", label: "CPU", isPercent: true },
  { id: "gpu", statKey: "gpu", label: "GPU · busiest engine", isPercent: true },
  { id: "memory", statKey: "used", label: "Memory", isPercent: true },
  { id: "networkDown", statKey: "down", label: "Network ↓", isPercent: false },
  { id: "networkUp", statKey: "up", label: "Network ↑", isPercent: false },
];

export function Monitor({
  visibility,
  barPosition,
  onChangeBarPosition,
  onToggleItem,
  onShowAll,
}: {
  visibility: MonitorVisibility;
  barPosition: MonitorBarPosition;
  onChangeBarPosition: (pos: MonitorBarPosition) => void;
  onToggleItem: (id: MonitorItemId) => void;
  onShowAll: () => void;
}) {
  const { samples, error, paused } = useMonitorSnapshot();
  const s = samples.at(-1);
  const visibleMetrics = METRIC_CARDS.filter((m) => visibility[m.id]);
  const anyHidden = MONITOR_ITEMS.some((item) => !visibility[item.id]);
  const allHidden = visibleMetrics.length === 0 && !visibility.storage;
  const onTogglePause = () => toggleMonitorPaused(true);
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>System monitor</h1>
            <p>
              {s
                ? s.cores +
                  " logical CPUs · " +
                  Math.floor(s.uptime / 3600) +
                  "h " +
                  Math.floor((s.uptime % 3600) / 60) +
                  "m uptime"
                : allHidden
                  ? "Paused (all metrics hidden)"
                  : "Reading counters…"}{" "}
              · 2s samples · visible items also show at bottom {barPosition}
            </p>
          </div>
          <div className="monitor-header-actions">
            <div
              className="segmented monitor-position-toggle"
              role="group"
              aria-label="Status bar monitor position"
            >
              <button
                type="button"
                className={`segmented-btn monitor-position-btn ${
                  barPosition === "left" ? "is-active" : ""
                }`}
                aria-pressed={barPosition === "left"}
                aria-label="Show monitoring readout at bottom left"
                onClick={() => onChangeBarPosition("left")}
                title="Show monitoring readout at bottom left"
              >
                <ArrowLeftToLine size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`segmented-btn monitor-position-btn ${
                  barPosition === "right" ? "is-active" : ""
                }`}
                aria-pressed={barPosition === "right"}
                aria-label="Show monitoring readout at bottom right"
                onClick={() => onChangeBarPosition("right")}
                title="Show monitoring readout at bottom right"
              >
                <ArrowRightToLine size={15} aria-hidden="true" />
              </button>
            </div>
            {anyHidden && (
              <button
                type="button"
                className="aui-btn monitor-header-icon-btn"
                aria-label="Show all monitor items"
                title="Show all monitor items"
                onClick={onShowAll}
              >
                <Eye size={15} aria-hidden="true" />
              </button>
            )}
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
        </div>

        {error && <p role="alert">{error}</p>}
        {allHidden && (
          <div className="tool-card monitor-empty">
            <p>All metrics are hidden. Toggle an item above to display it.</p>
          </div>
        )}
        {s && !allHidden && (
          <>
            {visibleMetrics.length > 0 && (
              <div className="tool-grid stats">
                {visibleMetrics.map(({ id, statKey, label, isPercent }) => {
                  const values = samples.map((x) =>
                    statKey === "used"
                      ? x.total > 0
                        ? (x.used / x.total) * 100
                        : 0
                      : (x[statKey] ?? 0),
                  );
                  const scale = isPercent ? 100 : Math.max(1, ...values);
                  return (
                    <div className="tool-card" key={id}>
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
                          {gb(s.used)} of {gb(s.total)}
                        </small>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {visibility.storage && (
              <>
                <h2>Storage</h2>
                <div className="tool-grid">
                  {s.disks
                    .filter((d) => d.total > 0)
                    .map((d) => (
                      <div key={d.name} className="tool-card">
                        <strong>{d.name}</strong>
                        <Meter value={100 * (1 - d.free / d.total)} />
                        <small>
                          {gb(d.free)} free of {gb(d.total)}
                        </small>
                      </div>
                    ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
