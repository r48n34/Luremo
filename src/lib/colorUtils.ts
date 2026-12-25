export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Hsl {
  h: number;
  s: number;
  l: number;
}

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export interface Cmyk {
  c: number;
  m: number;
  y: number;
  k: number;
}

export interface Oklab {
  L: number;
  a: number;
  b: number;
}

export interface Oklch {
  L: number;
  C: number;
  h: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(raw: string): Rgb | null {
  const s = raw.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return {
      r: parseInt(s[0] + s[0], 16),
      g: parseInt(s[1] + s[1], 16),
      b: parseInt(s[2] + s[2], 16),
    };
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) {
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16),
    };
  }
  return null;
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: (h / 6) * 360, s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(hn) * 255),
    b: Math.round(hue2rgb(hn - 1 / 3) * 255),
  };
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: s * 100, v: max * 100 };
}

export function rgbToCmyk({ r, g, b }: Rgb): Cmyk {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: ((1 - rn - k) / (1 - k)) * 100,
    m: ((1 - gn - k) / (1 - k)) * 100,
    y: ((1 - bn - k) / (1 - k)) * 100,
    k: k * 100,
  };
}

function srgbToLinear(c: number): number {
  const v = clamp(c / 255, 0, 1);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const c = clamp(v, 0, 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
}

export function rgbToOklab(rgb: Rgb): Oklab {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToRgb({ L, a, b }: Oklab): Rgb {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return {
    r: linearToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const { L, a, b } = rgbToOklab(rgb);
  const C = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h: C < 0.0001 ? 0 : h };
}

export function oklchToRgb({ L, C, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180;
  return oklabToRgb({ L, a: C * Math.cos(rad), b: C * Math.sin(rad) });
}

export function parseColor(input: string): Rgb | null {
  const raw = input.trim();
  if (!raw) return null;
  const hex = hexToRgb(raw);
  if (hex) return hex;

  const rgbMatch = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return {
      r: clamp(Math.round(Number(rgbMatch[1])), 0, 255),
      g: clamp(Math.round(Number(rgbMatch[2])), 0, 255),
      b: clamp(Math.round(Number(rgbMatch[3])), 0, 255),
    };
  }

  const hslMatch = raw.match(/^hsla?\(\s*(-?[\d.]+)(?:deg)?[,\s]+([\d.]+)%?[,\s]+([\d.]+)%?/i);
  if (hslMatch) {
    return hslToRgb({
      h: Number(hslMatch[1]),
      s: Number(hslMatch[2]),
      l: Number(hslMatch[3]),
    });
  }

  const oklchMatch = raw.match(/^oklch\(\s*([\d.]+)(%)?[,\s]+([\d.]+)[,\s]+(-?[\d.]+)/i);
  if (oklchMatch) {
    const L = oklchMatch[2] ? Number(oklchMatch[1]) / 100 : Number(oklchMatch[1]);
    return oklchToRgb({ L: clamp(L, 0, 1), C: Number(oklchMatch[3]), h: Number(oklchMatch[4]) });
  }
  return null;
}

export function relativeLuminance(rgb: Rgb): number {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fg: Rgb, bg: Rgb): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface WcagResult {
  ratio: number;
  aaNormal: boolean;
  aaaNormal: boolean;
  aaLarge: boolean;
  aaaLarge: boolean;
  aaUi: boolean;
}

export function evaluateWcag(fg: Rgb, bg: Rgb): WcagResult {
  const ratio = contrastRatio(fg, bg);
  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaaNormal: ratio >= 7.0,
    aaLarge: ratio >= 3.0,
    aaaLarge: ratio >= 4.5,
    aaUi: ratio >= 3.0,
  };
}

export function suggestAccessibleColor(fg: Rgb, bg: Rgb, targetRatio = 4.5): Rgb {
  if (contrastRatio(fg, bg) >= targetRatio) return fg;
  const base = rgbToOklch(fg);
  const bgLum = relativeLuminance(bg);
  const goDarker = bgLum > 0.35;

  let lo = goDarker ? 0 : base.L;
  let hi = goDarker ? base.L : 1;
  let best = goDarker ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };

  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = oklchToRgb({ L: mid, C: base.C * (1 - Math.abs(mid - base.L) * 0.35), h: base.h });
    const r = contrastRatio(candidate, bg);
    if (r >= targetRatio) {
      best = candidate;
      if (goDarker) lo = mid;
      else hi = mid;
    } else {
      if (goDarker) hi = mid;
      else lo = mid;
    }
  }
  if (contrastRatio(best, bg) >= targetRatio) return best;
  // Fall back to opposite direction if needed
  const altDarker = !goDarker;
  lo = altDarker ? 0 : base.L;
  hi = altDarker ? base.L : 1;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = oklchToRgb({ L: mid, C: base.C * 0.8, h: base.h });
    if (contrastRatio(candidate, bg) >= targetRatio) {
      best = candidate;
      if (altDarker) lo = mid;
      else hi = mid;
    } else {
      if (altDarker) hi = mid;
      else lo = mid;
    }
  }
  return best;
}

