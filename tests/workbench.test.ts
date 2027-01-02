import { expect, test } from "bun:test";
import {
  addProjectRoot,
  addProjectRoots,
  assignProfileGroup,
  assignRootGroup,
  clampDelaySecs,
  cleanPaneShells,
  createRootGroup,
  defaultPlatformShell,
  detectShellOs,
  expandRootGroupWithAncestorsById,
  extractLegacyProfileRoots,
  filterProfiles,
  filterRootGroupsAndRoots,
  findTerminalUrls,
  flattenRootGroupTree,
  getPaneSteps,
  getRootGroupAncestors,
  getRootGroupDescendants,
  getRootGroupId,
  getRootGroupPathLabel,
  hasCustomPaneShell,
  hasProfileGroupName,
  hasRootGroupName,
  isAbsolutePath,
  isLegacyAbsoluteCwd,
  isRootPinned,
  isTerminalCopyShortcut,
  isTerminalLinkClick,
  materializeProfile,
  mergeEnv,
  mergeProfileGroups,
  moveProfileGroupInList,
  moveProfileInSection,
  moveProfileToGroupInList,
  moveProjectRootInSection,
  moveRootGroupInList,
  moveRootGroupToParent,
  nextRun,
  normalizeProfiles,
  normalizeRootGroupMap,
  normalizeRootGroups,
  normalizeRootPath,
  paneShellsForEditor,
  parseEnvText,
  partitionProfilesByGroup,
  partitionRootsByGroup,
  pathBaseName,
  pathParentLabel,
  profileHasLegacyAbsoluteCwd,
  projectRootPlaceholder,
  removeProfileGroupInState,
  removeProjectRoot,
  removeRootGroupById,
  renameProfileGroupInState,
  renameRootGroupById,
  reorderProfileGroupsList,
  reorderProfilesList,
  reorderProjectRoots,
  reorderRootGroupsList,
  resolvePaneCwd,
  resolvePaneShell,
  resolveProfileDropSlot,
  resolveProfileGroup,
  resolveRootDropSlot,
  resolveShell,
  resolveWorkingDirectory,
  setRootGroupCollapsedById,
  sortProfilesPinnedFirst,
  sortRootsPinnedFirst,
  stepsToCommandText,
  togglePinnedRoot,
  toggleProfilePinned,
  toggleRootGroupCollapsedById,
  toTerminalPayload,
  uniquePaths,
  type Job,
  type Profile,
  type ProfileGroup,
} from "../src/lib/workbench";
import {
  configuredIdes,
  moveIde,
  mergeDetectedIdes,
  normalizeIdeEntries,
  splitIdeArgs,
} from "../src/lib/ides";
import { findMatches, findRanges, replaceMatches, replaceRanges } from "../src/lib/search";
import { fuzzyScore } from "../src/lib/fuzzy";
import {
  applyThemeToRoot,
  filterThemes,
  getThemeMeta,
  isThemeMode,
  nextTheme,
  normalizeLook,
  THEME_CATALOG,
  themes,
} from "../src/lib/appearance";
import {
  defaultAiUsagePrefs,
  defaultMonitorVisibility,
  defaultRibbonMenu,
  defaultTopBarConfig,
  filterUsageMetrics,
  formatCompactNumber,
  formatStatusBarStats,
  formatUsageBadge,
  getAutoRefreshProviders,
  AI_PROVIDERS,
  sortProvidersByConnection,
  APP_MENU_PAGES,
  moveRibbonItem,
  normalizeAiUsagePrefs,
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
  resolveRestoreNoteTabs,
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
test("theme cycling covers all catalog themes and keyword search filters accurately", () => {
  expect(themes.length).toBe(THEME_CATALOG.length);
  expect(themes.length).toBeGreaterThanOrEqual(12);
  let current = themes[0];
  const seen = new Set<string>();
  for (const _theme of themes) {
    seen.add(current);
    current = nextTheme(current);
  }
  expect(seen.size).toBe(themes.length);
  expect(current).toBe(themes[0]);

  // Every theme validates, has 3 swatches, and has non-empty metadata
  for (const meta of THEME_CATALOG) {
    expect(isThemeMode(meta.id)).toBe(true);
    expect(getThemeMeta(meta.id).label).toBe(meta.label);
    expect(meta.swatches.length).toBe(3);
    expect(meta.keywords.length).toBeGreaterThan(0);
  }
  expect(isThemeMode("nonexistent")).toBe(false);

  // Keyword search matches labels, polarity, and multi-token queries
  expect(filterThemes("").length).toBe(THEME_CATALOG.length);
  expect(filterThemes("dracula").map((t) => t.id)).toContain("dracula");
  expect(filterThemes("light green").map((t) => t.id)).toContain("sage");
  expect(filterThemes("dark warm").map((t) => t.id)).toContain("sunset");
  expect(filterThemes("sakura blossom").map((t) => t.id)).toEqual(["sakura"]);
  expect(filterThemes("zzzz-no-match")).toEqual([]);

  // applyThemeToRoot sets polarity on data-theme and exact id on data-palette
  const mockRoot = { dataset: {} as DOMStringMap } as HTMLElement;
  applyThemeToRoot(mockRoot, "paper");
  expect(mockRoot.dataset.theme).toBe("light");
  expect(mockRoot.dataset.palette).toBe("paper");
  applyThemeToRoot(mockRoot, "nord");
  expect(mockRoot.dataset.theme).toBe("dark");
  expect(mockRoot.dataset.palette).toBe("nord");
});

test("normalizeRibbonMenu preserves valid order, deduplicates, drops pinned sync, and appends missing items", () => {
  const defaults = defaultRibbonMenu();
  const normalized = normalizeRibbonMenu([
    { id: "sync", visible: false },
    { id: "tools", visible: false },
    { id: "unknown", visible: true },
    { id: "tools", visible: true },
    { id: "monitor" },
  ]);
  expect(normalized.length).toBe(defaults.length);
  expect(normalized.some((i) => (i.id as string) === "sync")).toBe(false);
  expect(normalized[0]).toEqual({ id: "tools", visible: false });
  expect(normalized[1]).toEqual({ id: "monitor", visible: true });
  expect(new Set(normalized.map((i) => i.id)).size).toBe(defaults.length);
  expect(normalizeRibbonMenu(null)).toEqual(defaults);
});

test("reorder, move, and toggle ribbon menu items immutably", () => {
  const initial = defaultRibbonMenu();
  const afterDropBefore = reorderRibbonMenu(initial, "tools", "notes", "before");
  expect(afterDropBefore[0].id).toBe("tools");
  expect(afterDropBefore[1].id).toBe("notes");
  expect(initial[0].id).toBe("notes");

  const afterDropAfter = reorderRibbonMenu(initial, "notes", "apps", "after");
  expect(afterDropAfter[0].id).toBe("apps");
  expect(afterDropAfter[1].id).toBe("notes");

  const moved = moveRibbonItem(initial, "apps", -1);
  expect(moved[0].id).toBe("apps");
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

test("app menu includes each workspace page, sync, and settings once", () => {
  expect(APP_MENU_PAGES.map(({ id }) => id)).toEqual([
    ...defaultRibbonMenu().map(({ id }) => id),
    "sync",
    "settings",
  ]);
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
    "42.6%",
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
    [
      "Code",
      "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\VS Code\\Code.lnk",
    ],
    [
      "Code",
      "c:\\users\\a\\appdata\\roaming\\microsoft\\windows\\start menu\\programs\\vs code\\code.lnk",
    ],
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
    vaultPath: "C:\\LocalVault",
    minimizeToTray: false,
    autoSyncOnStart: false,
    autoSyncIntervalSecs: 0,
    githubClientId: "local-id",
  };
  const remote = {
    ...current,
    theme: "ocean" as const,
    editorMode: "preview" as const,
    fontSize: 18,
    vaultPath: "/RemoteVault",
    minimizeToTray: true,
    autoSyncOnStart: true,
    githubClientId: "",
  };

  const merged = mergeSelectedSettings(current, remote, {
    ...defaultRestoreSelection(),
    workspace: false,
    syncOptions: true,
  });
  expect(merged.theme).toBe("ocean");
  expect(merged.fontSize).toBe(18);
  expect(merged.minimizeToTray).toBe(false);
  expect(merged.autoSyncOnStart).toBe(true);
  expect(merged.githubClientId).toBe("local-id");
  expect(merged.vaultPath).toBe("C:\\LocalVault");

  const exported = serializeExportableSettings(current);
  expect(JSON.parse(exported).vaultPath).toBeNull();
  expect(parseImportedSettings(exported)?.theme).toBe("dark");
  expect(parseImportedSettings(JSON.stringify({ theme: "dracula" }))?.theme).toBe("dracula");
  expect(parseImportedSettings(JSON.stringify({ theme: "sakura" }))?.theme).toBe("sakura");
  expect(parseImportedSettings(JSON.stringify({ theme: "unknown" }))?.theme).toBe("dark");
  expect(parseImportedSettings("not json")).toBeNull();
  expect(parseImportedSettings("[]")).toBeNull();

  expect(resolveCloseBehavior({ minimizeToTray: true })).toBe("tray");
  expect(resolveCloseBehavior({ minimizeToTray: false })).toBe("saveAndClose");
  expect(resolveCloseBehavior({ minimizeToTray: true, closeBehavior: "closeWithoutSaving" })).toBe(
    "closeWithoutSaving",
  );
  expect(resolveCloseBehavior({ minimizeToTray: false, closeBehavior: "tray" })).toBe("tray");
  expect(resolveRestoreNoteTabs({})).toBe(true);
  expect(resolveRestoreNoteTabs({ restoreNoteTabs: true })).toBe(true);
  expect(resolveRestoreNoteTabs({ restoreNoteTabs: false })).toBe(false);
  expect(parseImportedSettings(JSON.stringify({ theme: "dark" }))?.restoreNoteTabs).toBe(true);
  expect(parseImportedSettings(JSON.stringify({ restoreNoteTabs: false }))?.restoreNoteTabs).toBe(
    false,
  );
  expect(
    mergeSelectedSettings(
      { ...current, restoreNoteTabs: true },
      { ...remote, restoreNoteTabs: false },
      { appearance: false, workspace: true, syncOptions: false },
    ).restoreNoteTabs,
  ).toBe(false);
  expect(
    mergeSelectedSettings(
      { ...current, restoreNoteTabs: true },
      { ...remote, restoreNoteTabs: false },
      { appearance: true, workspace: false, syncOptions: true },
    ).restoreNoteTabs,
  ).toBe(true);
});

test("normalizeMonitorBarPosition defaults to left and accepts right", () => {
  expect(normalizeMonitorBarPosition("right")).toBe("right");
  expect(normalizeMonitorBarPosition("left")).toBe("left");
  expect(normalizeMonitorBarPosition("center")).toBe("left");
  expect(normalizeMonitorBarPosition(null)).toBe("left");
});

test("shouldShowSidebar shows the left panel on notes and terminal views", () => {
  expect(shouldShowSidebar("notes", true)).toBe(true);
  expect(shouldShowSidebar("notes", false)).toBe(false);
  expect(shouldShowSidebar("terminal", true)).toBe(true);
  expect(shouldShowSidebar("terminal", false)).toBe(false);
  for (const view of ["apps", "jobs", "usage", "monitor", "sync", "settings"] as const) {
    expect(shouldShowSidebar(view, true)).toBe(false);
    expect(shouldShowSidebar(view, false)).toBe(false);
  }
});

test("terminal root helpers normalize, deduplicate, and format paths cleanly", () => {
  expect(normalizeRootPath('  "D:\\Github\\dev-rbox\\"  ')).toBe("D:\\Github\\dev-rbox");
  expect(normalizeRootPath("c:")).toBe("C:\\");
  expect(normalizeRootPath("c:\\\\")).toBe("C:\\");
  expect(normalizeRootPath("/home/dev/app/")).toBe("/home/dev/app");
  expect(normalizeRootPath("/")).toBe("/");
  expect(normalizeRootPath("   ")).toBe("");

  expect(isAbsolutePath("D:\\Github\\repo")).toBe(true);
  expect(isAbsolutePath("D:/Github/repo")).toBe(true);
  expect(isAbsolutePath("\\\\server\\share\\repo")).toBe(true);
  expect(isAbsolutePath("/home/dev/repo")).toBe(true);
  expect(isAbsolutePath("apps/web")).toBe(false);
  expect(isAbsolutePath("./frontend")).toBe(false);
  expect(isAbsolutePath("")).toBe(false);

  const first = addProjectRoot([], "D:\\Github\\App\\");
  expect(first).toEqual({ roots: ["D:\\Github\\App"], path: "D:\\Github\\App" });
  const dup = addProjectRoot(first.roots, "d:/github/app");
  expect(dup).toEqual({ roots: ["D:\\Github\\App"], path: "D:\\Github\\App" });
  const posix = addProjectRoot(["/srv/App"], "/srv/app");
  expect(posix.roots).toEqual(["/srv/App", "/srv/app"]);
  expect(addProjectRoot(first.roots, "")).toEqual({ roots: ["D:\\Github\\App"], path: null });
  expect(removeProjectRoot(["D:\\Github\\App", "D:\\Other"], "d:/github/app/")).toEqual([
    "D:\\Other",
  ]);
  expect(uniquePaths(["D:\\A\\", "d:/a", "", "/b/"])).toEqual(["D:\\A", "/b"]);

  expect(pathBaseName("D:\\Github\\dev-rbox")).toBe("dev-rbox");
  expect(pathBaseName("C:\\")).toBe("C:\\");
  expect(pathBaseName("/")).toBe("/");
  expect(pathParentLabel("D:\\Github\\dev-rbox")).toBe("D:\\Github");
  expect(pathParentLabel("C:\\dev-rbox")).toBe("C:\\");
  expect(pathParentLabel("/home/dev/app")).toBe("/home/dev");
  expect(pathParentLabel("/")).toBe("");
});

test("terminal directories support pinning to top and reordering immutably within sections", () => {
  const roots = ["D:\\One", "D:\\Two", "D:\\Three", "D:\\Four"];
  let pinned = togglePinnedRoot([], "d:/three/");
  expect(pinned).toEqual(["d:/three"]);
  expect(isRootPinned(pinned, "D:\\Three")).toBe(true);
  expect(isRootPinned(pinned, "D:\\One")).toBe(false);

  pinned = togglePinnedRoot(pinned, "D:\\One");
  expect(sortRootsPinnedFirst(roots, pinned)).toEqual([
    "D:\\One",
    "D:\\Three",
    "D:\\Two",
    "D:\\Four",
  ]);

  // Drag reorder preserves immutability and supports Windows case-insensitive matching
  expect(reorderProjectRoots(roots, "d:/four", "D:\\Two", "before")).toEqual([
    "D:\\One",
    "D:\\Four",
    "D:\\Two",
    "D:\\Three",
  ]);
  expect(reorderProjectRoots(roots, "D:\\One", "D:\\Three", "after")).toEqual([
    "D:\\Two",
    "D:\\Three",
    "D:\\One",
    "D:\\Four",
  ]);
  expect(roots).toEqual(["D:\\One", "D:\\Two", "D:\\Three", "D:\\Four"]);

  // Move stays within the pinned or unpinned section
  const movedPinned = moveProjectRootInSection(roots, pinned, "D:\\Three", -1);
  expect(sortRootsPinnedFirst(movedPinned, pinned)).toEqual([
    "D:\\Three",
    "D:\\One",
    "D:\\Two",
    "D:\\Four",
  ]);
  // Moving the last pinned item down cannot cross into unpinned
  expect(
    sortRootsPinnedFirst(moveProjectRootInSection(roots, pinned, "D:\\Three", 1), pinned),
  ).toEqual(["D:\\One", "D:\\Three", "D:\\Two", "D:\\Four"]);
  // Unpinned moves cleanly within unpinned
  expect(
    sortRootsPinnedFirst(moveProjectRootInSection(roots, pinned, "D:\\Four", -1), pinned),
  ).toEqual(["D:\\One", "D:\\Three", "D:\\Four", "D:\\Two"]);

  // Unpinning returns directory to normal section
  pinned = togglePinnedRoot(pinned, "D:\\THREE");
  expect(isRootPinned(pinned, "D:\\Three")).toBe(false);
});

test("reusable profile helpers resolve relative subfolders, override legacy absolute paths, and stay immutable", () => {
  expect(resolvePaneCwd("D:\\Github\\app", "")).toBe("D:\\Github\\app");
  expect(resolvePaneCwd("D:\\Github\\app", ".")).toBe("D:\\Github\\app");
  expect(resolvePaneCwd("D:\\Github\\app", "./apps/web/")).toBe("D:\\Github\\app\\apps\\web");
  expect(resolvePaneCwd("C:\\", "proj/api")).toBe("C:\\proj\\api");
  expect(resolvePaneCwd("/home/dev/app", "apps\\web")).toBe("/home/dev/app/apps/web");
  // Legacy absolute pane cwd is overridden by the selected target root
  expect(resolvePaneCwd("D:\\NewRepo", "D:\\OldRepo\\web")).toBe("D:\\NewRepo");

  const profile: Profile = {
    id: "p1",
    name: "Dev Stack",
    split: true,
    panes: [
      { name: "Root", cwd: "", shell: "powershell", command: "bun test" },
      { name: "Web", cwd: "apps/web", shell: "powershell", command: "bun run dev" },
      { name: "Legacy", cwd: "C:\\Legacy\\dir", shell: "powershell", command: "dir" },
    ],
  };

  expect(profileHasLegacyAbsoluteCwd(profile)).toBe(true);
  expect(
    profileHasLegacyAbsoluteCwd({ ...profile, panes: [profile.panes[0], profile.panes[1]] }),
  ).toBe(false);
  expect(extractLegacyProfileRoots([profile])).toEqual(["C:\\Legacy\\dir"]);

  const materialized = materializeProfile(profile, "D:\\Target\\");
  expect(materialized.root).toBe("D:\\Target");
  expect(materialized.panes.map((p) => p.cwd)).toEqual([
    "D:\\Target",
    "D:\\Target\\apps\\web",
    "D:\\Target",
  ]);
  // Original profile panes remain untouched
  expect(profile.panes.map((p) => p.cwd)).toEqual(["", "apps/web", "C:\\Legacy\\dir"]);
});

test("expanded profile settings resolve workspaceFolder, env overrides, steps, shells, and normalization", () => {
  expect(
    parseEnvText("# comment\nAPI_URL=http://localhost:3000/a=b\nMODE=dev mode\nBAD KEY=x\n"),
  ).toEqual({
    API_URL: "http://localhost:3000/a=b",
    MODE: "dev mode",
  });
  expect(mergeEnv("FOO=profile\nSHARED=1", "SHARED=2\nBAR=pane")).toEqual({
    FOO: "profile",
    SHARED: "2",
    BAR: "pane",
  });

  expect(clampDelaySecs(-2)).toBe(0);
  expect(clampDelaySecs("1.256")).toBe(1.26);
  expect(clampDelaySecs(9999)).toBe(3600);
  expect(resolveShell("", true)).toBe("powershell");
  expect(resolveShell("", false)).toBe("bash");
  expect(resolveShell("zsh", true)).toBe("zsh");

  expect(resolveWorkingDirectory("D:\\Repo\\", "${workspaceFolder}/apps/web", "")).toBe(
    "D:\\Repo\\apps\\web",
  );
  expect(
    resolveWorkingDirectory("D:\\Repo", "${workspaceFolder}/apps", "${workspaceFolder}\\api"),
  ).toBe("D:\\Repo\\api");
  expect(resolveWorkingDirectory("/srv/repo", "${workspaceFolder}/web", "")).toBe("/srv/repo/web");
  expect(isLegacyAbsoluteCwd("${workspaceFolder}/web")).toBe(false);
  expect(isLegacyAbsoluteCwd("D:\\OldRepo")).toBe(true);

  const rich: Profile = {
    id: "rich-1",
    name: "Open Frontend and Backend",
    description: "Starts both dev servers",
    icon: "book",
    color: "blue",
    split: true,
    defaultCwd: "${workspaceFolder}",
    env: "NODE_ENV=development\nPORT=3000",
    panes: [
      {
        name: "Open Frontend",
        cwd: "",
        shell: "",
        command: "",
        icon: "",
        color: "green",
        env: "PORT=5173",
        executionMode: "sequential",
        steps: [
          { id: "s1", action: "run", command: "cd frontend", delaySecs: 0 },
          { id: "s2", action: "run", command: "yarn dev", delaySecs: 1.5 },
          { id: "s3", action: "type", command: "echo ready", delaySecs: 0 },
          { id: "s4", action: "run", command: "   ", delaySecs: 0 },
        ],
      },
    ],
  };

  expect(profileHasLegacyAbsoluteCwd(rich)).toBe(false);
  expect(stepsToCommandText(getPaneSteps(rich.panes[0]))).toBe("cd frontend\nyarn dev");

  const mat = materializeProfile(rich, "D:\\App");
  expect(mat.panes[0].cwd).toBe("D:\\App");
  expect(mat.panes[0].command).toBe("cd frontend\nyarn dev");
  expect(mat.panes[0].resolvedEnv).toEqual({ NODE_ENV: "development", PORT: "5173" });
  expect(mat.panes[0].resolvedSteps?.length).toBe(3);

  const payload = toTerminalPayload(mat.panes[0]);
  expect(payload.env).toEqual({ NODE_ENV: "development", PORT: "5173" });
  expect(payload.executionMode).toBe("sequential");
  expect(payload.steps).toEqual([
    { action: "run", command: "cd frontend", delaySecs: 0 },
    { action: "run", command: "yarn dev", delaySecs: 1.5 },
    { action: "type", command: "echo ready", delaySecs: 0 },
  ]);

  const normalized = normalizeProfiles([
    rich,
    { id: "bad-no-name" },
    null,
    {
      id: "legacy",
      name: "Old",
      split: false,
      panes: [{ name: "Sh", cwd: "", shell: "cmd", command: "dir" }],
    },
  ]);
  expect(normalized.length).toBe(2);
  expect(normalized[0].icon).toBe("book");
  expect(normalized[1].panes[0].shell).toBe("cmd");
  expect(getPaneSteps(normalized[1].panes[0]).map((s) => s.command)).toEqual(["dir"]);
});

test("per-OS terminal shells resolve independently across Windows, macOS, and Linux", () => {
  expect(detectShellOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  expect(detectShellOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
  expect(detectShellOs("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");

  expect(defaultPlatformShell("windows")).toBe("powershell");
  expect(defaultPlatformShell("macos")).toBe("zsh");
  expect(defaultPlatformShell("linux")).toBe("bash");

  expect(projectRootPlaceholder("windows")).toBe("D:\\path\\to\\project");
  expect(projectRootPlaceholder("macos")).toBe("/Users/you/project");
  expect(projectRootPlaceholder("linux")).toBe("/home/you/project");
  expect(isAbsolutePath(projectRootPlaceholder("windows"))).toBe(true);
  expect(isAbsolutePath(projectRootPlaceholder("macos"))).toBe(true);
  expect(isAbsolutePath(projectRootPlaceholder("linux"))).toBe(true);

  const multiOsPane = {
    shell: "",
    shells: { windows: "pwsh", macos: "zsh", linux: "bash" },
  };
  expect(resolvePaneShell(multiOsPane, "windows")).toBe("pwsh");
  expect(resolvePaneShell(multiOsPane, "macos")).toBe("zsh");
  expect(resolvePaneShell(multiOsPane, "linux")).toBe("bash");
  expect(hasCustomPaneShell(multiOsPane)).toBe(true);

  // Legacy Windows-only shell does not break macOS or Linux.
  const legacyWinPane = { shell: "powershell" };
  expect(resolvePaneShell(legacyWinPane, "windows")).toBe("powershell");
  expect(resolvePaneShell(legacyWinPane, "macos")).toBe("zsh");
  expect(resolvePaneShell(legacyWinPane, "linux")).toBe("bash");
  expect(paneShellsForEditor(legacyWinPane)).toEqual({
    windows: "powershell",
    macos: "",
    linux: "",
  });

  // Legacy Unix shell does not break Windows.
  const legacyUnixPane = { shell: "zsh" };
  expect(resolvePaneShell(legacyUnixPane, "windows")).toBe("powershell");
  expect(resolvePaneShell(legacyUnixPane, "macos")).toBe("zsh");
  expect(resolvePaneShell(legacyUnixPane, "linux")).toBe("zsh");
  expect(paneShellsForEditor(legacyUnixPane)).toEqual({
    windows: "",
    macos: "zsh",
    linux: "zsh",
  });

  // Explicit per-OS empty override falls back to that OS's default even if legacy shell exists.
  expect(
    resolvePaneShell({ shell: "cmd", shells: { windows: "", macos: "bash" } }, "windows"),
  ).toBe("powershell");
  expect(
    resolvePaneShell({ shell: "cmd", shells: { windows: "", macos: "bash" } }, "macos"),
  ).toBe("bash");

  // cleanPaneShells strips unsupported / empty values per OS.
  expect(
    cleanPaneShells({ windows: "zsh", macos: "powershell", linux: "zsh" }),
  ).toEqual({ linux: "zsh" });
  expect(cleanPaneShells({ windows: "", macos: "default" })).toBeUndefined();

  const normalized = normalizeProfiles([
    {
      id: "cross-os",
      name: "Cross-OS Stack",
      split: true,
      panes: [
        {
          name: "API",
          cwd: "",
          shell: "",
          shells: { windows: "pwsh", macos: "bash", linux: "zsh" },
          command: "bun run dev",
        },
      ],
    },
  ]);
  expect(normalized[0].panes[0].shells).toEqual({
    windows: "pwsh",
    macos: "bash",
    linux: "zsh",
  });
  expect(filterProfiles(normalized, "pwsh")).toHaveLength(1);
  expect(filterProfiles(normalized, "zsh")).toHaveLength(1);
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

test("getAutoRefreshProviders selects connected visible providers and top bar provider", () => {
  const defaults = defaultAiUsagePrefs();
  expect(getAutoRefreshProviders([], defaults.visibleProviders, "claude", true)).toEqual([
    "codex",
    "agy",
  ]);
  expect(
    getAutoRefreshProviders(["claude", "router"], defaults.visibleProviders, "claude", true),
  ).toEqual(["codex", "agy", "claude", "router"]);

  const hiddenCodexAndClaude = {
    ...defaults.visibleProviders,
    codex: false,
    claude: false,
  };
  expect(getAutoRefreshProviders(["claude"], hiddenCodexAndClaude, "claude", true)).toEqual([
    "agy",
    "claude",
  ]);
  expect(getAutoRefreshProviders(["claude"], hiddenCodexAndClaude, "claude", false)).toEqual([
    "agy",
  ]);
});

test("sortProvidersByConnection puts connected providers first while preserving order", () => {
  expect(sortProvidersByConnection(AI_PROVIDERS, ["router", "claude"]).map((p) => p.id)).toEqual([
    "codex",
    "agy",
    "claude",
    "router",
    "go",
    "command",
    "openai",
  ]);

  expect(
    sortProvidersByConnection(
      AI_PROVIDERS,
      ["openai"],
      { agy: [{ label: "Gemini · Weekly", value: 40, unit: "%", reset: null }] },
      { codex: "Install Codex CLI and sign in first" },
    ).map((p) => p.id),
  ).toEqual(["agy", "openai", "codex", "go", "claude", "command", "router"]);

  // Connected API key stays at the top even during a transient fetch error
  expect(
    sortProvidersByConnection(AI_PROVIDERS, ["router"], undefined, {
      codex: "missing",
      router: "timeout",
    }).map((p) => p.id),
  ).toEqual(["agy", "router", "codex", "go", "claude", "command", "openai"]);

  // Previously loaded CLI provider stays at the top if a refresh later fails
  expect(
    sortProvidersByConnection(
      AI_PROVIDERS,
      [],
      { agy: [{ label: "Gemini · 5h", value: 12, unit: "%", reset: null }] },
      { agy: "timeout", codex: "missing" },
    ).map((p) => p.id),
  ).toEqual(["agy", "codex", "go", "claude", "command", "openai", "router"]);
});

test("resolveRootDropSlot maps pointer Y to valid insertion slots and suppresses no-ops", () => {
  const rows = [
    { root: "D:\\a", key: "d:\\a", midY: 100 },
    { root: "D:\\b", key: "d:\\b", midY: 150 },
    { root: "D:\\c", key: "d:\\c", midY: 200 },
  ];

  // Single row or unknown key cannot be reordered
  expect(resolveRootDropSlot([rows[0]], "d:\\a", 50)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\missing", 50)).toBeNull();

  // Dragging first item (index 0)
  expect(resolveRootDropSlot(rows, "d:\\a", 80)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\a", 120)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\a", 170)).toEqual({
    root: "D:\\c",
    key: "d:\\c",
    position: "before",
  });
  expect(resolveRootDropSlot(rows, "d:\\a", 230)).toEqual({
    root: "D:\\c",
    key: "d:\\c",
    position: "after",
  });

  // Dragging last item (index 2)
  expect(resolveRootDropSlot(rows, "d:\\c", 80)).toEqual({
    root: "D:\\a",
    key: "d:\\a",
    position: "before",
  });
  expect(resolveRootDropSlot(rows, "d:\\c", 120)).toEqual({
    root: "D:\\b",
    key: "d:\\b",
    position: "before",
  });
  expect(resolveRootDropSlot(rows, "d:\\c", 180)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\c", 230)).toBeNull();

  // Dragging middle item (index 1)
  expect(resolveRootDropSlot(rows, "d:\\b", 80)).toEqual({
    root: "D:\\a",
    key: "d:\\a",
    position: "before",
  });
  expect(resolveRootDropSlot(rows, "d:\\b", 120)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\b", 170)).toBeNull();
  expect(resolveRootDropSlot(rows, "d:\\b", 230)).toEqual({
    root: "D:\\c",
    key: "d:\\c",
    position: "after",
  });
});

test("profiles support pinning to top, preserving pinned in normalization, and filtering", () => {
  const sample: Profile[] = [
    {
      id: "p1",
      name: "Backend API",
      description: "Starts Rust server",
      split: false,
      panes: [{ name: "API", cwd: "api", shell: "powershell", command: "cargo run" }],
    },
    {
      id: "p2",
      name: "Frontend Dev",
      description: "Runs Vite",
      pinned: true,
      split: true,
      panes: [{ name: "Web", cwd: "web", shell: "pwsh", command: "bun run dev" }],
    },
    {
      id: "p3",
      name: "Database Shell",
      split: false,
      panes: [
        {
          name: "DB",
          cwd: "",
          shell: "bash",
          command: "",
          steps: [{ id: "s1", action: "run", command: "psql local", delaySecs: 0 }],
        },
      ],
    },
  ];

  // Pinned profiles sort to the top stably
  expect(sortProfilesPinnedFirst(sample).map((p) => p.id)).toEqual(["p2", "p1", "p3"]);

  // Toggle pin immutably
  const toggled = toggleProfilePinned(sample, "p3");
  expect(sample[2].pinned).toBeUndefined();
  expect(sortProfilesPinnedFirst(toggled).map((p) => p.id)).toEqual(["p2", "p3", "p1"]);
  expect(sortProfilesPinnedFirst(toggleProfilePinned(toggled, "p2")).map((p) => p.id)).toEqual([
    "p3",
    "p1",
    "p2",
  ]);

  // Normalization preserves boolean pinned
  const normalized = normalizeProfiles(toggled);
  expect(normalized.find((p) => p.id === "p2")?.pinned).toBe(true);
  expect(normalized.find((p) => p.id === "p3")?.pinned).toBe(true);
  expect(normalized.find((p) => p.id === "p1")?.pinned).toBeUndefined();

  // Filter matches name, description, pane name, shell, and step commands, staying pinned-first
  expect(filterProfiles(toggled, "").map((p) => p.id)).toEqual(["p2", "p3", "p1"]);
  expect(filterProfiles(toggled, "vite").map((p) => p.id)).toEqual(["p2"]);
  expect(filterProfiles(toggled, "psql").map((p) => p.id)).toEqual(["p3"]);
  expect(filterProfiles(toggled, "cargo").map((p) => p.id)).toEqual(["p1"]);
  expect(filterProfiles(toggled, "nonexistent")).toEqual([]);
});

test("IDE order survives normalization and skips unfinished launchers in menus", () => {
  const first = { id: "1", name: "Code", command: "code" };
  const draft = { id: "2", name: "Draft", command: " " };
  const last = { id: "3", name: "Zed", command: "zed", args: "--new" };
  const original = [first, draft, last];
  const moved = moveIde(original, 0, 2);
  expect(moved).toEqual([draft, last, first]);
  expect(configuredIdes(normalizeIdeEntries(moved))).toEqual([last, first]);
  expect(moveIde(moved, 2, 0)).toEqual(original);
  expect(moveIde(original, 0, -1)).toBe(original);
  expect(moveIde(original, 2, 3)).toBe(original);
});

test("IDE config helpers normalize, deduplicate detected IDEs, and split args safely", () => {
  const normalized = normalizeIdeEntries([
    { id: "1", name: "VS Code", command: "code", args: "--reuse-window" },
    { id: "1", name: "Duplicate ID", command: "cursor" },
    { id: "", name: "Invalid", command: "zed" },
    null,
  ]);
  expect(normalized).toEqual([
    { id: "1", name: "VS Code", command: "code", args: "--reuse-window" },
  ]);

  let seq = 10;
  const merged = mergeDetectedIdes(
    normalized,
    [
      { name: "vs code", command: "C:\\Program Files\\Microsoft VS Code\\Code.exe" },
      { name: "Cursor", command: "C:\\Users\\me\\AppData\\Local\\Programs\\cursor\\Cursor.exe" },
      { name: "Other", command: "CODE" },
      { name: "Zed", command: "zed" },
    ],
    () => `id-${seq++}`,
  );
  expect(merged.addedCount).toBe(2);
  expect(merged.entries.map((e) => e.name)).toEqual(["VS Code", "Cursor", "Zed"]);

  expect(splitIdeArgs("")).toEqual([]);
  expect(splitIdeArgs(`--reuse-window --profile "Work Profile" 'foo bar'`)).toEqual([
    "--reuse-window",
    "--profile",
    "Work Profile",
    "foo bar",
  ]);
});

test("profile confirmation behaviour fields normalize cleanly", () => {
  const [norm] = normalizeProfiles([
    {
      id: "confirm-1",
      name: "Auto Dev",
      split: true,
      askBeforeRunOnStartup: true,
      askBeforeRun: false,
      panes: [{ name: "Dev", cwd: "", shell: "", command: "bun run dev" }],
    },
  ]);
  expect(norm.askBeforeRunOnStartup).toBe(true);
  expect(norm.askBeforeRun).toBe(false);
});

test("regression guards: Unicode find/replace, fuzzy long strings, $ in cwd, NaN jobs, settings bounds, initials", () => {
  const unicodeMatches = findMatches("aſb", "S", false);
  expect(unicodeMatches).toEqual([{ start: 1, length: 1 }]);
  expect(replaceMatches("abcdef", [{ start: 1, length: 3 }], "X")).toBe("aXef");

  const longPrefix = "alpha" + "x".repeat(800);
  expect(fuzzyScore("alpha", longPrefix)).toBeGreaterThan(0);
  expect(fuzzyScore("needle", "a".repeat(300) + "needle")).toBeGreaterThan(0);

  expect(resolvePaneCwd("\\\\server\\share$", "${workspaceFolder}\\apps\\web")).toBe(
    "\\\\server\\share$\\apps\\web",
  );
  expect(resolvePaneCwd("D:\\$proj", "${workspaceFolder}/sub")).toBe("D:\\$proj\\sub");
  expect(pathParentLabel("\\\\server\\share")).toBe("");

  const badJob = { ...job, mode: "interval" as const, minutes: Number.NaN, next: Number.NaN };
  expect(Number.isFinite(nextRun(badJob, start))).toBe(true);
  const futureInterval = {
    ...job,
    mode: "interval" as const,
    minutes: 10,
    next: start + 60 * 60000,
  };
  expect(nextRun(futureInterval, start)).toBe(start + 10 * 60000);

  // Pass the overflowing number directly to JSON.parse. JSON.stringify turns Infinity into null.
  for (const value of ["1e309", "null"]) {
    const imported = parseImportedSettings(`{"autoSyncIntervalSecs":${value},"fontSize":15}`);
    expect(imported?.autoSyncIntervalSecs).toBe(0);
  }
  const importedHuge = parseImportedSettings(
    JSON.stringify({ autoSyncIntervalSecs: 999999999, fontSize: 15 }),
  );
  expect(importedHuge?.autoSyncIntervalSecs).toBe(86400);

  expect(getAppInitials("🚀App")).toBe("🚀A");
  expect(normalizeLook({ font: "Bogus", leading: Number.NaN, width: 999 })).toEqual({
    font: "Default",
    leading: 1.72,
    width: 140,
    density: "normal",
    radius: "default",
  });

  const [nullStepNorm] = normalizeProfiles([
    {
      id: "dup-1",
      name: "One",
      split: false,
      askBeforeRunOnStartup: "yes",
      panes: [{ name: "Shell", cwd: "", shell: "", command: "", steps: [null] }],
    },
    { id: "dup-1", name: "Duplicate", split: false, panes: [] },
  ] as unknown);
  expect(nullStepNorm.askBeforeRunOnStartup).toBeUndefined();
  expect(getPaneSteps(nullStepNorm.panes[0])).toEqual([]);

  const badge = formatUsageBadge([
    { label: "Bad", value: Number.NaN, unit: "tokens", reset: "not-a-date" },
  ]);
  expect(badge?.title).not.toContain("Invalid Date");
  const stats = formatStatusBarStats(
    {
      cpu: Number.NaN,
      gpu: Number.POSITIVE_INFINITY,
      used: 10,
      total: 5,
      cores: 4,
      up: -50,
      down: -10,
      uptime: 10,
      disks: [],
    },
    defaultMonitorVisibility(),
  );
  expect(stats.find((s) => s.id === "memory")?.value).toBe("100%");
  expect(stats.find((s) => s.id === "networkDown")?.value).toBe("0K/s");
});

test("security hardening blocks cwd traversal, strips type CR/LF, detects blocked env keys, and preserves local OAuth/sync options", () => {
  expect(resolvePaneCwd("C:\\Projects\\app", "${workspaceFolder}/../../Windows/System32")).toBe(
    "C:\\Projects\\app",
  );
  expect(resolvePaneCwd("C:\\Projects\\app", "../../outside")).toBe("C:\\Projects\\app");
  expect(resolvePaneCwd("/home/user/proj", "${workspaceFolder}/../../etc")).toBe("/home/user/proj");
  expect(resolvePaneCwd("/home/user/proj", "apps/web/../api")).toBe("/home/user/proj");

  const [sanitized] = normalizeProfiles([
    {
      id: "sec-1",
      name: "Sec",
      split: false,
      env: "NODE_OPTIONS=--inspect\nAPP_ENV=dev",
      panes: [
        {
          name: "Shell",
          cwd: "",
          shell: "powershell",
          command: "",
          steps: [{ id: "s1", action: "type", command: "hello\r\nworld\0!", delaySecs: 0 }],
        },
      ],
    },
  ]);
  expect(sanitized.panes[0].steps?.[0].command).toBe("helloworld!");

  const restored = mergeSelectedSettings(
    {
      theme: "dark",
      editorMode: "split",
      fontSize: 15,
      vaultPath: "D:\\Vault",
      minimizeToTray: false,
      closeBehavior: "saveAndClose",
      autoSyncOnStart: false,
      autoSyncIntervalSecs: 0,
      syncConflictStrategy: "ask",
      githubClientId: "LOCAL_ID",
    },
    {
      theme: "light",
      editorMode: "preview",
      fontSize: 16,
      vaultPath: "C:\\Other",
      minimizeToTray: true,
      closeBehavior: "closeWithoutSaving",
      autoSyncOnStart: true,
      autoSyncIntervalSecs: 120,
      syncConflictStrategy: "preferRemote",
      githubClientId: "REMOTE_ID",
    },
    { appearance: false, workspace: true, syncOptions: true },
  );
  expect(restored.githubClientId).toBe("LOCAL_ID");
  expect(restored.syncConflictStrategy).toBe("ask");
});

test("isTerminalCopyShortcut matches Ctrl+Shift+C and Cmd+C without hijacking Ctrl+C", () => {
  const base = {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    isComposing: false,
  };
  expect(isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, key: "C" })).toBe(true);
  expect(isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, key: "c" })).toBe(true);
  expect(isTerminalCopyShortcut({ ...base, metaKey: true, key: "c" })).toBe(true);
  expect(isTerminalCopyShortcut({ ...base, ctrlKey: true, key: "c" })).toBe(false);
  expect(
    isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, altKey: true, key: "C" }),
  ).toBe(false);
  expect(
    isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, metaKey: true, key: "C" }),
  ).toBe(false);
  expect(
    isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, isComposing: true, key: "C" }),
  ).toBe(false);
  expect(isTerminalCopyShortcut({ ...base, ctrlKey: true, shiftKey: true, key: "V" })).toBe(false);
  expect(isTerminalCopyShortcut({ ...base, shiftKey: true, key: "C" })).toBe(false);
});

