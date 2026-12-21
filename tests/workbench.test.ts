import { expect, test } from "bun:test";
import { nextRun, type Job } from "../src/lib/workbench";
import { findRanges, replaceRanges } from "../src/lib/search";
import { themes, nextTheme, presets } from "../src/lib/appearance";
import {
  defaultAiUsagePrefs,
  defaultMonitorVisibility,
  defaultRibbonMenu,
  defaultTopBarConfig,
  filterUsageMetrics,
  formatCompactNumber,
  formatStatusBarStats,
  formatUsageBadge,
  getActiveRibbonItem,
  getHomeTargetLabel,
  HOME_TARGETS,
  moveRibbonItem,
  normalizeAiUsagePrefs,
  normalizeHomeTarget,
  normalizeMonitorBarPosition,
  normalizeMonitorVisibility,
  normalizeRibbonMenu,
  normalizeTopBarConfig,
  reorderRibbonMenu,
  shouldShowSidebar,
  toggleMonitorItem,
  toggleRibbonItem,
} from "../src/lib/preferences";
import {
  extractAppGroup,
  filterApps,
  getAppGroups,
  getAppInitials,
  getAppLetter,
  getAppLetters,
  groupAppsByFolder,
  normalizeAppCatalog,
} from "../src/lib/apps";
import {
  combineSyncInterval,
  defaultRestoreSelection,
  formatSyncInterval,
  mergeSelectedSettings,
  parseImportedSettings,
  resolveCloseBehavior,
  resolveSyncStrategy,
  serializeExportableSettings,
  splitSyncInterval,
} from "../src/lib/settingsSync";
import { collectExitPendingItems } from "../src/lib/exitGuard";

const start = new Date(2026, 10, 12, 15, 45).getTime();
const job: Job = {
  name: "check",
  id: "a",
  pane: { name: "A", cwd: "C:/", shell: "powershell", command: "echo 1" },
  mode: "once",
  next: start,
  minutes: 10,
  enabled: true,
};

test("one-shot jobs retire and missed intervals preserve the original cadence", () => {
  expect(nextRun(job, start)).toBeNull();
  expect(nextRun({ ...job, mode: "interval" }, start + 35 * 60000)).toBe(start + 40 * 60000);
  expect(nextRun({ ...job, mode: "interval" }, start)).toBe(start + 10 * 60000);
});

test("daily jobs use local wall time and skip missed days", () => {
  const daily = { ...job, mode: "daily" as const };
  expect(nextRun(daily, new Date(2026, 10, 15, 8).getTime())).toBe(+new Date(2026, 10, 15, 15, 45));
  expect(nextRun(daily, new Date(2026, 10, 15, 18).getTime())).toBe(
    +new Date(2026, 10, 16, 15, 45),
  );
});

test("find and replace preserves literal special characters and UTF-16 offsets", () => {
  const text = "✨🚀 [A.] / [a.]";
  const hits = findRanges(text, "[a.]", false);
  expect(hits).toEqual([4, 11]);
  expect(findRanges(text, "[a.]", true)).toEqual([11]);
  expect(replaceRanges(text, hits, 4, "$&")).toBe("✨🚀 $& / $&");
  expect(findRanges("x", "", false)).toEqual([]);
});
test("theme cycling covers all palettes and each preset has a matching theme", () => {
  let current = themes[0];
  const seen = new Set();
  for (const _theme of themes) {
    seen.add(current);
    current = nextTheme(current);
  }
  expect(seen.size).toBe(themes.length);
  expect(current).toBe(themes[0]);
  for (const preset of presets) expect(themes).toContain(preset.theme);
});

test("normalizeRibbonMenu preserves valid order, deduplicates, and appends missing items", () => {
  const defaults = defaultRibbonMenu();
  const normalized = normalizeRibbonMenu([
    { id: "sync", visible: false },
    { id: "unknown", visible: true },
    { id: "sync", visible: true },
    { id: "monitor" },
  ]);
  expect(normalized.length).toBe(defaults.length);
  expect(normalized[0]).toEqual({ id: "sync", visible: false });
  expect(normalized[1]).toEqual({ id: "monitor", visible: true });
  expect(new Set(normalized.map((i) => i.id)).size).toBe(defaults.length);
  expect(normalizeRibbonMenu(null)).toEqual(defaults);
});

