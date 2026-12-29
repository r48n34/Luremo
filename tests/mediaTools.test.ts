import { expect, test } from "bun:test";
import {
  AUDIO_VIDEO_ACCEPTED_EXTS,
  IMAGE_ACCEPTED_EXTS,
  MEDIA_CATEGORIES,
  MEDIA_TOOLS,
  detectDroppedTool,
  filterMediaCategories,
  filterMediaTools,
  finalizeMediaQueue,
  filterSupportedPaths,
  formatBytes,
  formatDuration,
  formatSavings,
  getFileExtension,
  groupMediaToolsByCategory,
  isLosslessAudioFormat,
  isLosslessImageFormat,
} from "../src/lib/mediaTools";
import { APP_MENU_PAGES, RIBBON_ITEMS, normalizeRibbonMenu } from "../src/lib/preferences";

test("tools page replaces separate utils and media items and migrates legacy preferences", () => {
  expect(RIBBON_ITEMS.some((item) => item.id === "tools")).toBe(true);
  expect(RIBBON_ITEMS.some((item) => (item.id as string) === "utils")).toBe(false);
  expect(RIBBON_ITEMS.some((item) => (item.id as string) === "media")).toBe(false);
  expect(APP_MENU_PAGES.some((target) => target.id === "tools")).toBe(true);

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
  expect(filterMediaTools("png").map((t) => t.id)).toContain("gif-studio");
  expect(filterMediaTools("boomerang").map((t) => t.id)).toEqual(["gif-studio"]);
  expect(filterMediaTools("ico").map((t) => t.id)).toContain("image-converter");
  expect(filterMediaTools("transfer").map((t) => t.id)).toEqual(["image-converter"]);
  expect(filterMediaTools("pdfsam").map((t) => t.id)).toEqual(["pdf-studio"]);
  expect(filterMediaTools("qr").map((t) => t.id)).toEqual(["qr-studio"]);
  expect(filterMediaTools("pixelate").map((t) => t.id)).toEqual(["image-editor"]);
  expect(filterMediaTools("mp3").map((t) => t.id)).toEqual(["audio-extractor"]);
  expect(filterMediaTools("mkv").map((t) => t.id)).toContain("audio-extractor");
  expect(filterMediaTools("mkv").map((t) => t.id)).toContain("gif-studio");
  expect(filterMediaTools("extract").map((t) => t.id)).toContain("audio-extractor");
  expect(filterMediaTools("extract").map((t) => t.id)).toContain("pdf-studio");
  expect(filterMediaTools("microphone").map((t) => t.id)).toEqual(["sound-recorder"]);
  expect(filterMediaTools("record").map((t) => t.id)).toContain("sound-recorder");
  expect(filterMediaTools("json").map((t) => t.id)).toContain("dev-utilities");
  expect(filterMediaTools("clipboard").map((t) => t.id)).toContain("dev-utilities");
  expect(filterMediaTools("clipboard").map((t) => t.id)).toContain("qr-studio");
  expect(filterMediaTools("clipboard").map((t) => t.id)).toContain("image-editor");
  expect(filterMediaTools("jwt").map((t) => t.id)).toEqual(["dev-utilities"]);
  expect(filterMediaTools("exif").map((t) => t.id)).toContain("image-optimizer");
  expect(filterMediaTools("oklch").map((t) => t.id)).toEqual(["color-studio"]);
  expect(filterMediaTools("lenc").map((t) => t.id)).toEqual(["archive-studio"]);
  expect(filterMediaTools("postman").map((t) => t.id)).toEqual(["api-client"]);
  expect(filterMediaTools("", "image").map((t) => t.id)).toEqual([
    "image-converter",
    "image-editor",
    "image-optimizer",
    "gif-studio",
  ]);
  expect(filterMediaTools("", "pdf").map((t) => t.id)).toEqual(["pdf-studio"]);
  expect(filterMediaTools("", "everyday").map((t) => t.id)).toEqual([
    "color-studio",
    "archive-studio",
    "qr-studio",
  ]);
  expect(filterMediaTools("", "audio").map((t) => t.id)).toEqual([
    "audio-extractor",
    "sound-recorder",
  ]);
  expect(filterMediaTools("", "dev").map((t) => t.id)).toEqual(["api-client", "dev-utilities"]);
  expect(filterMediaTools("png", "audio")).toEqual([]);
});

