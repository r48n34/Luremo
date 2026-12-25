import type { EditorAdjustments, EditorCropRect, EditorFrameOptions, EditorRedaction } from "../types";

export type EditorTool =
  | "select"
  | "crop"
  | "pen"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "step"
  | "pixelate"
  | "blur"
  | "solid";

export type AspectPreset = "free" | "1:1" | "4:3" | "16:9" | "9:16" | "3:2";

export interface EditorAnnotation {
  id: string;
  kind: "pen" | "arrow" | "rect" | "ellipse" | "text" | "step";
  color: string;
  strokeWidth: number;
  points?: { x: number; y: number }[]; // normalized 0..1 relative to post-transform image
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  stepNumber?: number;
}

export interface EditorDocState {
  crop: EditorCropRect | null;
  rotateDeg: number; // 0 | 90 | 180 | 270
  flipH: boolean;
  flipV: boolean;
  adjustments: EditorAdjustments;
  redactions: EditorRedaction[];
  annotations: EditorAnnotation[];
  frame: EditorFrameOptions;
}

export const DEFAULT_ADJUSTMENTS: EditorAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  blur: 0,
  grayscale: false,
  sepia: false,
  invert: false,
};

export const DEFAULT_FRAME: EditorFrameOptions = {
  enabled: false,
  padding: 40,
  radius: 16,
  shadow: true,
  background: "#3b82f6",
  gradientEnd: "#8b5cf6",
};

export const INITIAL_EDITOR_STATE: EditorDocState = {
  crop: null,
  rotateDeg: 0,
  flipH: false,
  flipV: false,
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  redactions: [],
  annotations: [],
  frame: { ...DEFAULT_FRAME },
};

export const FRAME_PRESETS: readonly { label: string; bg: string; end: string }[] = [
  { label: "Ocean", bg: "#2563eb", end: "#7c3aed" },
  { label: "Sunset", bg: "#f97316", end: "#ec4899" },
  { label: "Forest", bg: "#059669", end: "#0d9488" },
  { label: "Slate", bg: "#334155", end: "#0f172a" },
  { label: "Cream", bg: "#fef3c7", end: "#fde68a" },
  { label: "Paper", bg: "#f8fafc", end: "#e2e8f0" },
];

export const MAX_HISTORY_STEPS = 40;

export function pushHistory(
  past: EditorDocState[],
  current: EditorDocState,
): EditorDocState[] {
  const next = [...past, current];
  return next.length > MAX_HISTORY_STEPS ? next.slice(next.length - MAX_HISTORY_STEPS) : next;
}

export interface EditorHistoryState {
  past: EditorDocState[];
  present: EditorDocState;
  future: EditorDocState[];
}

export function createHistoryState(initial: EditorDocState = INITIAL_EDITOR_STATE): EditorHistoryState {
  return { past: [], present: initial, future: [] };
}

export function commitHistory(
  state: EditorHistoryState,
  updater: (prev: EditorDocState) => EditorDocState,
): EditorHistoryState {
  const next = updater(state.present);
  return {
    past: pushHistory(state.past, state.present),
    present: next,
    future: [],
  };
}

export function undoHistory(state: EditorHistoryState): EditorHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistory(state: EditorHistoryState): EditorHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: pushHistory(state.past, state.present),
    present: next,
    future: rest,
  };
}

/**
 * Maps a normalized crop rectangle dragged in the displayed (rotated & flipped) canvas
 * back into normalized coordinates of the original unrotated source image crop.
 */
