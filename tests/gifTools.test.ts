import { expect, test } from "bun:test";
import {
  DEFAULT_GIF_OPTIONS,
  GIF_ALL_ACCEPTED_EXTS,
  GIF_BALANCE_PROFILES,
  GIF_PRESETS,
  applyGifBalanceStep,
  applyGifPreset,
  computeScaledGifSize,
  describeGifTradeoff,
  detectGifMediaKind,
  estimateGifFrameCount,
  formatGifSummaryMeta,
  guessVideoMimeType,
  inferActivePresetId,
  inferBalanceStep,
} from "../src/lib/gifTools";

test("GIF presets apply cleanly and round-trip active detection", () => {
  expect(GIF_PRESETS.length).toBeGreaterThanOrEqual(5);
  for (const preset of GIF_PRESETS) {
    const next = applyGifPreset(DEFAULT_GIF_OPTIONS, preset.id);
    expect(inferActivePresetId(next)).toBe(preset.id);
  }
  const tweaked = { ...DEFAULT_GIF_OPTIONS, maxColors: 42 };
  expect(inferActivePresetId(tweaked)).toBeNull();
});

test("balance slider profiles span smallest/fastest to best quality", () => {
  expect(GIF_BALANCE_PROFILES).toHaveLength(5);
  const smallest = applyGifBalanceStep(DEFAULT_GIF_OPTIONS, 0);
  const best = applyGifBalanceStep(DEFAULT_GIF_OPTIONS, 4);
  expect(smallest.maxWidth!).toBeLessThan(best.maxWidth!);
  expect(smallest.fps).toBeLessThan(best.fps);
  expect(smallest.maxColors).toBeLessThan(best.maxColors);
  expect(smallest.encodeSpeed).toBeGreaterThan(best.encodeSpeed);

  expect(inferBalanceStep(smallest)).toBe(0);
  expect(inferBalanceStep(best)).toBe(4);
  expect(inferBalanceStep(DEFAULT_GIF_OPTIONS)).toBe(2);
});

test("media kind and mime helpers classify videos, gifs, and images", () => {
  expect(detectGifMediaKind("clip.MP4")).toBe("video");
  expect(detectGifMediaKind("demo.webm")).toBe("video");
  expect(detectGifMediaKind("screen.mkv")).toBe("video");
  expect(detectGifMediaKind("anim.gif")).toBe("gif");
  expect(detectGifMediaKind("photo.png")).toBe("image");
  expect(detectGifMediaKind("shot.webp")).toBe("image");

  expect(guessVideoMimeType("clip.mp4")).toBe("video/mp4");
  expect(guessVideoMimeType("clip.webm")).toBe("video/webm");
  expect(guessVideoMimeType("clip.mov")).toBe("video/quicktime");
  expect(GIF_ALL_ACCEPTED_EXTS).toContain("mp4");
  expect(GIF_ALL_ACCEPTED_EXTS).toContain("png");
  expect(GIF_ALL_ACCEPTED_EXTS).toContain("gif");
});

test("sizing, frame estimate, tradeoff, and summary helpers work accurately", () => {
  expect(computeScaledGifSize(1920, 1080, 480)).toEqual({ width: 480, height: 270 });
  expect(computeScaledGifSize(300, 200, 480)).toEqual({ width: 300, height: 200 });
  expect(computeScaledGifSize(3840, 2160, null)).toEqual({ width: 1920, height: 1080 });

  expect(estimateGifFrameCount(5, 10, "forward")).toBe(50);
  expect(estimateGifFrameCount(5, 10, "reverse")).toBe(50);
  expect(estimateGifFrameCount(5, 10, "boomerang")).toBe(98);
  expect(estimateGifFrameCount(0, 10, "forward")).toBe(0);

  const tiny = describeGifTradeoff(applyGifPreset(DEFAULT_GIF_OPTIONS, "tiny-fast"));
  const hd = describeGifTradeoff(applyGifPreset(DEFAULT_GIF_OPTIONS, "crisp-hd"));
  expect(tiny.sizeHint).toBe("Very small");
  expect(hd.sizeHint).not.toBe("Very small");
  expect(tiny.summary).toContain("320px");

  expect(
    formatGifSummaryMeta({
      width: 480,
      height: 270,
      frameCount: 40,
      durationMs: 3200,
      elapsedMs: 420,
    }),
  ).toBe("480×270 · 40 frames · 3.2s · in 420ms");
});
