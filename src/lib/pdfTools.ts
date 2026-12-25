export function parsePageRanges(
  raw: string,
  totalPages: number,
): { ok: true; pages: number[] } | { ok: false; error: string } {
  if (!Number.isFinite(totalPages) || totalPages <= 0) {
    return { ok: false, error: "PDF has no pages." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, pages: Array.from({ length: totalPages }, (_, i) => i + 1) };
  }
  const out: number[] = [];
  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const dashIdx = token.indexOf("-");
    if (dashIdx >= 0) {
      const a = token.slice(0, dashIdx).trim();
      const b = token.slice(dashIdx + 1).trim();
      if (!/^\d+$/.test(a)) {
        return { ok: false, error: `Invalid page number in range: "${token}".` };
      }
      const start = Number.parseInt(a, 10);
      let end: number;
      if (b.toLowerCase() === "end") {
        end = totalPages;
      } else if (/^\d+$/.test(b)) {
        end = Number.parseInt(b, 10);
      } else {
        return { ok: false, error: `Invalid page number in range: "${token}".` };
      }
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return {
          ok: false,
          error: `Range "${token}" is out of bounds (1–${totalPages}).`,
        };
      }
      if (start <= end) {
        for (let p = start; p <= end; p += 1) out.push(p);
      } else {
        for (let p = start; p >= end; p -= 1) out.push(p);
      }
    } else {
      let page: number;
      if (token.toLowerCase() === "end") {
        page = totalPages;
      } else if (/^\d+$/.test(token)) {
        page = Number.parseInt(token, 10);
      } else {
        return { ok: false, error: `Invalid page number: "${token}".` };
      }
      if (page < 1 || page > totalPages) {
        return { ok: false, error: `Page ${page} is out of bounds (1–${totalPages}).` };
      }
      out.push(page);
    }
  }
  if (out.length === 0) {
    return { ok: false, error: "No valid pages specified." };
  }
  return { ok: true, pages: out };
}

export function validateSplitRanges(
  raw: string,
  totalPages: number,
): { ok: true; groups: number[][] } | { ok: false; error: string } {
  const segments = raw
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: "Enter at least one range (e.g. 1-3; 4-6; 7-end)." };
  }
  const groups: number[][] = [];
  for (const seg of segments) {
    const parsed = parsePageRanges(seg, totalPages);
    if (!parsed.ok) return parsed;
    groups.push(parsed.pages);
  }
  return { ok: true, groups };
}

export function formatPdfRotation(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return norm === 0 ? "0°" : `${norm}°`;
}

export function buildDefaultOutputPath(srcPath: string, suffix: string): string {
  const sepIdx = Math.max(srcPath.lastIndexOf("/"), srcPath.lastIndexOf("\\"));
  const sep = srcPath.includes("\\") ? "\\" : "/";
  const dir = sepIdx >= 0 ? srcPath.slice(0, sepIdx) : "";
  const file = sepIdx >= 0 ? srcPath.slice(sepIdx + 1) : srcPath;
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const name = `${stem}_${suffix}.pdf`;
  return dir ? `${dir}${sep}${name}` : name;
}