test("findTerminalUrls detects http/https URLs and trims trailing punctuation", () => {
  expect(findTerminalUrls("  → Local:   http://localhost:8998/mailtrex/")).toEqual([
    { url: "http://localhost:8998/mailtrex/", start: 13, end: 44 },
  ]);
  expect(
    findTerminalUrls(
      "See (https://en.wikipedia.org/wiki/Foo_(bar)), or http://10.64.156.89:8998/mailtrex/.",
    ),
  ).toEqual([
    { url: "https://en.wikipedia.org/wiki/Foo_(bar)", start: 5, end: 44 },
    { url: "http://10.64.156.89:8998/mailtrex/", start: 50, end: 84 },
  ]);
  expect(findTerminalUrls("broken http:// and file:///C:/test")).toEqual([]);
  expect(isTerminalLinkClick({ button: 0, ctrlKey: true, metaKey: false })).toBe(true);
  expect(isTerminalLinkClick({ button: 0, ctrlKey: false, metaKey: true })).toBe(true);
  expect(isTerminalLinkClick({ button: 0, ctrlKey: false, metaKey: false })).toBe(false);
  expect(isTerminalLinkClick({ button: 2, ctrlKey: true, metaKey: false })).toBe(false);
});

test("terminal directory groups normalize, manage membership, collapse, delete safely, and partition", () => {
  const normalized = normalizeRootGroups([
    { id: "g1", name: "  Work  " },
    { id: "g1", name: "Duplicate" },
    { id: "g2", name: "   " },
    { id: "g3", name: "Personal", collapsed: true },
    null,
    { name: "Missing id" },
  ]);
  expect(normalized).toEqual([
    { id: "g1", name: "Work" },
    { id: "g3", name: "Personal", collapsed: true },
  ]);

  const validIds = new Set(normalized.map((g) => g.id));
  expect(
    normalizeRootGroupMap(
      {
        "D:/Work/API/": "g1",
        "d:\\personal\\notes": "g3",
        "D:\\Stale": "deleted-group",
        "D:\\Bad": 123,
      },
      validIds,
    ),
  ).toEqual({
    "d:\\work\\api": "g1",
    "d:\\personal\\notes": "g3",
  });

  // Create, rename, and ignore blank names
  const created = createRootGroup(normalized, "  Sandbox ", "g4");
  expect(created.group).toEqual({ id: "g4", name: "Sandbox" });
  expect(createRootGroup(created.groups, "   ").group).toBeNull();

  const renamed = renameRootGroupById(created.groups, "g4", "Experiments");
  expect(renamed.find((g) => g.id === "g4")?.name).toBe("Experiments");
  expect(renameRootGroupById(renamed, "g4", "  ").find((g) => g.id === "g4")?.name).toBe(
    "Experiments",
  );

  // Toggle and set collapsed state
  const toggled = toggleRootGroupCollapsedById(renamed, "g1");
  expect(toggled.find((g) => g.id === "g1")?.collapsed).toBe(true);
  const expanded = setRootGroupCollapsedById(toggled, "g1", false);
  expect(expanded.find((g) => g.id === "g1")?.collapsed).toBeUndefined();

  // Assign & resolve case-insensitively on Windows paths
  let map = assignRootGroup({}, "D:\\Work\\API\\", "g1");
  map = assignRootGroup(map, "D:\\Work\\Web", "g1");
  map = assignRootGroup(map, "D:\\Personal\\Blog", "g3");
  expect(getRootGroupId(map, expanded, "d:/work/api")).toBe("g1");
  expect(getRootGroupId(map, expanded, "D:\\Ungrouped")).toBeNull();

  const roots = ["D:\\Work\\API", "D:\\Loose", "D:\\Work\\Web", "D:\\Personal\\Blog"];
  const part = partitionRootsByGroup(roots, expanded, map);
  expect(part.grouped.map((entry) => [entry.group.id, entry.roots])).toEqual([
    ["g1", ["D:\\Work\\API", "D:\\Work\\Web"]],
    ["g3", ["D:\\Personal\\Blog"]],
    ["g4", []],
  ]);
  expect(part.ungrouped).toEqual(["D:\\Loose"]);

  // Unassign a single root
  map = assignRootGroup(map, "d:/work/web", null);
  expect(getRootGroupId(map, expanded, "D:\\Work\\Web")).toBeNull();

  // Deleting a group keeps directories (drops their group mapping only)
  const deleted = removeRootGroupById(expanded, map, "g1");
  expect(deleted.groups.map((g) => g.id)).toEqual(["g3", "g4"]);
  expect(deleted.groupMap).toEqual({ "d:\\personal\\blog": "g3" });
  expect(roots).toEqual(["D:\\Work\\API", "D:\\Loose", "D:\\Work\\Web", "D:\\Personal\\Blog"]);

  // Duplicate group names are rejected case-insensitively while self-case rename is allowed
  expect(hasRootGroupName(expanded, "  work ")).toBe(true);
  expect(hasRootGroupName(expanded, "WORK", "g1")).toBe(false);
  expect(createRootGroup(expanded, "work", "dup").group).toBeNull();
  expect(renameRootGroupById(expanded, "g3", "work")).toBe(expanded);
  expect(renameRootGroupById(expanded, "g3", "PERSONAL").find((g) => g.id === "g3")?.name).toBe(
    "PERSONAL",
  );

  // No-ops preserve exact object/array references to avoid redundant renders & storage writes
  expect(renameRootGroupById(expanded, "g1", "Work")).toBe(expanded);
  expect(setRootGroupCollapsedById(expanded, "g1", false)).toBe(expanded);
  expect(setRootGroupCollapsedById(expanded, "g3", true)).toBe(expanded);
  expect(assignRootGroup(map, "D:\\Personal\\Blog", "g3")).toBe(map);
  expect(assignRootGroup(map, "D:\\Ungrouped", null)).toBe(map);
  const noopDelete = removeRootGroupById(expanded, map, "missing");
  expect(noopDelete.groups).toBe(expanded);
  expect(noopDelete.groupMap).toBe(map);

  // Extra metadata properties on group objects are preserved when toggling collapsed state
  const withMeta = [{ id: "m1", name: "Meta", collapsed: true, extra: "keep" } as never];
  const expandedMeta = setRootGroupCollapsedById(withMeta, "m1", false) as unknown as Record<
    string,
    unknown
  >[];
  expect(expandedMeta[0]).toEqual({ id: "m1", name: "Meta", extra: "keep" });

  // Prototype-key safety for group lookup
  expect(getRootGroupId({}, expanded, "toString")).toBeNull();

  // Group-aware Alt+Up/Down reordering stays inside the directory's own group or ungrouped section
  const groupedRoots = ["D:\\G1A", "D:\\U1", "D:\\G1B", "D:\\G2A", "D:\\U2", "D:\\P1"];
  const pinned = ["D:\\P1"];
  const gMap = {
    "d:\\g1a": "g1",
    "d:\\g1b": "g1",
    "d:\\g2a": "g3",
  };
  const movedInG1 = moveProjectRootInSection(groupedRoots, pinned, "D:\\G1A", 1, expanded, gMap);
  expect(
    partitionRootsByGroup(
      movedInG1.filter((r) => r !== "D:\\P1"),
      expanded,
      gMap,
    ).grouped[0].roots,
  ).toEqual(["D:\\G1B", "D:\\G1A"]);
  // Moving last item in g1 down is a no-op (does not cross into g3 or ungrouped)
  expect(moveProjectRootInSection(groupedRoots, pinned, "D:\\G1B", 1, expanded, gMap)).toBe(
    groupedRoots,
  );
  // Moving ungrouped item up skips grouped rows and swaps within ungrouped only
  const movedUngrouped = moveProjectRootInSection(
    groupedRoots,
    pinned,
    "D:\\U2",
    -1,
    expanded,
    gMap,
  );
  expect(
    partitionRootsByGroup(
      movedUngrouped.filter((r) => r !== "D:\\P1"),
      expanded,
      gMap,
    ).ungrouped,
  ).toEqual(["D:\\U2", "D:\\U1"]);
});

