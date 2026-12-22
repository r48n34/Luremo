import { describe, expect, test } from "bun:test";
import {
  decodeBase64Utf8,
  decodeJwt,
  decodeUrlSafe,
  encodeBase64Utf8,
  encodeUrlSafe,
  formatJson,
  minifyJson,
  parseTimestamp,
  testRegex,
} from "../src/lib/devUtils";

describe("devUtils", () => {
  test("formats, minifies, and reports invalid JSON", () => {
    const pretty = formatJson('{"a":1,"b":2}');
    expect(pretty.ok && pretty.value).toContain('\n  "a": 1');
    const mini = minifyJson('{\n  "a": 1\n}');
    expect(mini.ok && mini.value).toBe('{"a":1}');
    expect(formatJson("{oops").ok).toBe(false);
  });

  test("round-trips UTF-8 Base64 and URL encoding", () => {
    const sample = "hello 🚀 world / café";
    const b64 = encodeBase64Utf8(sample);
    expect(b64.ok).toBe(true);
    if (b64.ok) {
      const back = decodeBase64Utf8(b64.value);
      expect(back.ok && back.value).toBe(sample);
    }

    const enc = encodeUrlSafe(sample);
    expect(enc.ok).toBe(true);
    if (enc.ok) {
      const dec = decodeUrlSafe(enc.value);
      expect(dec.ok && dec.value).toBe(sample);
    }
  });

  test("decodes JWT header/payload and expiry metadata", () => {
    const h = encodeBase64Utf8(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const p = encodeBase64Utf8(JSON.stringify({ sub: "123", exp: 1_700_000_000 }));
    expect(h.ok && p.ok).toBe(true);
    if (h.ok && p.ok) {
      const res = decodeJwt(`${h.value}.${p.value}.sig`);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.header.alg).toBe("HS256");
        expect(res.value.payload.sub).toBe("123");
        expect(res.value.isExpired).toBe(true);
      }
    }
    expect(decodeJwt("not-a-jwt").ok).toBe(false);
  });

  test("parses Unix timestamps and tests regex safely", () => {
    const ts = parseTimestamp("1700000000");
    expect(ts.ok && ts.value).toContain("2023-11-14T22:13:20.000Z");

    const rx = testRegex("(\\w+)=(\\d+)", "g", "a=1 b=22");
    expect(rx.ok).toBe(true);
    if (rx.ok) {
      expect(rx.matches.length).toBe(2);
      expect(rx.matches[1]?.groups).toEqual(["b", "22"]);
    }
    expect(testRegex("[unclosed", "g", "abc").ok).toBe(false);
  });
});
