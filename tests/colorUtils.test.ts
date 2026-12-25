import { expect, test } from "bun:test";
import {
  contrastRatio,
  evaluateWcag,
  findNearestTailwind,
  generateShadeScale,
  hexToRgb,
  parseColor,
  rgbToHex,
  rgbToHsl,
  rgbToOklch,
  suggestAccessibleColor,
} from "../src/lib/colorUtils";

test("parseColor and conversions handle hex, rgb, hsl, and oklch", () => {
  expect(parseColor("#3b82f6")).toEqual({ r: 59, g: 130, b: 246 });
  expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255 });
  expect(parseColor("rgb(16, 185, 129)")).toEqual({ r: 16, g: 185, b: 129 });
  expect(rgbToHex({ r: 16, g: 185, b: 129 })).toBe("#10b981");

  const hsl = rgbToHsl({ r: 255, g: 0, b: 0 });
  expect(Math.round(hsl.h)).toBe(0);
  expect(Math.round(hsl.s)).toBe(100);
  expect(Math.round(hsl.l)).toBe(50);

  const oklch = rgbToOklch({ r: 59, g: 130, b: 246 });
  expect(oklch.L).toBeGreaterThan(0.5);
  expect(oklch.C).toBeGreaterThan(0.1);
});

test("WCAG contrast ratio and auto-fix meet targets", () => {
  const black = hexToRgb("#000000")!;
  const white = hexToRgb("#ffffff")!;
  expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
  expect(evaluateWcag(black, white).aaaNormal).toBe(true);

  const lowFg = hexToRgb("#94a3b8")!;
  const lightBg = hexToRgb("#f8fafc")!;
  expect(evaluateWcag(lowFg, lightBg).aaNormal).toBe(false);

  const fixedAA = suggestAccessibleColor(lowFg, lightBg, 4.5);
  expect(contrastRatio(fixedAA, lightBg)).toBeGreaterThanOrEqual(4.5);

  const fixedAAA = suggestAccessibleColor(lowFg, lightBg, 7.0);
  expect(contrastRatio(fixedAAA, lightBg)).toBeGreaterThanOrEqual(7.0);
});

test("findNearestTailwind and generateShadeScale return valid swatches", () => {
  const tw = findNearestTailwind(hexToRgb("#3b82f6")!);
  expect(tw.name).toBe("blue-500");

  const scale = generateShadeScale(hexToRgb("#10b981")!);
  expect(scale).toHaveLength(11);
  expect(scale[0].step).toBe(50);
  expect(scale[10].step).toBe(950);
});