export interface ShadeStop {
  step: number;
  hex: string;
  rgb: Rgb;
}

const SHADE_STEPS: { step: number; L: number; cMul: number }[] = [
  { step: 50, L: 0.97, cMul: 0.14 },
  { step: 100, L: 0.93, cMul: 0.28 },
  { step: 200, L: 0.86, cMul: 0.5 },
  { step: 300, L: 0.77, cMul: 0.74 },
  { step: 400, L: 0.66, cMul: 0.92 },
  { step: 500, L: 0.56, cMul: 1.0 },
  { step: 600, L: 0.47, cMul: 0.95 },
  { step: 700, L: 0.39, cMul: 0.82 },
  { step: 800, L: 0.31, cMul: 0.66 },
  { step: 900, L: 0.24, cMul: 0.5 },
  { step: 950, L: 0.16, cMul: 0.36 },
];

export function generateShadeScale(rgb: Rgb): ShadeStop[] {
  const base = rgbToOklch(rgb);
  return SHADE_STEPS.map(({ step, L, cMul }) => {
    const out = oklchToRgb({ L, C: base.C * cMul, h: base.h });
    return { step, hex: rgbToHex(out), rgb: out };
  });
}

export function formatScaleAsCss(stops: ShadeStop[], name = "brand"): string {
  return `:root {\n${stops.map((s) => `  --${name}-${s.step}: ${s.hex};`).join("\n")}\n}`;
}

export function formatScaleAsTailwind(stops: ShadeStop[], name = "brand"): string {
  return `@theme {\n${stops.map((s) => `  --color-${name}-${s.step}: ${s.hex};`).join("\n")}\n}`;
}

export function formatScaleAsJson(stops: ShadeStop[]): string {
  const obj: Record<string, string> = {};
  for (const s of stops) obj[String(s.step)] = s.hex;
  return JSON.stringify(obj, null, 2);
}

export function generateHarmonies(rgb: Rgb): { label: string; hexes: string[] }[] {
  const base = rgbToOklch(rgb);
  const shift = (deg: number) => rgbToHex(oklchToRgb({ ...base, h: (base.h + deg + 360) % 360 }));
  return [
    { label: "Complementary", hexes: [rgbToHex(rgb), shift(180)] },
    { label: "Analogous", hexes: [shift(-30), rgbToHex(rgb), shift(30)] },
    { label: "Triadic", hexes: [rgbToHex(rgb), shift(120), shift(240)] },
    { label: "Split Complementary", hexes: [rgbToHex(rgb), shift(150), shift(210)] },
  ];
}

