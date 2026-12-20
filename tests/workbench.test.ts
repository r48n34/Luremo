import { expect, test } from "bun:test";
import { nextRun, type Job } from "../src/lib/workbench";
import { findRanges, replaceRanges } from "../src/lib/search";
import { themes, nextTheme, presets } from "../src/lib/appearance";

const start = new Date(2026, 10, 12, 15, 45).getTime();
const job: Job = {
  name: "check",
  id: "a",
  pane: { name: "A", cwd: "C:/", shell: "powershell", command: "echo 1" },
  mode: "once",
  next: start,
  minutes: 10,
  enabled: true,
};

test("one-shot jobs retire and missed intervals preserve the original cadence", () => {
  expect(nextRun(job, start)).toBeNull();
  expect(nextRun({ ...job, mode: "interval" }, start + 35 * 60000)).toBe(start + 40 * 60000);
  expect(nextRun({ ...job, mode: "interval" }, start)).toBe(start + 10 * 60000);
});

test("daily jobs use local wall time and skip missed days", () => {
  const daily = { ...job, mode: "daily" as const };
  expect(nextRun(daily, new Date(2026, 10, 15, 8).getTime())).toBe(+new Date(2026, 10, 15, 15, 45));
  expect(nextRun(daily, new Date(2026, 10, 15, 18).getTime())).toBe(
    +new Date(2026, 10, 16, 15, 45),
  );
});

test("find and replace preserves literal special characters and UTF-16 offsets", () => {
  const text = "✨🚀 [A.] / [a.]";
  const hits = findRanges(text, "[a.]", false);
  expect(hits).toEqual([4, 11]);
  expect(findRanges(text, "[a.]", true)).toEqual([11]);
  expect(replaceRanges(text, hits, 4, "$&")).toBe("✨🚀 $& / $&");
  expect(findRanges("x", "", false)).toEqual([]);
});
test("theme cycling covers all palettes and each preset has a matching theme", () => {
  let current = themes[0];
  const seen = new Set();
  for (const _theme of themes) {
    seen.add(current);
    current = nextTheme(current);
  }
  expect(seen.size).toBe(themes.length);
  expect(current).toBe(themes[0]);
  for (const preset of presets) expect(themes).toContain(preset.theme);
});
