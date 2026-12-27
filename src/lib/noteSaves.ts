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

  return {
    schedule,
    flush,
    has: (path: string) => drafts.has(path),
    async flushAll() {
      const results = await Promise.all(Array.from(drafts.keys(), flush));
      return results.every(Boolean) && drafts.size === 0;
    },
  };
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