test("terminal profiles support grouping, synced implicit groups, drag reordering, and safe group removal", () => {
  const mkProfile = (id: string, name: string, extra?: Partial<Profile>): Profile => ({
    id,
    name,
    split: false,
    panes: [{ name: "Shell", cwd: "", shell: "powershell", command: "" }],
    ...extra,
  });

  const normalized = normalizeProfiles([
    mkProfile("a", "API", { group: "  Backend  " }),
    mkProfile("b", "Worker", { group: "   " }),
    mkProfile("c", "Web", { group: "Frontend" }),
  ]);
  expect(normalized.map((p) => p.group)).toEqual(["Backend", undefined, "Frontend"]);

  const storedGroups: ProfileGroup[] = [
    { id: "g-back", name: "Backend" },
    { id: "g-empty", name: "Empty" },
  ];
  const merged = mergeProfileGroups(storedGroups, normalized);
  expect(merged.map((g) => [g.id, g.name])).toEqual([
    ["g-back", "Backend"],
    ["g-empty", "Empty"],
    ["synced:frontend", "Frontend"],
  ]);

  // Case-insensitive lookup and duplicate check
  expect(resolveProfileGroup(merged, "backend")?.id).toBe("g-back");
  expect(hasProfileGroupName(merged, "FRONTEND")).toBe(true);
  expect(hasProfileGroupName(merged, "FRONTEND", "synced:frontend")).toBe(false);

  // Filter matches group name
  expect(filterProfiles(normalized, "frontend").map((p) => p.id)).toEqual(["c"]);

  // Partition groups profiles accurately and preserves empty groups
  const partitioned = partitionProfilesByGroup(
    [
      ...normalized,
      mkProfile("d", "Admin", { group: "backend" }),
    ],
    merged,
  );
  expect(partitioned.grouped.map((e) => [e.group.name, e.profiles.map((p) => p.id)])).toEqual([
    ["Backend", ["a", "d"]],
    ["Empty", []],
    ["Frontend", ["c"]],
  ]);
  expect(partitioned.ungrouped.map((p) => p.id)).toEqual(["b"]);

  // Reorder profiles immutably and suppress no-ops
  const reordered = reorderProfilesList(normalized, "c", "a", "before");
  expect(reordered.map((p) => p.id)).toEqual(["c", "a", "b"]);
  expect(normalized.map((p) => p.id)).toEqual(["a", "b", "c"]);
  expect(reorderProfilesList(normalized, "a", "b", "before")).toBe(normalized);
  expect(reorderProfilesList(normalized, "a", "a", "after")).toBe(normalized);

  // Assign & atomic move-to-group + reorder
  expect(assignProfileGroup(normalized, "a", "Backend")).toBe(normalized);
  expect(assignProfileGroup(normalized, "b", null)).toBe(normalized);
  const moved = moveProfileToGroupInList(normalized, "b", "Backend", "a", "before");
  expect(moved.map((p) => [p.id, p.group])).toEqual([
    ["b", "Backend"],
    ["a", "Backend"],
    ["c", "Frontend"],
  ]);

  // Section-scoped keyboard reordering stays inside pinned, group, or ungrouped
  const sectioned: Profile[] = [
    mkProfile("p1", "Pin1", { pinned: true }),
    mkProfile("p2", "Pin2", { pinned: true }),
    mkProfile("g1a", "G1A", { group: "Backend" }),
    mkProfile("u1", "U1"),
    mkProfile("g1b", "G1B", { group: "Backend" }),
    mkProfile("u2", "U2"),
    mkProfile("g2a", "G2A", { group: "Frontend" }),
  ];
  expect(moveProfileInSection(sectioned, "p2", -1, merged).map((p) => p.id).slice(0, 2)).toEqual([
    "p2",
    "p1",
  ]);
  expect(
    partitionProfilesByGroup(
      moveProfileInSection(sectioned, "g1a", 1, merged).filter((p) => !p.pinned),
      merged,
    ).grouped[0].profiles.map((p) => p.id),
  ).toEqual(["g1b", "g1a"]);
  expect(moveProfileInSection(sectioned, "g1b", 1, merged)).toBe(sectioned);
  expect(
    partitionProfilesByGroup(
      moveProfileInSection(sectioned, "u2", -1, merged).filter((p) => !p.pinned),
      merged,
    ).ungrouped.map((p) => p.id),
  ).toEqual(["u2", "u1"]);

  // Drop slot calculation suppresses adjacent no-ops
  const rows = [
    { id: "a", midY: 100 },
    { id: "b", midY: 200 },
    { id: "c", midY: 300 },
  ];
  expect(resolveProfileDropSlot(rows, "a", 120)).toBeNull();
  expect(resolveProfileDropSlot(rows, "a", 250)).toEqual({ id: "c", position: "before" });
  expect(resolveProfileDropSlot(rows, "a", 350)).toEqual({ id: "c", position: "after" });
  expect(resolveProfileDropSlot(rows, "c", 50)).toEqual({ id: "a", position: "before" });

  // Rename stored group updates all matching profiles; duplicate rename is rejected
  const renamed = renameProfileGroupInState(storedGroups, merged, moved, "g-back", "Services");
  expect(renamed.groups.find((g) => g.id === "g-back")?.name).toBe("Services");
  expect(renamed.profiles.map((p) => p.group)).toEqual(["Services", "Services", "Frontend"]);
  const rejected = renameProfileGroupInState(
    renamed.groups,
    mergeProfileGroups(renamed.groups, renamed.profiles),
    renamed.profiles,
    "g-back",
    "frontend",
  );
  expect(rejected.groups).toBe(renamed.groups);
  expect(rejected.profiles).toBe(renamed.profiles);

  // Rename implicit synced group materializes it in stored groups
  const renamedImplicit = renameProfileGroupInState(
    renamed.groups,
    mergeProfileGroups(renamed.groups, renamed.profiles),
    renamed.profiles,
    "synced:frontend",
    "Client Apps",
  );
  expect(renamedImplicit.groups.some((g) => g.name === "Client Apps")).toBe(true);
  expect(renamedImplicit.profiles.find((p) => p.id === "c")?.group).toBe("Client Apps");

  // Delete group removes group entry while keeping all profiles (unassigned)
  const deleted = removeProfileGroupInState(
    renamedImplicit.groups,
    mergeProfileGroups(renamedImplicit.groups, renamedImplicit.profiles),
    renamedImplicit.profiles,
    "g-back",
  );
  expect(deleted.groups.some((g) => g.id === "g-back")).toBe(false);
  expect(deleted.profiles.map((p) => [p.id, p.group])).toEqual([
    ["b", undefined],
    ["a", undefined],
    ["c", "Client Apps"],
  ]);

  // Reordering profile groups immutably (drag-and-drop & keyboard Alt+Up/Down)
  const groupList: ProfileGroup[] = [
    { id: "g1", name: "First" },
    { id: "g2", name: "Second" },
    { id: "g3", name: "Third" },
  ];
  expect(reorderProfileGroupsList(groupList, "g3", "g1", "before").map((g) => g.id)).toEqual([
    "g3",
    "g1",
    "g2",
  ]);
  expect(reorderProfileGroupsList(groupList, "g1", "g3", "after").map((g) => g.id)).toEqual([
    "g2",
    "g3",
    "g1",
  ]);
  expect(groupList.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
  expect(reorderProfileGroupsList(groupList, "g1", "g2", "before")).toBe(groupList);
  expect(reorderProfileGroupsList(groupList, "g2", "g2", "after")).toBe(groupList);
  expect(moveProfileGroupInList(groupList, "g1", -1)).toBe(groupList);
  expect(moveProfileGroupInList(groupList, "g3", 1)).toBe(groupList);
  expect(moveProfileGroupInList(groupList, "g2", -1).map((g) => g.id)).toEqual(["g2", "g1", "g3"]);
  expect(moveProfileGroupInList(groupList, "g2", 1).map((g) => g.id)).toEqual(["g1", "g3", "g2"]);
});

test("addProjectRoots adds multiple folders while deduplicating and skipping blanks", () => {
  const initial = ["C:/work/app-a", "/Users/dev/existing"];
  const res = addProjectRoots(initial, [
    "  ",
    "C:\\work\\app-a\\",
    "C:\\work\\app-b\\",
    "c:/work/app-b",
    "/Users/dev/new-one/",
    "/Users/dev/existing",
  ]);
  expect(res.roots).toEqual([
    "C:/work/app-a",
    "/Users/dev/existing",
    "C:\\work\\app-b",
    "/Users/dev/new-one",
  ]);
  expect(res.paths).toEqual([
    "C:/work/app-a",
    "C:\\work\\app-b",
    "/Users/dev/new-one",
    "/Users/dev/existing",
  ]);
  expect(res.added).toEqual(["C:\\work\\app-b", "/Users/dev/new-one"]);
  expect(initial).toEqual(["C:/work/app-a", "/Users/dev/existing"]);

  const emptyRes = addProjectRoots(initial, ["", "   "]);
  expect(emptyRes.roots).toEqual(initial);
  expect(emptyRes.paths).toEqual([]);
  expect(emptyRes.added).toEqual([]);
});

test("reorderRootGroupsList and moveRootGroupInList reorder directory groups immutably", () => {
  const groups = [
    { id: "g1", name: "Frontend" },
    { id: "g2", name: "Backend" },
    { id: "g3", name: "Infra" },
  ];
  expect(reorderRootGroupsList(groups, "g3", "g1", "before").map((g) => g.id)).toEqual([
    "g3",
    "g1",
    "g2",
  ]);
  expect(reorderRootGroupsList(groups, "g1", "g3", "after").map((g) => g.id)).toEqual([
    "g2",
    "g3",
    "g1",
  ]);
  expect(groups.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
  expect(reorderRootGroupsList(groups, "g1", "g2", "before")).toBe(groups);
  expect(reorderRootGroupsList(groups, "g2", "g2", "after")).toBe(groups);
  expect(moveRootGroupInList(groups, "g1", -1)).toBe(groups);
  expect(moveRootGroupInList(groups, "g3", 1)).toBe(groups);
  expect(moveRootGroupInList(groups, "g2", -1).map((g) => g.id)).toEqual(["g2", "g1", "g3"]);
  expect(moveRootGroupInList(groups, "g2", 1).map((g) => g.id)).toEqual(["g1", "g3", "g2"]);
});

test("deleting a parent keeps promoted groups distinct and preserves their directories", () => {
  const groups = [
    { id: "parent", name: "Parent" },
    { id: "nested", name: "Child", parentId: "parent" },
    { id: "existing", name: "child" },
    { id: "other", name: "Child (2)" },
  ];
  const result = removeRootGroupById(groups, { "/sample": "nested" }, "parent");
  expect(result.groups[0]).toEqual({ id: "nested", name: "Child (3)" });
  expect(result.groupMap["/sample"]).toBe("nested");
  expect(result.groups.slice(1)).toEqual(groups.slice(2));
});

test("directory subgroups support nesting, sibling uniqueness, cycle stripping, moves, and promotion", () => {
  // Sibling-scoped creation allows same subgroup name under different parents
  let state = createRootGroup([], "Client A", "a").groups;
  state = createRootGroup(state, "Client B", "b").groups;
  state = createRootGroup(state, "Frontend", "a-fe", "a").groups;
  state = createRootGroup(state, "Backend", "a-be", "a").groups;
  state = createRootGroup(state, "Frontend", "b-fe", "b").groups;
  expect(state.length).toBe(5);
  // Duplicate sibling rejected
  expect(createRootGroup(state, "frontend", "a-fe-dup", "a").group).toBeNull();
  // Deep subgroup
  state = createRootGroup(state, "Web", "a-fe-web", "a-fe").groups;

  expect(getRootGroupAncestors(state, "a-fe-web")).toEqual(["a-fe", "a"]);
  expect(getRootGroupDescendants(state, "a")).toEqual(["a-fe", "a-fe-web", "a-be"]);
  expect(getRootGroupPathLabel(state, "a-fe-web")).toBe("Client A / Frontend / Web");
  expect(flattenRootGroupTree(state).map((e) => [e.group.id, e.depth])).toEqual([
    ["a", 0],
    ["a-fe", 1],
    ["a-fe-web", 2],
    ["a-be", 1],
    ["b", 0],
    ["b-fe", 1],
  ]);

  // Moving a subgroup between siblings stays within the parent scope
  const siblingMoved = moveRootGroupInList(state, "a-be", -1);
  expect(flattenRootGroupTree(siblingMoved).map((e) => e.group.id)).toEqual([
    "a",
    "a-be",
    "a-fe",
    "a-fe-web",
    "b",
    "b-fe",
  ]);

  // Moving a group into itself or its own descendant is rejected (no cycles)
  expect(moveRootGroupToParent(state, "a", "a")).toBe(state);
  expect(moveRootGroupToParent(state, "a", "a-fe-web")).toBe(state);
  expect(moveRootGroupToParent(state, "a-fe", "b")).toBe(state);
  expect(moveRootGroupToParent(state, "a-fe", "b", "b-fe", "before")).toBe(state);

  // Move subgroup "a-be" into "b" and promote "b-fe" to top level
  const movedIntoB = moveRootGroupToParent(state, "a-be", "b");
  expect(movedIntoB.find((g) => g.id === "a-be")?.parentId).toBe("b");
  const promoted = moveRootGroupToParent(movedIntoB, "b-fe", null, "a", "before");
  expect(promoted.find((g) => g.id === "b-fe")?.parentId).toBeUndefined();
  expect(flattenRootGroupTree(promoted).map((e) => e.group.id)[0]).toBe("b-fe");

  // Expanding a collapsed subgroup expands its entire ancestor chain
  const collapsed = state.map((g) =>
    g.id === "a" || g.id === "a-fe" || g.id === "a-fe-web" ? { ...g, collapsed: true } : g,
  );
  const expanded = expandRootGroupWithAncestorsById(collapsed, "a-fe-web");
  expect(expanded.find((g) => g.id === "a")?.collapsed).toBeUndefined();
  expect(expanded.find((g) => g.id === "a-fe")?.collapsed).toBeUndefined();
  expect(expanded.find((g) => g.id === "a-fe-web")?.collapsed).toBeUndefined();

  // Deleting a parent group promotes direct child subgroups up one level
  const removed = removeRootGroupById(state, { "/work/a": "a", "/work/fe": "a-fe" }, "a");
  expect(removed.groupMap).toEqual({ "/work/fe": "a-fe" });
  expect(removed.groups.find((g) => g.id === "a-fe")?.parentId).toBeUndefined();
  expect(removed.groups.find((g) => g.id === "a-fe-web")?.parentId).toBe("a-fe");

  // Normalization strips dangling, self-referencing, and cyclic parentIds
  const normalized = normalizeRootGroups([
    { id: "x", name: "X", parentId: "y" },
    { id: "y", name: "Y", parentId: "x" },
    { id: "z", name: "Z", parentId: "missing" },
    { id: "s", name: "S", parentId: "s" },
  ]);
  expect(normalized.every((g) => g.parentId === undefined)).toBe(true);
});

test("filterRootGroupsAndRoots searches directories, groups, subgroups, and empty matches", () => {
  let groups = createRootGroup([], "Client A", "a").groups;
  groups = createRootGroup(groups, "Client B", "b").groups;
  groups = createRootGroup(groups, "Frontend", "a-fe", "a").groups;
  groups = createRootGroup(groups, "Backend", "a-be", "a").groups;
  groups = createRootGroup(groups, "Staging", "a-st", "a").groups;
  groups = createRootGroup(groups, "Frontend", "b-fe", "b").groups;

  const roots = [
    "C:/code/web-portal",
    "C:/code/api-server",
    "C:/code/admin-ui",
    "C:/code/scratch",
  ];
  const groupMap = {
    "c:\\code\\web-portal": "a-fe",
    "c:\\code\\api-server": "a-be",
    "c:\\code\\admin-ui": "b-fe",
  };

  // Search by subgroup name keeps matching subgroups, their directories, and ancestors
  const feRes = filterRootGroupsAndRoots(roots, groups, groupMap, "frontend");
  expect([...feRes.matchedGroupIds]).toEqual(["a-fe", "b-fe"]);
  expect(feRes.visibleGroupIds.has("a")).toBe(true);
  expect(feRes.visibleGroupIds.has("b")).toBe(true);
  expect(feRes.visibleGroupIds.has("a-be")).toBe(false);
  expect(feRes.visibleGroupIds.has("a-st")).toBe(false);
  expect(feRes.visibleRoots).toEqual(["C:/code/web-portal", "C:/code/admin-ui"]);

  // Search by parent group path label ("Client A / Front") narrows to only Client A's Frontend
  const pathRes = filterRootGroupsAndRoots(roots, groups, groupMap, "client a / front");
  expect([...pathRes.matchedGroupIds]).toEqual(["a-fe"]);
  expect(pathRes.visibleGroupIds.has("a")).toBe(true);
  expect(pathRes.visibleGroupIds.has("b")).toBe(false);
  expect(pathRes.visibleRoots).toEqual(["C:/code/web-portal"]);

  // Search by empty subgroup name keeps that subgroup and its parent visible
  const emptyGroupRes = filterRootGroupsAndRoots(roots, groups, groupMap, "staging");
  expect([...emptyGroupRes.matchedGroupIds]).toEqual(["a-st"]);
  expect(emptyGroupRes.visibleGroupIds.has("a")).toBe(true);
  expect(emptyGroupRes.visibleRoots).toEqual([]);

  // Search by directory name expands its ancestor group chain only
  const dirRes = filterRootGroupsAndRoots(roots, groups, groupMap, "api");
  expect([...dirRes.matchedGroupIds]).toEqual([]);
  expect([...dirRes.visibleGroupIds]).toEqual(["a-be", "a"]);
  expect(dirRes.visibleRoots).toEqual(["C:/code/api-server"]);

  // Search matching nothing returns empty sets
  const noneRes = filterRootGroupsAndRoots(roots, groups, groupMap, "zzz-nothing");
  expect(noneRes.matchedGroupIds.size).toBe(0);
  expect(noneRes.visibleGroupIds.size).toBe(0);
  expect(noneRes.visibleRoots).toEqual([]);
});