const TAILWIND_PALETTE: Record<string, string[]> = {
  slate: ["#f8fafc", "#f1f5f9", "#e2e8f0", "#cbd5e1", "#94a3b8", "#64748b", "#475569", "#334155", "#1e293b", "#0f172a", "#020617"],
  gray: ["#f9fafb", "#f3f4f6", "#e5e7eb", "#d1d5db", "#9ca3af", "#6b7280", "#4b5563", "#374151", "#1f2937", "#111827", "#030712"],
  zinc: ["#fafafa", "#f4f4f5", "#e4e4e7", "#d4d4d8", "#a1a1aa", "#71717a", "#52525b", "#3f3f46", "#27272a", "#18181b", "#09090b"],
  neutral: ["#fafafa", "#f5f5f5", "#e5e5e5", "#d4d4d4", "#a3a3a3", "#737373", "#525252", "#404040", "#262626", "#171717", "#0a0a0a"],
  stone: ["#fafaf9", "#f5f5f4", "#e7e5e4", "#d6d3d1", "#a8a29e", "#78716c", "#57534e", "#44403c", "#292524", "#1c1917", "#0c0a09"],
  red: ["#fef2f2", "#fee2e2", "#fecaca", "#fca5a5", "#f87171", "#ef4444", "#dc2626", "#b91c1c", "#991b1b", "#7f1d1d", "#450a0a"],
  orange: ["#fff7ed", "#ffedd5", "#fed7aa", "#fdba74", "#fb923c", "#f97316", "#ea580c", "#c2410c", "#9a3412", "#7c2d12", "#431407"],
  amber: ["#fffbeb", "#fef3c7", "#fde68a", "#fcd34d", "#fbbf24", "#f59e0b", "#d97706", "#b45309", "#92400e", "#78350f", "#451a03"],
  yellow: ["#fefce8", "#fef9c3", "#fef08a", "#fde047", "#facc15", "#eab308", "#ca8a04", "#a16207", "#854d0e", "#713f12", "#422006"],
  lime: ["#f7fee7", "#ecfccb", "#d9f99d", "#bef264", "#a3e635", "#84cc16", "#65a30d", "#4d7c0f", "#3f6212", "#365314", "#1a2e05"],
  green: ["#f0fdf4", "#dcfce7", "#bbf7d0", "#86efac", "#4ade80", "#22c55e", "#16a34a", "#15803d", "#166534", "#14532d", "#052e16"],
  emerald: ["#ecfdf5", "#d1fae5", "#a7f3d0", "#6ee7b7", "#34d399", "#10b981", "#059669", "#047857", "#065f46", "#064e3b", "#022c22"],
  teal: ["#f0fdfa", "#ccfbf1", "#99f6e4", "#5eead4", "#2dd4bf", "#14b8a6", "#0d9488", "#0f766e", "#115e59", "#134e4a", "#042f2e"],
  cyan: ["#ecfeff", "#cffafe", "#a5f3fc", "#67e8f9", "#22d3ee", "#06b6d4", "#0891b2", "#0e7490", "#155e75", "#164e63", "#083344"],
  sky: ["#f0f9ff", "#e0f2fe", "#bae6fd", "#7dd3fc", "#38bdf8", "#0ea5e9", "#0284c7", "#0369a1", "#075985", "#0c4a6e", "#082f49"],
  blue: ["#eff6ff", "#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8", "#1e40af", "#1e3a8a", "#172554"],
  indigo: ["#eef2ff", "#e0e7ff", "#c7d2fe", "#a5b4fc", "#818cf8", "#6366f1", "#4f46e5", "#4338ca", "#3730a3", "#312e81", "#1e1b4b"],
  violet: ["#f5f3ff", "#ede9fe", "#ddd6fe", "#c4b5fd", "#a78bfa", "#8b5cf6", "#7c3aed", "#6d28d9", "#5b21b6", "#4c1d95", "#2e1065"],
  purple: ["#faf5ff", "#f3e8ff", "#e9d5ff", "#d8b4fe", "#c084fc", "#a855f7", "#9333ea", "#7e22ce", "#6b21a8", "#581c87", "#3b0764"],
  fuchsia: ["#fdf4ff", "#fae8ff", "#f5d0fe", "#f0abfc", "#e879f9", "#d946ef", "#c026d3", "#a21caf", "#86198f", "#701a75", "#4a044e"],
  pink: ["#fdf2f8", "#fce7f3", "#fbcfe8", "#f9a8d4", "#f472b6", "#ec4899", "#db2777", "#be185d", "#9d174d", "#831843", "#500724"],
  rose: ["#fff1f2", "#ffe4e6", "#fecdd3", "#fda4af", "#fb7185", "#f43f5e", "#e11d48", "#be123c", "#9f1239", "#881337", "#4c0519"],
};

const TW_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

export interface TailwindMatch {
  name: string;
  hex: string;
  distance: number;
}

export function findNearestTailwind(rgb: Rgb): TailwindMatch {
  const target = rgbToOklab(rgb);
  let best: TailwindMatch = { name: "slate-500", hex: "#64748b", distance: Infinity };
  for (const [family, hexes] of Object.entries(TAILWIND_PALETTE)) {
    for (let i = 0; i < hexes.length; i += 1) {
      const candidateRgb = hexToRgb(hexes[i]);
      if (!candidateRgb) continue;
      const lab = rgbToOklab(candidateRgb);
      const d = Math.hypot(lab.L - target.L, lab.a - target.a, lab.b - target.b);
      if (d < best.distance) {
        best = { name: `${family}-${TW_STEPS[i]}`, hex: hexes[i], distance: d };
      }
    }
  }
  return best;
}

export function formatColorStrings(rgb: Rgb) {
  const hsl = rgbToHsl(rgb);
  const oklch = rgbToOklch(rgb);
  const cmyk = rgbToCmyk(rgb);
  const tw = findNearestTailwind(rgb);
  return {
    hex: rgbToHex(rgb),
    rgb: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    hsl: `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s)}%, ${Math.round(hsl.l)}%)`,
    oklch: `oklch(${(oklch.L * 100).toFixed(1)}% ${oklch.C.toFixed(3)} ${Math.round(oklch.h)})`,
    cmyk: `cmyk(${Math.round(cmyk.c)}%, ${Math.round(cmyk.m)}%, ${Math.round(cmyk.y)}%, ${Math.round(cmyk.k)}%)`,
    tailwind: tw,
  };
}
