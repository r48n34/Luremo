import { expect, test } from "bun:test";
import { cachedPreview, PreviewReads, retainEntries } from "../src/lib/editorPreviews";

test("split panes share a read and stale responses cannot finish a newer request", () => {
  const reads = new PreviewReads();
  const key = "media:logo.svg";
  const old = reads.begin(key)!;
  expect(reads.begin(key)).toBeUndefined();
  reads.retain(new Set([key]));
  expect(reads.begin(key)).toBeUndefined();
  reads.retain(new Set());
  const fresh = reads.begin(key)!;
  expect(old()).toBe(false);
  expect(fresh()).toBe(true);
});

test("closing a tab releases only previews no longer open in either pane", () => {
  const cache = { a: "text", b: "image" };
  expect(retainEntries(cache, new Set(["a", "b"]))).toBe(cache);
  expect(retainEntries(cache, new Set(["b"]))).toEqual({ b: "image" });
});

test("inherited names are not loaded file previews", () => {
  expect(cachedPreview({}, "constructor")).toBeNull();
  expect(cachedPreview({ constructor: "text" }, "constructor")).toBe("text");
});
