import { expect, test } from "bun:test";
import { HOME_TARGETS, RIBBON_ITEMS } from "../src/lib/preferences";
import {
  defaultScreenshotConfig,
  filterScreenshotHistory,
  findHotkeyConflicts,
  formatSubfolderPreview,
  keyboardEventToAccelerator,
  previewFilenamePattern,
  sanitizePreviewSegment,
} from "../src/lib/screenshot";
import type { ScreenshotHistoryItem } from "../src/types";

test("screenshot section is registered in ribbon and home targets", () => {
  expect(RIBBON_ITEMS.some((item) => item.id === "screenshot")).toBe(true);
  expect(HOME_TARGETS.some((target) => target.id === "screenshot")).toBe(true);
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

  cfg.hotkeys.lastRegion = { enabled: true, shortcut: "Ctrl+Alt+S" };
  const conflicts = findHotkeyConflicts(cfg.hotkeys, "CmdOrCtrl+Shift+Space");
  expect(conflicts["screenshot.region"]).toBeDefined();
  expect(conflicts["screenshot.lastRegion"]).toBeDefined();

  cfg.hotkeys.lastRegion = { enabled: true, shortcut: "CmdOrCtrl+Shift+Space" };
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
});
