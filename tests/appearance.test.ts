import { expect, test } from "bun:test";
import {
  applyRadiusToRoot,
  BORDER_RADIUS_PRESETS,
  filterThemes,
  getThemeMeta,
  isBorderRadiusPreset,
  isThemeMode,
  normalizeLook,
  THEME_CATALOG,
  themes,
} from "../src/lib/appearance";
import {
  BACKGROUND_ANIMATION_PRESETS,
  clampAnimationIntensity,
  clampImageBlur,
  clampImageOpacity,
  DEFAULT_BACKDROP_CONFIG,
  formatFileSize,
  hasActiveBackdrop,
  isDefaultBackdropConfig,
  isSafeImageDataUrl,
  normalizeBackdropConfig,
} from "../src/lib/backdrop";
import {
  clampOpacity,
  DEFAULT_OPACITY,
  formatOpacityPercent,
  MAX_OPACITY,
  MIN_OPACITY,
  normalizeOpacity,
} from "../src/lib/opacity";
import { parseImportedSettings } from "../src/lib/settingsSync";
import { getXtermTheme } from "../src/lib/terminalTheme";

test("all 36 themes have unique IDs, valid metadata, swatches, xterm themes, and import round-trip", () => {
  expect(THEME_CATALOG.length).toBe(36);
  expect(themes.length).toBe(36);

  const ids = new Set<string>();
  let darkCount = 0;
  let lightCount = 0;

  for (const meta of THEME_CATALOG) {
    expect(ids.has(meta.id)).toBe(false);
    ids.add(meta.id);
    expect(isThemeMode(meta.id)).toBe(true);
    expect(getThemeMeta(meta.id).id).toBe(meta.id);
    expect(meta.mode === "dark" || meta.mode === "light").toBe(true);
    if (meta.mode === "dark") darkCount += 1;
    else lightCount += 1;

    expect(meta.swatches.length).toBe(3);
    for (const hex of meta.swatches) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(meta.keywords.length).toBeGreaterThan(0);

    const xterm = getXtermTheme(meta.id);
    expect(xterm.background).toBeTruthy();
    expect(xterm.foreground).toBeTruthy();

    expect(parseImportedSettings(JSON.stringify({ theme: meta.id }))?.theme).toBe(meta.id);
  }

  expect(darkCount).toBe(22);
  expect(lightCount).toBe(14);
});

test("filterThemes matches all newly added themes by keyword", () => {
  expect(filterThemes("tokyo").map((t) => t.id)).toContain("tokyo-night");
  expect(filterThemes("catppuccin").map((t) => t.id)).toEqual(
    expect.arrayContaining(["catppuccin", "latte"]),
  );
  expect(filterThemes("gruvbox").map((t) => t.id)).toContain("gruvbox");
  expect(filterThemes("monokai").map((t) => t.id)).toContain("monokai");
  expect(filterThemes("solarized").map((t) => t.id)).toEqual(
    expect.arrayContaining(["solarized-dark", "solarized-light"]),
  );
  expect(filterThemes("gold").map((t) => t.id)).toContain("obsidian-gold");
  expect(filterThemes("latte").map((t) => t.id)).toContain("latte");
  expect(filterThemes("sky").map((t) => t.id)).toContain("sky");
  expect(filterThemes("sand").map((t) => t.id)).toContain("sand");
  expect(filterThemes("everforest").map((t) => t.id)).toContain("everforest");
  expect(filterThemes("kanagawa").map((t) => t.id)).toContain("kanagawa");
  expect(filterThemes("one dark").map((t) => t.id)).toContain("one-dark");
  expect(filterThemes("ayu").map((t) => t.id)).toContain("ayu-mirage");
  expect(filterThemes("synthwave").map((t) => t.id)).toContain("cyberpunk");
  expect(filterThemes("espresso").map((t) => t.id)).toContain("espresso");
  expect(filterThemes("graphite").map((t) => t.id)).toContain("graphite");
  expect(filterThemes("crimson").map((t) => t.id)).toContain("crimson");
  expect(filterThemes("matcha").map((t) => t.id)).toContain("matcha");
  expect(filterThemes("lavender").map((t) => t.id)).toContain("lavender");
  expect(filterThemes("peach").map((t) => t.id)).toContain("peach");
  expect(filterThemes("mint").map((t) => t.id)).toContain("mint");
  expect(filterThemes("alabaster").map((t) => t.id)).toContain("alabaster");
  expect(filterThemes("rose dawn").map((t) => t.id)).toContain("rose-dawn");
});

test("opacity helpers clamp bounds, reject non-finite values, and format percentages", () => {
  expect(clampOpacity(0.1)).toBe(MIN_OPACITY);
  expect(clampOpacity(0.45)).toBe(0.45);
  expect(clampOpacity(0.876)).toBe(0.88);
  expect(clampOpacity(1.4)).toBe(MAX_OPACITY);
  expect(clampOpacity(Number.NaN)).toBe(DEFAULT_OPACITY);
  expect(clampOpacity(Number.POSITIVE_INFINITY)).toBe(DEFAULT_OPACITY);

  expect(normalizeOpacity("0.5")).toBe(DEFAULT_OPACITY);
  expect(normalizeOpacity(null)).toBe(DEFAULT_OPACITY);
  expect(normalizeOpacity(0.75)).toBe(0.75);

  expect(formatOpacityPercent(1)).toBe("100%");
  expect(formatOpacityPercent(0.85)).toBe("85%");
  expect(formatOpacityPercent(0.2)).toBe("45%");
});

