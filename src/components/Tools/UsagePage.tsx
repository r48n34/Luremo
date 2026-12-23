import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyRound, Pin, RefreshCw, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { AiQuotaAlertConfig } from "../../lib/aiAlerts";
import {
  AI_PROVIDERS,
  filterUsageMetrics,
  getAutoRefreshProviders,
  sortProvidersByConnection,
  USAGE_FIELDS,
  type AiProviderId,
  type AiProviderMeta,
  type AiUsagePrefs,
  type UsageFieldId,
  type UsageFieldVisibility,
  type UsageMetric,
} from "../../lib/preferences";

const FIELD_DESCRIPTIONS: Record<UsageFieldId, string> = {
  tokens: "Show input, output, and total token counts.",
  cost: "Show spend and remaining balance in USD.",
  percent: "Show quota utilization percentages and meter bars.",
  requests: "Show request counts when a provider reports them.",
  reset: "Show quota reset dates and times under each window.",
};

function UsageMeter({ value }: { value: number }) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div className="usage-meter" aria-hidden="true">
      <div
        className={`usage-meter-fill ${clamped > 90 ? "is-warn" : ""}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

interface ProviderCardProps {
  item: AiProviderMeta;
  connected: boolean;
  cachedMetrics?: UsageMetric[];
  externalError?: string;
  externalLoading?: boolean;
  externalUpdated?: string;
  visibleFields: UsageFieldVisibility;
  isTopBarPinned: boolean;
  onPinTopBar: (provider: AiProviderId) => void;
  onRefreshProvider?: (provider: AiProviderId) => Promise<void>;
  onKeyChanged?: (provider: AiProviderId, saved: boolean) => void;
  onUsageUpdate?: (provider: AiProviderId, metrics: UsageMetric[]) => void;
  onUsageClear?: (provider: AiProviderId) => void;
}

function ProviderCard({
  item,
  connected,
  cachedMetrics,
  externalError,
  externalLoading,
  externalUpdated,
  visibleFields,
  isTopBarPinned,
  onPinTopBar,
  onRefreshProvider,
  onKeyChanged,
  onUsageUpdate,
  onUsageClear,
}: ProviderCardProps) {
  const { id: provider, label: title, hint, cli } = item;
  const [saved, setSaved] = useState(connected);
  useEffect(() => {
    setSaved(connected);
  }, [connected]);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [localData, setLocalData] = useState<UsageMetric[]>(cachedMetrics ?? []);
  const [localError, setLocalError] = useState("");
  const [localBusy, setLocalBusy] = useState(false);
  const [localUpdated, setLocalUpdated] = useState("");

  async function refresh(change?: string | null) {
    setLocalError("");
    if (change !== undefined) {
      setLocalBusy(true);
      try {
        await invoke("set_usage_key", { provider, key: change });
        const nextSaved = change !== null;
        setSaved(nextSaved);
        onKeyChanged?.(provider, nextSaved);
        setKey("");
        setEditing(false);
        setLocalData([]);
        setLocalUpdated("");
        onUsageClear?.(provider);
        if (!nextSaved) return;
      } catch (e) {
        setLocalError(String(e));
        return;
      } finally {
        setLocalBusy(false);
      }
    }

    if (onRefreshProvider) {
      await onRefreshProvider(provider);
      return;
    }

    setLocalBusy(true);
    try {
      const metrics = await invoke<UsageMetric[]>("read_usage", { provider });
      setLocalData(metrics);
      onUsageUpdate?.(provider, metrics);
      setLocalUpdated(new Date().toLocaleTimeString());
    } catch (e) {
      setLocalError(String(e));
    } finally {
      setLocalBusy(false);
    }
  }

  const ready = cli || saved;
  const busy = localBusy || Boolean(externalLoading);
  const sourceMetrics = cachedMetrics ?? localData;
  const error = externalError !== undefined ? externalError || localError : localError;
  const updated = externalUpdated || localUpdated;
  const shownMetrics = filterUsageMetrics(sourceMetrics, visibleFields);
  const statusText = cli ? "Local CLI" : saved ? "Connected" : "Needs API key";

  return (
    <article className={`usage-card ${isTopBarPinned ? "is-pinned" : ""}`}>
      <div className="usage-card-head">
        <div className="usage-card-identity">
          <h2 className="usage-card-title">{title}</h2>
          <span className={`usage-card-status ${ready ? "is-ready" : ""}`}>
            {statusText}
            {isTopBarPinned ? " · Shown in top bar" : ""}
          </span>
        </div>

        <div className="usage-card-actions">
          <button
            type="button"
            className={`aui-icon-btn usage-pin-btn ${isTopBarPinned ? "is-pinned" : ""}`}
            aria-pressed={isTopBarPinned}
            aria-label={
              isTopBarPinned ? `${title} is shown in the top bar` : `Show ${title} in the top bar`
            }
            title={isTopBarPinned ? "Shown in top bar" : `Show ${title} in top bar`}
            onClick={() => onPinTopBar(provider)}
          >
            <Pin size={14} />
          </button>

          {!cli && saved && (
            <button
              type="button"
              className="aui-icon-btn"
              disabled={busy}
              aria-label={editing ? `Cancel editing ${title} key` : `Manage ${title} API key`}
              title={editing ? "Cancel" : "Manage API key"}
              onClick={() => {
                setKey("");
                setEditing((v) => !v);
              }}
            >
              <KeyRound size={14} />
            </button>
          )}

          {ready ? (
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} className={busy ? "spin" : undefined} />
              {busy ? "Checking…" : "Check"}
            </button>
          ) : (
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={busy}
              onClick={() => {
                setKey("");
                setEditing((v) => !v);
              }}
            >
              {editing ? "Cancel" : "Connect"}
            </button>
          )}
        </div>
      </div>

      {editing && (
        <form
          className="usage-key-form"
          onSubmit={(e) => {
            e.preventDefault();
            void refresh(key);
          }}
        >
          <input
            type="password"
            autoComplete="off"
            placeholder={hint}
            aria-label={hint}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <div className="usage-key-actions">
            <button
              type="submit"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={!key.trim() || busy}
            >
              Save and check
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={busy}
              onClick={() => {
                setKey("");
                setEditing(false);
              }}
            >
              Cancel
            </button>
            {saved && (
              <button
                type="button"
                className="aui-btn aui-btn-sm usage-remove-btn"
                disabled={busy}
                onClick={() => void refresh(null)}
              >
                Remove key
              </button>
            )}
          </div>
        </form>
      )}

      {error && (
        <p className="usage-card-error" role="alert">
          {error}
        </p>
      )}

      {sourceMetrics.length > 0 && shownMetrics.length === 0 ? (
        <p className="usage-card-note">
          Metrics for this provider are hidden by your Customize settings.
        </p>
      ) : shownMetrics.length > 0 ? (
        <div className="usage-metrics">
          {shownMetrics.map((m, i) => (
            <div key={`${m.label}-${i}`} className="usage-metric-row">
              <div className="usage-metric-line">
                <span className="usage-metric-label">{m.label}</span>
                <span className="usage-metric-value">
                  {m.value.toLocaleString(undefined, { maximumFractionDigits: 3 })}
                  {m.unit === "%" ? "%" : ` ${m.unit}`}
                </span>
              </div>
              {m.unit === "%" && <UsageMeter value={m.value} />}
              {visibleFields.reset && m.reset && (
                <span className="usage-metric-reset">
                  Resets{" "}
                  {new Date(
                    typeof m.reset === "number" ? m.reset * 1000 : m.reset,
                  ).toLocaleString()}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : !editing && !error ? (
        <p className="usage-card-note">{hint}</p>
      ) : null}

      {updated && <div className="usage-card-footer">Checked {updated}</div>}
    </article>
  );
}

export interface UsageProps {
  prefs: AiUsagePrefs;
  topBarProvider: AiProviderId;
  showInTopBar: boolean;
  snapshots?: Partial<Record<AiProviderId, UsageMetric[]>>;
  errors?: Partial<Record<AiProviderId, string>>;
  loadingByProvider?: Partial<Record<AiProviderId, boolean>>;
  checkedAt?: Partial<Record<AiProviderId, string>>;
  alertConfig?: AiQuotaAlertConfig;
  onUpdateAlertConfig?: (patch: Partial<AiQuotaAlertConfig>) => void;
  onRefreshProvider?: (provider: AiProviderId) => Promise<void>;
  onRefreshAll?: (providers: AiProviderId[]) => Promise<void>;
  onToggleProvider: (id: AiProviderId) => void;
  onToggleField: (id: UsageFieldId) => void;
  onResetPrefs: () => void;
  onSelectTopBarProvider: (id: AiProviderId) => void;
  onToggleShowInTopBar: () => void;
  onUsageUpdate?: (provider: AiProviderId, metrics: UsageMetric[]) => void;
  onUsageClear?: (provider: AiProviderId) => void;
}

export function Usage({
  prefs,
  topBarProvider,
  showInTopBar,
  snapshots,
  errors,
  loadingByProvider,
  checkedAt,
  alertConfig,
  onUpdateAlertConfig,
  onRefreshProvider,
  onRefreshAll,
  onToggleProvider,
  onToggleField,
  onResetPrefs,
  onSelectTopBarProvider,
  onToggleShowInTopBar,
  onUsageUpdate,
  onUsageClear,
}: UsageProps) {
  const [keys, setKeys] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"providers" | "customize">("providers");
  const didAutoRefreshRef = useRef(false);
  const prefsRef = useRef({
    visibleProviders: prefs.visibleProviders,
    topBarProvider,
    showInTopBar,
  });
  const onRefreshAllRef = useRef(onRefreshAll);
  prefsRef.current = { visibleProviders: prefs.visibleProviders, topBarProvider, showInTopBar };
  onRefreshAllRef.current = onRefreshAll;

  useEffect(() => {
    let active = true;
    invoke<string[]>("usage_keys")
      .then((loaded) => {
        if (!active) return;
        setKeys(loaded);
        if (didAutoRefreshRef.current) return;
        didAutoRefreshRef.current = true;
        const targets = getAutoRefreshProviders(
          loaded,
          prefsRef.current.visibleProviders,
          prefsRef.current.topBarProvider,
          prefsRef.current.showInTopBar,
        );
        if (targets.length > 0) {
          void onRefreshAllRef.current?.(targets);
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshTargets = keys
    ? getAutoRefreshProviders(keys, prefs.visibleProviders, topBarProvider, showInTopBar)
    : [];
  const refreshingAny = refreshTargets.some((id) => Boolean(loadingByProvider?.[id]));

  const orderedProviders = sortProvidersByConnection(AI_PROVIDERS, keys ?? [], snapshots, errors);
  const visibleProviders = orderedProviders.filter((item) => prefs.visibleProviders[item.id]);
  const hiddenProviderCount = AI_PROVIDERS.length - visibleProviders.length;
  const hiddenFieldCount = USAGE_FIELDS.filter((f) => !prefs.visibleFields[f.id]).length;
  const anyCustomized = hiddenProviderCount > 0 || hiddenFieldCount > 0;

  return (
    <div className="tools panel-scroll usage-shell">
      <div className="usage-page">
        <header className="usage-header">
          <div className="usage-header-copy">
            <h1>AI usage</h1>
            <p>
              Keys stay in your OS credential store, outside GitHub sync. Connected providers
              refresh automatically when you open this page.
            </p>
          </div>

          <div className="segmented" role="tablist" aria-label="AI usage view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "providers"}
              className={`segmented-btn ${tab === "providers" ? "is-active" : ""}`}
              onClick={() => setTab("providers")}
            >
              Providers
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "customize"}
              className={`segmented-btn ${tab === "customize" ? "is-active" : ""}`}
              onClick={() => setTab("customize")}
            >
              <SlidersHorizontal size={12} />
              Customize
            </button>
          </div>
        </header>

        {error && (
          <p className="usage-card-error" role="alert">
            {error}
          </p>
        )}

        {tab === "providers" ? (
          <>
            <div className="usage-summary-bar">
              <div className="usage-topbar-control">
                <span className="usage-summary-label">Top bar readout</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showInTopBar}
                  aria-label="Show AI usage in the top-right toolbar"
                  className={`aui-switch ${showInTopBar ? "is-on" : ""}`}
                  onClick={onToggleShowInTopBar}
                />
                <select
                  className="usage-select"
                  aria-label="Provider shown in top-right toolbar"
                  disabled={!showInTopBar}
                  value={topBarProvider}
                  onChange={(e) => onSelectTopBarProvider(e.target.value as AiProviderId)}
                >
                  {orderedProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="usage-summary-actions">
                <span className="usage-summary-meta">
                  {visibleProviders.length} of {AI_PROVIDERS.length} providers shown
                  {hiddenFieldCount > 0 ? ` · ${hiddenFieldCount} field(s) hidden` : ""}
                </span>
                {onRefreshAll && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={refreshingAny || refreshTargets.length === 0}
                    onClick={() => void onRefreshAll(refreshTargets)}
                  >
                    <RefreshCw size={13} className={refreshingAny ? "spin" : undefined} />
                    {refreshingAny ? "Refreshing…" : "Refresh all"}
                  </button>
                )}
              </div>
            </div>

            {visibleProviders.length === 0 ? (
              <div className="usage-empty">
                <p>No providers are currently visible.</p>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setTab("customize")}
                >
                  Open Customize
                </button>
              </div>
            ) : (
              <div className="usage-grid">
                {keys &&
                  visibleProviders.map((item) => (
                    <ProviderCard
                      key={item.id}
                      item={item}
                      connected={keys.includes(item.id)}
                      cachedMetrics={snapshots?.[item.id]}
                      externalError={errors?.[item.id]}
                      externalLoading={loadingByProvider?.[item.id]}
                      externalUpdated={checkedAt?.[item.id]}
                      visibleFields={prefs.visibleFields}
                      isTopBarPinned={showInTopBar && topBarProvider === item.id}
                      onPinTopBar={(id) => {
                        if (!showInTopBar) onToggleShowInTopBar();
                        onSelectTopBarProvider(id);
                      }}
                      onRefreshProvider={onRefreshProvider}
                      onKeyChanged={(id, saved) =>
                        setKeys((prev) => {
                          if (!prev) return prev;
                          if (saved) return prev.includes(id) ? prev : [...prev, id];
                          return prev.filter((k) => k !== id);
                        })
                      }
                      onUsageUpdate={onUsageUpdate}
                      onUsageClear={onUsageClear}
                    />
                  ))}
              </div>
            )}
          </>
        ) : (
          <div className="usage-settings">
            <section className="usage-section">
              <div className="usage-section-head">
                <h2>Providers</h2>
                <p>Choose which AI services appear on this page and which one feeds the top bar.</p>
              </div>

              <div className="usage-list">
                {orderedProviders.map((item) => {
                  const visible = prefs.visibleProviders[item.id];
                  const isPinned = topBarProvider === item.id;
                  return (
                    <div key={item.id} className="usage-list-row">
                      <div className="usage-list-info">
                        <div className="usage-list-title">{item.label}</div>
                        <div className="usage-list-desc">{item.hint}</div>
                      </div>

                      <div className="usage-list-controls">
                        <label className="usage-radio-label">
                          <input
                            type="radio"
                            name="topbar-provider"
                            checked={isPinned}
                            onChange={() => {
                              if (!showInTopBar) onToggleShowInTopBar();
                              onSelectTopBarProvider(item.id);
                            }}
                          />
                          <span>Top bar</span>
                        </label>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={visible}
                          aria-label={`Show ${item.label}`}
                          className={`aui-switch ${visible ? "is-on" : ""}`}
                          onClick={() => onToggleProvider(item.id)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="usage-section">
              <div className="usage-section-head">
                <h2>Displayed information</h2>
                <p>Applies to both provider cards and the compact top-right toolbar readout.</p>
              </div>

              <div className="usage-list">
                {USAGE_FIELDS.map((field) => {
                  const on = prefs.visibleFields[field.id];
                  return (
                    <div key={field.id} className="usage-list-row">
                      <div className="usage-list-info">
                        <div className="usage-list-title">{field.label}</div>
                        <div className="usage-list-desc">{FIELD_DESCRIPTIONS[field.id]}</div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={`Display ${field.label}`}
                        className={`aui-switch ${on ? "is-on" : ""}`}
                        onClick={() => onToggleField(field.id)}
                      />
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="usage-section">
              <div className="usage-list">
                <div className="usage-list-row">
                  <div className="usage-list-info">
                    <div className="usage-list-title">Show readout in top bar</div>
                    <div className="usage-list-desc">
                      Display the selected provider summary at the top right of the window.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showInTopBar}
                    aria-label="Show AI usage readout in top bar"
                    className={`aui-switch ${showInTopBar ? "is-on" : ""}`}
                    onClick={onToggleShowInTopBar}
                  />
                </div>
              </div>

              {anyCustomized && (
                <div className="usage-reset-row">
                  <button type="button" className="aui-btn aui-btn-sm" onClick={onResetPrefs}>
                    <RotateCcw size={13} />
                    Reset visibility defaults
                  </button>
                </div>
              )}
            </section>

            {alertConfig && onUpdateAlertConfig && (
              <section className="usage-section">
                <div className="usage-section-head">
                  <h2>Quota alerts</h2>
                  <p>
                    Highlight the Desktop Pill and notify once per reset window when quota usage
                    crosses your thresholds.
                  </p>
                </div>
                <div className="usage-list">
                  <div className="usage-list-row">
                    <div className="usage-list-info">
                      <div className="usage-list-title">Enable threshold alerts</div>
                      <div className="usage-list-desc">
                        Alert on warning and critical usage percentages.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={alertConfig.enabled}
                      className={`aui-switch ${alertConfig.enabled ? "is-on" : ""}`}
                      onClick={() => onUpdateAlertConfig({ enabled: !alertConfig.enabled })}
                    />
                  </div>
                  <div className="usage-list-row">
                    <div className="usage-list-info">
                      <div className="usage-list-title">Warning threshold (%)</div>
                      <div className="usage-list-desc">Amber highlight on the Desktop Pill.</div>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className="aui-input"
                      style={{ width: 84 }}
                      value={alertConfig.warningPct}
                      onChange={(e) => onUpdateAlertConfig({ warningPct: Number(e.target.value) })}
                    />
                  </div>
                  <div className="usage-list-row">
                    <div className="usage-list-info">
                      <div className="usage-list-title">Critical threshold (%)</div>
                      <div className="usage-list-desc">Red alert glow and urgent notice.</div>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className="aui-input"
                      style={{ width: 84 }}
                      value={alertConfig.criticalPct}
                      onChange={(e) => onUpdateAlertConfig({ criticalPct: Number(e.target.value) })}
                    />
                  </div>
                  <div className="usage-list-row">
                    <div className="usage-list-info">
                      <div className="usage-list-title">Notify on quota reset</div>
                      <div className="usage-list-desc">
                        Fire a gentle pulse when a high-usage window resets.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={alertConfig.notifyOnReset}
                      className={`aui-switch ${alertConfig.notifyOnReset ? "is-on" : ""}`}
                      onClick={() =>
                        onUpdateAlertConfig({ notifyOnReset: !alertConfig.notifyOnReset })
                      }
                    />
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
