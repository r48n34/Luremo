//! Pure-Rust anti-aliased SDF vector renderer and curve auto-smoothing
//! for the native screenshot capture-region overlay (32-bit BGRA DIB surfaces).

#[derive(Clone, Copy, Debug)]
pub struct ShadowStyle {
    pub dx: f32,
    pub dy: f32,
    pub blur: f32,
    pub alpha: f32,
}

impl ShadowStyle {
    pub const NONE: Self = Self {
        dx: 0.0,
        dy: 0.0,
        blur: 0.0,
        alpha: 0.0,
    };

    pub fn stroke(scale: f32) -> Self {
        Self {
            dx: 0.0,
            dy: 1.5 * scale,
            blur: 3.5 * scale,
            alpha: 0.24,
        }
    }

    pub fn badge(scale: f32) -> Self {
        Self {
            dx: 0.0,
            dy: 2.2 * scale,
            blur: 5.5 * scale,
            alpha: 0.32,
        }
    }

    pub fn handle(scale: f32) -> Self {
        Self {
            dx: 0.0,
            dy: 1.4 * scale,
            blur: 3.5 * scale,
            alpha: 0.32,
        }
    }

    pub fn card(scale: f32) -> Self {
        Self {
            dx: 0.0,
            dy: 4.0 * scale,
            blur: 10.0 * scale,
            alpha: 0.34,
        }
    }

    pub fn pill(scale: f32) -> Self {
        Self {
            dx: 0.0,
            dy: 2.0 * scale,
            blur: 5.0 * scale,
            alpha: 0.28,
        }
    }
}

pub struct BgraSurface<'a> {
    pub buf: &'a mut [u8],
    pub width: usize,
    pub height: usize,
}

impl<'a> BgraSurface<'a> {
    pub fn new(buf: &'a mut [u8], width: usize, height: usize) -> Self {
        Self { buf, width, height }
    }

    #[inline]
    fn valid(&self) -> bool {
        self.width > 0
            && self.height > 0
            && self.buf.len() >= self.width.saturating_mul(self.height).saturating_mul(4)
    }

    #[inline]
    fn clamp_bbox(
        &self,
        min_x: f32,
        min_y: f32,
        max_x: f32,
        max_y: f32,
    ) -> Option<(usize, usize, usize, usize)> {
        if !self.valid() {
            return None;
        }
        let x0 = (min_x.floor() as i32).clamp(0, self.width as i32) as usize;
        let y0 = (min_y.floor() as i32).clamp(0, self.height as i32) as usize;
        let x1 = (max_x.ceil() as i32).clamp(0, self.width as i32) as usize;
        let y1 = (max_y.ceil() as i32).clamp(0, self.height as i32) as usize;
        if x0 < x1 && y0 < y1 {
            Some((x0, y0, x1, y1))
        } else {
            None
        }
    }
}

#[inline]
fn blend_pixel_over(buf: &mut [u8], idx: usize, r: u8, g: u8, b: u8, alpha: f32) {
    if alpha <= 0.002 {
        return;
    }
    let a = alpha.min(1.0);
    if a >= 0.998 {
        buf[idx] = b;
        buf[idx + 1] = g;
        buf[idx + 2] = r;
        buf[idx + 3] = 255;
        return;
    }
    let inv = 1.0 - a;
    buf[idx] = (buf[idx] as f32 * inv + b as f32 * a + 0.5) as u8;
    buf[idx + 1] = (buf[idx + 1] as f32 * inv + g as f32 * a + 0.5) as u8;
    buf[idx + 2] = (buf[idx + 2] as f32 * inv + r as f32 * a + 0.5) as u8;
    buf[idx + 3] = 255;
}

/// Multiply-aware translucent blend for highlighter strokes: keeps dark text sharp
/// on bright pages while still rendering a clear translucent glow on dark themes.
#[inline]
fn blend_pixel_highlighter(buf: &mut [u8], idx: usize, r: u8, g: u8, b: u8, alpha: f32) {
    if alpha <= 0.002 {
        return;
    }
    let a = alpha.min(1.0);
    let sb = buf[idx] as f32;
    let sg = buf[idx + 1] as f32;
    let sr = buf[idx + 2] as f32;
    let fr = r as f32;
    let fg = g as f32;
    let fb = b as f32;

    let tb = 0.68 * (sb * fb / 255.0) + 0.32 * fb;
    let tg = 0.68 * (sg * fg / 255.0) + 0.32 * fg;
    let tr = 0.68 * (sr * fr / 255.0) + 0.32 * fr;

    let inv = 1.0 - a;
    buf[idx] = (sb * inv + tb * a + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 1] = (sg * inv + tg * a + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 2] = (sr * inv + tr * a + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 3] = 255;
}