test("reorder, move, and toggle ribbon menu items immutably", () => {
  const initial = defaultRibbonMenu();
  const afterDropBefore = reorderRibbonMenu(initial, "sync", "notes", "before");
  expect(afterDropBefore[0].id).toBe("sync");
  expect(afterDropBefore[1].id).toBe("notes");
  expect(initial[0].id).toBe("notes");

  const afterDropAfter = reorderRibbonMenu(initial, "notes", "folders", "after");
  expect(afterDropAfter[0].id).toBe("folders");
  expect(afterDropAfter[1].id).toBe("notes");

  const moved = moveRibbonItem(initial, "folders", -1);
  expect(moved[0].id).toBe("folders");
  expect(moveRibbonItem(initial, "notes", -1)).toBe(initial);

  const toggled = toggleRibbonItem(initial, "monitor");
  expect(toggled.find((i) => i.id === "monitor")?.visible).toBe(false);
  expect(initial.find((i) => i.id === "monitor")?.visible).toBe(true);
});

test("monitor visibility normalizes safely and toggles individual items", () => {
  const defaults = defaultMonitorVisibility();
  expect(normalizeMonitorVisibility(null)).toEqual(defaults);
  expect(normalizeMonitorVisibility({ cpu: false, gpu: "nope", extra: false })).toEqual({
    ...defaults,
    cpu: false,
  });
  const next = toggleMonitorItem(defaults, "gpu");
  expect(next.gpu).toBe(false);
  expect(next.cpu).toBe(true);
  expect(defaults.gpu).toBe(true);
});

test("home target normalizes valid pages and falls back to notes", () => {
  expect(normalizeHomeTarget("monitor")).toBe("monitor");
  expect(normalizeHomeTarget("settings")).toBe("settings");
  expect(normalizeHomeTarget("invalid")).toBe("notes");
  expect(normalizeHomeTarget(null)).toBe("notes");
  expect(getHomeTargetLabel("monitor")).toBe("System monitor");
  expect(getHomeTargetLabel("settings")).toBe("Settings");
  expect(HOME_TARGETS.some((t) => t.id === "notes")).toBe(true);
  expect(HOME_TARGETS.some((t) => t.id === "settings")).toBe(true);
});

test("top bar config normalizes safely and formats token, USD, and percent usage badges", () => {
  const defaults = defaultTopBarConfig();
  expect(normalizeTopBarConfig(null)).toEqual(defaults);
  expect(
    normalizeTopBarConfig({
      showHomeButton: false,
      showAiUsage: false,
      showAiRefreshButton: "bad",
      aiUsageProvider: "openai",
    }),
  ).toEqual({
    showHomeButton: false,
    showAiUsage: false,
    showAiRefreshButton: true,
    aiUsageProvider: "openai",
  });
  expect(normalizeTopBarConfig({ aiUsageProvider: "nope" }).aiUsageProvider).toBe("claude");

  expect(formatCompactNumber(950)).toBe("950");
  expect(formatCompactNumber(1550)).toBe("1.6k");
  expect(formatCompactNumber(12450)).toBe("12k");
  expect(formatCompactNumber(2_500_000)).toBe("2.5M");

  expect(formatUsageBadge(undefined)).toBeNull();
  expect(
    formatUsageBadge([
      { label: "Input today (UTC)", value: 12000, unit: "tokens", reset: null },
      { label: "Output today (UTC)", value: 3500, unit: "tokens", reset: null },
    ])?.text,
  ).toBe("16k tok");
  expect(
    formatUsageBadge([
      { label: "Total spend", value: 8.2, unit: "USD", reset: null },
      { label: "Remaining", value: 4.5, unit: "USD", reset: null },
    ])?.text,
  ).toBe("$4.50 left");
  expect(formatUsageBadge([{ label: "5 hours", value: 42.6, unit: "%", reset: null }])?.text).toBe(
    "43%",
  );

  const prefs = normalizeAiUsagePrefs({
    visibleProviders: { claude: false, bad: false },
    visibleFields: { tokens: false, reset: false },
  });
  expect(prefs.visibleProviders.claude).toBe(false);
  expect(prefs.visibleProviders.openai).toBe(true);
  expect(prefs.visibleFields.tokens).toBe(false);
  expect(prefs.visibleFields.cost).toBe(true);
  expect(prefs.visibleFields.reset).toBe(false);
  expect(normalizeAiUsagePrefs(null)).toEqual(defaultAiUsagePrefs());

  const mixed = [
    { label: "Period tokens", value: 12000, unit: "tokens", reset: null },
    { label: "Period cost", value: 1.5, unit: "USD", reset: null },
  ];
  expect(filterUsageMetrics(mixed, prefs.visibleFields).map((m) => m.unit)).toEqual(["USD"]);
  expect(formatUsageBadge(mixed, prefs.visibleFields)?.text).toBe("$1.50");
  expect(
    formatUsageBadge(mixed, {
      tokens: false,
      cost: false,
      percent: true,
      requests: true,
      reset: true,
    }),
  ).toBeNull();
});

