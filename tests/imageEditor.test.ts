import { expect, test } from "bun:test";
import {
  DEFAULT_ADJUSTMENTS,
  INITIAL_EDITOR_STATE,
  MAX_HISTORY_STEPS,
  buildCssFilter,
  clampCropRect,
  commitHistory,
  computeCenteredAspectCrop,
  computePostTransformSize,
  createHistoryState,
  mapDisplayRectToSourceCrop,
  pushHistory,
  redoHistory,
  smoothNormalizedPoints,
  undoHistory,
} from "../src/lib/imageEditor";

test("computeCenteredAspectCrop fits 1:1 and 16:9 cleanly inside landscape and portrait", () => {
  const sq = computeCenteredAspectCrop(2000, 1000, 1);
  expect(sq.x).toBeCloseTo(0.25, 4);
  expect(sq.y).toBe(0);
  expect(sq.width).toBeCloseTo(0.5, 4);
  expect(sq.height).toBe(1);

  const wide = computeCenteredAspectCrop(1000, 1000, 16 / 9);
  expect(wide.x).toBe(0);
  expect(wide.width).toBe(1);
  expect(wide.height).toBeCloseTo(9 / 16, 4);
});

test("clampCropRect and computePostTransformSize stay within bounds", () => {
  const clamped = clampCropRect({ x: -0.2, y: 0.99, width: 2, height: 0.5 });
  expect(clamped.x).toBe(0);
  expect(clamped.y).toBe(0.98);
  expect(clamped.width).toBe(1);
  expect(clamped.height).toBeCloseTo(0.02, 5);
  expect(
    computePostTransformSize(1000, 500, { x: 0.1, y: 0, width: 0.5, height: 0.8 }, 90),
  ).toEqual({ width: 400, height: 500 });
});

test("buildCssFilter and pushHistory enforce defaults and max cap", () => {
  expect(buildCssFilter(DEFAULT_ADJUSTMENTS)).toBe("none");
  expect(
    buildCssFilter({ ...DEFAULT_ADJUSTMENTS, brightness: 20, grayscale: true, blur: 4 }),
  ).toContain("grayscale(1)");

  let hist: (typeof INITIAL_EDITOR_STATE)[] = [];
  for (let i = 0; i < MAX_HISTORY_STEPS + 10; i += 1) {
    hist = pushHistory(hist, INITIAL_EDITOR_STATE);
  }
  expect(hist).toHaveLength(MAX_HISTORY_STEPS);
});

test("atomic history commit, undo, and redo stay synchronized", () => {
  let state = createHistoryState(INITIAL_EDITOR_STATE);
  state = commitHistory(state, (p) => ({ ...p, rotateDeg: 90 }));
  state = commitHistory(state, (p) => ({ ...p, flipH: true }));
  expect(state.present.rotateDeg).toBe(90);
  expect(state.present.flipH).toBe(true);
  expect(state.past).toHaveLength(2);

  state = undoHistory(state);
  expect(state.present.rotateDeg).toBe(90);
  expect(state.present.flipH).toBe(false);
  expect(state.future).toHaveLength(1);

  state = redoHistory(state);
  expect(state.present.flipH).toBe(true);
  expect(state.future).toHaveLength(0);
});

test("mapDisplayRectToSourceCrop accurately inverts rotate and flip", () => {
  // Top-left quadrant (0..0.5, 0..0.5) on a 90° clockwise rotated image corresponds to
  // bottom-left quadrant (0..0.5, 0.5..1) of the unrotated original image.
  const crop90 = mapDisplayRectToSourceCrop(
    { x: 0, y: 0, width: 0.5, height: 0.5 },
    90,
    false,
    false,
    null,
  );
  expect(crop90.x).toBeCloseTo(0, 4);
  expect(crop90.y).toBeCloseTo(0.5, 4);
  expect(crop90.width).toBeCloseTo(0.5, 4);
  expect(crop90.height).toBeCloseTo(0.5, 4);

  // Horizontal flip maps left half (0..0.4) to right half (0.6..1.0)
  const cropFlip = mapDisplayRectToSourceCrop(
    { x: 0, y: 0, width: 0.4, height: 1 },
    0,
    true,
    false,
    null,
  );
  expect(cropFlip.x).toBeCloseTo(0.6, 4);
  expect(cropFlip.width).toBeCloseTo(0.4, 4);
});

test("smoothNormalizedPoints preserves endpoints and dampens jitter", () => {
  expect(smoothNormalizedPoints([])).toEqual([]);
  expect(smoothNormalizedPoints([{ x: 0.1, y: 0.2 }])).toEqual([{ x: 0.1, y: 0.2 }]);
  expect(
    smoothNormalizedPoints([
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.8 },
    ]),
  ).toEqual([
    { x: 0.1, y: 0.2 },
    { x: 0.9, y: 0.8 },
  ]);

  const jagged = [
    { x: 0.0, y: 0.5 },
    { x: 0.2, y: 0.6 },
    { x: 0.4, y: 0.4 },
    { x: 0.6, y: 0.6 },
    { x: 0.8, y: 0.4 },
    { x: 1.0, y: 0.5 },
  ];
  const smoothed = smoothNormalizedPoints(jagged);
  expect(smoothed[0]).toEqual({ x: 0.0, y: 0.5 });
  expect(smoothed[smoothed.length - 1]).toEqual({ x: 1.0, y: 0.5 });
  const maxDev = Math.max(...smoothed.map((p) => Math.abs(p.y - 0.5)));
  expect(maxDev).toBeLessThan(0.06);
});
