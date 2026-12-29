import { Gauge, RefreshCw, Search } from "lucide-react";
import { AI_USAGE_ENABLED } from "../../lib/featureFlags";
import { localWindowControlsSide } from "../../lib/platform";
import { AppMenu, type AppMenuProps } from "./AppMenu";
import type { SystemMenuProps } from "./SystemMenu";
import {
  handleTitleBarDoubleClick,
  handleTitleBarMouseDown,
  WindowControls,
} from "./WindowControls";
import {
  formatUsageBadge,
  getAiProviderMeta,
  type UsageFieldVisibility,
  type UsageMetric,
} from "../../lib/preferences";

interface TopBarProps extends AppMenuProps {
  systemMenu: SystemMenuProps;
  usageMetrics?: UsageMetric[];
  visibleFields?: UsageFieldVisibility;
  usageLoading: boolean;
  usageError?: string;
  onOpenCommandPalette: () => void;
  onRefreshUsage?: () => void;
}

export function TopBar({
  busy,
  config,
  mainView,
  systemMenu,
  usageMetrics,
  visibleFields,
  usageLoading,
  usageError,
  onNavigate,
  onUpdateConfig,
  onOpenCommandPalette,
  onRefreshUsage,
}: TopBarProps) {
  const menuProps = { busy, mainView, config, onNavigate, onUpdateConfig };
  const providerMeta = getAiProviderMeta(config.aiUsageProvider);
  const badge = formatUsageBadge(usageMetrics, visibleFields);
  const usageLabel = usageLoading ? "…" : badge ? badge.text : usageError ? "Error" : "—";
  const usageTitle = usageError
    ? `${providerMeta.label}: ${usageError}\nClick to configure or check in AI usage.`
    : badge
      ? `${providerMeta.label}\n${badge.title}\nClick to open AI usage.`
      : `${providerMeta.label}: Click to open AI usage and configure what to display.`;

  return (
    <header
      className="top-bar"
      data-controls-side={localWindowControlsSide}
      onMouseDown={handleTitleBarMouseDown}
      onDoubleClick={handleTitleBarDoubleClick}
    >
      <div className="top-bar-slot top-bar-left">
        {localWindowControlsSide === "left" && <WindowControls side="left" />}
        <AppMenu systemMenu={systemMenu} {...menuProps} />
      </div>

      <button
        type="button"
        className="top-search-btn"
        inert={busy}
        onClick={onOpenCommandPalette}
        aria-label="Open Quick Command Palette"
        aria-keyshortcuts="Control+K Meta+K Control+P Meta+P"
        title="Quick Command Palette (Ctrl+K / Ctrl+P)"
      >
        <Search size={13} strokeWidth={1.9} className="top-search-icon" />
        <span className="top-search-text">Search notes, commands…</span>
        <span className="aui-kbd top-search-kbd">Ctrl+K</span>
      </button>

      <div className="top-bar-slot top-bar-right">
        {AI_USAGE_ENABLED && config.showAiUsage && (
          <div className="top-usage-group" inert={busy}>
            <button
              type="button"
              className={`top-usage-chip ${usageError ? "is-error" : badge ? "has-data" : ""}`}
              onClick={() => onNavigate("usage")}
              title={usageTitle}
              aria-label={`AI usage (${providerMeta.label}): ${usageLabel}`}
            >
              <Gauge size={13} strokeWidth={1.75} className="top-usage-icon" />
              <span className="top-usage-provider">{providerMeta.shortLabel}</span>
              <span className="top-usage-value">{usageLabel}</span>
            </button>
            {config.showAiRefreshButton && onRefreshUsage && (
              <button
                type="button"
                className="top-usage-refresh"
                onClick={onRefreshUsage}
                disabled={usageLoading}
                title={`Refresh ${providerMeta.label} usage`}
                aria-label={`Refresh ${providerMeta.label} usage`}
              >
                <RefreshCw size={12} className={usageLoading ? "spin" : undefined} />
              </button>
            )}
          </div>
        )}
        <AppMenu {...menuProps} />
        {localWindowControlsSide === "right" && <WindowControls side="right" />}
      </div>
    </header>
  );
}
