import { expect, test } from "bun:test";
import { createNoteSaves, renamedPath } from "../src/lib/noteSaves";
import { listEdit } from "../src/lib/listEditing";
import {
  findNoteByTarget,
  isDroppedOutsideWindow,
  moveNoteTargetPath,
  reorderTabs,
} from "../src/lib/noteDrag";
import { tokenizeMarkdown } from "../src/lib/mdHighlight";
import { parseMdxDocument } from "../src/lib/markdown";
import {
  applyCodeBlockFormat,
  applyInlineFormat,
  applyLineBlock,
  applyLinkFormat,
  clearInlineFormatting,
  computeContextMenuPosition,
  getActiveInlineFormats,
  transformTextCase,
} from "../src/lib/textFormat";
import {
  ensureNoteExtension,
  getNoteExtension,
  hasNoteExtension,
  isMdxPath,
  stripNoteExtension,
} from "../src/lib/noteFormat";
import {
  cleanTemplateTitle,
  collectDirPaths,
  countAllNotes,
  countNotesInEntry,
  filterAndSortTree,
  flattenNotes,
  formatByteSize,
  formatRelativeDate,
  getNoteTemplate,
  normalizeNoteTreePrefs,
} from "../src/lib/noteTree";

test("flush coalesces typing and waits for in-flight saves in order", async () => {
  const writes: string[] = [];
  const gate = Promise.withResolvers<void>();
  const saves = createNoteSaves(
    async (_, text) => {
      writes.push(text);
      await gate.promise;
    },
    () => {},
  );
  saves.schedule("A", "a");
  saves.schedule("A", "ab");
  const first = saves.flush("A");
  saves.schedule("A", "abc");
  saves.schedule("A", "abcd");
  const all = saves.flushAll();
  await Promise.resolve();
  expect(writes).toEqual(["ab"]);
  gate.resolve();
  expect(await first).toBe(true);
  expect(await all).toBe(true);
  expect(writes).toEqual(["ab", "abcd"]);
  expect(saves.has("A")).toBe(false);
});

test("failed drafts stay available for retry without rewriting successful notes", async () => {
  const calls: string[] = [];
  const errors: string[] = [];
  const saves = createNoteSaves(
    async (path) => {
      calls.push(path);
      if (path === "B" && !errors.length) throw new Error("disk full");
    },
    (path) => errors.push(path),
  );
  saves.schedule("A", "first");
  saves.schedule("B", "second");
  expect(await saves.flushAll()).toBe(false);
  expect(saves.has("B")).toBe(true);
  expect(await saves.flushAll()).toBe(true);
  expect(errors).toEqual(["B"]);
  expect(calls).toEqual(["A", "B", "B"]);
});

test("rename uses path boundaries", () => {
  expect(renamedPath("A/B/C.md", "A", "New")).toBe("New/B/C.md");
  expect(renamedPath("AB/C.md", "A", "New")).toBe("AB/C.md");
  expect(renamedPath("X.md", "X.md", "Y.md")).toBe("Y.md");
});

function apply(text: string, toggle = false, cursor = text.length) {
  const edit = listEdit(text, cursor, toggle);
  if (!edit) return null;
  return text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
}

test("continue lists and end empty items", () => {
  expect(apply("  - [x] done")).toBe("  - [x] done\n  - [ ] ");
  expect(apply("9) item")).toBe("9) item\n10) ");
  expect(apply("* item\n* ")).toBe("* item\n");
  expect(apply("- [ ] ")).toBe("");
  expect(apply("- item", false, 3)).toBeNull();
  expect(apply("~~~md\n- code")).toBeNull();
});

test("toggle only the task on the cursor line", () => {
  expect(apply("- [ ] a\n- [x] b", true, 2)).toBe("- [x] a\n- [x] b");
  expect(apply("1. [X] task", true)).toBe("1. [ ] task");
  expect(apply("plain text", true)).toBeNull();
});

test("debounced autosave writes the latest draft once without manual flush", async () => {
  const calls: string[] = [];
  const saves = createNoteSaves(
    async (_, value) => {
      calls.push(value);
    },
    () => {},
  );
  saves.schedule("A", "old");
  saves.schedule("A", "new");
  expect(calls).toEqual([]);
  await Bun.sleep(700);
  expect(calls).toEqual(["new"]);
  expect(saves.has("A")).toBe(false);
});