#[inline]
fn shadow_falloff(dist: f32, blur: f32) -> f32 {
    if blur <= 0.01 {
        return (0.5 - dist).clamp(0.0, 1.0);
    }
    let t = ((blur - dist) / (blur * 1.25)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn aa_coverage(sdf: f32) -> f32 {
    (0.5 - sdf).clamp(0.0, 1.0)
}

#[inline]
fn sdf_rounded_rect(px: f32, py: f32, cx: f32, cy: f32, hx: f32, hy: f32, radius: f32) -> f32 {
    let r = radius.min(hx).min(hy).max(0.0);
    let qx = (px - cx).abs() - (hx - r);
    let qy = (py - cy).abs() - (hy - r);
    qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r
}

#[inline]
fn sdf_ellipse(px: f32, py: f32, cx: f32, cy: f32, rx: f32, ry: f32) -> f32 {
    let dx = px - cx;
    let dy = py - cy;
    let nx = dx / rx;
    let ny = dy / ry;
    let k0 = nx.hypot(ny);
    if k0 < 1e-6 {
        return -rx.min(ry);
    }
    let k1 = (dx / (rx * rx)).hypot(dy / (ry * ry));
    k0 * (k0 - 1.0) / k1
}

#[inline]
fn dist_point_to_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let abx = bx - ax;
    let aby = by - ay;
    let len_sq = abx * abx + aby * aby;
    if len_sq < 1e-6 {
        return (px - ax).hypot(py - ay);
    }
    let t = (((px - ax) * abx + (py - ay) * aby) / len_sq).clamp(0.0, 1.0);
    (px - (ax + abx * t)).hypot(py - (ay + aby * t))
}

#[inline]
fn sdf_triangle(px: f32, py: f32, p0: (f32, f32), p1: (f32, f32), p2: (f32, f32)) -> f32 {
    let e0 = (p1.0 - p0.0, p1.1 - p0.1);
    let e1 = (p2.0 - p1.0, p2.1 - p1.1);
    let e2 = (p0.0 - p2.0, p0.1 - p2.1);

    let v0 = (px - p0.0, py - p0.1);
    let v1 = (px - p1.0, py - p1.1);
    let v2 = (px - p2.0, py - p2.1);

    let d0 = dist_point_to_segment(px, py, p0.0, p0.1, p1.0, p1.1);
    let d1 = dist_point_to_segment(px, py, p1.0, p1.1, p2.0, p2.1);
    let d2 = dist_point_to_segment(px, py, p2.0, p2.1, p0.0, p0.1);
    let dist = d0.min(d1).min(d2);

    let c0 = e0.0 * v0.1 - e0.1 * v0.0;
    let c1 = e1.0 * v1.1 - e1.1 * v1.0;
    let c2 = e2.0 * v2.1 - e2.1 * v2.0;
    let inside = (c0 >= 0.0 && c1 >= 0.0 && c2 >= 0.0) || (c0 <= 0.0 && c1 <= 0.0 && c2 <= 0.0);
    if inside {
        -dist
    } else {
        dist
    }
}

/// Auto-smooths a freehand mouse polyline by removing micro-jitter with a light
/// weighted moving average followed by Chaikin corner-cutting subdivision.
/// Open polylines preserve their exact start and end coordinates.
pub fn smooth_polyline(points: &[(i32, i32)], closed: bool) -> Vec<(f32, f32)> {
    let n = points.len();
    if n == 0 {
        return Vec::new();
    }
    if n <= 2 {
        return points.iter().map(|&(x, y)| (x as f32, y as f32)).collect();
    }

    // 1. Two light Laplacian smoothing passes (0.20 / 0.60 / 0.20) to tame cursor jitter.
    let mut cur: Vec<(f32, f32)> = points.iter().map(|&(x, y)| (x as f32, y as f32)).collect();
    let mut next = Vec::with_capacity(cur.len());
    for _ in 0..2 {
        next.clear();
        let len = cur.len();
        for i in 0..len {
            if !closed && (i == 0 || i + 1 == len) {
                next.push(cur[i]);
            } else {
                let prev = cur[(i + len - 1) % len];
                let curr = cur[i];
                let succ = cur[(i + 1) % len];
                next.push((
                    0.20 * prev.0 + 0.60 * curr.0 + 0.20 * succ.0,
                    0.20 * prev.1 + 0.60 * curr.1 + 0.20 * succ.1,
                ));
            }
        }
        std::mem::swap(&mut cur, &mut next);
    }

    // 2. Two Chaikin corner-cutting passes for C1-smooth organic curves.
    for _ in 0..2 {
        let len = cur.len();
        if !(3..=2048).contains(&len) {
            break;
        }
        next.clear();
        next.reserve(len * 2);
        if closed {
            for i in 0..len {
                let a = cur[i];
                let b = cur[(i + 1) % len];
                next.push((0.75 * a.0 + 0.25 * b.0, 0.75 * a.1 + 0.25 * b.1));
                next.push((0.25 * a.0 + 0.75 * b.0, 0.25 * a.1 + 0.75 * b.1));
            }
        } else {
            next.push(cur[0]);
            for i in 0..(len - 1) {
                let a = cur[i];
                let b = cur[i + 1];
                next.push((0.75 * a.0 + 0.25 * b.0, 0.75 * a.1 + 0.25 * b.1));
                next.push((0.25 * a.0 + 0.75 * b.0, 0.25 * a.1 + 0.75 * b.1));
            }
            next.push(cur[len - 1]);
        }
        std::mem::swap(&mut cur, &mut next);
    }

    // 3. Compact redundant sub-pixel micro-segments while preserving anchors.
    let mut out = Vec::with_capacity(cur.len());
    out.push(cur[0]);
    for &pt in &cur[1..cur.len() - 1] {
        let last = *out.last().unwrap();
        let dx = pt.0 - last.0;
        let dy = pt.1 - last.1;
        if dx * dx + dy * dy >= 0.64 {
            out.push(pt);
        }
    }
    let tail = *cur.last().unwrap();
    if closed || out.last().copied() != Some(tail) {
        out.push(tail);
    }
    out
}

/// Snaps `(x1, y1)` relative to `(x0, y0)` to the nearest 15-degree increment when Shift is held.
pub fn snap_angle_15(x0: i32, y0: i32, x1: i32, y1: i32) -> (i32, i32) {
    let dx = (x1 - x0) as f64;
    let dy = (y1 - y0) as f64;
    let len = dx.hypot(dy);
    if len < 1.0 {
        return (x1, y1);
    }
    let step = std::f64::consts::PI / 12.0; // 15 deg
    let snapped = (dy.atan2(dx) / step).round() * step;
    (
        x0 + (len * snapped.cos()).round() as i32,
        y0 + (len * snapped.sin()).round() as i32,
    )
}

/// Constrains `(x1, y1)` relative to `(x0, y0)` to a perfect square when Shift is held.
pub fn constrain_square(x0: i32, y0: i32, x1: i32, y1: i32) -> (i32, i32) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let side = dx.abs().max(dy.abs());
    let sx = if dx < 0 { -1 } else { 1 };
    let sy = if dy < 0 { -1 } else { 1 };
    (x0 + sx * side, y0 + sy * side)
}

/// Computes a proportional modern corner radius for rectangle outlines.
pub fn rect_outline_radius(w: f32, h: f32, scale: f32) -> f32 {
    let min_side = w.min(h);
    if min_side < 8.0 * scale {
        return 0.0;
    }
    (min_side * 0.14)
        .clamp(4.0 * scale, 10.0 * scale)
        .min(min_side * 0.45)
}

