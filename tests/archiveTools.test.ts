import { expect, test } from "bun:test";
import {
  defaultArchiveOutputPath,
  estimatePasswordStrength,
  formatCompressionRatio,
} from "../src/lib/archiveTools";

test("estimatePasswordStrength scores weak through very-strong", () => {
  expect(estimatePasswordStrength("").score).toBe(0);
  expect(estimatePasswordStrength("abc").level).toBe("weak");
  expect(estimatePasswordStrength("Abcd1234!@#").level).toBe("strong");
  expect(estimatePasswordStrength("Correct!Horse99Battery#").level).toBe("very-strong");
});

test("formatCompressionRatio and defaultArchiveOutputPath format cleanly", () => {
  expect(formatCompressionRatio(1000, 400)).toBe("-60%");
  expect(formatCompressionRatio(1000, 1000)).toBe("stored");
  expect(formatCompressionRatio(0, 0)).toBe("—");
  expect(defaultArchiveOutputPath("C:\\work\\notes.txt", "zip")).toBe("C:\\work\\notes.zip");
  expect(defaultArchiveOutputPath("/home/me/app", "tar.gz")).toBe("/home/me/app.tar.gz");
});