test("note drag helpers move notes across folders and detect drops outside window", () => {
  expect(moveNoteTargetPath("Inbox/Todo.md", "Projects")).toBe("Projects/Todo.md");
  expect(moveNoteTargetPath("Inbox/Todo.md", "")).toBe("Todo.md");
  expect(moveNoteTargetPath("Todo.md", "")).toBeNull();
  expect(moveNoteTargetPath("Inbox/Todo.md", "inbox")).toBeNull();

  const tabs = [
    { path: "a.md", name: "a", content: "", savedContent: "", modifiedAt: "" },
    { path: "b.md", name: "b", content: "", savedContent: "", modifiedAt: "" },
    { path: "c.md", name: "c", content: "", savedContent: "", modifiedAt: "" },
  ];
  expect(reorderTabs(tabs, "c.md", "a.md", "before").map((t) => t.path)).toEqual([
    "c.md",
    "a.md",
    "b.md",
  ]);
  expect(reorderTabs(tabs, "a.md", "b.md", "after").map((t) => t.path)).toEqual([
    "b.md",
    "a.md",
    "c.md",
  ]);

  const base = {
    dropEffect: "none",
    clientX: 100,
    clientY: 100,
    innerWidth: 800,
    innerHeight: 600,
    screenX: 200,
    screenY: 200,
    winScreenX: 100,
    winScreenY: 100,
    outerWidth: 820,
    outerHeight: 640,
  };
  expect(isDroppedOutsideWindow(base)).toBe(false);
  expect(isDroppedOutsideWindow({ ...base, dropEffect: "move", clientX: -20 })).toBe(false);
  expect(isDroppedOutsideWindow({ ...base, clientX: -12 })).toBe(true);
  expect(isDroppedOutsideWindow({ ...base, screenX: 1200 })).toBe(true);
});

test("findNoteByTarget resolves note names and nested relative paths case-insensitively", () => {
  const tree = [
    {
      path: "Guides",
      name: "Guides",
      isDir: true,
      modifiedAt: "",
      size: 0,
      children: [
        {
          path: "Guides/Quick Guide.md",
          name: "Quick Guide",
          isDir: false,
          modifiedAt: "",
          size: 10,
          children: [],
        },
      ],
    },
    {
      path: "Welcome.md",
      name: "Welcome",
      isDir: false,
      modifiedAt: "",
      size: 5,
      children: [],
    },
  ];
  expect(findNoteByTarget(tree, "Welcome")?.path).toBe("Welcome.md");
  expect(findNoteByTarget(tree, "quick guide.md")?.path).toBe("Guides/Quick Guide.md");
  expect(findNoteByTarget(tree, "guides\\quick guide")?.path).toBe("Guides/Quick Guide.md");
  expect(findNoteByTarget(tree, "missing")).toBeNull();
  expect(findNoteByTarget(tree, "   ")).toBeNull();
});

test("tokenizeMarkdown is lossless and highlights common Markdown syntax", () => {
  const sample = [
    "# Heading with **bold** and `code`",
    "",
    "See [[Welcome]] and [Docs](https://example.com) ==note== ~~old~~ *em* <u>under</u> #work",
    "- [ ] Open task",
    "- [x] Done task",
    "> Quote line",
    "---",
    "```ts",
    "const x = **not bold**; // [[not link]]",
    "```",
  ].join("\n");

  const tokens = tokenizeMarkdown(sample);
  expect(tokens.map((t) => t.text).join("")).toBe(sample);

  const kinds = new Set(tokens.map((t) => t.kind));
  expect(kinds.has("heading-mark")).toBe(true);
  expect(kinds.has("heading")).toBe(true);
  expect(kinds.has("bold")).toBe(true);
  expect(kinds.has("italic")).toBe(true);
  expect(kinds.has("underline")).toBe(true);
  expect(kinds.has("code")).toBe(true);
  expect(kinds.has("wikilink")).toBe(true);
  expect(kinds.has("link-text")).toBe(true);
  expect(kinds.has("link-url")).toBe(true);
  expect(kinds.has("highlight")).toBe(true);
  expect(kinds.has("strike")).toBe(true);
  expect(kinds.has("tag")).toBe(true);
  expect(kinds.has("task-open")).toBe(true);
  expect(kinds.has("task-done")).toBe(true);
  expect(kinds.has("quote-mark")).toBe(true);
  expect(kinds.has("quote-text")).toBe(true);
  expect(kinds.has("hr")).toBe(true);
  expect(kinds.has("code-fence")).toBe(true);
  expect(kinds.has("code-block")).toBe(true);
  expect(tokens.find((t) => t.text.includes("not bold"))?.kind).toBe("code-block");
});

