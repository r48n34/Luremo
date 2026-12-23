import { expect, test } from "bun:test";
import {
  clampZoom,
  DEFAULT_ZOOM,
  formatZoomPercent,
  MAX_ZOOM,
  MIN_ZOOM,
  normalizeZoom,
  resolveZoomAction,
  stepZoom,
} from "../src/lib/zoom";

test("zoom math clamps, avoids float drift, and formats percent cleanly", () => {
  expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
  expect(clampZoom(0.1)).toBe(MIN_ZOOM);
  expect(clampZoom(5)).toBe(MAX_ZOOM);
  expect(stepZoom(1.0, 1)).toBe(1.1);
  expect(stepZoom(1.2, 1)).toBe(1.3);
  expect(stepZoom(1.0, -1)).toBe(0.9);
  expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
  expect(normalizeZoom("bad")).toBe(DEFAULT_ZOOM);
  expect(normalizeZoom(1.25)).toBe(1.25);
  expect(formatZoomPercent(1.3)).toBe("130%");
  expect(formatZoomPercent(0.8)).toBe("80%");
});

test("resolveZoomAction handles Ctrl/Cmd +, =, -, _, 0, and numpad keys", () => {
  const base = { ctrlKey: true, metaKey: false, altKey: false, isComposing: false };
  expect(resolveZoomAction({ ...base, key: "+", code: "Equal" })).toBe("in");
  expect(resolveZoomAction({ ...base, key: "=", code: "Equal" })).toBe("in");
  expect(resolveZoomAction({ ...base, key: "+", code: "NumpadAdd" })).toBe("in");
  expect(resolveZoomAction({ ...base, key: "-", code: "Minus" })).toBe("out");
  expect(resolveZoomAction({ ...base, key: "_", code: "Minus" })).toBe("out");
  expect(resolveZoomAction({ ...base, key: "-", code: "NumpadSubtract" })).toBe("out");
  expect(resolveZoomAction({ ...base, key: "0", code: "Digit0" })).toBe("reset");
  expect(resolveZoomAction({ ...base, key: "0", code: "Numpad0" })).toBe("reset");

  expect(
    resolveZoomAction({ ...base, ctrlKey: false, metaKey: true, key: "=", code: "Equal" }),
  ).toBe("in");
  expect(resolveZoomAction({ ...base, altKey: true, key: "=", code: "Equal" })).toBeNull();
  expect(resolveZoomAction({ ...base, ctrlKey: false, key: "=", code: "Equal" })).toBeNull();
  expect(resolveZoomAction({ ...base, isComposing: true, key: "=", code: "Equal" })).toBeNull();
  expect(resolveZoomAction({ ...base, key: "k", code: "KeyK" })).toBeNull();
});
