import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OpenTab, VaultEntry } from "../types";
import { api } from "./tauri";
import { createNoteSaves, createDraftBroadcaster, isSameNotePath, renamedPath } from "./noteSaves";
import { isSameOrDescendantPath, noteFileName } from "./noteDrag";
import { stripNoteExtension } from "./noteFormat";

export type TreeChange = { from?: string; to?: string };

export function touches(change: TreeChange | null, path: string) {
  return !!change && [change.from, change.to].some((p) => p && isSameOrDescendantPath(p, path));
}

export function hasVaultPath(entries: VaultEntry[], path: string): boolean {
  return entries.some(
    (entry) =>
      entry.path === path ||
      (entry.isDir && path.startsWith(entry.path + "/") && hasVaultPath(entry.children, path)),
  );
}

export function unloadedTab(path: string): OpenTab {
  return {
    path,
    name: stripNoteExtension(noteFileName(path)),
    unloaded: true,
    content: "",
    savedContent: "",
    version: "",
    modifiedAt: "",
  };
}

export function projectTabs(tabs: OpenTab[], change: TreeChange | null) {
  if (!change?.from) return tabs;
  const { from, to } = change;
  return tabs.flatMap((tab) => {
    if (tab.path !== from && !tab.path.startsWith(from + "/")) return [tab];
    if (!to) return [];
    const path = renamedPath(tab.path, from, to);
    return [{ ...tab, path, name: stripNoteExtension(noteFileName(path)) }];
  });
}

export function projectTree(tree: VaultEntry[], change: TreeChange | null): VaultEntry[] {
  if (!change) return tree;
  const { from, to } = change;
  let source: VaultEntry | undefined;
  function remove(entries: VaultEntry[]): VaultEntry[] {
    return entries.flatMap((entry) => {
      if (entry.path === from) {
        source = entry;
        return [];
      }
      return entry.isDir ? [{ ...entry, children: remove(entry.children) }] : [entry];
    });
  }
  const remaining = from ? remove(tree) : tree;
  if (!to) return remaining;
  if (from && !source) return tree;
  function move(entry: VaultEntry): VaultEntry {
    const path = renamedPath(entry.path, from!, to!);
    const leaf = noteFileName(path);
    return {
      ...entry,
      path,
      name: entry.isDir ? leaf : stripNoteExtension(leaf),
      children: entry.children.map(move),
    };
  }
  function insert(entries: VaultEntry[], parts: string[], parent = ""): VaultEntry[] {
    const [name, ...rest] = parts;
    const path = parent + name;
    const existing = entries.find((e) => e.path === path);
    if (existing && !rest.length) return entries;
    const folder = existing ?? { name, path, children: [], modifiedAt: "", size: 0, isDir: true };
    const next = rest.length
      ? { ...folder, children: insert(folder.children, rest, path + "/") }
      : source
        ? move(source)
        : folder;
    return existing ? entries.map((e) => (e === existing ? next : e)) : [...entries, next];
  }
  return insert(remaining, to.split("/"));
}

export function useNotesStore(
  notify: (kind: "error", text: string) => void,
  queueStatus: () => void,
) {
  const [vaultTree, setVaultTree] = useState<VaultEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [hydratedTabsVault, setHydratedTabsVault] = useState<string | null>(null);
  const selection = useRef(0);
  const openingPath = useRef<string | null>(null);
  const treeRead = useRef(0);
  const [searchingNotes, setSearchingNotes] = useState(false);
  const tabsRef = useRef<OpenTab[]>([]);
  const [activeNotePath, setActiveNotePath] = useState<string | null>(null);
  // Input can arrive before passive effects run on a newly mounted editor.
  useLayoutEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  const [change, setChange] = useState<TreeChange | null>(null);
  const changing = useRef<TreeChange | null>(null);
  const visibleTree = useMemo(() => projectTree(vaultTree, change), [vaultTree, change]);
  const visibleTabs = useMemo(() => projectTabs(tabs, change), [tabs, change]);

  const saves = useMemo(
    () =>
      createNoteSaves(
        async (path, content, version) => {
          const saved = await api.saveNote(path, content, version);
          setTabs((prev) =>
            prev.map((t) =>
              t.path === path
                ? {
                    ...t,
                    savedContent: content,
                    version: saved.version,
                    modifiedAt: saved.modifiedAt,
                    dirtySource: t.content === content ? undefined : t.dirtySource,
                    saveFailed: false,
                  }
                : t,
            ),
          );
          queueStatus();
          return saved.version;
        },
        (path, error) => {
          setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, saveFailed: true } : t)));
          notify("error", `Could not save ${path}: ${String(error)}`);
        },
        api.markNoteDirty,
      ),
    [notify, queueStatus],
  );

  const lastNoteRevRef = useRef<Map<string, number>>(new Map());
  const draftBroadcaster = useMemo(
    () =>
      createDraftBroadcaster((path, content, baseVersion, dirty) => {
        void api.syncNoteDraft(path, content, baseVersion, dirty).catch(() => undefined);
      }),
    [],
  );
  useEffect(() => () => draftBroadcaster.dispose(), [draftBroadcaster]);

  const saveNoteNow = useCallback(
    (path: string) => {
      if (saves.has(path)) {
        void saves.flush(path);
        return;
      }
      const tab = tabsRef.current.find((t) => isSameNotePath(t.path, path));
      if (tab && tab.content !== tab.savedContent) {
        draftBroadcaster.cancel(tab.path);
        saves.schedule(tab.path, tab.content, tab.version);
        void saves.flush(tab.path);
      }
    },
    [draftBroadcaster, saves],
  );

  const flushAllDirtyTabs = useCallback(async () => {
    for (const tab of tabsRef.current) {
      if (tab.content !== tab.savedContent && !saves.has(tab.path)) {
        draftBroadcaster.cancel(tab.path);
        saves.schedule(tab.path, tab.content, tab.version);
      }
    }
    return saves.flushAll();
  }, [draftBroadcaster, saves]);

  useEffect(() => {
    const flush = () => void saves.flushAll();
    window.addEventListener("blur", flush);
    return () => window.removeEventListener("blur", flush);
  }, [saves]);

  return {
    vaultTree,
    setVaultTree,
    tabs,
    setTabs,
    hydratedTabsVault,
    setHydratedTabsVault,
    selection,
    openingPath,
    treeRead,
    searchingNotes,
    setSearchingNotes,
    tabsRef,
    activeNotePath,
    setActiveNotePath,
    saves,
    saveNoteNow,
    lastNoteRevRef,
    draftBroadcaster,
    flushAllDirtyTabs,
    change,
    setChange,
    changing,
    visibleTree,
    visibleTabs,
  };
}