export function mapDisplayRectToSourceCrop(
  displayRect: EditorCropRect,
  rotateDeg: number,
  flipH: boolean,
  flipV: boolean,
  baseCrop: EditorCropRect | null,
): EditorCropRect {
  const mapPointToPreTransform = (px: number, py: number): { x: number; y: number } => {
    // Inverse of canvas order: rotate(rot) -> scale(flipH, flipV)
    // So inverse order is: undo flip -> undo rotate.
    let x = px;
    let y = py;
    if (flipH) x = 1 - x;
    if (flipV) y = 1 - y;
    const rot = ((rotateDeg % 360) + 360) % 360;
    if (rot === 90) {
      return { x: y, y: 1 - x };
    }
    if (rot === 180) {
      return { x: 1 - x, y: 1 - y };
    }
    if (rot === 270) {
      return { x: 1 - y, y: x };
    }
    return { x, y };
  };

  const p1 = mapPointToPreTransform(displayRect.x, displayRect.y);
  const p2 = mapPointToPreTransform(
    displayRect.x + displayRect.width,
    displayRect.y + displayRect.height,
  );
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxX = Math.max(p1.x, p2.x);
  const maxY = Math.max(p1.y, p2.y);

  const base = baseCrop ?? { x: 0, y: 0, width: 1, height: 1 };
  return clampCropRect({
    x: base.x + minX * base.width,
    y: base.y + minY * base.height,
    width: (maxX - minX) * base.width,
    height: (maxY - minY) * base.height,
  });
}

