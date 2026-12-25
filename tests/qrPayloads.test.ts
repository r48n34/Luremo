import { expect, test } from "bun:test";
import {
  buildEmailPayload,
  buildSmsPayload,
  buildVCardPayload,
  buildWifiPayload,
  parseBatchLines,
  parseDecodedQr,
  qrContrastRatio,
} from "../src/lib/qrPayloads";

test("Wi-Fi payload builds and round-trips with escaped characters", () => {
  const payload = buildWifiPayload({
    ssid: "Home;Lab:2",
    password: "p@ss,word\\1",
    encryption: "WPA",
    hidden: true,
  });
  const parsed = parseDecodedQr(payload);
  expect(parsed).toEqual({
    kind: "wifi",
    ssid: "Home;Lab:2",
    password: "p@ss,word\\1",
    encryption: "WPA",
    hidden: true,
  });
});

test("vCard, email, SMS, URL, and contrast helpers work properly", () => {
  const vcard = buildVCardPayload({
    firstName: "Ada",
    lastName: "Lovelace",
    org: "Analytical",
    phone: "+44 123",
    email: "ada@example.com",
    url: "https://example.com",
  });
  const parsedVcard = parseDecodedQr(vcard);
  expect(parsedVcard.kind).toBe("vcard");
  if (parsedVcard.kind === "vcard") {
    expect(parsedVcard.name).toBe("Ada Lovelace");
    expect(parsedVcard.email).toBe("ada@example.com");
  }

  expect(buildEmailPayload({ to: "a@b.com", subject: "Hi", body: "Test" })).toContain(
    "mailto:a@b.com?",
  );
  expect(buildSmsPayload({ phone: "12345", message: "Hello" })).toBe("SMSTO:12345:Hello");
  expect(parseDecodedQr("https://example.com/a").kind).toBe("url");
  expect(parseDecodedQr("javascript:alert(1)").kind).toBe("text");
  expect(qrContrastRatio("#000000", "#ffffff")).toBeGreaterThan(20);
  expect(qrContrastRatio("#777777", "#888888")).toBeLessThan(2);

  expect(parseBatchLines("menu, https://example.com/menu\nhttps://other.dev")).toEqual([
    { label: "menu", content: "https://example.com/menu" },
    { label: "qr-2", content: "https://other.dev" },
  ]);

  expect(parseDecodedQr("SMSTO:+15551234:On my way")).toEqual({
    kind: "sms",
    phone: "+15551234",
    message: "On my way",
  });
  const geo = parseDecodedQr("geo:25.0330,121.5654");
  expect(geo.kind).toBe("geo");
  if (geo.kind === "geo") {
    expect(geo.lat).toBe("25.0330");
    expect(geo.lng).toBe("121.5654");
    expect(geo.mapsUrl).toContain("maps.google.com");
  }
});
