import { expect, test } from "bun:test";
import { onDemand } from "../src/lib/onDemand";
import { createWriter } from "../src/lib/writer";
import { canReloadNoteTab } from "../src/lib/noteSaves";
import {
  hasVaultPath,
  projectTabs,
  projectTree,
  touches,
  unloadedTab,
} from "../src/lib/notesStore";
import type { VaultEntry } from "../src/types";

function entry(path: string, children?: VaultEntry[]): VaultEntry {
  return {
    path,
    name: path.split("/").at(-1)!,
    isDir: Boolean(children),
    modifiedAt: "",
    size: 0,
    children: children ?? [],
  };
}

test("rename collision checks include folders and nested notes without prefix matches", () => {
  const tree = [entry("A", [entry("A/file.md")]), entry("A2.md")];
  expect(hasVaultPath(tree, "A")).toBe(true);
  expect(hasVaultPath(tree, "A/file.md")).toBe(true);
  expect(hasVaultPath(tree, "A/file")).toBe(false);
  expect(hasVaultPath(tree, "A2/file.md")).toBe(false);
});

test("a failed folder move rolls back without undoing other edits", () => {
  const tree = [entry("A", [entry("A/file.md")]), entry("AB.md")];
  const tabs = [unloadedTab("A/file.md"), unloadedTab("AB.md")];
  const op = { from: "A", to: "B/New" };
  expect(touches(op, "a/file.md")).toBe(true);
  expect(touches(op, "AB.md")).toBe(false);
  const moved = projectTree(tree, op);
  expect(moved[1].children[0].children[0].path).toBe("B/New/file.md");
  expect(projectTabs(tabs, op)[0].path).toBe("B/New/file.md");
  const edited = [tabs[0], { ...tabs[1], unloaded: false, content: "new edit" }];
  expect(projectTabs(edited, null)[1].content).toBe("new edit");
  expect(projectTree(tree, null)[0].children[0].path).toBe("A/file.md");
  expect(projectTabs(edited, { from: "A" })).toEqual([edited[1]]);
  expect(projectTree(tree, { from: "A" })).toEqual([tree[1]]);
  expect(projectTree(tree, { to: "A/subfolder" })[0].children[1].isDir).toBe(true);
  expect(tree[0].children.length).toBe(1);
});

test("restored placeholders do not participate in background disk reads", () => {
  const tab = unloadedTab("Work/New.mdx");
  expect(tab.name).toBe("New");
  expect(canReloadNoteTab(tab, false)).toBe(false);
  expect(canReloadNoteTab({ ...tab, unloaded: false }, false)).toBe(true);
});

test("a failed on-demand view can be retried and concurrent callers share one load", async () => {
  const component = () => null;
  let attempts = 0;
  const view = onDemand(async () => {
    if (++attempts === 1) throw new Error("missing chunk");
    return component;
  });
  const first = view.preload();
  expect(view.preload()).toBe(first);
  await expect(first).rejects.toThrow("missing chunk");
  expect(await view.preload()).toBe(component);
  expect(attempts).toBe(2);
});

test("writes coalesce and flushing waits for the newest edit", async () => {
  const writes: number[] = [];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writer = createWriter(
    async (value: number) => {
      writes.push(value);
      if (value === 2) await wait;
    },
    () => {},
  );
  writer.schedule(1);
  writer.schedule(2);
  const first = writer.flush();
  writer.schedule(3);
  const second = writer.flush();
  expect(writes).toEqual([2]);
  release();
  await Promise.all([first, second]);
  expect(writes).toEqual([2, 3]);
  expect(writer.busy()).toBe(false);
});

test("a failed save stays pending until a successful retry", async () => {
  let attempts = 0;
  const writer = createWriter(
    async () => {
      if (++attempts === 1) throw Error("offline");
    },
    () => {},
  );
  writer.schedule("draft");
  await expect(writer.flush()).rejects.toThrow("offline");
  expect(writer.busy()).toBe(true);
  await writer.flush();
  expect(writer.busy()).toBe(false);
});