test("apps helpers extract folders, deduplicate, group, and filter cleanly", () => {
  expect(
    extractAppGroup("C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\VS Code\\Code.lnk"),
  ).toBe("VS Code");
  expect(
    extractAppGroup("C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Discord.lnk"),
  ).toBe("General");
  expect(extractAppGroup("/Applications/Safari.app")).toBe("Applications");
  expect(getAppLetter("7-Zip")).toBe("#");
  expect(getAppLetter("git")).toBe("G");
  expect(getAppInitials("Visual Studio Code")).toBe("VS");
  expect(getAppInitials("Notepad")).toBe("NO");

  const catalog = normalizeAppCatalog([
    ["Code", "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\VS Code\\Code.lnk"],
    ["Code", "c:\\users\\a\\appdata\\roaming\\microsoft\\windows\\start menu\\programs\\vs code\\code.lnk"],
    ["Discord", "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Discord.lnk"],
    ["7-Zip", "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\7-Zip\\7-Zip.lnk"],
  ]);
  expect(catalog.length).toBe(3);
  expect(getAppLetters(catalog)).toEqual(["C", "D", "#"]);
  expect(getAppGroups(catalog)[0].group).toBe("General");
  expect(groupAppsByFolder(catalog)[0].group).toBe("General");
  expect(filterApps(catalog, "vs code", null, null).map((a) => a.name)).toEqual(["Code"]);
  expect(filterApps(catalog, "", "General", null).map((a) => a.name)).toEqual(["Discord"]);
  expect(filterApps(catalog, "", null, "#").map((a) => a.name)).toEqual(["7-Zip"]);
});

test("formatStatusBarStats formats visible system monitor items at bottom left", () => {
  const sample = {
    cpu: 24.4,
    gpu: 92.1,
    used: 8 * 1073741824,
    total: 16 * 1073741824,
    cores: 8,
    down: 1.5 * 1048576,
    up: 256 * 1024,
    uptime: 3600,
    disks: [
      { name: "C:\\", total: 500 * 1073741824, free: 100 * 1073741824 },
      { name: "D:\\", total: 1000 * 1073741824, free: 800 * 1073741824 },
    ],
  };
  const all = formatStatusBarStats(sample, defaultMonitorVisibility());
  expect(all.map((i) => `${i.label} ${i.value}`)).toEqual([
    "CPU 24%",
    "GPU 92%",
    "RAM 50%",
    "↓ 1.5M/s",
    "↑ 256K/s",
    "Disk 80%",
  ]);
  expect(all.find((i) => i.id === "gpu")?.warn).toBe(true);
  expect(all.find((i) => i.id === "cpu")?.warn).toBe(false);

  const subset = formatStatusBarStats(
    { ...sample, gpu: null },
    { ...defaultMonitorVisibility(), cpu: false, networkUp: false, storage: false },
  );
  expect(subset.map((i) => i.id)).toEqual(["memory", "networkDown"]);
  expect(formatStatusBarStats(undefined, defaultMonitorVisibility())).toEqual([]);
});

test("settings sync helpers merge selectively, preserve vaultPath, and validate JSON", () => {
  const current = {
    theme: "dark" as const,
    editorMode: "split" as const,
    fontSize: 15,
    defaultEditor: "code",
    vaultPath: "C:\\LocalVault",
    minimizeToTray: false,
    autoSyncOnStart: false,
    autoSyncIntervalSecs: 0,
    githubClientId: "local-id",
    bookmarks: [],
  };
  const remote = {
    ...current,
    theme: "ocean" as const,
    editorMode: "preview" as const,
    fontSize: 18,
    defaultEditor: "cursor",
    vaultPath: "/RemoteVault",
    minimizeToTray: true,
    autoSyncOnStart: true,
    githubClientId: "",
    bookmarks: [
      {
        id: "1",
        name: "Docs",
        category: "General",
        pinned: true,
        paths: { windows: "C:\\Docs", macos: null },
        preferredEditor: null,
        lastOpenedAt: null,
      },
    ],
  };

  const merged = mergeSelectedSettings(current, remote, {
    ...defaultRestoreSelection(),
    workspace: false,
    syncOptions: true,
  });
  expect(merged.theme).toBe("ocean");
  expect(merged.fontSize).toBe(18);
  expect(merged.bookmarks.length).toBe(1);
  expect(merged.defaultEditor).toBe("code");
  expect(merged.minimizeToTray).toBe(false);
  expect(merged.autoSyncOnStart).toBe(true);
  expect(merged.githubClientId).toBe("local-id");
  expect(merged.vaultPath).toBe("C:\\LocalVault");

  const exported = serializeExportableSettings(current);
  expect(JSON.parse(exported).vaultPath).toBeNull();
  expect(parseImportedSettings(exported)?.theme).toBe("dark");
  expect(parseImportedSettings("not json")).toBeNull();
  expect(parseImportedSettings("[]")).toBeNull();

  expect(resolveCloseBehavior({ minimizeToTray: true })).toBe("tray");
  expect(resolveCloseBehavior({ minimizeToTray: false })).toBe("saveAndClose");
  expect(
    resolveCloseBehavior({ minimizeToTray: true, closeBehavior: "closeWithoutSaving" }),
  ).toBe("closeWithoutSaving");
  expect(resolveCloseBehavior({ minimizeToTray: false, closeBehavior: "tray" })).toBe("tray");
});