test("noteFormat helpers support both .md and .mdx extensions", () => {
  expect(hasNoteExtension("Guide.md")).toBe(true);
  expect(hasNoteExtension("Docs/Intro.mdx")).toBe(true);
  expect(hasNoteExtension("Notes.txt")).toBe(false);
  expect(isMdxPath("Docs/Intro.mdx")).toBe(true);
  expect(isMdxPath("Guide.md")).toBe(false);
  expect(getNoteExtension("Docs/Intro.mdx")).toBe("mdx");
  expect(getNoteExtension("Guide.md")).toBe("md");
  expect(stripNoteExtension("Docs/Intro.mdx")).toBe("Docs/Intro");
  expect(stripNoteExtension("Guide.MD")).toBe("Guide");
  expect(ensureNoteExtension("Roadmap", "mdx")).toBe("Roadmap.mdx");
  expect(ensureNoteExtension("Roadmap.md", "mdx")).toBe("Roadmap.md");
});

test("MDX parser extracts frontmatter and imports and tokenizer handles MDX losslessly", () => {
  const mdx = [
    "---",
    "title: Roadmap",
    "status: active",
    "---",
    'import { Callout } from "./components"',
    "",
    "# Plan {version}",
    '<Callout type="tip" title="Heads up">Ship **fast**</Callout>',
    "<Widget />",
  ].join("\n");

  const parsed = parseMdxDocument(mdx);
  expect(parsed.frontmatter).toEqual([
    { key: "title", value: "Roadmap" },
    { key: "status", value: "active" },
  ]);
  expect(parsed.imports).toEqual(['import { Callout } from "./components"']);
  expect(parsed.body).toContain("# Plan {version}");

  const tokens = tokenizeMarkdown(mdx);
  expect(tokens.map((t) => t.text).join("")).toBe(mdx);
  const kinds = new Set(tokens.map((t) => t.kind));
  expect(kinds.has("frontmatter")).toBe(true);
  expect(kinds.has("mdx-import")).toBe(true);
  expect(kinds.has("mdx-tag")).toBe(true);
  expect(kinds.has("mdx-expr")).toBe(true);
});

test("noteTree helpers normalize prefs, filter by format, sort, flatten, and build templates", () => {
  expect(normalizeNoteTreePrefs({ sort: "invalid", format: "mdx", display: "list", showMeta: 1 })).toEqual({
    sort: "name-asc",
    format: "mdx",
    display: "list",
    showMeta: true,
  });

  const tree = [
    {
      path: "Beta.md",
      name: "Beta.md",
      isDir: false,
      modifiedAt: "2026-12-20T10:00:00Z",
      size: 512,
      children: [],
    },
    {
      path: "Docs",
      name: "Docs",
      isDir: true,
      modifiedAt: "2026-12-21T09:00:00Z",
      size: 0,
      children: [
        {
          path: "Docs/Intro.mdx",
          name: "Intro.mdx",
          isDir: false,
          modifiedAt: "2026-12-21T11:00:00Z",
          size: 2048,
          children: [],
        },
        {
          path: "Docs/Notes.md",
          name: "Notes.md",
          isDir: false,
          modifiedAt: "2026-12-19T08:00:00Z",
          size: 100,
          children: [],
        },
      ],
    },
    {
      path: "Empty",
      name: "Empty",
      isDir: true,
      modifiedAt: "2026-12-18T08:00:00Z",
      size: 0,
      children: [],
    },
  ];

  // Folders first and descending name sort
  const desc = filterAndSortTree(tree, "", "all", "name-desc");
  expect(desc.map((e) => e.path)).toEqual(["Empty", "Docs", "Beta.md"]);

  // Format filter hides empty folders and non-matching files
  const mdxOnly = filterAndSortTree(tree, "", "mdx", "name-asc");
  expect(mdxOnly.map((e) => e.path)).toEqual(["Docs"]);
  expect(mdxOnly[0].children.map((e) => e.path)).toEqual(["Docs/Intro.mdx"]);

  // Flatten sorted by recently modified
  const flat = flattenNotes(tree, "", "all", "modified-desc");
  expect(flat.map((x) => x.entry.path)).toEqual(["Docs/Intro.mdx", "Beta.md", "Docs/Notes.md"]);
  expect(flat[0].parentDir).toBe("Docs");
  expect(flat[1].parentDir).toBe("");

  expect(countAllNotes(tree)).toBe(3);
  expect(countNotesInEntry(tree[1])).toBe(2);
  expect(collectDirPaths(tree)).toEqual(["Docs", "Empty"]);

  expect(formatByteSize(512)).toBe("512 B");
  expect(formatByteSize(2048)).toBe("2.0 KB");
  const now = Date.parse("2026-12-21T12:00:00Z");
  expect(formatRelativeDate("2026-12-21T11:59:40Z", now)).toBe("now");
  expect(formatRelativeDate("2026-12-21T11:30:00Z", now)).toBe("30m");
  expect(formatRelativeDate("2026-12-21T09:00:00Z", now)).toBe("3h");

  expect(cleanTemplateTitle("Docs/Sprint Plan.mdx")).toBe("Sprint Plan");
  const mdxTpl = getNoteTemplate("doc-mdx");
  expect(mdxTpl?.ext).toBe("mdx");
  expect(mdxTpl?.build("Sprint Plan")).toContain("<Callout");
  expect(getNoteTemplate("meeting-md")?.build("Sync")).toContain("## Action Items");
});

