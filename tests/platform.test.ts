import { expect, test } from "bun:test";
import { desktopOsLabel, windowControlsSide } from "../src/lib/platform";

test("local status labels identify the desktop even without GitHub sync", () => {
  expect(desktopOsLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macOS");
  expect(desktopOsLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
  expect(desktopOsLabel("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Linux");
  expect(desktopOsLabel("")).toBe("Desktop");
});

test("window controls sit on the left for macOS and on the right otherwise", () => {
  expect(windowControlsSide("macOS")).toBe("left");
  expect(windowControlsSide("Windows")).toBe("right");
  expect(windowControlsSide("Linux")).toBe("right");
  expect(windowControlsSide("Desktop")).toBe("right");
  expect(windowControlsSide(desktopOsLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)"))).toBe(
    "left",
  );
  expect(windowControlsSide(desktopOsLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"))).toBe(
    "right",
  );
});
