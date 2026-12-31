import { expect, test } from "bun:test";
import { APP_MENU_PAGES, RIBBON_ITEMS } from "../src/lib/preferences";
import {
  DEFAULT_SCREENSHOT_BEAUTIFY,
  SCREENSHOT_BEAUTIFY_PRESETS,
  clampLightboxZoom,
  defaultAdditionalFormat,
  defaultScreenshotConfig,
  filterScreenshotHistory,
  findHotkeyConflicts,
  formatHistoryFormatsSummary,
  formatSubfolderPreview,
  getEffectiveScreenshotFormats,
  keyboardEventToAccelerator,
  mergeScreenshotCapture,
  previewFilenamePattern,
  previewFilenamePatterns,
  sanitizePreviewSegment,
  selectPrimaryFormatPatch,
  stepLightboxIndex,
  stripFileExtension,
  toggleAdditionalFormatPatch,
  toggleSelectionWithRange,
  totalHistoryItemBytes,
} from "../src/lib/screenshot";
import { createScreenshotSettings } from "../src/lib/screenshotSettings";
import type { ScreenshotHistoryItem } from "../src/types";

test("screenshot section is registered in the ribbon and app menu", () => {
  expect(RIBBON_ITEMS.some((item) => item.id === "screenshot")).toBe(true);
  expect(APP_MENU_PAGES.some((target) => target.id === "screenshot")).toBe(true);
});

test("previewFilenamePattern expands tokens and subfolder patterns without prefix collision", () => {
  const now = new Date(2026, 11, 23, 15, 4, 9);
  const cfg = {
    filenamePattern: "%y-%mo-%d_%h-%mi-%s_%mode_%wx%hpx_%rand",
    subfolderPattern: "yearSlashMonth" as const,
    format: "jpeg" as const,
  };
  expect(
    previewFilenamePattern(cfg, {
      now,
      mode: "region",
      width: 1920,
      height: 1080,
      randHex: "f00d",
    }),
  ).toBe("2026/12/2026-12-23_15-04-09_region_1920x1080_f00d.jpg");

  expect(formatSubfolderPreview("none", now)).toBe("");
  expect(formatSubfolderPreview("yearMonth", now)).toBe("2026-12");
  expect(formatSubfolderPreview("yearMonthDay", now)).toBe("2026-12-23");
});

test("sanitizePreviewSegment strips illegal chars and reserved device names", () => {
  expect(sanitizePreviewSegment("CON")).toBe("_CON");
  expect(sanitizePreviewSegment("a<b>c:d/e\\f|g?h*i")).toBe("a_b_c_d_e_f_g_h_i");
  expect(sanitizePreviewSegment("   ...   ")).toBe("screenshot");
  expect(sanitizePreviewSegment("a\u007fb")).toBe("a_b");
  expect(sanitizePreviewSegment("a📷b", 2)).toBe("a📷");
});

