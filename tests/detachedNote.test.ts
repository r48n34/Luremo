import { expect, test } from "bun:test";
import {
  applyRemoteNoteDraft,
  applyRemoteNoteSave,
  applyRemoteNoteUpdate,
  canReloadNoteTab,
  createDraftBroadcaster,
  createNoteCloseHandler,
  createNoteSaves,
  hasVaultNoteUpdate,
  isSameNotePath,
  normalizeNotePath,
  overlayLiveDraft,
  shouldAcceptNoteRev,
  shouldApplyRemoteNoteEvent,
} from "../src/lib/noteSaves";
import capability from "../src-tauri/capabilities/note-window.json";
import type { NoteDocument, NoteDraftEvent, OpenTab } from "../src/types";

test("detached notes can finish closing after intercepting a close request", () => {
  expect(capability.windows).toEqual(["note-*"]);
  for (const action of ["close", "destroy", "minimize", "toggle-maximize"]) {
    expect(capability.permissions).toContain(`core:window:allow-${action}`);
  }
});

test("repeated close requests wait for the pending save and destroy once", async () => {
  const save = Promise.withResolvers<boolean>();
  let closed = 0;
  const close = createNoteCloseHandler(
    () => save.promise,
    async () => {
      closed++;
    },
    (message) => {
      throw new Error(message);
    },
  );
  const first = close();
  await close();
  expect(closed).toBe(0);
  save.resolve(true);
  await first;
  expect(closed).toBe(1);
});

test("save and native close failures allow a safe retry", async () => {
  let saves = 0;
  let attempts = 0;
  const errors: string[] = [];
  const close = createNoteCloseHandler(
    async () => ++saves > 1,
    async () => {
      if (++attempts === 1) throw new Error("window busy");
    },
    (message) => errors.push(message),
  );
  await close();
  expect(attempts).toBe(0);
  await close();
  await close();
  expect(saves).toBe(3);
  expect(attempts).toBe(2);
  expect(errors).toHaveLength(2);
});

test("note path normalization and vault-files-updated matching handle slashes and casing", () => {
  expect(normalizeNotePath("Work\\Sprint.MD")).toBe("work/sprint.md");
  expect(isSameNotePath("Work\\Sprint.md", "work/sprint.MD")).toBe(true);
  expect(isSameNotePath("Work/Sprint.md", "Work/Other.md")).toBe(false);

  expect(hasVaultNoteUpdate(["notes/Work/Sprint.md"], "Work\\sprint.md")).toBe(true);
  expect(hasVaultNoteUpdate(["notes/work/other.md"], "Work/Sprint.md")).toBe(false);
  expect(hasVaultNoteUpdate(["settings/app-settings.json"], "Work/Sprint.md")).toBe(false);
});

test("applyRemoteNoteUpdate updates clean matching tabs and preserves identity and drafts", () => {
  const baseTab: OpenTab = {
    path: "Work/Sprint.md",
    name: "Sprint",
    content: "v1",
    savedContent: "v1",
    version: "hash-1",
    modifiedAt: "2026-12-29T00:00:00Z",
    saveFailed: false,
  };
  const updatedDoc: NoteDocument = {
    path: "work\\sprint.md",
    name: "sprint",
    content: "v2 from detached window",
    version: "hash-2",
    modifiedAt: "2026-12-29T00:01:00Z",
  };

  // Updates clean matching tab while keeping canonical tab path/name
  const synced = applyRemoteNoteUpdate(baseTab, updatedDoc);
  expect(synced).toEqual({
    path: "Work/Sprint.md",
    name: "Sprint",
    content: "v2 from detached window",
    savedContent: "v2 from detached window",
    version: "hash-2",
    modifiedAt: "2026-12-29T00:01:00Z",
    saveFailed: false,
  });

  // Identical doc returns same reference to skip redundant renders
  expect(applyRemoteNoteUpdate(synced, updatedDoc)).toBe(synced);

  // Different note returns same reference
  expect(applyRemoteNoteUpdate(baseTab, { ...updatedDoc, path: "Work/Other.md" })).toBe(baseTab);

  // Dirty or save-failed tabs are never overwritten
  const dirtyTab: OpenTab = { ...baseTab, content: "unsaved edit" };
  expect(canReloadNoteTab(dirtyTab, false)).toBe(false);
  expect(applyRemoteNoteUpdate(dirtyTab, updatedDoc)).toBe(dirtyTab);

  const failedTab: OpenTab = { ...baseTab, saveFailed: true };
  expect(canReloadNoteTab(failedTab, false)).toBe(false);
  expect(applyRemoteNoteUpdate(failedTab, updatedDoc)).toBe(failedTab);

  expect(canReloadNoteTab(baseTab, true)).toBe(false);
  expect(canReloadNoteTab(baseTab, false)).toBe(true);

  // Ignore events originating from the same window or while a local save is pending
  expect(
    shouldApplyRemoteNoteEvent({ doc: updatedDoc, rev: 1, sourceWindow: "main" }, "main", false),
  ).toBe(false);
  expect(
    shouldApplyRemoteNoteEvent(
      { doc: updatedDoc, rev: 2, sourceWindow: "note-abc" },
      "main",
      true,
    ),
  ).toBe(false);
  expect(
    shouldApplyRemoteNoteEvent(
      { doc: updatedDoc, rev: 3, sourceWindow: "note-abc" },
      "main",
      false,
    ),
  ).toBe(true);
});

