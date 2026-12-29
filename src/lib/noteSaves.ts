import type { NoteDocument, NoteDraftEvent, NoteUpdatedEvent, OpenTab } from "../types";

interface Draft {
  version?: string;
  content: string;
  timer?: ReturnType<typeof setTimeout>;
  previous?: Promise<boolean>;
  writing?: Promise<boolean>;
}

export function createNoteSaves(
  write: (path: string, content: string, version?: string) => Promise<void | string>,
  onError: (path: string, error: unknown) => void,
  onDirty?: (path: string, dirty: boolean) => void,
) {
  const drafts = new Map<string, Draft>();

  async function flush(path: string): Promise<boolean> {
    const draft = drafts.get(path);
    if (!draft) return true;
    clearTimeout(draft.timer);
    if (draft.writing) return draft.writing;

    // Later edits wait for the previous write, even if it failed.
    const previous = draft.previous;
    draft.writing = (async () => {
      if (previous) {
        await previous;
        if (drafts.get(path) !== draft) return true;
      }
      try {
        const version = await write(path, draft.content, draft.version);
        const latest = drafts.get(path);
        if (latest === draft) {
          drafts.delete(path);
          onDirty?.(path, false);
        } else if (latest && version) {
          // An edit queued during a write builds on the version just committed.
          latest.version = version;
        }
        return true;
      } catch (error) {
        draft.writing = undefined;
        if (drafts.get(path) === draft) onError(path, error);
        return false;
      }
    })();
    return draft.writing;
  }

  function schedule(path: string, content: string, version?: string) {
    const old = drafts.get(path);
    clearTimeout(old?.timer);
    if (!old) onDirty?.(path, true);
    drafts.set(path, {
      version: old?.version ?? version,
      content,
      previous: old?.writing ?? old?.previous,
      timer: setTimeout(() => void flush(path), 600),
    });
  }

  function cancel(path: string) {
    const draft = drafts.get(path);
    if (!draft || draft.writing) return;
    clearTimeout(draft.timer);
    drafts.delete(path);
    onDirty?.(path, false);
  }

  function rebaseVersion(path: string, version: string) {
    const draft = drafts.get(path);
    if (!draft || draft.writing) return;
    draft.version = version;
  }

  return {
    schedule,
    flush,
    cancel,
    rebaseVersion,
    has: (path: string) => drafts.has(path),
    async flushAll() {
      const results = await Promise.all(Array.from(drafts.keys(), flush));
      return results.every(Boolean) && drafts.size === 0;
    },
  };
}

interface QueuedDraftBroadcast {
  path: string;
  content: string;
  baseVersion: string;
  dirty: boolean;
}

/**
 * Leading-edge throttle for live cross-window draft mirroring:
 * the first edit goes out immediately (0ms), while rapid key bursts coalesce at ~60fps
 * with a trailing send so every window always converges to the exact latest buffer.
 */
export function createDraftBroadcaster(
  send: (path: string, content: string, baseVersion: string, dirty: boolean) => void,
  intervalMs = 16,
) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const lastSentAt = new Map<string, number>();
  const pending = new Map<string, QueuedDraftBroadcast>();

  const schedule = (path: string, content: string, baseVersion: string, dirty: boolean) => {
    const key = normalizeNotePath(path);
    const now = Date.now();
    const prevSent = lastSentAt.get(key) ?? 0;
    const elapsed = now - prevSent;

    if (elapsed >= intervalMs && !timers.has(key)) {
      lastSentAt.set(key, now);
      send(path, content, baseVersion, dirty);
      return;
    }

    pending.set(key, { path, content, baseVersion, dirty });
    if (timers.has(key)) return;

    const wait = Math.max(0, intervalMs - elapsed);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        const item = pending.get(key);
        if (!item) return;
        pending.delete(key);
        lastSentAt.set(key, Date.now());
        send(item.path, item.content, item.baseVersion, item.dirty);
      }, wait),
    );
  };

  const cancel = (path: string) => {
    const key = normalizeNotePath(path);
    const timer = timers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(key);
    }
    pending.delete(key);
  };

  const dispose = () => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    pending.clear();
  };

  return { schedule, cancel, dispose };
}