/// Computes a subtle modern corner radius for redaction masks (Solid / Pixelate).
pub fn mask_corner_radius(w: f32, h: f32, scale: f32) -> f32 {
    let min_side = w.min(h);
    if min_side < 10.0 * scale {
        return 0.0;
    }
    (min_side * 0.10)
        .clamp(2.0 * scale, 5.0 * scale)
        .min(min_side * 0.45)
}

/// Draws a single anti-aliased round-cap capsule segment with optional soft drop shadow.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_capsule(
    surf: &mut BgraSurface<'_>,
    ax: f32,
    ay: f32,
    bx: f32,
    by: f32,
    radius: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
) {
    let r = radius.max(0.5);
    let sh_pad = if shadow.alpha > 0.002 {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = r + 2.0 + sh_pad;
    let Some((x0, y0, x1, y1)) = surf.clamp_bbox(
        ax.min(bx) - pad,
        ay.min(by) - pad,
        ax.max(bx) + pad,
        ay.max(by) + pad,
    ) else {
        return;
    };
    let stride = surf.width * 4;
    let has_shadow = shadow.alpha > 0.002;
    for y in y0..y1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        for x in x0..x1 {
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            if has_shadow {
                let sd = dist_point_to_segment(px - shadow.dx, py - shadow.dy, ax, ay, bx, by) - r;
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha * alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let d = dist_point_to_segment(px, py, ax, ay, bx, by) - r;
            let ca = aa_coverage(d) * alpha;
            if ca > 0.002 {
                blend_pixel_over(surf.buf, idx, color.0, color.1, color.2, ca);
            }
        }
    }
}

/// Draws a unified anti-aliased smoothed polyline (Pen or Highlighter) using per-segment
/// tight-bbox scatter into a local coverage buffer for O(segments) speed and zero seam artifacts.
pub fn draw_aa_polyline(
    surf: &mut BgraSurface<'_>,
    points: &[(f32, f32)],
    radius: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
    highlighter: bool,
) {
    if points.is_empty() || !surf.valid() {
        return;
    }
    let r = radius.max(0.5);
    let has_shadow = !highlighter && shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = r + 2.0 + sh_pad;

    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for &(px, py) in points {
        min_x = min_x.min(px);
        min_y = min_y.min(py);
        max_x = max_x.max(px);
        max_y = max_y.max(py);
    }
    let Some((bx0, by0, bx1, by1)) =
        surf.clamp_bbox(min_x - pad, min_y - pad, max_x + pad, max_y + pad)
    else {
        return;
    };

    let bw = bx1 - bx0;
    let bh = by1 - by0;
    let mut stroke_cov = vec![0u8; bw * bh];
    let mut shadow_cov = if has_shadow {
        vec![0u8; bw * bh]
    } else {
        Vec::new()
    };

    let seg_count = if points.len() == 1 {
        1
    } else {
        points.len() - 1
    };
    for s in 0..seg_count {
        let (ax, ay) = points[s];
        let (bx, by) = if points.len() == 1 {
            points[0]
        } else {
            points[s + 1]
        };

        // Stroke tight bbox
        let sx0 =
            ((ax.min(bx) - r - 1.5).floor() as isize).clamp(bx0 as isize, bx1 as isize) as usize;
        let sy0 =
            ((ay.min(by) - r - 1.5).floor() as isize).clamp(by0 as isize, by1 as isize) as usize;
        let sx1 =
            ((ax.max(bx) + r + 1.5).ceil() as isize).clamp(bx0 as isize, bx1 as isize) as usize;
        let sy1 =
            ((ay.max(by) + r + 1.5).ceil() as isize).clamp(by0 as isize, by1 as isize) as usize;

        for y in sy0..sy1 {
            let py = y as f32 + 0.5;
            let row = (y - by0) * bw;
            for x in sx0..sx1 {
                let px = x as f32 + 0.5;
                let d = dist_point_to_segment(px, py, ax, ay, bx, by) - r;
                let c = (aa_coverage(d) * 255.0 + 0.5) as u8;
                let idx = row + (x - bx0);
                if c > stroke_cov[idx] {
                    stroke_cov[idx] = c;
                }
            }
        }

        // Shadow tight bbox
        if has_shadow {
            let sp = r + shadow.blur + 1.5;
            let shx0 = (((ax + shadow.dx).min(bx + shadow.dx) - sp).floor() as isize)
                .clamp(bx0 as isize, bx1 as isize) as usize;
            let shy0 = (((ay + shadow.dy).min(by + shadow.dy) - sp).floor() as isize)
                .clamp(by0 as isize, by1 as isize) as usize;
            let shx1 = (((ax + shadow.dx).max(bx + shadow.dx) + sp).ceil() as isize)
                .clamp(bx0 as isize, bx1 as isize) as usize;
            let shy1 = (((ay + shadow.dy).max(by + shadow.dy) + sp).ceil() as isize)
                .clamp(by0 as isize, by1 as isize) as usize;

            for y in shy0..shy1 {
                let py = y as f32 + 0.5 - shadow.dy;
                let row = (y - by0) * bw;
                for x in shx0..shx1 {
                    let px = x as f32 + 0.5 - shadow.dx;
                    let d = dist_point_to_segment(px, py, ax, ay, bx, by) - r;
                    let c = (shadow_falloff(d, shadow.blur) * 255.0 + 0.5) as u8;
                    let idx = row + (x - bx0);
                    if c > shadow_cov[idx] {
                        shadow_cov[idx] = c;
                    }
                }
            }
        }
    }

    let stride = surf.width * 4;
    for ly in 0..bh {
        let dst_row = (by0 + ly) * stride + bx0 * 4;
        let cov_row = ly * bw;
        for lx in 0..bw {
            let cidx = cov_row + lx;
            let pidx = dst_row + lx * 4;
            if has_shadow {
                let sc = shadow_cov[cidx];
                if sc > 0 {
                    let sa = (sc as f32 / 255.0) * shadow.alpha * alpha;
                    blend_pixel_over(surf.buf, pidx, 0, 0, 0, sa);
                }
            }
            let fc = stroke_cov[cidx];
            if fc > 0 {
                let fa = (fc as f32 / 255.0) * alpha;
                if highlighter {
                    blend_pixel_highlighter(surf.buf, pidx, color.0, color.1, color.2, fa);
                } else {
                    blend_pixel_over(surf.buf, pidx, color.0, color.1, color.2, fa);
                }
            }
        }
    }
}

/// Draws a sleek anti-aliased arrow with a stealth-notched chevron arrowhead
/// and unified soft drop shadow.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_arrow(
    surf: &mut BgraSurface<'_>,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    width: f32,
    scale: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len = dx.hypot(dy);
    let r = (width * 0.5).max(0.75);
    if len < 4.0 * scale {
        draw_aa_capsule(surf, x0, y0, x1, y1, r, color, alpha, shadow);
        return;
    }

    let ux = dx / len;
    let uy = dy / len;
    let px_n = -uy;
    let py_n = ux;

    let head_len = (width * 3.8).max(14.0 * scale).min(len * 0.72);
    let head_half_w = head_len * 0.44;
    let notch_dist = head_len * 0.74;

    let tip = (x1, y1);
    let base_x = x1 - ux * head_len;
    let base_y = y1 - uy * head_len;
    let left_wing = (base_x + px_n * head_half_w, base_y + py_n * head_half_w);
    let right_wing = (base_x - px_n * head_half_w, base_y - py_n * head_half_w);
    let notch = (x1 - ux * notch_dist, y1 - uy * notch_dist);
    let shaft_end = (x1 - ux * (notch_dist * 0.92), y1 - uy * (notch_dist * 0.92));

    let has_shadow = shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = r.max(head_half_w) + 4.0 + sh_pad;
    let min_x = x0.min(x1).min(left_wing.0).min(right_wing.0) - pad;
    let min_y = y0.min(y1).min(left_wing.1).min(right_wing.1) - pad;
    let max_x = x0.max(x1).max(left_wing.0).max(right_wing.0) + pad;
    let max_y = y0.max(y1).max(left_wing.1).max(right_wing.1) + pad;

    let Some((bx0, by0, bx1, by1)) = surf.clamp_bbox(min_x, min_y, max_x, max_y) else {
        return;
    };

    let arrow_sdf = |qx: f32, qy: f32| -> f32 {
        let d_shaft = dist_point_to_segment(qx, qy, x0, y0, shaft_end.0, shaft_end.1) - r;
        let d_t1 = sdf_triangle(qx, qy, tip, left_wing, notch);
        let d_t2 = sdf_triangle(qx, qy, tip, notch, right_wing);
        d_shaft.min(d_t1).min(d_t2)
    };

    let stride = surf.width * 4;
    for y in by0..by1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        for x in bx0..bx1 {
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            if has_shadow {
                let sd = arrow_sdf(px - shadow.dx, py - shadow.dy);
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha * alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let d = arrow_sdf(px, py);
            let ca = aa_coverage(d) * alpha;
            if ca > 0.002 {
                blend_pixel_over(surf.buf, idx, color.0, color.1, color.2, ca);
            }
        }
    }
}