test("backdrop config normalizes safely and clamps all numeric ranges", () => {
  expect(normalizeBackdropConfig(null)).toEqual(DEFAULT_BACKDROP_CONFIG);
  expect(normalizeBackdropConfig("bad")).toEqual(DEFAULT_BACKDROP_CONFIG);
  expect(BACKGROUND_ANIMATION_PRESETS.length).toBe(15);

  const presetIds = new Set<string>();
  for (const preset of BACKGROUND_ANIMATION_PRESETS) {
    expect(presetIds.has(preset.id)).toBe(false);
    presetIds.add(preset.id);
    expect(normalizeBackdropConfig({ animation: preset.id }).animation).toBe(preset.id);
  }
  expect(presetIds).toEqual(
    new Set([
      "none",
      "aurora",
      "ambient-glow",
      "light-beams",
      "starlight",
      "mesh-wave",
      "spotlight",
      "horizon-pulse",
      "nebula-swirl",
      "water-caustics",
      "corner-wash",
      "grid-shimmer",
      "fireflies",
      "prism-arc",
      "sunset-curtain",
    ]),
  );

  const normalized = normalizeBackdropConfig({
    imageEnabled: false,
    imageFit: "stretch",
    imageOpacity: 2,
    imageBlur: 99,
    animation: "aurora",
    animationSpeed: "turbo",
    animationIntensity: -1,
  });
  expect(normalized).toEqual({
    imageEnabled: false,
    imageFit: "cover",
    imageOpacity: 1,
    imageBlur: 24,
    animation: "aurora",
    animationSpeed: "normal",
    animationIntensity: 0.1,
  });

  expect(clampImageOpacity(0)).toBe(0.1);
  expect(clampImageBlur(-5)).toBe(0);
  expect(clampAnimationIntensity(Number.NaN)).toBe(DEFAULT_BACKDROP_CONFIG.animationIntensity);

  expect(hasActiveBackdrop(DEFAULT_BACKDROP_CONFIG, false)).toBe(false);
  expect(hasActiveBackdrop(DEFAULT_BACKDROP_CONFIG, true)).toBe(true);
  expect(hasActiveBackdrop({ ...DEFAULT_BACKDROP_CONFIG, imageEnabled: false }, true)).toBe(false);
  expect(
    hasActiveBackdrop(
      { ...DEFAULT_BACKDROP_CONFIG, imageEnabled: false, animation: "starlight" },
      false,
    ),
  ).toBe(true);
});

test("isSafeImageDataUrl allows valid base64 data images and rejects injection attempts", () => {
  expect(isSafeImageDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
  expect(isSafeImageDataUrl("data:image/jpeg;base64,/9j/4AAQSkZJRg==")).toBe(true);
  expect(isSafeImageDataUrl("data:image/webp;base64,UklGRh4AAABXRUJQ")).toBe(true);
  expect(isSafeImageDataUrl("data:image/gif;base64,R0lGODlhAQABAAAAACw=")).toBe(true);

  expect(isSafeImageDataUrl("")).toBe(false);
  expect(isSafeImageDataUrl(null)).toBe(false);
  expect(isSafeImageDataUrl("javascript:alert(1)")).toBe(false);
  expect(isSafeImageDataUrl("https://evil.example/bg.png")).toBe(false);
  expect(isSafeImageDataUrl("blob:http://localhost/123")).toBe(false);
  expect(isSafeImageDataUrl('data:image/png;base64,AAAA")};background:red')).toBe(false);
  expect(isSafeImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
});

test("isDefaultBackdropConfig detects any customization from defaults", () => {
  expect(isDefaultBackdropConfig(DEFAULT_BACKDROP_CONFIG)).toBe(true);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, imageEnabled: false })).toBe(false);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, imageFit: "contain" })).toBe(false);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, imageOpacity: 0.7 })).toBe(false);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, imageBlur: 6 })).toBe(false);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, animation: "aurora" })).toBe(false);
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, animationSpeed: "fast" })).toBe(
    false,
  );
  expect(isDefaultBackdropConfig({ ...DEFAULT_BACKDROP_CONFIG, animationIntensity: 0.9 })).toBe(
    false,
  );
});

test("formatFileSize formats bytes, KB, and MB cleanly", () => {
  expect(formatFileSize(0)).toBe("0 B");
  expect(formatFileSize(512)).toBe("512 B");
  expect(formatFileSize(2048)).toBe("2.0 KB");
  expect(formatFileSize(3 * 1024 * 1024)).toBe("3.00 MB");
});

test("border radius presets validate, normalize in look, and apply to root dataset", () => {
  expect(BORDER_RADIUS_PRESETS.map((p) => p.id)).toEqual([
    "sharp",
    "subtle",
    "default",
    "rounded",
  ]);
  for (const preset of BORDER_RADIUS_PRESETS) {
    expect(isBorderRadiusPreset(preset.id)).toBe(true);
    expect(normalizeLook({ radius: preset.id }).radius).toBe(preset.id);
    expect(preset.radii.length).toBe(4);
  }
  expect(isBorderRadiusPreset("pill")).toBe(false);
  expect(isBorderRadiusPreset(null)).toBe(false);
  expect(normalizeLook(null).radius).toBe("default");
  expect(normalizeLook({ radius: "invalid" }).radius).toBe("default");
  expect(normalizeLook({ font: "Mono", density: "compact" })).toEqual({
    font: "Mono",
    leading: 1.72,
    width: 74,
    density: "compact",
    radius: "default",
  });

  const fakeRoot = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  applyRadiusToRoot(fakeRoot, "sharp");
  expect(fakeRoot.dataset.radius).toBe("sharp");
  applyRadiusToRoot(fakeRoot, "bad" as never);
  expect(fakeRoot.dataset.radius).toBe("default");
});
