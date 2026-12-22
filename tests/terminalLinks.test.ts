import { describe, expect, test } from "bun:test";
import { findTerminalFileLinks, normalizeRelativeLinkPath } from "../src/lib/terminalLinks";

describe("terminalLinks", () => {
  test("parses POSIX, relative, Windows, and Rust compiler paths", () => {
    const line =
      "error at src/App.tsx:42:10 and ./src-tauri/src/lib.rs:215:5 and D:\\repo\\main.ts:9";
    const links = findTerminalFileLinks(line);
    expect(links.map((l) => [l.path, l.line, l.col])).toEqual([
      ["src/App.tsx", 42, 10],
      ["./src-tauri/src/lib.rs", 215, 5],
      ["D:\\repo\\main.ts", 9, undefined],
    ]);
  });

  test("parses TypeScript paren style and Python tracebacks", () => {
    const ts = findTerminalFileLinks("src/index.ts(12,4): error TS2322");
    expect(ts[0]?.path).toBe("src/index.ts");
    expect(ts[0]?.line).toBe(12);
    expect(ts[0]?.col).toBe(4);

    const py = findTerminalFileLinks('  File "scripts/build.py", line 88, in main');
    expect(py[0]?.path).toBe("scripts/build.py");
    expect(py[0]?.line).toBe(88);

    const v8 = findTerminalFileLinks("    at render (D:\\repo\\src\\App.tsx:42:10)");
    expect(v8[0]?.path).toBe("D:\\repo\\src\\App.tsx");
    expect(v8[0]?.line).toBe(42);
    expect(v8[0]?.col).toBe(10);
  });

  test("ignores URLs, timestamps, and host:port tokens", () => {
    const line = "Ready at https://localhost:5173/src/app.ts:12 at 12:30:45 or example.com:443";
    expect(findTerminalFileLinks(line)).toEqual([]);
  });

  test("normalizes relative and contained absolute paths safely", () => {
    expect(normalizeRelativeLinkPath("D:\\Github\\app", "D:\\Github\\app\\src\\a.ts")).toBe(
      "src/a.ts",
    );
    expect(normalizeRelativeLinkPath("D:\\Github\\app", "./src/a.ts")).toBe("src/a.ts");
    expect(normalizeRelativeLinkPath("D:\\Github\\app", "../other/a.ts")).toBeNull();
    expect(normalizeRelativeLinkPath("D:\\Github\\app", "C:\\Windows\\system32\\cmd.exe")).toBeNull();
  });
});