/// Draws an anti-aliased rounded rectangle outline with optional soft drop shadow.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_rounded_rect_stroke(
    surf: &mut BgraSurface<'_>,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    radius: f32,
    stroke_w: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
) {
    let w = right - left;
    let h = bottom - top;
    if w <= 0.5 || h <= 0.5 {
        return;
    }
    let cx = (left + right) * 0.5;
    let cy = (top + bottom) * 0.5;
    let hx = w * 0.5;
    let hy = h * 0.5;
    let hw = (stroke_w * 0.5).max(0.5);

    let has_shadow = shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = hw + 2.0 + sh_pad;
    let Some((bx0, by0, bx1, by1)) =
        surf.clamp_bbox(left - pad, top - pad, right + pad, bottom + pad)
    else {
        return;
    };

    // Fast skip for the completely empty interior of large boxes.
    let inner_pad = hw + 2.0 + sh_pad + radius;
    let skip_x0 = ((left + inner_pad).ceil() as usize).clamp(bx0, bx1);
    let skip_x1 = ((right - inner_pad).floor() as usize).clamp(bx0, bx1);
    let skip_y0 = ((top + inner_pad).ceil() as usize).clamp(by0, by1);
    let skip_y1 = ((bottom - inner_pad).floor() as usize).clamp(by0, by1);
    let can_skip = skip_x0 < skip_x1 && skip_y0 < skip_y1;

    let stride = surf.width * 4;
    for y in by0..by1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        let in_skip_y = can_skip && y >= skip_y0 && y < skip_y1;
        let mut x = bx0;
        while x < bx1 {
            if in_skip_y && x == skip_x0 {
                x = skip_x1;
                if x >= bx1 {
                    break;
                }
            }
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            if has_shadow {
                let sd = sdf_rounded_rect(px - shadow.dx, py - shadow.dy, cx, cy, hx, hy, radius)
                    .abs()
                    - hw;
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha * alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let d = sdf_rounded_rect(px, py, cx, cy, hx, hy, radius).abs() - hw;
            let ca = aa_coverage(d) * alpha;
            if ca > 0.002 {
                blend_pixel_over(surf.buf, idx, color.0, color.1, color.2, ca);
            }
            x += 1;
        }
    }
}

