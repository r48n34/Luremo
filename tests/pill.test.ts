import { expect, test } from "bun:test";
import {
  buildOrderedPillSlots,
  buildPillLayout,
  busiestDiskPercent,
  clampPillOpacity,
  DEFAULT_PILL_ITEM_ORDER,
  defaultPillConfig,
  findActiveLyricIndex,
  formatMediaRemaining,
  formatMediaTime,
  formatPillDate,
  formatPillGiB,
  formatPillSpeed,
  formatPillTemp,
  formatPillTime,
  formatPillUptime,
  loadPulseLevel,
  matchPillOrderPreset,
  movePillItem,
  movePillPanelSection,
  normalizePillAnimation,
  normalizePillAnimationSpeed,
  normalizePillBorderStyle,
  normalizePillConfig,
  normalizePillDock,
  normalizePillFontStyle,
  normalizePillItemOrder,
  normalizePillOrientation,
  normalizePillPanelSections,
  normalizePillShape,
  normalizePillSize,
  normalizePillStyle,
  PILL_ANIMATION_SPEEDS,
  PILL_ANIMATIONS,
  PILL_BORDER_STYLES,
  PILL_DOCK_PRESETS,
  PILL_FONT_STYLES,
  PILL_ITEMS,
  PILL_ORDER_PRESETS,
  PILL_ORIENTATIONS,
  PILL_PANEL_SECTIONS,
  PILL_SHAPES,
  PILL_SIZES,
  PILL_STYLE_PRESETS,
  reorderPillItems,
  togglePillPanelSection,
  weatherKindFromWmo,
} from "../src/lib/pill";

