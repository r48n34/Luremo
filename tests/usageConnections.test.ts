import { expect, test } from "bun:test";
import {
  AI_PROVIDERS,
  defaultAiUsagePrefs,
  formatUsageBadge,
  formatUsagePercent,
  getAutoRefreshProviders,
  isUsageProviderConnected,
  sortProvidersByConnection,
} from "../src/lib/preferences";
import { normalizeDisconnectedCli } from "../src/lib/usageConnections";

test("usage percentages round upward to one decimal across badges and details", () => {
  const metric = { label: "Weekly", value: 54.01, unit: "%", reset: null };
  expect(formatUsageBadge([metric])).toEqual({ text: "54.1%", title: "Weekly: 54.1% used" });
  expect(formatUsagePercent(54)).toBe("54.0%");
  expect(formatUsagePercent(100 * (1 - 0.7))).toBe("30.0%");
  expect(metric.value).toBe(54.01);
});

test("only local CLI disconnects are stored as preferences", () => {
  expect(normalizeDisconnectedCli(null)).toEqual([]);
  expect(normalizeDisconnectedCli(["agy", "go", "agy", "unknown"])).toEqual(["agy"]);
});

test("disconnecting a provider excludes it even when pinned and leaves the others connected", () => {
  const { visibleProviders } = defaultAiUsagePrefs();
  const all = AI_PROVIDERS.map((item) => item.id);
  const keys = AI_PROVIDERS.filter((item) => !item.cli).map((item) => item.id);
  for (const item of AI_PROVIDERS) {
    const remainingKeys = keys.filter((id) => id !== item.id);
    const disabled = item.cli ? [item.id] : [];
    expect(isUsageProviderConnected(item, remainingKeys, disabled)).toBe(false);
    expect(
      getAutoRefreshProviders(remainingKeys, visibleProviders, item.id, true, disabled),
    ).toEqual(all.filter((id) => id !== item.id));
    expect(
      sortProvidersByConnection(AI_PROVIDERS, remainingKeys, undefined, undefined, disabled).at(-1),
    ).toBe(item);
    expect(isUsageProviderConnected(item, keys, [])).toBe(true);
  }
});