/// Draws a filled anti-aliased rounded rectangle with optional border, top subtle sheen,
/// and soft drop shadow (used for solid masks, toolbar/action bar cards, pills, and modal UI).
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_rounded_rect_card(
    surf: &mut BgraSurface<'_>,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    radius: f32,
    fill: (u8, u8, u8),
    fill_alpha: f32,
    border: Option<((u8, u8, u8), f32, f32)>, // (color, width, alpha)
    shadow: ShadowStyle,
) {
    let w = right - left;
    let h = bottom - top;
    if w <= 0.5 || h <= 0.5 {
        return;
    }
    let cx = (left + right) * 0.5;
    let cy = (top + bottom) * 0.5;
    let hx = w * 0.5;
    let hy = h * 0.5;

    let bw = border.map(|(_, w, _)| w).unwrap_or(0.0);
    let has_shadow = shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = bw + 2.0 + sh_pad;
    let Some((bx0, by0, bx1, by1)) =
        surf.clamp_bbox(left - pad, top - pad, right + pad, bottom + pad)
    else {
        return;
    };

    let stride = surf.width * 4;
    for y in by0..by1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        for x in bx0..bx1 {
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            let d = sdf_rounded_rect(px, py, cx, cy, hx, hy, radius);
            if has_shadow && d > -1.0 {
                let sd = sdf_rounded_rect(px - shadow.dx, py - shadow.dy, cx, cy, hx, hy, radius);
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let fa = aa_coverage(d) * fill_alpha;
            if fa > 0.002 {
                blend_pixel_over(surf.buf, idx, fill.0, fill.1, fill.2, fa);
            }
            if let Some((bc, b_width, ba_max)) = border {
                if b_width > 0.0 && ba_max > 0.002 {
                    // Draw border cleanly along the inner edge [-b_width .. 0]
                    let bd = (d + b_width * 0.5).abs() - b_width * 0.5;
                    let ba = aa_coverage(bd) * ba_max;
                    if ba > 0.002 {
                        blend_pixel_over(surf.buf, idx, bc.0, bc.1, bc.2, ba);
                    }
                }
            }
        }
    }
}

/// Draws a gradient-normalized anti-aliased ellipse outline with optional soft drop shadow.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_ellipse_stroke(
    surf: &mut BgraSurface<'_>,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    stroke_w: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
) {
    let w = right - left;
    let h = bottom - top;
    if w <= 1.0 || h <= 1.0 {
        return;
    }
    let cx = (left + right) * 0.5;
    let cy = (top + bottom) * 0.5;
    let rx = (w * 0.5).max(0.5);
    let ry = (h * 0.5).max(0.5);
    let hw = (stroke_w * 0.5).max(0.5);

    let has_shadow = shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = hw + 2.0 + sh_pad;
    let Some((bx0, by0, bx1, by1)) =
        surf.clamp_bbox(left - pad, top - pad, right + pad, bottom + pad)
    else {
        return;
    };

    let stride = surf.width * 4;
    for y in by0..by1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        for x in bx0..bx1 {
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            if has_shadow {
                let sd = sdf_ellipse(px - shadow.dx, py - shadow.dy, cx, cy, rx, ry).abs() - hw;
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha * alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let d = sdf_ellipse(px, py, cx, cy, rx, ry).abs() - hw;
            let ca = aa_coverage(d) * alpha;
            if ca > 0.002 {
                blend_pixel_over(surf.buf, idx, color.0, color.1, color.2, ca);
            }
        }
    }
}

/// Draws a filled anti-aliased circle with optional border and soft drop shadow.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_circle(
    surf: &mut BgraSurface<'_>,
    cx: f32,
    cy: f32,
    radius: f32,
    fill: (u8, u8, u8),
    fill_alpha: f32,
    border: Option<((u8, u8, u8), f32, f32)>,
    shadow: ShadowStyle,
) {
    let r = radius.max(0.5);
    let bw = border.map(|(_, w, _)| w).unwrap_or(0.0);
    let has_shadow = shadow.alpha > 0.002;
    let sh_pad = if has_shadow {
        shadow.blur + shadow.dx.abs().max(shadow.dy.abs()) + 2.0
    } else {
        0.0
    };
    let pad = r + bw + 2.0 + sh_pad;
    let Some((bx0, by0, bx1, by1)) = surf.clamp_bbox(cx - pad, cy - pad, cx + pad, cy + pad) else {
        return;
    };

    let stride = surf.width * 4;
    for y in by0..by1 {
        let py = y as f32 + 0.5;
        let row = y * stride;
        for x in bx0..bx1 {
            let px = x as f32 + 0.5;
            let idx = row + x * 4;
            let d = (px - cx).hypot(py - cy) - r;
            if has_shadow && d > -1.0 {
                let sd = (px - shadow.dx - cx).hypot(py - shadow.dy - cy) - r;
                let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha;
                if sa > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                }
            }
            let fa = aa_coverage(d) * fill_alpha;
            if fa > 0.002 {
                blend_pixel_over(surf.buf, idx, fill.0, fill.1, fill.2, fa);
            }
            if let Some((bc, b_width, ba_max)) = border {
                if b_width > 0.0 && ba_max > 0.002 {
                    let bd = (d + b_width * 0.5).abs() - b_width * 0.5;
                    let ba = aa_coverage(bd) * ba_max;
                    if ba > 0.002 {
                        blend_pixel_over(surf.buf, idx, bc.0, bc.1, bc.2, ba);
                    }
                }
            }
        }
    }
}

/// Draws an anti-aliased closed polygon contour (used for Freehand region borders).
pub fn draw_aa_polygon_stroke(
    surf: &mut BgraSurface<'_>,
    points: &[(f32, f32)],
    closed: bool,
    width: f32,
    color: (u8, u8, u8),
    alpha: f32,
    shadow: ShadowStyle,
) {
    if points.len() < 2 {
        return;
    }
    if closed {
        let mut loop_pts = Vec::with_capacity(points.len() + 1);
        loop_pts.extend_from_slice(points);
        loop_pts.push(points[0]);
        draw_aa_polyline(surf, &loop_pts, width * 0.5, color, alpha, shadow, false);
    } else {
        draw_aa_polyline(surf, points, width * 0.5, color, alpha, shadow, false);
    }
}

/// Computes the half-width and radius of a modern step badge (circle for 1-9, pill for 10+).
pub fn step_badge_metrics(number: u32, scale: f32) -> (f32, f32) {
    let r = 14.0 * scale;
    let extra = if number >= 100 {
        7.5 * scale
    } else if number >= 10 {
        4.5 * scale
    } else {
        0.0
    };
    (r + extra, r)
}