test("pill config defaults without visualizer and normalizes legacy configs safely", () => {
  const defaults = defaultPillConfig();
  expect(defaults.enabled).toBe(false);
  expect(defaults.items.clock).toBe(false);
  expect(defaults.items.weather).toBe(false);
  expect(defaults.items.cpu).toBe(true);
  expect(defaults.items.gpu).toBe(true);
  expect(defaults.items.memory).toBe(true);
  expect(defaults.items.networkUp).toBe(true);
  expect(defaults.items.networkDown).toBe(true);
  expect(defaults.items.storage).toBe(false);
  expect(defaults.items.uptime).toBe(false);
  expect(defaults.items.aiUsage).toBe(false);
  expect(defaults.items.media).toBe(false);
  expect(defaults.mediaLyricsEnabled).toBe(true);
  expect(defaults.islandLyricsEnabled).toBe(false);
  expect(defaults.lyricsOnlineLookup).toBe(true);
  expect(defaults.itemOrder).toEqual([...DEFAULT_PILL_ITEM_ORDER]);
  expect(PILL_ITEMS.length).toBe(11);
  expect("visualizer" in defaults.items).toBe(false);

  expect(normalizePillConfig(null)).toEqual(defaults);
  const partial = normalizePillConfig({
    enabled: true,
    use24Hour: false,
    tempUnit: "F",
    visualizerSource: "activity",
    style: "theme",
    weatherCity: "Taipei",
    x: 1024.6,
    y: Number.NaN,
    items: { storage: true, cpu: false, visualizer: true, media: true, bogus: true },
    itemOrder: ["weather", "clock", "bogus", "weather"],
    mediaLyricsEnabled: false,
    islandLyricsEnabled: true,
    lyricsOnlineLookup: false,
  });
  expect(partial.enabled).toBe(true);
  expect(partial.use24Hour).toBe(false);
  expect(partial.tempUnit).toBe("F");
  expect(partial.style).toBe("theme");
  expect(partial.weatherCity).toBe("Taipei");
  expect(partial.x).toBe(1025);
  expect(partial.y).toBeNull();
  expect(partial.items.storage).toBe(true);
  expect(partial.items.cpu).toBe(false);
  expect(partial.items.gpu).toBe(true);
  expect(partial.items.media).toBe(true);
  expect(partial.mediaLyricsEnabled).toBe(false);
  expect(partial.islandLyricsEnabled).toBe(true);
  expect(partial.lyricsOnlineLookup).toBe(false);
  expect(partial.itemOrder.slice(0, 2)).toEqual(["weather", "clock"]);
  expect(partial.itemOrder.length).toBe(DEFAULT_PILL_ITEM_ORDER.length);

  expect(PILL_STYLE_PRESETS.length).toBe(16);
  for (const preset of PILL_STYLE_PRESETS) {
    expect(normalizePillStyle(preset.id)).toBe(preset.id);
    expect(normalizePillConfig({ style: preset.id }).style).toBe(preset.id);
  }
  expect(normalizePillStyle("nonexistent")).toBe("cosmic");

  for (const shape of PILL_SHAPES) {
    expect(normalizePillShape(shape.id)).toBe(shape.id);
  }
  expect(normalizePillShape("triangle")).toBe("capsule");

  for (const orient of PILL_ORIENTATIONS) {
    expect(normalizePillOrientation(orient.id)).toBe(orient.id);
  }
  expect(normalizePillOrientation("diagonal")).toBe("horizontal");

  for (const dock of PILL_DOCK_PRESETS) {
    expect(normalizePillDock(dock.id)).toBe(dock.id);
  }
  expect(normalizePillDock("nowhere")).toBe("taskbar");

  for (const size of PILL_SIZES) {
    expect(normalizePillSize(size.id)).toBe(size.id);
  }
  expect(normalizePillSize("huge")).toBe("comfortable");

  for (const anim of PILL_ANIMATIONS) {
    expect(normalizePillAnimation(anim.id)).toBe(anim.id);
  }
  expect(normalizePillAnimation("disco")).toBe("none");

  for (const speed of PILL_ANIMATION_SPEEDS) {
    expect(normalizePillAnimationSpeed(speed.id)).toBe(speed.id);
  }
  expect(normalizePillAnimationSpeed("warp")).toBe("normal");

  for (const border of PILL_BORDER_STYLES) {
    expect(normalizePillBorderStyle(border.id)).toBe(border.id);
  }
  expect(normalizePillBorderStyle("dashed")).toBe("subtle");

  for (const font of PILL_FONT_STYLES) {
    expect(normalizePillFontStyle(font.id)).toBe(font.id);
  }
  expect(normalizePillFontStyle("comic")).toBe("sans");

  expect(clampPillOpacity(20)).toBe(55);
  expect(clampPillOpacity(140)).toBe(100);
  expect(clampPillOpacity(82.6)).toBe(83);
  expect(clampPillOpacity(Number.NaN)).toBe(100);

  expect(loadPulseLevel(null)).toBe(0.12);
  expect(
    loadPulseLevel({
      cpu: 75,
      gpu: 20,
      used: 1,
      total: 2,
      cores: 4,
      up: 0,
      down: 0,
      uptime: 60,
      disks: [],
    }),
  ).toBe(0.75);

  expect(PILL_PANEL_SECTIONS.length).toBe(10);
  expect(normalizePillPanelSections(undefined)).toEqual(["monitor", "media", "usage", "notes"]);
  expect(normalizePillPanelSections([])).toEqual(["monitor"]);
  expect(normalizePillPanelSections(["notes", "bogus", "notes", "sync"])).toEqual([
    "notes",
    "sync",
  ]);
  expect(togglePillPanelSection(["monitor"], "monitor")).toEqual(["monitor"]);
  expect(togglePillPanelSection(["monitor", "usage"], "bookmarks")).toEqual([
    "monitor",
    "usage",
    "bookmarks",
  ]);
  expect(togglePillPanelSection(["monitor", "usage"], "usage")).toEqual(["monitor"]);
  expect(movePillPanelSection(["monitor", "usage", "notes"], "notes", -1)).toEqual([
    "monitor",
    "notes",
    "usage",
  ]);
  expect(movePillPanelSection(["monitor", "usage", "notes"], "monitor", -1)).toEqual([
    "monitor",
    "usage",
    "notes",
  ]);

  expect(defaultPillConfig().locked).toBe(false);
  expect(normalizePillConfig({ locked: true }).locked).toBe(true);
  expect(normalizePillConfig({ locked: "yes" }).locked).toBe(false);
});