test("filterSupportedPaths separates accepted and rejected files", () => {
  const imgs = filterSupportedPaths(
    ["C:\\pics\\photo.PNG", "C:/pics/clip.mp4", "C:\\pics\\scan.tiff", "C:\\pics\\readme"],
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
  expect(isLosslessImageFormat("gif")).toBe(true);
  expect(isLosslessImageFormat("tiff")).toBe(true);
  expect(isLosslessImageFormat("ico")).toBe(true);
  expect(detectDroppedTool(["C:\\docs\\report.pdf"])).toBe("pdf-studio");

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
  expect(detectDroppedTool(["C:\\a\\notes.txt", "C:\\a\\doc.pdf"])).toBe("pdf-studio");
  expect(detectDroppedTool(["C:\\a\\backup.zip"])).toBe("archive-studio");
  expect(detectDroppedTool(["C:\\a\\secret.lenc"])).toBe("archive-studio");
  expect(detectDroppedTool(["C:\\a\\notes.txt", "C:\\a\\readme.md"])).toBeNull();
});

test("media tools advertise no file size limit", () => {
  const imageTool = MEDIA_TOOLS.find((t) => t.id === "image-converter");
  const audioTool = MEDIA_TOOLS.find((t) => t.id === "audio-extractor");
  const recorderTool = MEDIA_TOOLS.find((t) => t.id === "sound-recorder");
  expect(imageTool?.maxSizeLabel).toBe("No file size limit");
  expect(audioTool?.maxSizeLabel).toBe("No file size limit");
  expect(recorderTool?.maxSizeLabel).toBe("No file size limit");
});

test("batch results repair missed progress events and clear interrupted items", () => {
  const item = {
    path: "a.wav",
    name: "a.wav",
    ext: "wav",
    sizeBytes: 10,
    width: null,
    height: null,
    durationSecs: null,
    error: null,
    status: "running" as const,
    progress: 40,
    outputPath: null,
    outputSize: null,
    jobError: null,
  };
  const result = {
    path: item.path,
    ok: true,
    cancelled: false,
    outputPath: "a.mp3",
    outputSize: 5,
    error: null,
  };
  expect(finalizeMediaQueue([item], [result])[0]).toMatchObject({
    status: "done",
    progress: 100,
    outputPath: "a.mp3",
    outputSize: 5,
  });
  expect(finalizeMediaQueue([item], [{ ...result, ok: false, cancelled: true }])[0].status).toBe(
    "cancelled",
  );
  expect(finalizeMediaQueue([item], [])[0].status).toBe("ready");
});

test("filterMediaCategories matches genre labels, keywords, and falls back to contained tools", () => {
  expect(filterMediaCategories("")).toHaveLength(MEDIA_CATEGORIES.length);
  expect(filterMediaCategories("image").map((c) => c.id)).toEqual(["image"]);
  expect(filterMediaCategories("photo").map((c) => c.id)).toEqual(["image"]);
  expect(filterMediaCategories("mp3").map((c) => c.id)).toEqual(["audio"]);
  expect(filterMediaCategories("video").map((c) => c.id)).toEqual(["audio"]);
  expect(filterMediaCategories("qr").map((c) => c.id)).toEqual(["everyday"]);
  expect(filterMediaCategories("curl").map((c) => c.id)).toEqual(["dev"]);
  expect(filterMediaCategories("postman").map((c) => c.id)).toEqual(["dev"]);
  expect(filterMediaCategories("watermark").map((c) => c.id)).toEqual(["pdf"]);
  expect(filterMediaCategories("nonexistent-xyz")).toEqual([]);
});

test("groupMediaToolsByCategory groups tools in canonical order and skips empty groups", () => {
  const allGroups = groupMediaToolsByCategory(MEDIA_TOOLS);
  expect(allGroups.map((g) => g.category.id)).toEqual(["image", "pdf", "audio", "everyday", "dev"]);
  expect(allGroups.find((g) => g.category.id === "image")?.tools.map((t) => t.id)).toEqual([
    "image-converter",
    "image-editor",
    "image-optimizer",
    "gif-studio",
  ]);
  expect(allGroups.find((g) => g.category.id === "audio")?.tools.map((t) => t.id)).toEqual([
    "audio-extractor",
    "sound-recorder",
  ]);

  const audioOnly = groupMediaToolsByCategory(filterMediaTools("mp3"));
  expect(audioOnly).toHaveLength(1);
  expect(audioOnly[0].category.id).toBe("audio");
  expect(audioOnly[0].tools.map((t) => t.id)).toEqual(["audio-extractor"]);
});