/// Draws a modern tactile step badge (soft shadow, subtle dark outer contrast ring,
/// crisp white border, subtle vertical sheen gradient) and returns the inner text box
/// `(left, top, right, bottom)` for ClearType numeral rendering.
pub fn draw_aa_step_badge(
    surf: &mut BgraSurface<'_>,
    cx: f32,
    cy: f32,
    number: u32,
    color: (u8, u8, u8),
    scale: f32,
) -> (i32, i32, i32, i32) {
    let (hx, hy) = step_badge_metrics(number, scale);
    let r = hy;
    let border_w = (2.0 * scale).max(1.5);
    let shadow = ShadowStyle::badge(scale);
    let pad = border_w + shadow.blur + shadow.dy.abs() + 3.0;

    if let Some((bx0, by0, bx1, by1)) =
        surf.clamp_bbox(cx - hx - pad, cy - hy - pad, cx + hx + pad, cy + hy + pad)
    {
        let stride = surf.width * 4;
        for y in by0..by1 {
            let py = y as f32 + 0.5;
            let row = y * stride;
            // Subtle top-to-bottom sheen gradient across badge height.
            let t = ((py - (cy - hy)) / (2.0 * hy).max(1.0)).clamp(0.0, 1.0);
            let lift = 18.0 * (1.0 - t) - 14.0 * t;
            let gr = (color.0 as f32 + lift).clamp(0.0, 255.0) as u8;
            let gg = (color.1 as f32 + lift).clamp(0.0, 255.0) as u8;
            let gb = (color.2 as f32 + lift).clamp(0.0, 255.0) as u8;

            for x in bx0..bx1 {
                let px = x as f32 + 0.5;
                let idx = row + x * 4;

                let d_outer = sdf_rounded_rect(px, py, cx, cy, hx, hy, r);

                // 1. Soft drop shadow beneath the badge.
                if d_outer > -1.0 {
                    let sd = sdf_rounded_rect(px - shadow.dx, py - shadow.dy, cx, cy, hx, hy, r);
                    let sa = shadow_falloff(sd, shadow.blur) * shadow.alpha;
                    if sa > 0.002 {
                        blend_pixel_over(surf.buf, idx, 0, 0, 0, sa);
                    }
                }

                // 2. Subtle dark outer contrast hairline so white ring reads on white backgrounds.
                let d_halo = (d_outer - 0.5).abs() - 0.5;
                let ha = aa_coverage(d_halo) * 0.24;
                if ha > 0.002 {
                    blend_pixel_over(surf.buf, idx, 0, 0, 0, ha);
                }

                // 3. Crisp white outer ring.
                let ring_cov = aa_coverage(d_outer);
                if ring_cov > 0.002 {
                    blend_pixel_over(surf.buf, idx, 255, 255, 255, ring_cov);
                }

                // 4. Inner gradient-sheen colored badge fill.
                let d_inner = d_outer + border_w;
                let fill_cov = aa_coverage(d_inner);
                if fill_cov > 0.002 {
                    blend_pixel_over(surf.buf, idx, gr, gg, gb, fill_cov);
                }
            }
        }
    }

    (
        (cx - hx).floor() as i32,
        (cy - hy).floor() as i32,
        (cx + hx).ceil() as i32,
        (cy + hy).ceil() as i32,
    )
}

/// Pixelates a rectangular area inside a BGRA buffer with anti-aliased rounded corners.
pub fn pixelate_bgra_rounded(
    surf: &mut BgraSurface<'_>,
    rect: (usize, usize, usize, usize),
    block: u32,
    radius: f32,
) {
    let (rx, ry, rw, rh) = rect;
    if !surf.valid() || rw == 0 || rh == 0 {
        return;
    }
    let b = (block as usize).max(2);
    let x_end = (rx + rw).min(surf.width);
    let y_end = (ry + rh).min(surf.height);
    if rx >= x_end || ry >= y_end {
        return;
    }

    let cx = (rx + x_end) as f32 * 0.5;
    let cy = (ry + y_end) as f32 * 0.5;
    let hx = (x_end - rx) as f32 * 0.5;
    let hy = (y_end - ry) as f32 * 0.5;
    let stride = surf.width * 4;

    let mut y = ry;
    while y < y_end {
        let bh = b.min(y_end - y);
        let mut x = rx;
        while x < x_end {
            let bw = b.min(x_end - x);
            let mut sb = 0u64;
            let mut sg = 0u64;
            let mut sr = 0u64;
            let mut count = 0u64;
            for dy in 0..bh {
                let row = (y + dy) * stride;
                for dx in 0..bw {
                    let i = row + (x + dx) * 4;
                    sb += surf.buf[i] as u64;
                    sg += surf.buf[i + 1] as u64;
                    sr += surf.buf[i + 2] as u64;
                    count += 1;
                }
            }
            if let Some(count) = std::num::NonZeroU64::new(count) {
                let ab = (sb / count) as u8;
                let ag = (sg / count) as u8;
                let ar = (sr / count) as u8;
                for dy in 0..bh {
                    let py = (y + dy) as f32 + 0.5;
                    let row = (y + dy) * stride;
                    for dx in 0..bw {
                        let px = (x + dx) as f32 + 0.5;
                        let i = row + (x + dx) * 4;
                        if radius > 0.5 {
                            let d = sdf_rounded_rect(px, py, cx, cy, hx, hy, radius);
                            let cov = aa_coverage(d);
                            if cov > 0.002 {
                                blend_pixel_over(surf.buf, i, ar, ag, ab, cov);
                            }
                        } else {
                            surf.buf[i] = ab;
                            surf.buf[i + 1] = ag;
                            surf.buf[i + 2] = ar;
                            surf.buf[i + 3] = 255;
                        }
                    }
                }
            }
            x += b;
        }
        y += b;
    }
}