test("item ordering helpers support presets, drag reorder, and auto-pairing", () => {
  const weatherFirst = PILL_ORDER_PRESETS.find((p) => p.id === "weather-first");
  expect(weatherFirst).toBeDefined();
  expect(matchPillOrderPreset(weatherFirst!.order)).toBe("weather-first");

  const moved = movePillItem(["clock", "weather", "cpu"], "weather", -1);
  expect(moved).toEqual(["weather", "clock", "cpu"]);
  expect(movePillItem(["clock", "weather"], "clock", -1)).toEqual(["clock", "weather"]);

  const reordered = reorderPillItems(
    ["clock", "weather", "cpu", "gpu"],
    "cpu",
    "clock",
    "before",
  );
  expect(reordered).toEqual(["cpu", "clock", "weather", "gpu"]);

  const after = reorderPillItems(["clock", "weather", "cpu", "gpu"], "clock", "gpu", "after");
  expect(after).toEqual(["weather", "cpu", "gpu", "clock"]);

  expect(normalizePillItemOrder(["media", "unknown", "media"]).slice(0, 2)).toEqual([
    "media",
    "clock",
  ]);

  // Weather first -> Time -> CPU/GPU stack -> RAM/Upload stack
  const items = { ...defaultPillConfig().items, clock: true, weather: true };
  const slots = buildOrderedPillSlots(items, weatherFirst!.order);
  expect(slots).toEqual([
    { kind: "single", id: "weather" },
    { kind: "single", id: "clock" },
    { kind: "stack", key: "cpu-gpu-cpu", items: ["cpu", "gpu"] },
    { kind: "stack", key: "memory-networkUp-memory", items: ["memory", "networkUp"] },
    { kind: "single", id: "networkDown" },
  ]);

  // Separated CPU and GPU render solo instead of forced pairing
  const splitSlots = buildOrderedPillSlots(
    { ...items, weather: false, networkUp: false, networkDown: false },
    ["cpu", "clock", "gpu", "memory"],
  );
  expect(splitSlots).toEqual([
    { kind: "single", id: "cpu" },
    { kind: "single", id: "clock" },
    { kind: "single", id: "gpu" },
    { kind: "single", id: "memory" },
  ]);
});

test("media time formatting and synced lyric lookup stay accurate and bounded", () => {
  expect(formatMediaTime(0)).toBe("00:00");
  expect(formatMediaTime(-500)).toBe("00:00");
  expect(formatMediaTime(Number.NaN)).toBe("00:00");
  expect(formatMediaTime(38_400)).toBe("00:38");
  expect(formatMediaTime(3_723_000)).toBe("1:02:03");

  expect(formatMediaRemaining(38_000, 209_000)).toBe("-02:51");
  expect(formatMediaRemaining(250_000, 209_000)).toBe("-00:00");
  expect(formatMediaRemaining(0, 0)).toBe("00:00");

  const lines = [
    { timeMs: 5_000, text: "Line 1" },
    { timeMs: 12_000, text: "Line 2" },
    { timeMs: 25_000, text: "Line 3" },
  ];
  expect(findActiveLyricIndex([], 10_000)).toBe(-1);
  expect(findActiveLyricIndex(lines, 1_000)).toBe(-1);
  expect(findActiveLyricIndex(lines, 5_000)).toBe(0);
  expect(findActiveLyricIndex(lines, 18_500)).toBe(1);
  expect(findActiveLyricIndex(lines, 90_000)).toBe(2);
  expect(findActiveLyricIndex(lines, Number.NaN)).toBe(-1);
});