function applyEditResult(text: string, edit: ReturnType<typeof applyInlineFormat>) {
  return {
    text: text.slice(0, edit.replaceStart) + edit.insert + text.slice(edit.replaceEnd),
    start: edit.selectStart,
    end: edit.selectEnd,
  };
}

test("textFormat toggles inline effects cleanly and detects nested active styles", () => {
  const base = "Toggle the sidebar now";
  const s = base.indexOf("the sidebar");
  const e = s + "the sidebar".length;

  // Wrap bold and keep inner words selected
  const bolded = applyEditResult(base, applyInlineFormat(base, s, e, "bold"));
  expect(bolded.text).toBe("Toggle **the sidebar** now");
  expect(bolded.text.slice(bolded.start, bolded.end)).toBe("the sidebar");
  expect(getActiveInlineFormats(bolded.text, bolded.start, bolded.end).bold).toBe(true);
  expect(getActiveInlineFormats(bolded.text, bolded.start, bolded.end).italic).toBe(false);

  // Stack highlight on top of bold
  const both = applyEditResult(bolded.text, applyInlineFormat(bolded.text, bolded.start, bolded.end, "highlight"));
  expect(both.text).toBe("Toggle **==the sidebar==** now");
  const activeBoth = getActiveInlineFormats(both.text, both.start, both.end);
  expect(activeBoth.bold).toBe(true);
  expect(activeBoth.highlight).toBe(true);

  // Toggle bold off while leaving highlight intact AND keeping inner words selected
  const onlyHl = applyEditResult(both.text, applyInlineFormat(both.text, both.start, both.end, "bold"));
  expect(onlyHl.text).toBe("Toggle ==the sidebar== now");
  expect(onlyHl.text.slice(onlyHl.start, onlyHl.end)).toBe("the sidebar");
  expect(getActiveInlineFormats(onlyHl.text, onlyHl.start, onlyHl.end).bold).toBe(false);
  expect(getActiveInlineFormats(onlyHl.text, onlyHl.start, onlyHl.end).highlight).toBe(true);

  // Unwrap when user selects markers too
  const unwrapOuter = applyEditResult(
    onlyHl.text,
    applyInlineFormat(onlyHl.text, onlyHl.start - 2, onlyHl.end + 2, "highlight"),
  );
  expect(unwrapOuter.text).toBe(base);
  expect(unwrapOuter.text.slice(unwrapOuter.start, unwrapOuter.end)).toBe("the sidebar");

  // Trailing whitespace is trimmed outside markers
  const spaced = applyEditResult("hello world", applyInlineFormat("hello world", 0, 6, "underline"));
  expect(spaced.text).toBe("<u>hello</u> world");

  // Clear formatting strips nested markers
  const dirty = "Say **==<u>hi</u>==**!";
  const cleared = applyEditResult(dirty, clearInlineFormatting(dirty, 4, dirty.length - 1));
  expect(cleared.text).toBe("Say hi!");

  // Italic vs bold-italic detection
  const bi = "***both***";
  const biActive = getActiveInlineFormats(bi, 3, 7);
  expect(biActive.bold).toBe(true);
  expect(biActive.italic).toBe(true);
});