/// Draws a subtle translucent horizontal/vertical hairline (for modern crosshairs).
pub fn draw_aa_hairline_h(
    surf: &mut BgraSurface<'_>,
    y: i32,
    x0: i32,
    x1: i32,
    color: (u8, u8, u8),
    alpha: f32,
) {
    if !surf.valid() || y < 0 || y >= surf.height as i32 {
        return;
    }
    let sx = x0.clamp(0, surf.width as i32) as usize;
    let ex = x1.clamp(0, surf.width as i32) as usize;
    let row = y as usize * surf.width * 4;
    for x in sx..ex {
        blend_pixel_over(surf.buf, row + x * 4, color.0, color.1, color.2, alpha);
    }
}

pub fn draw_aa_hairline_v(
    surf: &mut BgraSurface<'_>,
    x: i32,
    y0: i32,
    y1: i32,
    color: (u8, u8, u8),
    alpha: f32,
) {
    if !surf.valid() || x < 0 || x >= surf.width as i32 {
        return;
    }
    let sy = y0.clamp(0, surf.height as i32) as usize;
    let ey = y1.clamp(0, surf.height as i32) as usize;
    let stride = surf.width * 4;
    let x_off = x as usize * 4;
    for y in sy..ey {
        blend_pixel_over(
            surf.buf,
            y * stride + x_off,
            color.0,
            color.1,
            color.2,
            alpha,
        );
    }
}

/// Draws modern selection resize handles: circular corner knobs and sleek pill edge bars.
#[allow(clippy::too_many_arguments)]
pub fn draw_aa_selection_handles(
    surf: &mut BgraSurface<'_>,
    sx: i32,
    sy: i32,
    sw: i32,
    sh: i32,
    hovered_idx: Option<usize>, // 0=NW, 1=N, 2=NE, 3=E, 4=SE, 5=S, 6=SW, 7=W
    scale: f32,
) {
    let mx = sx as f32 + sw as f32 * 0.5;
    let my = sy as f32 + sh as f32 * 0.5;
    let rx = (sx + sw) as f32;
    let by = (sy + sh) as f32;
    let lx = sx as f32;
    let ty = sy as f32;

    let sh_style = ShadowStyle::handle(scale);
    let accent = (59, 130, 246);
    let accent_hover = (37, 99, 235);
    let border_w = (1.6 * scale).max(1.2);

    // 4 circular corner knobs: NW(0), NE(2), SE(4), SW(6)
    for (idx, cx, cy) in [(0, lx, ty), (2, rx, ty), (4, rx, by), (6, lx, by)] {
        let hovered = hovered_idx == Some(idx);
        let r = if hovered { 6.0 * scale } else { 5.0 * scale };
        let fill = if hovered {
            (239, 246, 255)
        } else {
            (255, 255, 255)
        };
        let ring = if hovered { accent_hover } else { accent };
        draw_aa_circle(
            surf,
            cx,
            cy,
            r,
            fill,
            1.0,
            Some((ring, border_w, 1.0)),
            sh_style,
        );
    }

    // 4 pill edge bars: N(1), S(5) if wide enough; E(3), W(7) if tall enough.
    let min_edge = 36.0 * scale;
    if sw as f32 >= min_edge {
        for (idx, cx, cy) in [(1, mx, ty), (5, mx, by)] {
            let hovered = hovered_idx == Some(idx);
            let hw = if hovered { 10.0 * scale } else { 8.5 * scale };
            let hh = if hovered { 3.2 * scale } else { 2.7 * scale };
            let fill = if hovered {
                (239, 246, 255)
            } else {
                (255, 255, 255)
            };
            let ring = if hovered { accent_hover } else { accent };
            draw_aa_rounded_rect_card(
                surf,
                cx - hw,
                cy - hh,
                cx + hw,
                cy + hh,
                hh,
                fill,
                1.0,
                Some((ring, (1.3 * scale).max(1.0), 1.0)),
                sh_style,
            );
        }
    }
    if sh as f32 >= min_edge {
        for (idx, cx, cy) in [(3, rx, my), (7, lx, my)] {
            let hovered = hovered_idx == Some(idx);
            let hw = if hovered { 3.2 * scale } else { 2.7 * scale };
            let hh = if hovered { 10.0 * scale } else { 8.5 * scale };
            let fill = if hovered {
                (239, 246, 255)
            } else {
                (255, 255, 255)
            };
            let ring = if hovered { accent_hover } else { accent };
            draw_aa_rounded_rect_card(
                surf,
                cx - hw,
                cy - hh,
                cx + hw,
                cy + hh,
                hw,
                fill,
                1.0,
                Some((ring, (1.3 * scale).max(1.0), 1.0)),
                sh_style,
            );
        }
    }
}

/// Draws a crisp dual-contrast anti-aliased selection border (dark outer hairline + bright accent stroke).
pub fn draw_aa_selection_border_rect(
    surf: &mut BgraSurface<'_>,
    sx: i32,
    sy: i32,
    sw: i32,
    sh: i32,
    radius: f32,
    scale: f32,
) {
    let l = sx as f32;
    let t = sy as f32;
    let r = (sx + sw) as f32;
    let b = (sy + sh) as f32;
    let sw_outer = (2.0 * scale).max(2.0) + 2.0;
    let sw_inner = (2.0 * scale).max(2.0);
    draw_aa_rounded_rect_stroke(
        surf,
        l,
        t,
        r,
        b,
        radius,
        sw_outer,
        (10, 12, 18),
        0.55,
        ShadowStyle::NONE,
    );
    draw_aa_rounded_rect_stroke(
        surf,
        l,
        t,
        r,
        b,
        radius,
        sw_inner,
        (96, 165, 250),
        1.0,
        ShadowStyle::NONE,
    );
}

