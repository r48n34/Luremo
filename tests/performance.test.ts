import { expect, test } from "bun:test";
import { collectExitPendingItems } from "../src/lib/exitGuard";
import { createNoteSaves } from "../src/lib/noteSaves";
import { projectIndex } from "../src/lib/projectIndex";
import { latestRefresh } from "../src/lib/refresh";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("status bursts share one read and one trailing refresh", async () => {
  const first = deferred<number>();
  const seen: number[] = [];
  let reads = 0;
  const refresh = latestRefresh(
    () => (++reads === 1 ? first.promise : Promise.resolve(reads)),
    (value) => seen.push(value),
  );
  const start = refresh();
  for (let i = 0; i < 20; i++) expect(refresh()).toBe(start);
  first.resolve(1);
  expect(await start).toBe(2);
  expect(seen).toEqual([2]);
  expect(await refresh()).toBe(3);
});

test("stale failures do not erase a newer status", async () => {
  const first = deferred<number>();
  let calls = 0;
  const refresh = latestRefresh(
    () => (calls++ ? Promise.resolve(7) : first.promise),
    () => {},
  );
  const stale = refresh();
  const retry = refresh();
  first.reject(new Error("offline"));
  expect(await Promise.all([stale, retry])).toEqual([7, 7]);
});

test("a refresh detaches the old project walk and preserves its replacement", async () => {
  const first = deferred<string[]>();
  const next = deferred<string[]>();
  let walks = 0;
  const index = projectIndex(() => (++walks === 1 ? first.promise : next.promise));
  const prior = index.list("root");
  expect(index.list("root")).toBe(prior);
  index.invalidate("root");
  const latest = index.list("root");
  first.resolve(["deleted"]);
  await prior;
  expect(index.list("root")).toBe(latest);
  expect(walks).toBe(2);
  next.resolve(["new"]);
  expect(await latest).toEqual(["new"]);
});

test("queued drafts inherit the last successful version and stay protected", async () => {
  const first = deferred<string>();
  const writes: string[] = [];
  const dirty: boolean[] = [];
  const queue = createNoteSaves(
    async (_, content, version) => {
      writes.push(content + "/" + version);
      return writes.length === 1 ? first.promise : "v3";
    },
    () => {},
    (_, value) => dirty.push(value),
  );
  queue.schedule("Note", "a", "v1");
  const saving = queue.flush("Note");
  queue.schedule("Note", "b", "v1");
  const second = queue.flush("Note");
  queue.schedule("Note", "c", "v1");
  const last = queue.flushAll();
  expect(dirty).toEqual([true]);
  first.resolve("v2");
  expect(await Promise.all([saving, second, last])).toEqual([true, true, true]);
  expect(writes).toEqual(["a/v1", "c/v2"]);
  expect(dirty).toEqual([true, false]);
});

test("failed writes preserve the draft through retry", async () => {
  let attempts = 0;
  const dirty: boolean[] = [];
  const queue = createNoteSaves(
    async () => {
      if (++attempts === 1) throw Error("write failed");
      return "v2";
    },
    () => {},
    (_, value) => dirty.push(value),
  );
  queue.schedule("Note", "text", "v1");
  expect(await queue.flushAll()).toBe(false);
  expect(queue.has("Note")).toBe(true);
  expect(dirty).toEqual([true]);
  expect(await queue.flushAll()).toBe(true);
  expect(dirty).toEqual([true, false]);
});

test("exit waits for an undo queued behind an in-flight autosave", async () => {
  const first = deferred<string>();
  const writes: string[] = [];
  const queue = createNoteSaves(
    async (_, text) => {
      writes.push(text);
      return writes.length === 1 ? first.promise : "v3";
    },
    () => {},
  );
  const input = {
    tabs: [{ path: "A.md", name: "A", content: "original", savedContent: "original" }],
    hasPendingSave: queue.has,
    settingsSaving: false,
    settingsSaveFailed: false,
    syncConnected: false,
    pendingLocalChanges: 0,
  };
  queue.schedule("A.md", "edit", "v1");
  const writing = queue.flush("A.md");
  queue.schedule("A.md", "original", "v1");
  expect(collectExitPendingItems(input).unsavedNotes.map((note) => note.path)).toEqual(["A.md"]);
  first.resolve("v2");
  await writing;
  expect(await queue.flushAll()).toBe(true);
  expect(writes).toEqual(["edit", "original"]);
  expect(collectExitPendingItems(input).hasAny).toBe(false);
});

test("exit cannot silently skip unknown, active or unresolved sync work", () => {
  const input = {
    tabs: [],
    settingsSaving: false,
    settingsSaveFailed: false,
    syncConnected: true,
    pendingLocalChanges: 0,
  };
  expect(collectExitPendingItems(input).hasAny).toBe(false);
  for (const flag of [{ unknown: true }, { syncRunning: true }, { needsReview: 1 }]) {
    const summary = collectExitPendingItems({ ...input, ...flag });
    expect(summary.hasAny).toBe(true);
    expect(summary.syncNotice).toBeTruthy();
  }
});
