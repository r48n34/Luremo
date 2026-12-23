export type TransformResult = { ok: true; value: string } | { ok: false; error: string };

export function formatJson(raw: string, indent = 2): TransformResult {
  if (!raw.trim()) return { ok: false, error: "Enter JSON input first." };
  try {
    const parsed = JSON.parse(raw);
    return { ok: true, value: JSON.stringify(parsed, null, indent) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
  }
}

export function minifyJson(raw: string): TransformResult {
  if (!raw.trim()) return { ok: false, error: "Enter JSON input first." };
  try {
    const parsed = JSON.parse(raw);
    return { ok: true, value: JSON.stringify(parsed) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
  }
}

export function encodeBase64Utf8(raw: string): TransformResult {
  try {
    const bytes = new TextEncoder().encode(raw);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return { ok: true, value: btoa(binary) };
  } catch {
    return { ok: false, error: "Could not encode Base64." };
  }
}

export function decodeBase64Utf8(raw: string): TransformResult {
  const cleaned = raw.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!cleaned) return { ok: false, error: "Enter Base64 input first." };
  const padded =
    cleaned.length % 4 === 0 ? cleaned : cleaned + "=".repeat(4 - (cleaned.length % 4));
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return { ok: true, value: new TextDecoder("utf-8", { fatal: false }).decode(bytes) };
  } catch {
    return { ok: false, error: "Invalid Base64 string." };
  }
}

export function encodeUrlSafe(raw: string): TransformResult {
  try {
    return { ok: true, value: encodeURIComponent(raw) };
  } catch {
    return { ok: false, error: "Could not URL-encode input." };
  }
}

export function decodeUrlSafe(raw: string): TransformResult {
  try {
    return { ok: true, value: decodeURIComponent(raw) };
  } catch {
    return { ok: false, error: "Invalid URL-encoded string." };
  }
}

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  issuedAt: string | null;
  expiresAt: string | null;
  isExpired: boolean | null;
}

export function decodeJwt(
  token: string,
): { ok: true; value: DecodedJwt } | { ok: false; error: string } {
  const parts = token.trim().split(".");
  if (parts.length < 2 || parts.length > 3) {
    return { ok: false, error: "JWT must have 2 or 3 dot-separated segments." };
  }
  const h = decodeBase64Utf8(parts[0]);
  const p = decodeBase64Utf8(parts[1]);
  if (!h.ok || !p.ok) {
    return { ok: false, error: "Could not decode JWT header or payload." };
  }
  try {
    const header = JSON.parse(h.value) as Record<string, unknown>;
    const payload = JSON.parse(p.value) as Record<string, unknown>;
    const iat = typeof payload.iat === "number" ? new Date(payload.iat * 1000).toISOString() : null;
    const expMs = typeof payload.exp === "number" ? payload.exp * 1000 : null;
    const expiresAt = expMs !== null ? new Date(expMs).toISOString() : null;
    const isExpired = expMs !== null ? Date.now() > expMs : null;
    return {
      ok: true,
      value: { header, payload, issuedAt: iat, expiresAt, isExpired },
    };
  } catch {
    return { ok: false, error: "JWT header/payload is not valid JSON." };
  }
}

export function parseTimestamp(raw: string): TransformResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    const now = new Date();
    return {
      ok: true,
      value: [
        `Unix (s):  ${Math.floor(now.getTime() / 1000)}`,
        `Unix (ms): ${now.getTime()}`,
        `ISO 8601:  ${now.toISOString()}`,
        `Local:     ${now.toLocaleString()}`,
      ].join("\n"),
    };
  }
  let ms: number;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    ms = Math.abs(num) < 1e11 ? num * 1000 : num;
  } else {
    ms = Date.parse(trimmed);
  }
  if (!Number.isFinite(ms)) {
    return { ok: false, error: "Unrecognized Unix timestamp or date string." };
  }
  const date = new Date(ms);
  const deltaSec = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(deltaSec);
  const rel =
    abs < 60
      ? `${abs}s`
      : abs < 3600
        ? `${Math.floor(abs / 60)}m ${abs % 60}s`
        : abs < 86400
          ? `${Math.floor(abs / 3600)}h ${Math.floor((abs % 3600) / 60)}m`
          : `${Math.floor(abs / 86400)}d ${Math.floor((abs % 86400) / 3600)}h`;
  return {
    ok: true,
    value: [
      `Unix (s):  ${Math.floor(ms / 1000)}`,
      `Unix (ms): ${Math.round(ms)}`,
      `ISO 8601:  ${date.toISOString()}`,
      `Local:     ${date.toLocaleString()}`,
      `Relative:  ${deltaSec >= 0 ? `in ${rel}` : `${rel} ago`}`,
    ].join("\n"),
  };
}

export interface RegexMatchRow {
  index: number;
  match: string;
  groups: string[];
}

export function testRegex(
  pattern: string,
  flags: string,
  sample: string,
): { ok: true; matches: RegexMatchRow[] } | { ok: false; error: string } {
  if (!pattern) return { ok: true, matches: [] };
  if (sample.length > 100_000) {
    return { ok: false, error: "Sample text exceeds 100,000 characters." };
  }
  try {
    const cleanFlags = flags.includes("g") ? flags : `${flags}g`;
    const re = new RegExp(pattern, cleanFlags);
    const matches: RegexMatchRow[] = [];
    for (const m of sample.matchAll(re)) {
      matches.push({
        index: m.index ?? 0,
        match: m[0],
        groups: m.slice(1).map((g) => g ?? ""),
      });
      if (matches.length >= 200) break;
    }
    return { ok: true, matches };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid regex" };
  }
}

export async function sha256Hex(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
