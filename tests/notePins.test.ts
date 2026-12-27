import { expect, test } from "bun:test";
import { normalizeNotePins, toggleNotePin, updateNotePins } from "../src/lib/notePins";
import { filterAndSortTree } from "../src/lib/noteTree";

test("pins follow note and folder moves and deletes within their own vault", () => {
  const pins = normalizeNotePins({
    A: ["docs/a.md", "docs/a.md", "docs/b.mdx", "docs2/c.md", null, "ignore.png"],
    B: ["docs/a.md"],
  });
  expect(pins.A).toEqual(["docs/a.md", "docs/b.mdx", "docs2/c.md"]);
  const moved = updateNotePins(pins, "A", "docs", "archive/docs");
  const renamed = updateNotePins(moved, "A", "archive/docs/a.md", "draft.md");
  expect(renamed.A).toEqual(["draft.md", "archive/docs/b.mdx", "docs2/c.md"]);
  const removed = updateNotePins(renamed, "A", "archive");
  expect(removed).toEqual({ A: ["draft.md", "docs2/c.md"], B: ["docs/a.md"] });
  expect(toggleNotePin(toggleNotePin(removed, "A", "new.md"), "A", "new.md")).toEqual(removed);
});

test("pinned notes sort first within their folder and respect search", () => {
  const files = ["z", "b", "a"].map((name) => ({
    name,
    path: `docs/${name}.md`,
    isDir: false,
    size: 0,
    modifiedAt: "",
    children: [],
  }));
  const tree = [{ ...files[0], path: "docs", name: "docs", isDir: true, children: files }];
  const list = (q: string) =>
    filterAndSortTree(tree, q, "all", "name-asc", {}, new Set(["docs/z.md"]))[0].children.map(
      (item) => item.name,
    );
  expect(list("")).toEqual(["z", "a", "b"]);
  expect(list("a")).toEqual(["a"]);
});
