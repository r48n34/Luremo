import { beforeEach, expect, test } from "bun:test";
import {
  normalizeNoteTabs,
  readNoteTabs,
  resolveNoteTabRestorePlan,
  saveVaultNoteTabs,
} from "../src/lib/noteTabs";
import type { VaultEntry } from "../src/types";

const store = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, value);
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => {
    store.clear();
  },
};

function file(path: string, name: string): VaultEntry {
  return { path, name, isDir: false, modifiedAt: "", size: 0, children: [] };
}

function folder(path: string, name: string, children: VaultEntry[]): VaultEntry {
  return { path, name, isDir: true, modifiedAt: "", size: 0, children };
}

const tree: VaultEntry[] = [
  file("Welcome.md", "Welcome"),
  folder("work", "work", [file("work/Sprint.md", "Sprint"), file("work/Notes.mdx", "Notes")]),
  file("Ideas.md", "Ideas"),
];

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, "localStorage", {
    value: mockLocalStorage,
    configurable: true,
  });
});

test("normalizeNoteTabs filters invalid entries, deduplicates paths, and fixes activePath", () => {
  const normalized = normalizeNoteTabs({
    "": { paths: ["Welcome.md"], activePath: "Welcome.md" },
    "C:\\Vault": {
      paths: ["work/Sprint.md", "not-a-note.txt", "", 42, "work/Sprint.md", "Ideas.md"],
      activePath: "missing.md",
    },
    "C:\\Empty": {
      paths: [],
      activePath: "Welcome.md",
    },
    "C:\\Bad": "nope",
  });

  expect(normalized).toEqual({
    "C:\\Vault": {
      paths: ["work/Sprint.md", "Ideas.md"],
      activePath: "work/Sprint.md",
    },
    "C:\\Empty": {
      paths: [],
      activePath: null,
    },
  });
});

test("saveVaultNoteTabs persists per-vault state independently", () => {
  saveVaultNoteTabs("vault-a", ["Ideas.md", "Welcome.md"], "Welcome.md");
  saveVaultNoteTabs("vault-b", ["work/Sprint.md"], "work/Sprint.md");
  saveVaultNoteTabs("vault-a", [], null);

  expect(readNoteTabs()).toEqual({
    "vault-a": { paths: [], activePath: null },
    "vault-b": { paths: ["work/Sprint.md"], activePath: "work/Sprint.md" },
  });
});

test("resolveNoteTabRestorePlan preserves order, handles active fallback, and respects toggle", () => {
  // Toggle off -> default Welcome/first note behavior
  expect(
    resolveNoteTabRestorePlan(
      tree,
      { paths: ["Ideas.md", "work/Sprint.md"], activePath: "work/Sprint.md" },
      false,
    ),
  ).toEqual({ mode: "default" });

  // Never saved for this vault -> default behavior
  expect(resolveNoteTabRestorePlan(tree, undefined, true)).toEqual({ mode: "default" });

  // Explicitly closed all tabs -> restore empty tabs
  expect(resolveNoteTabRestorePlan(tree, { paths: [], activePath: null }, true)).toEqual({
    mode: "restore",
    paths: [],
    activePath: null,
  });

  // Restore existing tabs in saved order, skipping deleted notes, case-insensitively matching canonical paths
  expect(
    resolveNoteTabRestorePlan(
      tree,
      {
        paths: ["ideas.md", "deleted.md", "work/notes.mdx", "Ideas.md"],
        activePath: "work/notes.mdx",
      },
      true,
    ),
  ).toEqual({
    mode: "restore",
    paths: ["Ideas.md", "work/Notes.mdx"],
    activePath: "work/Notes.mdx",
  });

  // Active tab deleted externally -> fall back to first surviving tab
  expect(
    resolveNoteTabRestorePlan(
      tree,
      { paths: ["work/Sprint.md", "deleted.md"], activePath: "deleted.md" },
      true,
    ),
  ).toEqual({
    mode: "restore",
    paths: ["work/Sprint.md"],
    activePath: "work/Sprint.md",
  });

  // All previously open notes deleted externally -> fall back to default
  expect(
    resolveNoteTabRestorePlan(tree, { paths: ["deleted-1.md", "deleted-2.md"], activePath: "deleted-1.md" }, true),
  ).toEqual({ mode: "default" });
});
