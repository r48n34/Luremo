import { expect, test } from "bun:test";
import { createNoteSaves, renamedPath } from "../src/lib/noteSaves";
import { listEdit } from "../src/lib/listEditing";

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