test("textFormat applies line blocks, links, code blocks, case transforms, and clamps menu position", () => {
  // Headings replace existing heading level or toggle off
  const h2 = applyEditResult("# Title", applyLineBlock("# Title", 2, 7, "h2"));
  expect(h2.text).toBe("## Title");
  const plain = applyEditResult(h2.text, applyLineBlock(h2.text, 0, h2.text.length, "h2"));
  expect(plain.text).toBe("Title");

  // Multi-line bullet and task toggling
  const multi = "one\ntwo";
  const bullets = applyEditResult(multi, applyLineBlock(multi, 0, multi.length, "bullet"));
  expect(bullets.text).toBe("- one\n- two");
  const tasks = applyEditResult(bullets.text, applyLineBlock(bullets.text, 0, bullets.text.length, "task"));
  expect(tasks.text).toBe("- [ ] one\n- [ ] two");

  // Link selects placeholder URL
  const linked = applyEditResult("click docs", applyLinkFormat("click docs", 6, 10));
  expect(linked.text).toBe("click [docs](https://)");
  expect(linked.text.slice(linked.start, linked.end)).toBe("https://");

  // Code block wraps and toggles off
  const fenced = applyEditResult("const x = 1;", applyCodeBlockFormat("const x = 1;", 0, 12));
  expect(fenced.text).toBe("```\nconst x = 1;\n```");
  const unfenced = applyEditResult(fenced.text, applyCodeBlockFormat(fenced.text, fenced.start, fenced.end));
  expect(unfenced.text).toBe("const x = 1;");

  // Case transforms
  expect(transformTextCase("hello world", 0, 11, "upper").insert).toBe("HELLO WORLD");
  expect(transformTextCase("Hello WORLD", 0, 11, "lower").insert).toBe("hello world");
  expect(transformTextCase("toggle the sidebar", 0, 18, "title").insert).toBe("Toggle The Sidebar");

  // Menu position clamps and flips inside viewport
  expect(computeContextMenuPosition(100, 100, 240, 280, 1200, 800)).toEqual({ left: 100, top: 100 });
  const flipped = computeContextMenuPosition(1150, 760, 240, 280, 1200, 800);
  expect(flipped.left).toBe(952);
  expect(flipped.top).toBe(474);
});

test("cursor at index 0 with leading newline stays on line 1, and bare tasks/CRLF work", () => {
  expect(listEdit("\n- [ ] task", 0, true)).toBeNull();
  expect(applyLineBlock("\nhello", 0, 0, "h1").insert).toBe("");
  expect(applyLineBlock("- [ ]", 0, 5, "task").insert).toBe("");
  expect(applyCodeBlockFormat("```ts\r\nconst x = 1;\r\n```", 0, 24).insert).toBe("const x = 1;");
  expect(applyCodeBlockFormat("```ts\nconst x = 1;\n```", 6, 18)).toMatchObject({
    replaceStart: 0,
    replaceEnd: 22,
    insert: "const x = 1;",
  });
  expect(clearInlineFormatting("plain", 2, 2).insert).toBe("");
  expect(renamedPath("Work\\a.md", "Work/", "Archive/")).toBe("Archive/a.md");
  expect(moveNoteTargetPath("", "Docs")).toBeNull();
  expect(stripNoteExtension("  Note.mdx  ")).toBe("Note");
  expect(formatByteSize(1023.9 * 1024)).toBe("1.0 MB");

  const tokens = tokenizeMarkdown("import A from 'a';\r\n- [ ]\r\n---\r\nbody");
  expect(tokens.map((t) => t.text).join("")).toBe("import A from 'a';\r\n- [ ]\r\n---\r\nbody");
  expect(tokens.some((t) => t.kind === "mdx-import")).toBe(true);
  expect(tokens.some((t) => t.kind === "task-open")).toBe(true);

  const mdx = parseMdxDocument("```\n~~~\nimport NotAnImport from 'x';\n```\nbody");
  expect(mdx.imports).toEqual([]);
});
