import { expect, test } from "bun:test";
import { undo, redo } from "@codemirror/commands";
import { CodeDocument } from "../src/lib/codeDocument";
import { fuzzyFilter } from "../src/lib/fuzzy";
import {
  editorPath,
  matchOffsets,
  replaceAllLiteral,
  snippetOffset,
  formatEditorJson,
  quickLocation,
  rememberFile,
  sameFile,
} from "../src/lib/editorActions";

test("opening the same file via picker and project resolves to a shared location", () => {
  expect(editorPath("D:\\work", "d:\\work\\src\\app.ts")).toBe("src/app.ts");
  expect(editorPath("D:\\work", "D:\\other\\app.ts")).toBe("D:/other/app.ts");
  expect(editorPath("", "/home/me/test.rs")).toBe("/home/me/test.rs");
  expect(sameFile("D:/one/app.ts", "D:/two/app.ts")).toBe(false);
  expect(sameFile("D:/ONE/app.ts", "d:/one/app.ts")).toBe(true);
});

test("Quick Open ranks the exact project path above a longer fuzzy match", () => {
  const files = ["module10/sample50.ts", "module0/sample50.ts", "module20/sample50.ts"];
  const query = quickLocation("D:/work/module0/sample50.ts:12", "D:/work");
  expect(fuzzyFilter(files, query.path, (path) => path)[0]).toBe(files[1]);
  expect(fuzzyFilter(files, query.path.toUpperCase(), (path) => path)[0]).toBe(files[1]);
});

test("quick open accepts compiler locations and paths with spaces", () => {
  expect(quickLocation("D:\\work\\src\\app.ts:42:9", "D:\\work")).toEqual({
    path: "src/app.ts",
    line: 42,
    col: 9,
  });
  expect(quickLocation("file name.ts:12", "")).toMatchObject({ path: "file name.ts", line: 12 });
  expect(quickLocation("src/index.ts(4,8)", "D:/work")).toEqual({
    path: "src/index.ts",
    line: 4,
    col: 8,
  });
  expect(quickLocation("D:/work/app.ts", "")).toEqual({
    path: "D:/work/app.ts",
    line: undefined,
    col: undefined,
  });
});

test("recent paths are bounded and move to the front on reuse", () => {
  const list = Array.from({ length: 30 }, (_, i) => "D:/src/" + i + ".ts");
  const next = rememberFile(list, "d:/src/2.ts");
  expect(next.slice(0, 3)).toEqual(["d:/src/2.ts", list[0], list[1]]);
  expect(next).toHaveLength(30);
  expect(rememberFile(list, "file.ts")).toHaveLength(30);
  expect(rememberFile(["a.ts"], "A.ts", "D:/work")).toEqual(["A.ts"]);
  expect(rememberFile(["a.ts"], "A.ts", "/work")).toEqual(["A.ts", "a.ts"]);
});

test("JSON formatting preserves strings and refuses lossy rewrites", () => {
  expect(formatEditorJson('{"name":"a b"}\n')).toEqual({
    ok: true,
    value: '{\n  "name": "a b"\n}\n',
  });
  for (const input of ["not json", '{"key":1,"key":2}', "[9007199254740993]"])
    expect(formatEditorJson(input).ok).toBe(false);
});

test("dirty state follows undo to the saved version and preserves the BOM and line endings", () => {
  const content = "\uFEFFfirst\r\nsecond\r\n";
  const file = new CodeDocument(
    "a.ts",
    content,
    { path: "a.ts", version: "before", language: "ts" },
    "ts",
  );
  expect(file.dirty).toBe(false);
  expect(file.serialize(file.state.doc)).toBe(content);
  file.state = file.state.update({ changes: { from: 0, insert: "x" } }).state;
  expect(file.dirty).toBe(true);
  expect(file.serialize(file.state.doc)).toBe("\uFEFFxfirst\r\nsecond\r\n");
  expect(undo({ state: file.state, dispatch: (tr) => (file.state = tr.state) })).toBe(true);
  expect(file.dirty).toBe(false);
  expect(file.serialize(file.state.doc)).toBe(content);
  expect(redo({ state: file.state, dispatch: (tr) => (file.state = tr.state) })).toBe(true);
  expect(file.dirty).toBe(true);
  expect(new CodeDocument("untitled", "", null, "ts").dirty).toBe(false);
  expect(new CodeDocument("untitled", "snippet", null, "ts").dirty).toBe(true);
});

test("read-only previews allow selection without editing partial files", () => {
  const file = new CodeDocument(
    "large",
    "abc",
    { path: "large", language: "ts", version: null },
    "ts",
    { reason: "Incomplete preview", size: 5000000 },
  );
  expect(file.state.readOnly).toBe(true);
  file.state = file.state.update({ changes: { from: 0, insert: "x" } }).state;
  expect(file.state.doc.toString()).toBe("abc");
  file.state = file.state.update({ selection: { anchor: 1, head: 3 } }).state;
  expect(file.state.sliceDoc(file.state.selection.main.from)).toBe("bc");
  expect(file.dirty).toBe(false);
});

test("project search maps trimmed Unicode columns back to full editor lines", () => {
  expect(snippetOffset("   abc", 1)).toBe(3);
  expect(snippetOffset("\t😀 abc", 3)).toBe(4);
  expect(snippetOffset("x", 100)).toBe(1);
});

test("find uses compact literal offsets and replacements preserve dollar expressions", () => {
  expect([...matchOffsets("Ab.😀aB.", "ab.")]).toEqual([0, 5]);
  expect([...matchOffsets("aaaaa", "aa")]).toEqual([0, 2]);
  expect(matchOffsets("a", "")).toHaveLength(0);
  const many = matchOffsets("a".repeat(100000), "A");
  expect(many.length).toBe(100000);
  expect(many[99999]).toBe(99999);
  expect(replaceAllLiteral("aA", "a", "$&$$", 2)).toBe("$&$$$&$$");
  expect(replaceAllLiteral("a b A", "a", "", 2)).toBe(" b ");
  expect(() => replaceAllLiteral("a".repeat(4096), "a", "x".repeat(1025), 4096)).toThrow("4 MiB");
});