test("time, speed, temperature, uptime, and disk formatters produce crisp readouts", () => {
  const evening = new Date(2026, 11, 21, 20, 3);
  expect(formatPillTime(evening, true)).toBe("20:03");
  expect(formatPillTime(evening, false)).toBe("8:03");

  const midnight = new Date(2026, 11, 21, 0, 5);
  expect(formatPillTime(midnight, true)).toBe("00:05");
  expect(formatPillTime(midnight, false)).toBe("12:05");

  expect(formatPillSpeed(0)).toBe("0.0 KB/s");
  expect(formatPillSpeed(13.3 * 1024)).toBe("13.3 KB/s");
  expect(formatPillSpeed(93.9 * 1024)).toBe("93.9 KB/s");
  expect(formatPillSpeed(2.45 * 1024 * 1024)).toBe("2.5 MB/s");
  expect(formatPillSpeed(150 * 1024 * 1024)).toBe("150 MB/s");
  expect(formatPillSpeed(1.23 * 1024 * 1024 * 1024)).toBe("1.23 GB/s");

  expect(formatPillTemp(12.4, "C")).toBe("12°");
  expect(formatPillTemp(0, "F")).toBe("32°");
  expect(formatPillTemp(Number.NaN, "C")).toBe("—°");

  expect(formatPillUptime(120)).toBe("2m");
  expect(formatPillUptime(3 * 3600 + 12 * 60)).toBe("3h 12m");
  expect(formatPillUptime(52 * 3600)).toBe("2d 4h");
  expect(formatPillGiB(8 * 1073741824)).toBe("8.0 GiB");
  expect(formatPillDate(evening).length).toBeGreaterThan(3);

  expect(
    busiestDiskPercent({
      cpu: 10,
      gpu: 5,
      used: 1,
      total: 2,
      cores: 4,
      up: 0,
      down: 0,
      uptime: 60,
      disks: [
        { name: "C:\\", total: 100, free: 20 },
        { name: "D:\\", total: 100, free: 75 },
      ],
    }),
  ).toBe(80);
  expect(busiestDiskPercent(null)).toBeNull();
});

test("weather codes map day and night icons accurately", () => {
  expect(weatherKindFromWmo(0, true).kind).toBe("clear-day");
  expect(weatherKindFromWmo(0, false).kind).toBe("clear-night");
  expect(weatherKindFromWmo(2, true).kind).toBe("partly-cloudy-day");
  expect(weatherKindFromWmo(2, false).kind).toBe("partly-cloudy-night");
  expect(weatherKindFromWmo(3, true).kind).toBe("cloudy");
  expect(weatherKindFromWmo(45, true).kind).toBe("fog");
  expect(weatherKindFromWmo(61, true).kind).toBe("rain");
  expect(weatherKindFromWmo(73, false).kind).toBe("snow");
  expect(weatherKindFromWmo(95, true).kind).toBe("storm");
  expect(weatherKindFromWmo(-1, true).kind).toBe("unknown");
});

test("buildPillLayout collapses stacks and detects empty pill state", () => {
  const allOff = {
    clock: false,
    weather: false,
    cpu: false,
    gpu: false,
    memory: false,
    networkUp: false,
    networkDown: false,
    storage: false,
    uptime: false,
    aiUsage: false,
    media: false,
  };
  expect(buildPillLayout(allOff)).toEqual({
    showLeftStack: false,
    showRightStack: false,
    hasAnyVisible: false,
  });
  expect(buildPillLayout({ ...allOff, gpu: true })).toEqual({
    showLeftStack: true,
    showRightStack: false,
    hasAnyVisible: true,
  });
  expect(buildPillLayout({ ...allOff, media: true })).toEqual({
    showLeftStack: false,
    showRightStack: false,
    hasAnyVisible: true,
  });
});

test("pill helpers stay bounded for NaN, Infinity, negative, and boundary inputs", () => {
  expect(weatherKindFromWmo(Number.NaN, true).kind).toBe("unknown");
  expect(
    busiestDiskPercent({
      cpu: 0,
      gpu: null,
      used: 0,
      total: 0,
      cores: 4,
      up: 0,
      down: 0,
      uptime: 0,
      disks: [{ name: "C:", total: Number.POSITIVE_INFINITY, free: 0 }],
    }),
  ).toBeNull();
  expect(formatPillSpeed(999.96 * 1024)).toBe("1.0 MB/s");
});