pub fn draw_aa_selection_border_ellipse(
    surf: &mut BgraSurface<'_>,
    sx: i32,
    sy: i32,
    sw: i32,
    sh: i32,
    scale: f32,
) {
    let l = sx as f32;
    let t = sy as f32;
    let r = (sx + sw) as f32;
    let b = (sy + sh) as f32;
    let sw_inner = (2.0 * scale).max(2.0);
    draw_aa_ellipse_stroke(
        surf,
        l,
        t,
        r,
        b,
        sw_inner + 2.0,
        (10, 12, 18),
        0.55,
        ShadowStyle::NONE,
    );
    draw_aa_ellipse_stroke(
        surf,
        l,
        t,
        r,
        b,
        sw_inner,
        (96, 165, 250),
        1.0,
        ShadowStyle::NONE,
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smooth_polyline_preserves_endpoints_and_reduces_jitter() {
        assert!(smooth_polyline(&[], false).is_empty());
        assert_eq!(smooth_polyline(&[(5, 10)], false), vec![(5.0, 10.0)]);
        assert_eq!(
            smooth_polyline(&[(0, 0), (10, 10)], false),
            vec![(0.0, 0.0), (10.0, 10.0)]
        );

        // Zigzag jitter around y = 100
        let jagged = vec![
            (0, 100),
            (10, 106),
            (20, 94),
            (30, 106),
            (40, 94),
            (50, 100),
        ];
        let smoothed = smooth_polyline(&jagged, false);
        assert_eq!(smoothed.first().copied(), Some((0.0, 100.0)));
        assert_eq!(smoothed.last().copied(), Some((50.0, 100.0)));
        assert!(smoothed.len() > jagged.len());
        let max_dev = smoothed
            .iter()
            .map(|&(_, y)| (y - 100.0).abs())
            .fold(0.0f32, f32::max);
        assert!(
            max_dev < 4.0,
            "expected smoothing to dampen 6px zigzag jitter, got max_dev={max_dev}"
        );
    }

    #[test]
    fn snap_and_constrain_helpers_work_accurately() {
        // Nearly horizontal line snaps to exact horizontal
        let (sx, sy) = snap_angle_15(100, 100, 200, 104);
        assert_eq!(sy, 100);
        assert!(sx > 195);

        // 45-degree diagonal stays 45 degrees
        let (dx, dy) = snap_angle_15(0, 0, 100, 98);
        assert!((dx - dy).abs() <= 1);

        // Square constraint preserves drag quadrant
        assert_eq!(constrain_square(50, 50, 80, 70), (80, 80));
        assert_eq!(constrain_square(50, 50, 20, 40), (20, 20));
    }

    #[test]
    fn aa_primitives_render_smooth_coverage_and_shadow() {
        let mut buf = vec![240u8; 80 * 80 * 4];
        let mut surf = BgraSurface::new(&mut buf, 80, 80);

        let pts = smooth_polyline(&[(10, 10), (40, 35), (70, 65)], false);
        draw_aa_polyline(
            &mut surf,
            &pts,
            2.5,
            (239, 68, 68),
            1.0,
            ShadowStyle::stroke(1.0),
            false,
        );

        // Verify red stroke pixels exist AND partial anti-aliased edge blends exist (not binary 0/255).
        let mut pure_stroke = 0usize;
        let mut partial_blend = 0usize;
        for px in surf.buf.as_chunks::<4>().0 {
            let (b, g, r) = (px[0], px[1], px[2]);
            if r > 220 && g < 90 && b < 90 {
                pure_stroke += 1;
            } else if r != 240 || g != 240 || b != 240 {
                partial_blend += 1;
            }
        }
        assert!(pure_stroke > 50, "expected solid stroke core pixels");
        assert!(
            partial_blend > 30,
            "expected smooth anti-aliased edge/shadow pixels"
        );
    }

    #[test]
    fn highlighter_keeps_dark_text_legible_while_tinting_white() {
        // 40x20 white canvas with a dark pixel at (20, 10)
        let mut buf = vec![255u8; 40 * 20 * 4];
        let dark_idx = (10 * 40 + 20) * 4;
        buf[dark_idx..dark_idx + 4].copy_from_slice(&[12, 12, 12, 255]);

        let mut surf = BgraSurface::new(&mut buf, 40, 20);
        draw_aa_polyline(
            &mut surf,
            &[(5.0, 10.0), (35.0, 10.0)],
            6.0,
            (245, 158, 11),
            0.44,
            ShadowStyle::NONE,
            true,
        );

        // White pixel at (15, 10) should now be distinctly warm amber-tinted (R > B).
        let white_idx = (10 * 40 + 15) * 4;
        assert!(surf.buf[white_idx + 2] > surf.buf[white_idx] + 40);

        // Dark text pixel at (20, 10) must remain dark & legible (R < 75).
        assert!(
            surf.buf[dark_idx + 2] < 75,
            "dark text was washed out: R={}",
            surf.buf[dark_idx + 2]
        );
    }

    #[test]
    fn step_badge_scales_for_two_digits_and_handles_out_of_bounds_safely() {
        let (hx1, hy1) = step_badge_metrics(1, 1.0);
        let (hx12, hy12) = step_badge_metrics(12, 1.0);
        assert!((hx1 - hy1).abs() < 0.01);
        assert!(hx12 > hx1);
        assert!((hy12 - hy1).abs() < 0.01);

        let mut buf = vec![255u8; 64 * 64 * 4];
        let mut surf = BgraSurface::new(&mut buf, 64, 64);
        // Partially off-screen badge must not panic
        let rect = draw_aa_step_badge(&mut surf, 4.0, 4.0, 15, (59, 130, 246), 1.0);
        assert!(rect.2 > rect.0 && rect.3 > rect.1);

        // Arrow & rounded rect & ellipse & pixelate on edge/empty inputs must not panic
        draw_aa_arrow(
            &mut surf,
            -20.0,
            -10.0,
            90.0,
            50.0,
            4.0,
            1.0,
            (239, 68, 68),
            1.0,
            ShadowStyle::stroke(1.0),
        );
        draw_aa_rounded_rect_stroke(
            &mut surf,
            10.0,
            10.0,
            54.0,
            48.0,
            6.0,
            3.0,
            (34, 197, 94),
            1.0,
            ShadowStyle::stroke(1.0),
        );
        draw_aa_ellipse_stroke(
            &mut surf,
            12.0,
            12.0,
            52.0,
            46.0,
            3.0,
            (59, 130, 246),
            1.0,
            ShadowStyle::stroke(1.0),
        );
        pixelate_bgra_rounded(&mut surf, (8, 8, 24, 24), 6, 4.0);
    }
}
