import { expect, test } from "bun:test";
import {
  AUDIO_VIDEO_ACCEPTED_EXTS,
  IMAGE_ACCEPTED_EXTS,
  MEDIA_TOOLS,
  detectDroppedTool,
  filterMediaTools,
  filterSupportedPaths,
  formatBytes,
  formatDuration,
  formatSavings,
  getFileExtension,
  isLosslessAudioFormat,
  isLosslessImageFormat,
} from "../src/lib/mediaTools";
import {
  HOME_TARGETS,
  RIBBON_ITEMS,
  normalizeHomeTarget,
  normalizeRibbonMenu,
} from "../src/lib/preferences";

test("tools page replaces separate utils and media items and migrates legacy preferences", () => {
  expect(RIBBON_ITEMS.some((item) => item.id === "tools")).toBe(true);
  expect(RIBBON_ITEMS.some((item) => (item.id as string) === "utils")).toBe(false);
  expect(RIBBON_ITEMS.some((item) => (item.id as string) === "media")).toBe(false);
  expect(HOME_TARGETS.some((target) => target.id === "tools")).toBe(true);

  expect(normalizeHomeTarget("utils")).toBe("tools");
  expect(normalizeHomeTarget("media")).toBe("tools");
  expect(normalizeHomeTarget("tools")).toBe("tools");

  const migrated = normalizeRibbonMenu([
    { id: "notes", visible: true },
    { id: "utils", visible: false },
    { id: "media", visible: true },
  ]);
  const toolEntries = migrated.filter((i) => i.id === "tools");
  expect(toolEntries).toHaveLength(1);
  expect(toolEntries[0].visible).toBe(false);
});

test("filterMediaTools matches by tool title, task, format, and category", () => {
  expect(filterMediaTools("")).toHaveLength(MEDIA_TOOLS.length);
  expect(filterMediaTools("png").map((t) => t.id)).toContain("image-converter");
  expect(filterMediaTools("webp").map((t) => t.id)).toEqual(["image-converter"]);
  expect(filterMediaTools("transfer").map((t) => t.id)).toEqual(["image-converter"]);
  expect(filterMediaTools("mp3").map((t) => t.id)).toEqual(["audio-extractor"]);
  expect(filterMediaTools("mkv").map((t) => t.id)).toEqual(["audio-extractor"]);
  expect(filterMediaTools("extract").map((t) => t.id)).toEqual(["audio-extractor"]);
  expect(filterMediaTools("microphone").map((t) => t.id)).toEqual(["sound-recorder"]);
  expect(filterMediaTools("record").map((t) => t.id)).toEqual(["sound-recorder"]);
  expect(filterMediaTools("json").map((t) => t.id)).toEqual(["dev-utilities"]);
  expect(filterMediaTools("clipboard").map((t) => t.id)).toEqual(["dev-utilities"]);
  expect(filterMediaTools("jwt").map((t) => t.id)).toEqual(["dev-utilities"]);
  expect(filterMediaTools("", "image").map((t) => t.id)).toEqual(["image-converter"]);
  expect(filterMediaTools("", "audio").map((t) => t.id)).toEqual([
    "audio-extractor",
    "sound-recorder",
  ]);
  expect(filterMediaTools("", "dev").map((t) => t.id)).toEqual(["dev-utilities"]);
  expect(filterMediaTools("png", "audio")).toEqual([]);
});

test("filterSupportedPaths separates accepted and rejected files", () => {
  const imgs = filterSupportedPaths(
    [
      "C:\\pics\\photo.PNG",
      "C:/pics/clip.mp4",
      "C:\\pics\\scan.tiff",
      "C:\\pics\\readme",
    ],
    IMAGE_ACCEPTED_EXTS,
  );
  expect(imgs.valid).toEqual(["C:\\pics\\photo.PNG", "C:\\pics\\scan.tiff"]);
  expect(imgs.rejected).toEqual(["C:/pics/clip.mp4", "C:\\pics\\readme"]);

  const av = filterSupportedPaths(
    ["/videos/demo.webm", "/videos/demo.mkv", "/videos/pic.jpg", "/videos/track.FLAC"],
    AUDIO_VIDEO_ACCEPTED_EXTS,
  );
  expect(av.valid).toEqual(["/videos/demo.webm", "/videos/demo.mkv", "/videos/track.FLAC"]);
  expect(av.rejected).toEqual(["/videos/pic.jpg"]);
});

test("getFileExtension handles unix, windows, and dotless paths", () => {
  expect(getFileExtension("C:\\a\\b.JPEG")).toBe("jpeg");
  expect(getFileExtension("/a/b/.hidden")).toBe("");
  expect(getFileExtension("/a/b/file.")).toBe("");
  expect(getFileExtension("movie.mp4")).toBe("mp4");
});

test("lossless format helpers match configured encoders", () => {
  expect(isLosslessImageFormat("jpeg")).toBe(false);
  expect(isLosslessImageFormat("png")).toBe(true);
  expect(isLosslessImageFormat("bmp")).toBe(true);
  expect(isLosslessImageFormat("webp")).toBe(true);

  expect(isLosslessAudioFormat("mp3")).toBe(false);
  expect(isLosslessAudioFormat("m4a")).toBe(false);
  expect(isLosslessAudioFormat("ogg")).toBe(false);
  expect(isLosslessAudioFormat("wav")).toBe(true);
  expect(isLosslessAudioFormat("flac")).toBe(true);
});

test("formatting helpers format bytes, durations, and savings", () => {
  expect(formatBytes(0)).toBe("0 B");
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(1536)).toBe("1.50 KB");
  expect(formatBytes(1023.96 * 1024)).toBe("1.00 MB");
  expect(formatBytes(500 * 1024 * 1024)).toBe("500 MB");
  expect(formatBytes(5 * 1024 * 1024 * 1024 * 1024)).toBe("5.00 TB");

  expect(formatDuration(null)).toBe("—");
  expect(formatDuration(65)).toBe("1:05");
  expect(formatDuration(3661)).toBe("1:01:01");

  expect(formatSavings(1000, 400)).toBe("-60%");
  expect(formatSavings(1000, 1250)).toBe("+25%");
  expect(formatSavings(1000, 1000)).toBe("same size");
  expect(formatSavings(0, 100)).toBeNull();
});

test("detectDroppedTool routes hub drops to matching tool", () => {
  expect(detectDroppedTool(["C:\\a\\photo.png", "C:\\a\\pic.webp"])).toBe("image-converter");
  expect(detectDroppedTool(["C:\\a\\clip.mp4", "C:\\a\\song.mp3"])).toBe("audio-extractor");
  expect(detectDroppedTool(["C:\\a\\notes.txt", "C:\\a\\doc.pdf"])).toBeNull();
});

test("media tools advertise no file size limit", () => {
  const imageTool = MEDIA_TOOLS.find((t) => t.id === "image-converter");
  const audioTool = MEDIA_TOOLS.find((t) => t.id === "audio-extractor");
  const recorderTool = MEDIA_TOOLS.find((t) => t.id === "sound-recorder");
  expect(imageTool?.maxSizeLabel).toBe("No file size limit");
  expect(audioTool?.maxSizeLabel).toBe("No file size limit");
  expect(recorderTool?.maxSizeLabel).toBe("No file size limit");
});
