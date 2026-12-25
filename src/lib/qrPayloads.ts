export type QrTemplateId = "url" | "text" | "wifi" | "vcard" | "email" | "sms" | "phone";

export interface QrWifiFields {
  ssid: string;
  password: string;
  encryption: "WPA" | "WEP" | "nopass";
  hidden: boolean;
}

export interface QrVCardFields {
  firstName: string;
  lastName: string;
  org: string;
  phone: string;
  email: string;
  url: string;
}

export interface QrEmailFields {
  to: string;
  subject: string;
  body: string;
}

export interface QrSmsFields {
  phone: string;
  message: string;
}

export function escapeWifiValue(raw: string): string {
  return raw.replace(/([\\;,:])/g, "\\$1");
}

export function buildWifiPayload(fields: QrWifiFields): string {
  const enc = fields.encryption;
  const ssid = escapeWifiValue(fields.ssid.trim());
  const pass = enc === "nopass" ? "" : escapeWifiValue(fields.password);
  const hidden = fields.hidden ? "H:true;" : "";
  return `WIFI:T:${enc};S:${ssid};${enc === "nopass" ? "" : `P:${pass};`}${hidden};`;
}

export function buildVCardPayload(fields: QrVCardFields): string {
  const first = fields.firstName.trim();
  const last = fields.lastName.trim();
  const fn = [first, last].filter(Boolean).join(" ").trim();
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${last};${first};;;`, `FN:${fn}`];
  if (fields.org.trim()) lines.push(`ORG:${fields.org.trim()}`);
  if (fields.phone.trim()) lines.push(`TEL:${fields.phone.trim()}`);
  if (fields.email.trim()) lines.push(`EMAIL:${fields.email.trim()}`);
  if (fields.url.trim()) lines.push(`URL:${fields.url.trim()}`);
  lines.push("END:VCARD");
  return lines.join("\n");
}

export function buildEmailPayload(fields: QrEmailFields): string {
  const to = fields.to.trim();
  const params = new URLSearchParams();
  if (fields.subject.trim()) params.set("subject", fields.subject.trim());
  if (fields.body.trim()) params.set("body", fields.body.trim());
  const qs = params.toString();
  return qs ? `mailto:${to}?${qs}` : `mailto:${to}`;
}

export function buildSmsPayload(fields: QrSmsFields): string {
  const phone = fields.phone.trim();
  const msg = fields.message.trim();
  return msg ? `SMSTO:${phone}:${msg}` : `SMSTO:${phone}`;
}

export type ParsedQrAction =
  | { kind: "url"; url: string }
  | { kind: "wifi"; ssid: string; password: string; encryption: string; hidden: boolean }
  | { kind: "vcard"; name: string; org: string; phone: string; email: string; url: string; raw: string }
  | { kind: "email"; to: string; subject: string; body: string }
  | { kind: "sms"; phone: string; message: string }
  | { kind: "geo"; lat: string; lng: string; mapsUrl: string }
  | { kind: "phone"; phone: string }
  | { kind: "text"; text: string };

function unescapeWifi(raw: string): string {
  return raw.replace(/\\([\\;,:])/g, "$1");
}

export function parseDecodedQr(raw: string): ParsedQrAction {
  const trimmed = raw.trim();
  if (/^WIFI:/i.test(trimmed)) {
    const body = trimmed.slice(5);
    const read = (key: string) => {
      const m = body.match(new RegExp(`(?:^|;)${key}:((?:\\\\.|[^;])*)`, "i"));
      return m ? unescapeWifi(m[1]) : "";
    };
    return {
      kind: "wifi",
      ssid: read("S"),
      password: read("P"),
      encryption: read("T") || "WPA",
      hidden: read("H").toLowerCase() === "true",
    };
  }
  if (/^BEGIN:VCARD/i.test(trimmed)) {
    const line = (key: string) => {
      const m = trimmed.match(new RegExp(`^${key}[^:]*:(.*)$`, "im"));
      return m ? m[1].trim() : "";
    };
    return {
      kind: "vcard",
      name: line("FN") || line("N").replace(/;/g, " ").trim(),
      org: line("ORG"),
      phone: line("TEL"),
      email: line("EMAIL"),
      url: line("URL"),
      raw: trimmed,
    };
  }
  if (/^mailto:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return {
        kind: "email",
        to: decodeURIComponent(parsed.pathname),
        subject: parsed.searchParams.get("subject") ?? "",
        body: parsed.searchParams.get("body") ?? "",
      };
    } catch {
      return { kind: "text", text: raw };
    }
  }
  if (/^tel:/i.test(trimmed)) {
    return { kind: "phone", phone: trimmed.slice(4).trim() };
  }
  if (/^SMSTO:/i.test(trimmed)) {
    const rest = trimmed.slice(6);
    const sep = rest.indexOf(":");
    return sep >= 0
      ? { kind: "sms", phone: rest.slice(0, sep).trim(), message: rest.slice(sep + 1) }
      : { kind: "sms", phone: rest.trim(), message: "" };
  }
  if (/^geo:/i.test(trimmed)) {
    const coords = trimmed.slice(4).split("?")[0].trim();
    const [lat = "", lng = ""] = coords.split(",");
    if (lat && lng) {
      return {
        kind: "geo",
        lat: lat.trim(),
        lng: lng.trim(),
        mapsUrl: `https://maps.google.com/?q=${encodeURIComponent(`${lat.trim()},${lng.trim()}`)}`,
      };
    }
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (u.protocol === "https:" || u.protocol === "http:") {
        return { kind: "url", url: u.toString() };
      }
    } catch {
      // fall through
    }
  }
  return { kind: "text", text: raw };
}

export function hexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 0;
  const toLin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLin(Number.parseInt(clean.slice(0, 2), 16));
  const g = toLin(Number.parseInt(clean.slice(2, 4), 16));
  const b = toLin(Number.parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function qrContrastRatio(fg: string, bg: string): number {
  const l1 = hexLuminance(fg);
  const l2 = hexLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function parseBatchLines(raw: string): { label: string; content: string }[] {
  const out: { label: string; content: string }[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const sepIdx = line.indexOf(",");
    if (sepIdx > 0) {
      const label = line.slice(0, sepIdx).trim();
      const content = line.slice(sepIdx + 1).trim();
      if (label && content && !label.includes("://") && !label.includes(" ")) {
        out.push({ label, content });
        continue;
      }
    }
    out.push({ label: `qr-${out.length + 1}`, content: line });
  }
  return out;
}