export function buildCssFilter(adj: EditorAdjustments): string {
  const parts: string[] = [];
  if (Math.abs(adj.brightness) > 0.5) {
    parts.push(`brightness(${Math.max(0.05, 1 + adj.brightness / 100).toFixed(3)})`);
  }
  if (Math.abs(adj.contrast) > 0.5) {
    parts.push(`contrast(${Math.max(0.05, 1 + adj.contrast / 100).toFixed(3)})`);
  }
  if (Math.abs(adj.saturation) > 0.5) {
    parts.push(`saturate(${Math.max(0, 1 + adj.saturation / 100).toFixed(3)})`);
  }
  if (adj.grayscale) parts.push("grayscale(1)");
  if (adj.sepia) parts.push("sepia(1)");
  if (adj.invert) parts.push("invert(1)");
  if (adj.blur > 0.1) parts.push(`blur(${adj.blur.toFixed(1)}px)`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

export function getAspectRatioValue(preset: AspectPreset): number | null {
  switch (preset) {
    case "1:1":
      return 1;
    case "4:3":
      return 4 / 3;
    case "16:9":
      return 16 / 9;
    case "9:16":
      return 9 / 16;
    case "3:2":
      return 3 / 2;
    default:
      return null;
  }
}

export function computeCenteredAspectCrop(
  imgWidth: number,
  imgHeight: number,
  aspect: number,
): EditorCropRect {
  if (imgWidth <= 0 || imgHeight <= 0 || aspect <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const imgAspect = imgWidth / imgHeight;
  if (imgAspect > aspect) {
    const w = aspect / imgAspect;
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
  const h = imgAspect / aspect;
  return { x: 0, y: (1 - h) / 2, width: 1, height: h };
}

export function clampCropRect(rect: EditorCropRect): EditorCropRect {
  const x = Math.min(0.98, Math.max(0, rect.x));
  const y = Math.min(0.98, Math.max(0, rect.y));
  const width = Math.min(1 - x, Math.max(0.02, rect.width));
  const height = Math.min(1 - y, Math.max(0.02, rect.height));
  return { x, y, width, height };
}

export function computePostTransformSize(
  srcW: number,
  srcH: number,
  crop: EditorCropRect | null,
  rotateDeg: number,
): { width: number; height: number } {
  const cw = crop ? Math.max(1, Math.round(srcW * crop.width)) : srcW;
  const ch = crop ? Math.max(1, Math.round(srcH * crop.height)) : srcH;
  const rot = ((rotateDeg % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? { width: ch, height: cw } : { width: cw, height: ch };
}

/**
 * Smooths raw pointer samples with two weighted moving-average passes while
 * preserving exact start and end coordinates.
 */
export function smoothNormalizedPoints(
  points: readonly { x: number; y: number }[],
): { x: number; y: number }[] {
  if (points.length <= 2) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }
  let cur = points.map((p) => ({ x: p.x, y: p.y }));
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Array<{ x: number; y: number }>(cur.length);
    next[0] = cur[0];
    next[cur.length - 1] = cur[cur.length - 1];
    for (let i = 1; i < cur.length - 1; i += 1) {
      next[i] = {
        x: 0.2 * cur[i - 1].x + 0.6 * cur[i].x + 0.2 * cur[i + 1].x,
        y: 0.2 * cur[i - 1].y + 0.6 * cur[i].y + 0.2 * cur[i + 1].y,
      };
    }
    cur = next;
  }
  return cur;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function shiftRgb(rgb: [number, number, number], delta: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v + delta)));
  return `rgb(${clamp(rgb[0])}, ${clamp(rgb[1])}, ${clamp(rgb[2])})`;
}

function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const rad = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function drawAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotations: readonly EditorAnnotation[],
) {
  const scale = Math.max(1, Math.min(width, height) / 600);
  for (const a of annotations) {
    ctx.save();
    ctx.strokeStyle = a.color;
    ctx.fillStyle = a.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const lw = Math.max(1.5, a.strokeWidth * scale);
    ctx.lineWidth = lw;

    if (a.kind === "pen" && a.points && a.points.length > 0) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.26)";
      ctx.shadowBlur = Math.max(3, 4.5 * scale);
      ctx.shadowOffsetY = 1.6 * scale;
      const smoothed = smoothNormalizedPoints(a.points);
      ctx.beginPath();
      if (smoothed.length === 1) {
        ctx.arc(smoothed[0].x * width, smoothed[0].y * height, lw * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (smoothed.length === 2) {
        ctx.moveTo(smoothed[0].x * width, smoothed[0].y * height);
        ctx.lineTo(smoothed[1].x * width, smoothed[1].y * height);
        ctx.stroke();
      } else {
        ctx.moveTo(smoothed[0].x * width, smoothed[0].y * height);
        for (let i = 1; i < smoothed.length - 1; i += 1) {
          const xc = ((smoothed[i].x + smoothed[i + 1].x) * 0.5) * width;
          const yc = ((smoothed[i].y + smoothed[i + 1].y) * 0.5) * height;
          ctx.quadraticCurveTo(smoothed[i].x * width, smoothed[i].y * height, xc, yc);
        }
        const last = smoothed[smoothed.length - 1];
        ctx.lineTo(last.x * width, last.y * height);
        ctx.stroke();
      }
    } else if (a.kind === "rect" && a.x !== undefined && a.y !== undefined) {
      const rawW = (a.width ?? 0) * width;
      const rawH = (a.height ?? 0) * height;
      const rx = rawW >= 0 ? a.x * width : a.x * width + rawW;
      const ry = rawH >= 0 ? a.y * height : a.y * height + rawH;
      const rw = Math.abs(rawW);
      const rh = Math.abs(rawH);
      const minSide = Math.min(rw, rh);
      const radius =
        minSide >= 8 * scale
          ? Math.min(Math.max(4 * scale, minSide * 0.14), 10 * scale, minSide * 0.45)
          : 0;
      ctx.shadowColor = "rgba(0, 0, 0, 0.26)";
      ctx.shadowBlur = Math.max(3, 5 * scale);
      ctx.shadowOffsetY = 1.8 * scale;
      traceRoundedRectPath(ctx, rx, ry, rw, rh, radius);
      ctx.stroke();
    } else if (a.kind === "ellipse" && a.x !== undefined && a.y !== undefined) {
      const rx = Math.abs((a.width ?? 0) * width) / 2;
      const ry = Math.abs((a.height ?? 0) * height) / 2;
      const cx = a.x * width + ((a.width ?? 0) * width) / 2;
      const cy = a.y * height + ((a.height ?? 0) * height) / 2;
      ctx.shadowColor = "rgba(0, 0, 0, 0.26)";
      ctx.shadowBlur = Math.max(3, 5 * scale);
      ctx.shadowOffsetY = 1.8 * scale;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (a.kind === "arrow" && a.x !== undefined && a.y !== undefined) {
      const x1 = a.x * width;
      const y1 = a.y * height;
      const x2 = (a.x + (a.width ?? 0)) * width;
      const y2 = (a.y + (a.height ?? 0)) * height;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
      ctx.shadowBlur = Math.max(3, 5 * scale);
      ctx.shadowOffsetY = 1.8 * scale;
      if (len < 4 * scale) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else {
        const ux = dx / len;
        const uy = dy / len;
        const px = -uy;
        const py = ux;
        const headLen = Math.min(len * 0.72, Math.max(14 * scale, lw * 3.8));
        const headHalfW = headLen * 0.44;
        const notchDist = headLen * 0.74;

        const shaftEndX = x2 - ux * (notchDist * 0.92);
        const shaftEndY = y2 - uy * (notchDist * 0.92);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(shaftEndX, shaftEndY);
        ctx.stroke();

        // Stealth-notched arrowhead
        const baseX = x2 - ux * headLen;
        const baseY = y2 - uy * headLen;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(baseX + px * headHalfW, baseY + py * headHalfW);
        ctx.lineTo(x2 - ux * notchDist, y2 - uy * notchDist);
        ctx.lineTo(baseX - px * headHalfW, baseY - py * headHalfW);
        ctx.closePath();
        ctx.fill();
      }
    } else if (a.kind === "step" && a.x !== undefined && a.y !== undefined) {
      const cx = a.x * width;
      const cy = a.y * height;
      const num = a.stepNumber ?? 1;
      const r = Math.max(12, 14 * scale);
      const extraHalfW = num >= 100 ? 7.5 * scale : num >= 10 ? 4.5 * scale : 0;
      const hx = r + extraHalfW;
      const hy = r;

      // Soft drop shadow + subtle sheen fill
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.32)";
      ctx.shadowBlur = Math.max(4, 6 * scale);
      ctx.shadowOffsetY = 2.2 * scale;
      const parsed = parseHexRgb(a.color);
      if (parsed) {
        const grad = ctx.createLinearGradient(cx, cy - hy, cx, cy + hy);
        grad.addColorStop(0, shiftRgb(parsed, 18));
        grad.addColorStop(1, shiftRgb(parsed, -14));
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = a.color;
      }
      traceRoundedRectPath(ctx, cx - hx, cy - hy, hx * 2, hy * 2, r);
      ctx.fill();
      ctx.restore();

      // Subtle outer dark contrast ring so white border pops on white backgrounds
      ctx.lineWidth = Math.max(2.5, 3.2 * scale);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.2)";
      traceRoundedRectPath(ctx, cx - hx, cy - hy, hx * 2, hy * 2, r);
      ctx.stroke();

      // Crisp white outer ring
      ctx.lineWidth = Math.max(1.5, 2 * scale);
      ctx.strokeStyle = "#ffffff";
      traceRoundedRectPath(ctx, cx - hx, cy - hy, hx * 2, hy * 2, r);
      ctx.stroke();

      const lum = parsed ? parsed[0] * 299 + parsed[1] * 587 + parsed[2] * 114 : 0;
      ctx.fillStyle = lum > 155_000 ? "#141418" : "#ffffff";
      ctx.font = `700 ${Math.round(r * 1.15)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(num), cx, cy + 0.5);
    } else if (a.kind === "text" && a.x !== undefined && a.y !== undefined && a.text) {
      const fontSize = Math.max(14, a.strokeWidth * 6.5 * scale);
      ctx.font = `600 ${Math.round(fontSize)}px system-ui, -apple-system, sans-serif`;
      ctx.textBaseline = "top";
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 4;
      ctx.fillText(a.text, a.x * width, a.y * height);
    }
    ctx.restore();
  }
}