test("keyboardEventToAccelerator converts valid shortcuts and rejects bare letters", () => {
  expect(
    keyboardEventToAccelerator({
      key: "s",
      code: "KeyS",
      ctrlKey: true,
      metaKey: false,
      altKey: true,
      shiftKey: false,
    }),
  ).toBe("CmdOrCtrl+Alt+S");

  expect(
    keyboardEventToAccelerator({
      key: "PrintScreen",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
  ).toBe("PrintScreen");

  expect(
    keyboardEventToAccelerator({
      key: "F10",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
  ).toBe("F10");

  expect(
    keyboardEventToAccelerator({
      key: "s",
      code: "KeyS",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
  ).toBeNull();

  expect(
    keyboardEventToAccelerator({
      key: "Control",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
  ).toBeNull();
});

test("findHotkeyConflicts detects duplicate region and scratchpad shortcuts", () => {
  const cfg = defaultScreenshotConfig();
  expect(findHotkeyConflicts(cfg.hotkeys, "CmdOrCtrl+Shift+Space")).toEqual({});

  cfg.hotkeys.lastRegion = { enabled: true, shortcut: "Alt+Ctrl+S" };
  const conflicts = findHotkeyConflicts(cfg.hotkeys, "CmdOrCtrl+Shift+Space");
  expect(conflicts["screenshot.region"]).toBeDefined();
  expect(conflicts["screenshot.lastRegion"]).toBeDefined();

  cfg.hotkeys.lastRegion = { enabled: true, shortcut: "Shift+Ctrl+Space" };
  const spConflicts = findHotkeyConflicts(cfg.hotkeys, "CmdOrCtrl+Shift+Space");
  expect(spConflicts["screenshot.lastRegion"]).toContain("Global Scratchpad");
});

test("filterScreenshotHistory filters by query and missing files", () => {
  const items: ScreenshotHistoryItem[] = [
    {
      id: "1",
      filePath: "C:\\shots\\alpha.png",
      fileName: "alpha.png",
      mode: "region",
      width: 400,
      height: 300,
      sizeBytes: 1024,
      format: "png",
      createdAt: "2026-12-23T07:00:00Z",
      copiedToClipboard: true,
      hasThumbnail: true,
      fileExists: true,
    },
    {
      id: "2",
      filePath: "C:\\shots\\beta.jpg",
      fileName: "beta.jpg",
      mode: "lastRegion",
      width: 1280,
      height: 720,
      sizeBytes: 2048,
      format: "jpeg",
      createdAt: "2026-12-23T07:01:00Z",
      copiedToClipboard: false,
      hasThumbnail: true,
      fileExists: false,
    },
  ];

  expect(filterScreenshotHistory(items, "", "all")).toHaveLength(2);
  expect(filterScreenshotHistory(items, "beta", "all").map((i) => i.id)).toEqual(["2"]);
  expect(filterScreenshotHistory(items, "jpeg", "all").map((i) => i.id)).toEqual(["2"]);
  expect(filterScreenshotHistory(items, "", "missing").map((i) => i.id)).toEqual(["2"]);

  const capture = { item: items[1], removedIds: ["1"], lastRegion: null, warning: null };
  expect(mergeScreenshotCapture(items, capture)).toEqual([items[1]]);
  expect(mergeScreenshotCapture([], capture)).toEqual([items[1]]);
});

test("flushing delayed screenshot settings saves the latest edit once", async () => {
  const writes: string[] = [];
  const store = createScreenshotSettings(
    defaultScreenshotConfig(),
    async (config) => {
      writes.push(config.filenamePattern);
      return config;
    },
    () => {},
    () => {},
  );
  store.update({ filenamePattern: "s" }, 250);
  store.update({ filenamePattern: "shot" }, 250);
  expect(await store.flush()).toBe(true);
  expect(await store.flush()).toBe(true);
  expect(writes).toEqual(["shot"]);
});

test("queued settings saves preserve newer edits and independent native updates", async () => {
  const writes: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = createScreenshotSettings(
    defaultScreenshotConfig(),
    async (config) => {
      writes.push(config.delaySecs);
      await gate;
      return config;
    },
    () => {},
    () => {},
  );
  const first = store.update({ delaySecs: 1 });
  const last = store.update({ delaySecs: 5 });
  const lastRegion = { x: -30, y: 100, width: 20, height: 20 };
  store.syncNative({ lastRegion });
  await Promise.resolve();
  expect(writes).toEqual([1]);
  release();
  await first;
  expect(store.current.delaySecs).toBe(5);
  await last;
  expect(writes).toEqual([1, 5]);
  expect(store.current.lastRegion).toEqual(lastRegion);
});

test("failed optimistic settings writes restore the last confirmed values", async () => {
  const errors: unknown[] = [];
  const store = createScreenshotSettings(
    defaultScreenshotConfig(),
    async (config) => {
      if (config.saveDir) throw new Error("invalid folder");
      return config;
    },
    () => {},
    (error) => errors.push(error),
  );
  await store.update({ format: "jpeg" });
  const pending = store.update({ saveDir: "relative" });
  expect(store.current.saveDir).toBe("relative");
  expect(await pending).toBe(false);
  expect(store.current.saveDir).toBeNull();
  expect(store.current.format).toBe("jpeg");
  expect(errors).toHaveLength(1);
});

test("multi-format helpers handle format selection, previewing, and history filtering", () => {
  const cfg = defaultScreenshotConfig();
  expect(getEffectiveScreenshotFormats(cfg)).toEqual(["png"]);
  expect(defaultAdditionalFormat("png")).toBe("jpeg");
  expect(defaultAdditionalFormat("jpeg")).toBe("png");

  const multi = {
    ...cfg,
    format: "png" as const,
    multiFormatEnabled: true,
    additionalFormats: ["jpeg" as const, "webp" as const, "png" as const, "jpeg" as const],
  };
  expect(getEffectiveScreenshotFormats(multi)).toEqual(["png", "jpeg", "webp"]);

  // Switching primary to an already-selected extra format swaps them instead of dropping a format.
  const swapped = selectPrimaryFormatPatch(multi, "jpeg");
  expect(swapped.format).toBe("jpeg");
  expect(swapped.additionalFormats).toEqual(["png", "webp"]);

  // Toggling extra formats adds/removes without modifying primary.
  expect(toggleAdditionalFormatPatch(multi, "bmp")).toEqual(["jpeg", "webp", "bmp"]);
  expect(toggleAdditionalFormatPatch(multi, "jpeg")).toEqual(["webp"]);
  expect(toggleAdditionalFormatPatch(multi, "png")).toEqual(["jpeg", "webp"]);

  const now = new Date(2026, 11, 23, 15, 4, 9);
  expect(previewFilenamePatterns(multi, { now, randHex: "ab12" })).toEqual([
    "2026-12/screenshot_2026-12-23_15-04-09.png",
    "2026-12/screenshot_2026-12-23_15-04-09.jpg",
    "2026-12/screenshot_2026-12-23_15-04-09.webp",
  ]);

  const item: ScreenshotHistoryItem = {
    id: "m1",
    filePath: "C:\\shots\\shot.png",
    fileName: "shot.png",
    mode: "region",
    width: 800,
    height: 600,
    sizeBytes: 1000,
    format: "png",
    createdAt: "2026-12-23T07:00:00Z",
    copiedToClipboard: true,
    hasThumbnail: true,
    fileExists: true,
    extraFiles: [
      {
        filePath: "C:\\shots\\shot.tiff",
        fileName: "shot.tiff",
        format: "tiff",
        sizeBytes: 2500,
        fileExists: false,
      },
    ],
  };

  expect(formatHistoryFormatsSummary(item)).toBe("PNG + TIFF");
  expect(totalHistoryItemBytes(item)).toBe(3500);
  expect(filterScreenshotHistory([item], "tiff", "all")).toHaveLength(1);
  expect(filterScreenshotHistory([item], "", "missing")).toHaveLength(1);
});

test("enhanced config defaults and pinned history filtering", () => {
  const cfg = defaultScreenshotConfig();
  expect(cfg.pngCompression).toBe("fast");
  expect(cfg.regionWindowSnap).toBe(true);
  expect(cfg.regionConfirmSelection).toBe(true);
  expect(cfg.showPreviewPopup).toBe(true);
  expect(cfg.previewPopupDurationSecs).toBe(5);
  expect(cfg.openInEditorAfterCapture).toBe(false);

  const items: ScreenshotHistoryItem[] = [
    {
      id: "a",
      filePath: "C:\\shots\\a.png",
      fileName: "a.png",
      mode: "region",
      width: 100,
      height: 100,
      sizeBytes: 10,
      format: "png",
      createdAt: "2026-12-25T00:00:00Z",
      copiedToClipboard: true,
      hasThumbnail: true,
      fileExists: true,
      pinned: true,
    },
    {
      id: "b",
      filePath: "C:\\shots\\b.png",
      fileName: "b.png",
      mode: "region",
      width: 100,
      height: 100,
      sizeBytes: 10,
      format: "png",
      createdAt: "2026-12-25T00:01:00Z",
      copiedToClipboard: true,
      hasThumbnail: true,
      fileExists: true,
      pinned: false,
    },
  ];
  expect(filterScreenshotHistory(items, "", "pinned").map((i) => i.id)).toEqual(["a"]);
});

test("batch selection range, lightbox helpers, and rename stem stripping", () => {
  const order = ["1", "2", "3", "4", "5"];
  const s1 = toggleSelectionWithRange(order, new Set(), "2", null, false);
  expect([...s1]).toEqual(["2"]);
  const s2 = toggleSelectionWithRange(order, s1, "4", "2", true);
  expect([...s2].sort()).toEqual(["2", "3", "4"]);
  const s3 = toggleSelectionWithRange(order, new Set(["4"]), "2", "4", true);
  expect([...s3].sort()).toEqual(["2", "3", "4"]);
  const s4 = toggleSelectionWithRange(order, s2, "3", "4", false);
  expect([...s4].sort()).toEqual(["2", "4"]);

  expect(clampLightboxZoom(0.05)).toBe(0.25);
  expect(clampLightboxZoom(10)).toBe(4);
  expect(clampLightboxZoom(1.234)).toBe(1.23);
  expect(clampLightboxZoom(Number.NaN)).toBe(1);

  expect(stepLightboxIndex(0, 0, 1)).toBe(-1);
  expect(stepLightboxIndex(3, 0, -1)).toBe(2);
  expect(stepLightboxIndex(3, 2, 1)).toBe(0);
  expect(stepLightboxIndex(3, 1, 1)).toBe(2);

  expect(stripFileExtension("shot.2026.png")).toBe("shot.2026");
  expect(stripFileExtension("noext")).toBe("noext");
  expect(stripFileExtension(".hidden")).toBe(".hidden");
});

test("defaultScreenshotConfig includes valid beautify preset defaults", () => {
  const cfg = defaultScreenshotConfig();
  expect(cfg.beautify).toEqual(DEFAULT_SCREENSHOT_BEAUTIFY);
  expect(cfg.beautify.presetId).toBe("ocean");
  expect(cfg.beautify.padding).toBe(48);
  expect(cfg.beautify.radius).toBe(14);
  expect(cfg.beautify.shadow).toBe(true);
  expect(SCREENSHOT_BEAUTIFY_PRESETS.length).toBe(6);
  const ocean = SCREENSHOT_BEAUTIFY_PRESETS.find((p) => p.id === "ocean");
  expect(ocean).toBeDefined();
  expect(ocean?.background).toBe(cfg.beautify.background);
  expect(ocean?.gradientEnd).toBe(cfg.beautify.gradientEnd ?? "");
});
