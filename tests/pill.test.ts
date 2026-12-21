import { expect, test } from "bun:test";
import {
  buildPillLayout,
  busiestDiskPercent,
  computeActivityBars,
  computeAudioBars,
  defaultPillConfig,
  formatPillDate,
  formatPillGiB,
  formatPillSpeed,
  formatPillTemp,
  formatPillTime,
  formatPillUptime,
  normalizePillConfig,
  normalizePillStyle,
  PILL_ITEMS,
  PILL_STYLE_PRESETS,
  weatherKindFromWmo,
} from "../src/lib/pill";

test("pill config defaults off with screenshot items enabled and normalizes safely", () => {
  const defaults = defaultPillConfig();
  expect(defaults.enabled).toBe(false);
  expect(defaults.items.clock).toBe(true);
  expect(defaults.items.weather).toBe(true);
  expect(defaults.items.visualizer).toBe(true);
  expect(defaults.items.cpu).toBe(true);
  expect(defaults.items.gpu).toBe(true);
  expect(defaults.items.memory).toBe(true);
  expect(defaults.items.networkUp).toBe(true);
  expect(defaults.items.networkDown).toBe(true);
  expect(defaults.items.storage).toBe(false);
  expect(defaults.items.uptime).toBe(false);
  expect(defaults.items.aiUsage).toBe(false);
  expect(PILL_ITEMS.length).toBe(11);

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
    items: { storage: true, cpu: false, bogus: true },
  });
  expect(partial.enabled).toBe(true);
  expect(partial.use24Hour).toBe(false);
  expect(partial.tempUnit).toBe("F");
  expect(partial.visualizerSource).toBe("activity");
  expect(partial.style).toBe("theme");
  expect(partial.weatherCity).toBe("Taipei");
  expect(partial.x).toBe(1025);
  expect(partial.y).toBeNull();
  expect(partial.items.storage).toBe(true);
  expect(partial.items.cpu).toBe(false);
  expect(partial.items.gpu).toBe(true);

  expect(PILL_STYLE_PRESETS.length).toBe(8);
  for (const preset of PILL_STYLE_PRESETS) {
    expect(normalizePillStyle(preset.id)).toBe(preset.id);
    expect(normalizePillConfig({ style: preset.id }).style).toBe(preset.id);
  }
  expect(normalizePillStyle("nonexistent")).toBe("cosmic");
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

test("visualizer bar math stays bounded and responds to load and audio peaks", () => {
  const quiet = computeActivityBars(
    { cpu: 2, gpu: 0, used: 1, total: 2, cores: 4, up: 0, down: 0, uptime: 10, disks: [] },
    0.5,
  );
  const busy = computeActivityBars(
    {
      cpu: 95,
      gpu: 80,
      used: 1,
      total: 2,
      cores: 4,
      up: 500_000,
      down: 10_000_000,
      uptime: 10,
      disks: [],
    },
    0.5,
  );
  expect(quiet.length).toBe(6);
  expect(busy.length).toBe(6);
  expect(busy.reduce((a, b) => a + b, 0)).toBeGreaterThan(quiet.reduce((a, b) => a + b, 0));
  for (const v of [...quiet, ...busy]) {
    expect(v).toBeGreaterThanOrEqual(0.16);
    expect(v).toBeLessThanOrEqual(1);
  }

  const audioBars = computeAudioBars(
    { active: true, left: 0.7, right: 0.2, peak: 0.7 },
    [0.16, 0.16, 0.16, 0.16, 0.16, 0.16],
    0.2,
  );
  expect(audioBars.length).toBe(6);
  expect(audioBars[2]).toBeGreaterThan(0.5);
  const decayed = computeAudioBars(
    { active: true, left: 0, right: 0, peak: 0 },
    audioBars,
    0.4,
  );
  expect(decayed[2]).toBeLessThan(audioBars[2]);
  expect(decayed[2]).toBeGreaterThan(0.16);
});

test("buildPillLayout collapses stacks and detects empty pill state", () => {
  const allOff = {
    clock: false,
    weather: false,
    visualizer: false,
    cpu: false,
    gpu: false,
    memory: false,
    networkUp: false,
    networkDown: false,
    storage: false,
    uptime: false,
    aiUsage: false,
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
  expect(buildPillLayout({ ...allOff, memory: true })).toEqual({
    showLeftStack: false,
    showRightStack: true,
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
  const actBars = computeActivityBars(
    {
      cpu: Number.NaN,
      gpu: null,
      used: 0,
      total: 0,
      cores: 4,
      up: -5000,
      down: Number.NaN,
      uptime: 0,
      disks: [],
    },
    Number.NaN,
  );
  expect(actBars.every((v) => Number.isFinite(v) && v >= 0.16 && v <= 1)).toBe(true);
  const audBars = computeAudioBars(
    { active: true, left: Number.NaN, right: -1, peak: Number.POSITIVE_INFINITY },
    [Number.NaN, 0.5],
    Number.NaN,
  );
  expect(audBars.every((v) => Number.isFinite(v) && v >= 0.16 && v <= 1)).toBe(true);
  expect(formatPillSpeed(999.96 * 1024)).toBe("1.0 MB/s");
});
