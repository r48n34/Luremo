import { expect, test } from "bun:test";
import { SCREENSHOT_HOTKEY_META, defaultScreenshotConfig } from "../src/lib/screenshot";
import {
  DEFAULT_SCREEN_RECORDER_SETTINGS,
  formatRecordingDuration,
  getSupportedScreenRecordFormats,
  normalizeScreenRecorderPatch,
  parseFramePacket,
  pickFallbackScreenRecordFormat,
  resolveScreenRecordMimeType,
} from "../src/lib/screenRecorder";

test("resolveScreenRecordMimeType and fallback detect supported formats", () => {
  const onlyWebm = (mime: string) => mime === "video/webm;codecs=vp8";
  expect(resolveScreenRecordMimeType("gif", onlyWebm)).toBe("image/gif");
  expect(resolveScreenRecordMimeType("mp4", onlyWebm)).toBeNull();
  expect(resolveScreenRecordMimeType("webm", onlyWebm)).toBe("video/webm;codecs=vp8");

  const supported = getSupportedScreenRecordFormats(onlyWebm);
  expect(pickFallbackScreenRecordFormat("mp4", supported)).toBe("webm");

  const noneVideo = getSupportedScreenRecordFormats(() => false);
  expect(pickFallbackScreenRecordFormat("mp4", noneVideo)).toBe("gif");
});

test("formatRecordingDuration formats seconds, minutes, and hours cleanly", () => {
  expect(formatRecordingDuration(0)).toBe("00:00");
  expect(formatRecordingDuration(9400)).toBe("00:09");
  expect(formatRecordingDuration(125000)).toBe("02:05");
  expect(formatRecordingDuration(3661000)).toBe("1:01:01");
  expect(formatRecordingDuration(-500)).toBe("00:00");
});

test("parseFramePacket decodes header and RGBA payload and rejects invalid buffers", () => {
  expect(parseFramePacket(new ArrayBuffer(8))).toBeNull();

  // 2x1 RGBA => 8 bytes payload + 16 bytes header = 24 bytes
  const buf = new ArrayBuffer(24);
  const view = new DataView(buf);
  view.setUint32(0, 42, true); // seq lo
  view.setUint32(4, 0, true); // seq hi
  view.setUint32(8, 2, true); // width
  view.setUint32(12, 1, true); // height
  const bytes = new Uint8Array(buf);
  bytes.set([255, 0, 128, 255, 10, 20, 30, 255], 16);

  const parsed = parseFramePacket(buf);
  expect(parsed).not.toBeNull();
  expect(parsed?.seq).toBe(42);
  expect(parsed?.width).toBe(2);
  expect(parsed?.height).toBe(1);
  expect(parsed?.rgba.buffer).toBe(buf);
  expect(parsed?.rgba.byteOffset).toBe(16);
  expect(Array.from(parsed!.rgba)).toEqual([255, 0, 128, 255, 10, 20, 30, 255]);

  // Truncated payload returns null
  expect(parseFramePacket(buf.slice(0, 20))).toBeNull();
});

test("normalizeScreenRecorderPatch clamps FPS when switching to GIF", () => {
  const mp4 = { ...DEFAULT_SCREEN_RECORDER_SETTINGS, format: "mp4" as const, fps: 30 };
  const switchedToGif = normalizeScreenRecorderPatch(mp4, { format: "gif" });
  expect(switchedToGif.format).toBe("gif");
  expect(switchedToGif.fps).toBe(15);

  const gifLowFps = { ...DEFAULT_SCREEN_RECORDER_SETTINGS, format: "gif" as const, fps: 10 };
  expect(normalizeScreenRecorderPatch(gifLowFps, { format: "gif" }).fps).toBe(10);
});

test("screenshot hotkey config includes recordRegion", () => {
  expect(SCREENSHOT_HOTKEY_META.some((m) => m.actionId === "screenshot.recordRegion")).toBe(true);
  const cfg = defaultScreenshotConfig();
  expect(cfg.hotkeys.recordRegion).toEqual({
    enabled: true,
    shortcut: "CmdOrCtrl+Alt+R",
  });
});