test("live draft sync mirrors edits instantaneously, orders revs, and rebases saves like VS Code", async () => {
  const baseTab: OpenTab = {
    path: "Work/Plan.md",
    name: "Plan",
    content: "initial",
    savedContent: "initial",
    version: "v1",
    modifiedAt: "2026-12-29T00:00:00Z",
    saveFailed: false,
  };

  // Monotonic per-note revision gating (case- and slash-insensitive)
  const revs = new Map<string, number>();
  expect(shouldAcceptNoteRev(revs, "Work/Plan.md", 2)).toBe(true);
  expect(shouldAcceptNoteRev(revs, "work\\plan.md", 2)).toBe(false);
  expect(shouldAcceptNoteRev(revs, "work\\plan.md", 1)).toBe(false);
  expect(shouldAcceptNoteRev(revs, "Work/Plan.md", 3)).toBe(true);

  // Live draft updates displayed content without altering disk savedContent or version
  const draft: NoteDraftEvent = {
    path: "work\\plan.md",
    name: "plan",
    content: "initial + live edit",
    baseVersion: "v1",
    dirty: true,
    rev: 4,
    sourceWindow: "note-1",
  };
  const mirrored = applyRemoteNoteDraft(baseTab, draft);
  expect(mirrored).toEqual({
    ...baseTab,
    content: "initial + live edit",
    dirtySource: "remote",
    saveFailed: false,
  });
  expect(applyRemoteNoteDraft(mirrored, draft)).toBe(mirrored);

  // Remote-owned draft adopts the committed save (prevents permanent divergence when a trailing throttled draft was cancelled)
  const olderSave: NoteDocument = {
    path: "Work/Plan.md",
    name: "Plan",
    content: "initial + older",
    version: "v2",
    modifiedAt: "2026-12-29T00:01:00Z",
  };
  const remoteConverged = applyRemoteNoteSave(mirrored, olderSave);
  expect(remoteConverged).toEqual({
    ...mirrored,
    content: "initial + older",
    savedContent: "initial + older",
    version: "v2",
    modifiedAt: "2026-12-29T00:01:00Z",
    dirtySource: undefined,
  });

  // Locally edited draft rebases savedContent/version without clobbering local edits
  const localDirty: OpenTab = {
    ...baseTab,
    content: "initial + local edit",
    dirtySource: "local",
  };
  const rebased = applyRemoteNoteSave(localDirty, olderSave);
  expect(rebased).toEqual({
    ...localDirty,
    savedContent: "initial + older",
    version: "v2",
    modifiedAt: "2026-12-29T00:01:00Z",
  });

  // Clean tab updates both content and savedContent on save
  const cleanSaved = applyRemoteNoteSave(baseTab, olderSave);
  expect(cleanSaved.content).toBe("initial + older");
  expect(cleanSaved.savedContent).toBe("initial + older");
  expect(cleanSaved.version).toBe("v2");
  expect(applyRemoteNoteSave(cleanSaved, olderSave)).toBe(cleanSaved);

  // Newly opened window overlays matching dirty draft and ignores stale baseVersion
  const diskDoc: NoteDocument = {
    path: "Work/Plan.md",
    name: "Plan",
    content: "initial",
    version: "v1",
    modifiedAt: "2026-12-29T00:00:00Z",
  };
  expect(overlayLiveDraft(diskDoc, draft).content).toBe("initial + live edit");
  expect(overlayLiveDraft(diskDoc, draft).savedContent).toBe("initial");
  expect(overlayLiveDraft(diskDoc, draft).dirtySource).toBe("remote");
  expect(overlayLiveDraft(diskDoc, { ...draft, baseVersion: "v0" }).content).toBe("initial");
  expect(overlayLiveDraft(diskDoc, { ...draft, dirty: false }).content).toBe("initial");

  // Leading-edge broadcaster sends first edit immediately and coalesces burst edits
  const sent: string[] = [];
  const broadcaster = createDraftBroadcaster((_, content) => sent.push(content), 30);
  broadcaster.schedule("Work/Plan.md", "a", "v1", true);
  broadcaster.schedule("Work/Plan.md", "ab", "v1", true);
  broadcaster.schedule("Work/Plan.md", "abc", "v1", true);
  expect(sent).toEqual(["a"]);
  await Bun.sleep(45);
  expect(sent).toEqual(["a", "abc"]);
  broadcaster.dispose();

  // createNoteSaves matches paths case- and slash-insensitively across all operations
  const writes: Array<{ content: string; version?: string }> = [];
  const dirtyFlags: boolean[] = [];
  const saves = createNoteSaves(
    async (_, content, version) => {
      writes.push({ content, version });
    },
    () => {},
    (_, dirty) => dirtyFlags.push(dirty),
  );
  saves.schedule("Work/Plan.md", "draft 1", "v1");
  expect(saves.has("work\\plan.md")).toBe(true);
  saves.cancel("WORK\\PLAN.MD");
  expect(saves.has("Work/Plan.md")).toBe(false);
  expect(dirtyFlags).toEqual([true, false]);

  saves.schedule("Work/Plan.md", "draft 2", "v1");
  saves.rebaseVersion("work\\plan.md", "v2");
  expect(await saves.flush("WORK\\PLAN.md")).toBe(true);
  expect(writes).toEqual([{ content: "draft 2", version: "v2" }]);
});
