import { expect, test } from "bun:test";
import {
  buildDefaultOutputPath,
  formatPdfRotation,
  parsePageRanges,
  validateSplitRanges,
} from "../src/lib/pdfTools";

test("parsePageRanges parses single pages, ranges, reverse, and end keyword", () => {
  expect(parsePageRanges("1-3, 5, 7-end", 9)).toEqual({
    ok: true,
    pages: [1, 2, 3, 5, 7, 8, 9],
  });
  expect(parsePageRanges("", 3)).toEqual({ ok: true, pages: [1, 2, 3] });
  expect(parsePageRanges("3-1", 4)).toEqual({ ok: true, pages: [3, 2, 1] });
  expect(parsePageRanges("0", 5).ok).toBe(false);
  expect(parsePageRanges("1-10", 5).ok).toBe(false);
  expect(parsePageRanges("abc", 5).ok).toBe(false);
});

test("validateSplitRanges parses semicolon-separated groups", () => {
  expect(validateSplitRanges("1-2; 3; 4-end", 5)).toEqual({
    ok: true,
    groups: [[1, 2], [3], [4, 5]],
  });
  expect(validateSplitRanges("   ", 5).ok).toBe(false);
  expect(validateSplitRanges("1-2; 99", 5).ok).toBe(false);
});

test("formatPdfRotation and buildDefaultOutputPath handle edge cases", () => {
  expect(formatPdfRotation(-90)).toBe("270°");
  expect(formatPdfRotation(360)).toBe("0°");
  expect(buildDefaultOutputPath("C:\\docs\\report.pdf", "merged")).toBe(
    "C:\\docs\\report_merged.pdf",
  );
  expect(buildDefaultOutputPath("/home/user/deck.pdf", "split")).toBe("/home/user/deck_split.pdf");
});
