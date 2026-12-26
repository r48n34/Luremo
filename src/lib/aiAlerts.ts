import { useMemo } from "react";
import type { AiProviderId, UsageMetric } from "./preferences";
import { useLocal } from "./workbench";

export interface AiQuotaAlertConfig {
  enabled: boolean;
  warningPct: number;
  criticalPct: number;
  notifyOnReset: boolean;
}

export const DEFAULT_AI_ALERT_CONFIG: AiQuotaAlertConfig = {
  enabled: true,
  warningPct: 85,
  criticalPct: 95,
  notifyOnReset: true,
};

export function normalizeAiAlertConfig(raw: unknown): AiQuotaAlertConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_AI_ALERT_CONFIG };
  const r = raw as Partial<AiQuotaAlertConfig>;
  const clampPct = (v: unknown, fallback: number) => {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(100, Math.max(1, Math.round(n)));
  };
  const warningPct = clampPct(r.warningPct, DEFAULT_AI_ALERT_CONFIG.warningPct);
  const criticalPct = Math.max(
    warningPct,
    clampPct(r.criticalPct, DEFAULT_AI_ALERT_CONFIG.criticalPct),
  );
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : DEFAULT_AI_ALERT_CONFIG.enabled,
    warningPct,
    criticalPct,
    notifyOnReset:
      typeof r.notifyOnReset === "boolean"
        ? r.notifyOnReset
        : DEFAULT_AI_ALERT_CONFIG.notifyOnReset,
  };
}

export function useAiQuotaAlertConfig() {
  const [raw, setRaw] = useLocal<AiQuotaAlertConfig>("aiQuotaAlerts", DEFAULT_AI_ALERT_CONFIG);
  const config = useMemo(() => normalizeAiAlertConfig(raw), [raw]);
  const updateConfig = (patch: Partial<AiQuotaAlertConfig>) => {
    setRaw((prev) => normalizeAiAlertConfig({ ...normalizeAiAlertConfig(prev), ...patch }));
  };
  return { config, updateConfig };
}

export interface PeakPercentInfo {
  label: string;
  value: number;
  reset: string | number | null;
  severity: "none" | "warning" | "critical";
}

export function resolveHighestPercent(
  metrics: readonly UsageMetric[] | undefined,
  config: AiQuotaAlertConfig = DEFAULT_AI_ALERT_CONFIG,
): PeakPercentInfo | null {
  if (!metrics || metrics.length === 0) return null;
  let best: UsageMetric | null = null;
  for (const m of metrics) {
    if (m.unit !== "%" && !m.unit.toLowerCase().includes("percent")) continue;
    if (!Number.isFinite(m.value)) continue;
    if (!best || m.value > best.value) {
      best = m;
    }
  }
  if (!best) return null;
  const severity: PeakPercentInfo["severity"] = !config.enabled
    ? "none"
    : best.value >= config.criticalPct
      ? "critical"
      : best.value >= config.warningPct
        ? "warning"
        : "none";
  return { label: best.label, value: best.value, reset: best.reset, severity };
}

export interface QuotaAlertEvent {
  dedupeKey: string;
  kind: "quota-warning" | "quota-critical" | "quota-reset";
  provider: AiProviderId;
  providerLabel: string;
  metricLabel: string;
  percent: number;
}

export function evaluateQuotaAlerts(
  provider: AiProviderId,
  providerLabel: string,
  prevMetrics: readonly UsageMetric[] | undefined,
  nextMetrics: readonly UsageMetric[],
  config: AiQuotaAlertConfig,
  alreadyAlerted: ReadonlySet<string>,
): QuotaAlertEvent[] {
  if (!config.enabled) return [];
  const events: QuotaAlertEvent[] = [];
  const prevByLabel = new Map<string, UsageMetric>();
  for (const p of prevMetrics ?? []) {
    if (p.unit === "%" || p.unit.toLowerCase().includes("percent")) {
      prevByLabel.set(p.label, p);
    }
  }

  for (const m of nextMetrics) {
    if (m.unit !== "%" && !m.unit.toLowerCase().includes("percent")) continue;
    if (!Number.isFinite(m.value)) continue;
    const resetTag = String(m.reset ?? "none");

    if (m.value >= config.criticalPct) {
      const key = `${provider}:${m.label}:critical:${resetTag}`;
      if (!alreadyAlerted.has(key)) {
        events.push({
          dedupeKey: key,
          kind: "quota-critical",
          provider,
          providerLabel,
          metricLabel: m.label,
          percent: m.value,
        });
      }
    } else if (m.value >= config.warningPct) {
      const key = `${provider}:${m.label}:warning:${resetTag}`;
      if (!alreadyAlerted.has(key)) {
        events.push({
          dedupeKey: key,
          kind: "quota-warning",
          provider,
          providerLabel,
          metricLabel: m.label,
          percent: m.value,
        });
      }
    } else if (config.notifyOnReset) {
      const prev = prevByLabel.get(m.label);
      if (prev && prev.value >= config.warningPct && m.value <= Math.min(25, prev.value - 40)) {
        const key = `${provider}:${m.label}:reset:${resetTag}`;
        if (!alreadyAlerted.has(key)) {
          events.push({
            dedupeKey: key,
            kind: "quota-reset",
            provider,
            providerLabel,
            metricLabel: m.label,
            percent: m.value,
          });
        }
      }
    }
  }

  return events;
}
