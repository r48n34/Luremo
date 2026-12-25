import type { ApiKeyValue, ApiSavedRequest } from "../types";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

export function makeKv(key = "", value = "", enabled = true, secret = false): ApiKeyValue {
  return {
    id: crypto.randomUUID().slice(0, 10),
    key,
    value,
    enabled,
    secret,
  };
}

export function createBlankRequest(name = "Untitled Request"): ApiSavedRequest {
  return {
    id: crypto.randomUUID().slice(0, 12),
    name,
    method: "GET",
    url: "https://httpbin.org/get",
    params: [],
    headers: [makeKv("Accept", "application/json", true)],
    auth: {
      kind: "none",
      token: "",
      username: "",
      password: "",
      keyName: "X-API-Key",
      keyValue: "",
      addTo: "header",
    },
    body: {
      mode: "none",
      raw: "",
      form: [],
      multipart: [],
    },
    timeoutMs: 30_000,
    followRedirects: true,
  };
}

function tokenizeShell(input: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  const cleaned = input.replace(/\\\r?\n/g, " ").trim();
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < cleaned.length) {
        cur += cleaned[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseCurlCommand(raw: string): ApiSavedRequest | null {
  const tokens = tokenizeShell(raw);
  if (tokens.length === 0) return null;
  const req = createBlankRequest("Imported cURL");
  req.headers = [];
  let methodExplicit = false;
  let i = tokens[0].toLowerCase() === "curl" ? 1 : 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if ((t === "-X" || t === "--request") && tokens[i + 1]) {
      req.method = tokens[i + 1].toUpperCase();
      methodExplicit = true;
      i += 2;
    } else if ((t === "-H" || t === "--header") && tokens[i + 1]) {
      const colon = tokens[i + 1].indexOf(":");
      if (colon > 0) {
        const key = tokens[i + 1].slice(0, colon).trim();
        const value = tokens[i + 1].slice(colon + 1).trim();
        if (key.toLowerCase() === "authorization" && value.toLowerCase().startsWith("bearer ")) {
          req.auth.kind = "bearer";
          req.auth.token = value.slice(7).trim();
        } else {
          req.headers.push(makeKv(key, value, true));
        }
      }
      i += 2;
    } else if (
      (t === "-d" || t === "--data" || t === "--data-raw" || t === "--data-binary") &&
      tokens[i + 1] !== undefined
    ) {
      req.body.raw = tokens[i + 1];
      const trimmed = req.body.raw.trim();
      req.body.mode = trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "text";
      if (!methodExplicit) req.method = "POST";
      i += 2;
    } else if ((t === "-u" || t === "--user") && tokens[i + 1]) {
      const idx = tokens[i + 1].indexOf(":");
      req.auth.kind = "basic";
      if (idx >= 0) {
        req.auth.username = tokens[i + 1].slice(0, idx);
        req.auth.password = tokens[i + 1].slice(idx + 1);
      } else {
        req.auth.username = tokens[i + 1];
      }
      i += 2;
    } else if (t.startsWith("http://") || t.startsWith("https://") || t.startsWith("{{")) {
      req.url = t;
      i += 1;
    } else if (t === "--url" && tokens[i + 1]) {
      req.url = tokens[i + 1];
      i += 2;
    } else {
      i += 1;
    }
  }
  return req.url ? req : null;
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function exportAsCurl(req: ApiSavedRequest, maskSecrets = true): string {
  const parts: string[] = [`curl -X ${req.method.toUpperCase()}`];
  let url = req.url;
  const activeParams = req.params.filter((p) => p.enabled && p.key.trim());
  if (activeParams.length > 0) {
    const qs = activeParams
      .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
      .join("&");
    url += (url.includes("?") ? "&" : "?") + qs;
  }
  parts.push(shellQuote(url));
  for (const h of req.headers) {
    if (!h.enabled || !h.key.trim()) continue;
    const val = maskSecrets && h.secret ? `$${h.key.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}` : h.value;
    parts.push(`-H ${shellQuote(`${h.key}: ${val}`)}`);
  }
  if (req.auth.kind === "bearer" && req.auth.token) {
    const tok = maskSecrets && !req.auth.token.includes("{{") ? "$TOKEN" : req.auth.token;
    parts.push(`-H ${shellQuote(`Authorization: Bearer ${tok}`)}`);
  } else if (req.auth.kind === "basic" && req.auth.username) {
    parts.push(`-u ${shellQuote(`${req.auth.username}:${maskSecrets ? "$PASSWORD" : req.auth.password}`)}`);
  } else if (req.auth.kind === "apiKey" && req.auth.addTo !== "query" && req.auth.keyName) {
    parts.push(
      `-H ${shellQuote(`${req.auth.keyName}: ${maskSecrets && !req.auth.keyValue.includes("{{") ? "$API_KEY" : req.auth.keyValue}`)}`,
    );
  }
  if (req.body.mode === "json" || req.body.mode === "text") {
    if (req.body.raw) {
      if (req.body.mode === "json") parts.push(`-H 'Content-Type: application/json'`);
      parts.push(`-d ${shellQuote(req.body.raw)}`);
    }
  } else if (req.body.mode === "form") {
    const encoded = req.body.form
      .filter((f) => f.enabled && f.key.trim())
      .map((f) => `${encodeURIComponent(f.key)}=${encodeURIComponent(f.value)}`)
      .join("&");
    if (encoded) parts.push(`-d ${shellQuote(encoded)}`);
  }
  return parts.join(" \\\n  ");
}

export function exportAsFetch(req: ApiSavedRequest, maskSecrets = true): string {
  const headers: Record<string, string> = {};
  for (const h of req.headers) {
    if (h.enabled && h.key.trim()) {
      headers[h.key] = maskSecrets && h.secret ? "<secret>" : h.value;
    }
  }
  if (req.auth.kind === "bearer" && req.auth.token) {
    headers["Authorization"] = `Bearer ${maskSecrets && !req.auth.token.includes("{{") ? "<TOKEN>" : req.auth.token}`;
  }
  if (req.body.mode === "json") headers["Content-Type"] = "application/json";
  const opts: Record<string, unknown> = {
    method: req.method.toUpperCase(),
    headers,
  };
  if ((req.body.mode === "json" || req.body.mode === "text") && req.body.raw) {
    opts.body = req.body.raw;
  }
  return `const res = await fetch(${JSON.stringify(req.url)}, ${JSON.stringify(opts, null, 2)});\nconst data = await res.text();\nconsole.log(res.status, data);`;
}

export function extractUrlQueryParams(url: string): ApiKeyValue[] {
  const qIdx = url.indexOf("?");
  if (qIdx < 0) return [];
  const query = url.slice(qIdx + 1).split("#")[0];
  if (!query) return [];
  return query.split("&").filter(Boolean).map((pair) => {
    const eq = pair.indexOf("=");
    if (eq < 0) return makeKv(decodeURIComponent(pair), "", true);
    return makeKv(
      decodeURIComponent(pair.slice(0, eq).replace(/\+/g, " ")),
      decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " ")),
      true,
    );
  });
}

export function applyQueryParamsToUrl(url: string, params: ApiKeyValue[]): string {
  const base = url.split("?")[0];
  const active = params.filter((p) => p.enabled && p.key.trim());
  if (active.length === 0) return base;
  const qs = active
    .map((p) => `${encodeURIComponent(p.key.trim())}=${encodeURIComponent(p.value)}`)
    .join("&");
  return `${base}?${qs}`;
}

export function prettyFormatBody(text: string, contentType = ""): string {
  const looksJson =
    contentType.toLowerCase().includes("json") ||
    text.trim().startsWith("{") ||
    text.trim().startsWith("[");
  if (!looksJson) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
