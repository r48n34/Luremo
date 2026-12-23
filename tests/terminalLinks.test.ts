import { describe, expect, test } from "bun:test";
import { Terminal, type ILink, type ILinkProvider } from "@xterm/xterm";
import { findTerminalFileLinks, normalizeRelativeLinkPath } from "../src/lib/terminalLinks";
import { registerTerminalLinks } from "../src/lib/terminalLinkProvider";
import { findTerminalUrls } from "../src/lib/workbench";

describe("terminalLinks", () => {
  test("trims repeated unmatched delimiters while keeping balanced URL punctuation", () => {
    const url = "https://example.org/a_(b)";
    expect(findTerminalUrls(url + ")]}".repeat(1000) + ".")[0]?.url).toBe(url);
  });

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
    expect(
      normalizeRelativeLinkPath("D:\\Github\\app", "C:\\Windows\\system32\\cmd.exe"),
    ).toBeNull();
  });

  test("resolves paths from the pane directory without escaping the project", () => {
    expect(normalizeRelativeLinkPath("/app", "./src/a.ts", "/app/web")).toBe("web/src/a.ts");
    expect(normalizeRelativeLinkPath("/app", "/app/lib/a.ts", "/app/web")).toBe("lib/a.ts");
    expect(normalizeRelativeLinkPath("D:\\App", "src/a.ts", "d:/app/Web")).toBe("Web/src/a.ts");
    expect(normalizeRelativeLinkPath("\\\\Host\\Share", "\\\\host\\share\\a.ts")).toBe("a.ts");
    expect(normalizeRelativeLinkPath("/", "/app/a.ts")).toBe("app/a.ts");
    expect(normalizeRelativeLinkPath("/app", "/app/../secret.ts")).toBeNull();
    expect(normalizeRelativeLinkPath("/app", "/app-other/src/a.ts")).toBeNull();
    expect(normalizeRelativeLinkPath("/app", "src/a.ts", "/other")).toBeNull();
    expect(normalizeRelativeLinkPath("D:\\repo", "D:\\repo\\..\\secret.ts")).toBeNull();
  });

  test("one provider maps wrapped links after wide Unicode cells and requires Ctrl/Cmd", async () => {
    const term = new Terminal({ cols: 12, rows: 5 });
    try {
      let provider: ILinkProvider;
      term.registerLinkProvider = (value) => {
        provider = value;
        return { dispose() {} };
      };
      const opened: unknown[] = [];
      registerTerminalLinks(term, "/app", "/app/web", (...args) => opened.push(args));
      await new Promise<void>((done) => term.write("中 src/app.ts:12:3 https://example.com", done));
      const links = await new Promise<ILink[]>((resolve) =>
        provider.provideLinks(2, (items) => resolve(items ?? [])),
      );
      expect(links.map((link) => link.text).sort()).toEqual([
        "https://example.com",
        "src/app.ts:12:3",
      ]);
      const file = links.find((link) => link.text.startsWith("src"))!;
      expect(file.range).toEqual({ start: { x: 4, y: 1 }, end: { x: 6, y: 2 } });
      const event = { button: 0, ctrlKey: false, preventDefault() {}, stopPropagation() {} };
      file.activate(event as MouseEvent, file.text);
      expect(opened).toEqual([]);
      event.ctrlKey = true;
      file.activate(event as MouseEvent, file.text);
      expect(opened).toEqual([["web/src/app.ts", 12, 3]]);
    } finally {
      term.dispose();
    }
  });
});