test("getActiveRibbonItem highlights only one left menu item at a time", () => {
  expect(getActiveRibbonItem("apps", true, "folders", false)).toBe("apps");
  expect(getActiveRibbonItem("settings", true, "folders", false)).toBe("settings");
  expect(getActiveRibbonItem("apps", true, "folders", true)).toBe("folders");
  expect(getActiveRibbonItem("apps", false, "folders", true)).toBe("apps");
  expect(getActiveRibbonItem("notes", false, "notes", false)).toBe("notes");
});

test("normalizeMonitorBarPosition defaults to left and accepts right", () => {
  expect(normalizeMonitorBarPosition("right")).toBe("right");
  expect(normalizeMonitorBarPosition("left")).toBe("left");
  expect(normalizeMonitorBarPosition("center")).toBe("left");
  expect(normalizeMonitorBarPosition(null)).toBe("left");
});

test("shouldShowSidebar hides the left panel on full-page views unless folders are focused", () => {
  expect(shouldShowSidebar("notes", true, false)).toBe(true);
  expect(shouldShowSidebar("notes", false, false)).toBe(false);
  for (const view of ["apps", "terminal", "jobs", "usage", "monitor", "sync", "settings"] as const) {
    expect(shouldShowSidebar(view, true, false)).toBe(false);
    expect(shouldShowSidebar(view, false, false)).toBe(false);
    expect(shouldShowSidebar(view, true, true)).toBe(true);
  }
});

test("collectExitPendingItems detects unsaved notes, failed settings, and unsynced changes", () => {
  const clean = collectExitPendingItems({
    tabs: [{ path: "A.md", name: "A.md", content: "hi", savedContent: "hi" }],
    settingsSaveFailed: false,
    settingsSaving: false,
    syncConnected: false,
    pendingLocalChanges: 3,
  });
  expect(clean.hasAny).toBe(false);
  expect(clean.unsyncedChanges).toBe(0);

  const dirty = collectExitPendingItems({
    tabs: [
      { path: "A.md", name: "A.md", content: "hi!", savedContent: "hi" },
      { path: "B.mdx", name: "B.mdx", content: "x", savedContent: "x", saveFailed: true },
      { path: "C.md", name: "C.md", content: "ok", savedContent: "ok" },
    ],
    settingsSaveFailed: true,
    settingsSaving: false,
    syncConnected: true,
    pendingLocalChanges: 2,
  });
  expect(dirty.hasAny).toBe(true);
  expect(dirty.unsavedNotes).toEqual([
    { path: "A.md", name: "A.md", failed: false },
    { path: "B.mdx", name: "B.mdx", failed: true },
  ]);
  expect(dirty.settingsPending).toBe(true);
  expect(dirty.settingsFailed).toBe(true);
  expect(dirty.unsyncedChanges).toBe(2);
});

test("sync interval and conflict strategy helpers round-trip cleanly", () => {
  expect(splitSyncInterval(0)).toEqual({ enabled: false, value: 15, unit: "minutes" });
  expect(splitSyncInterval(900)).toEqual({ enabled: true, value: 15, unit: "minutes" });
  expect(splitSyncInterval(7200)).toEqual({ enabled: true, value: 2, unit: "hours" });
  expect(splitSyncInterval(5400)).toEqual({ enabled: true, value: 90, unit: "minutes" });

  expect(combineSyncInterval(false, 10, "minutes")).toBe(0);
  expect(combineSyncInterval(true, 10, "minutes")).toBe(600);
  expect(combineSyncInterval(true, 0, "minutes")).toBe(60);
  expect(combineSyncInterval(true, 3, "hours")).toBe(10800);
  expect(combineSyncInterval(true, 48, "hours")).toBe(86400);

  expect(formatSyncInterval(0)).toBe("Off");
  expect(formatSyncInterval(60)).toBe("Every 1 minute");
  expect(formatSyncInterval(900)).toBe("Every 15 minutes");
  expect(formatSyncInterval(3600)).toBe("Every 1 hour");
  expect(formatSyncInterval(7200)).toBe("Every 2 hours");

  expect(resolveSyncStrategy({})).toBe("ask");
  expect(resolveSyncStrategy({ syncConflictStrategy: "preferLocal" })).toBe("preferLocal");
  expect(resolveSyncStrategy({ syncConflictStrategy: "preferRemote" })).toBe("preferRemote");
});
