import { describe, expect, test } from "bun:test";
import {
  DEFAULT_AI_ALERT_CONFIG,
  evaluateQuotaAlerts,
  resolveHighestPercent,
} from "../src/lib/aiAlerts";
import type { UsageMetric } from "../src/lib/preferences";

describe("aiAlerts", () => {
  test("resolves peak percentage and severity", () => {
    const metrics: UsageMetric[] = [
      { label: "5h window", value: 42, unit: "%", reset: "r1" },
      { label: "Weekly", value: 88, unit: "%", reset: "r2" },
    ];
    const peak = resolveHighestPercent(metrics, DEFAULT_AI_ALERT_CONFIG);
    expect(peak?.label).toBe("Weekly");
    expect(peak?.severity).toBe("warning");
  });

  test("triggers threshold alerts once per reset window and detects resets", () => {
    const warned = evaluateQuotaAlerts(
      "codex",
      "Codex",
      undefined,
      [{ label: "Daily", value: 87, unit: "%", reset: "2026-12-23" }],
      DEFAULT_AI_ALERT_CONFIG,
      new Set(),
    );
    expect(warned.length).toBe(1);
    expect(warned[0]?.kind).toBe("quota-warning");

    // Same window does not re-fire
    const seen = new Set(warned.map((e) => e.dedupeKey));
    const again = evaluateQuotaAlerts(
      "codex",
      "Codex",
      [{ label: "Daily", value: 87, unit: "%", reset: "2026-12-23" }],
      [{ label: "Daily", value: 89, unit: "%", reset: "2026-12-23" }],
      DEFAULT_AI_ALERT_CONFIG,
      seen,
    );
    expect(again.length).toBe(0);

    // Crossing critical fires
    const crit = evaluateQuotaAlerts(
      "codex",
      "Codex",
      [{ label: "Daily", value: 89, unit: "%", reset: "2026-12-23" }],
      [{ label: "Daily", value: 96, unit: "%", reset: "2026-12-23" }],
      DEFAULT_AI_ALERT_CONFIG,
      seen,
    );
    expect(crit.length).toBe(1);
    expect(crit[0]?.kind).toBe("quota-critical");

    // Reset drop fires
    const reset = evaluateQuotaAlerts(
      "codex",
      "Codex",
      [{ label: "Daily", value: 96, unit: "%", reset: "2026-12-23" }],
      [{ label: "Daily", value: 5, unit: "%", reset: "2026-12-24" }],
      DEFAULT_AI_ALERT_CONFIG,
      seen,
    );
    expect(reset.length).toBe(1);
    expect(reset[0]?.kind).toBe("quota-reset");
  });
});