export function createNoteCloseHandler(
  flush: () => Promise<boolean>,
  destroy: () => Promise<void>,
  report: (message: string) => void,
) {
  let closing = false;
  return async () => {
    if (closing) return;
    closing = true;
    try {
      if (!(await flush())) {
        report("Could not save note before closing. Fix the error and try again.");
        return;
      }
      await destroy();
    } catch (err) {
      report(`Could not close the note window: ${String(err)}`);
    } finally {
      closing = false;
    }
  };
}

export function renamedPath(path: string, from: string, to: string) {
  const normPath = path.replace(/\\/g, "/");
  const normFrom = from.replace(/\\/g, "/").replace(/\/+$/, "");
  const normTo = to.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normFrom) return path;
  return normPath === normFrom || normPath.startsWith(normFrom + "/")
    ? normTo + normPath.slice(normFrom.length)
    : path;
}

export function normalizeNotePath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

export function isSameNotePath(a: string, b: string): boolean {
  return normalizeNotePath(a) === normalizeNotePath(b);
}

export function hasVaultNoteUpdate(paths: readonly string[], notePath: string): boolean {
  const target = normalizeNotePath("notes/" + notePath);
  return paths.some((p) => normalizeNotePath(p) === target);
}

export function canReloadNoteTab(
  tab: Pick<OpenTab, "content" | "savedContent" | "saveFailed">,
  hasPendingSave: boolean,
): boolean {
  return !hasPendingSave && !tab.saveFailed && tab.content === tab.savedContent;
}

export function shouldApplyRemoteNoteEvent(
  event: NoteUpdatedEvent,
  currentWindowLabel: string,
  hasPendingSave: boolean,
): boolean {
  return event.sourceWindow !== currentWindowLabel && !hasPendingSave;
}

export function applyRemoteNoteUpdate(tab: OpenTab, doc: NoteDocument): OpenTab {
  if (!isSameNotePath(tab.path, doc.path)) return tab;
  if (!canReloadNoteTab(tab, false)) return tab;
  if (
    tab.version === doc.version &&
    tab.content === doc.content &&
    tab.modifiedAt === doc.modifiedAt
  ) {
    return tab;
  }
  return {
    ...tab,
    content: doc.content,
    savedContent: doc.content,
    version: doc.version,
    modifiedAt: doc.modifiedAt,
    saveFailed: false,
  };
}

export function shouldAcceptNoteRev(
  lastRevs: Map<string, number>,
  path: string,
  rev: number,
): boolean {
  const key = normalizeNotePath(path);
  const prev = lastRevs.get(key) ?? 0;
  if (rev <= prev) return false;
  lastRevs.set(key, rev);
  return true;
}

export function applyRemoteNoteDraft(tab: OpenTab, draft: NoteDraftEvent): OpenTab {
  if (!isSameNotePath(tab.path, draft.path)) return tab;
  if (tab.content === draft.content && !tab.saveFailed) return tab;
  return {
    ...tab,
    content: draft.content,
    saveFailed: false,
  };
}

export function applyRemoteNoteSave(tab: OpenTab, doc: NoteDocument): OpenTab {
  if (!isSameNotePath(tab.path, doc.path)) return tab;
  const wasClean = tab.content === tab.savedContent;
  const nextContent = wasClean ? doc.content : tab.content;
  if (
    tab.content === nextContent &&
    tab.savedContent === doc.content &&
    tab.version === doc.version &&
    tab.modifiedAt === doc.modifiedAt &&
    !tab.saveFailed
  ) {
    return tab;
  }
  return {
    ...tab,
    content: nextContent,
    savedContent: doc.content,
    version: doc.version,
    modifiedAt: doc.modifiedAt,
    saveFailed: false,
  };
}

export function overlayLiveDraft(doc: NoteDocument, draft: NoteDraftEvent | null): OpenTab {
  const content =
    draft && draft.dirty && draft.baseVersion === doc.version ? draft.content : doc.content;
  return {
    path: doc.path,
    name: doc.name,
    content,
    savedContent: doc.content,
    version: doc.version,
    modifiedAt: doc.modifiedAt,
  };
}
