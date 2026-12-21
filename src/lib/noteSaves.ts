interface Draft {
  content: string;
  timer?: ReturnType<typeof setTimeout>;
  previous?: Promise<boolean>;
  writing?: Promise<boolean>;
}

export function createNoteSaves(
  write: (path: string, content: string) => Promise<void>,
  onError: (path: string, error: unknown) => void,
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
        await write(path, draft.content);
        if (drafts.get(path) === draft) drafts.delete(path);
        return true;
      } catch (error) {
        draft.writing = undefined;
        if (drafts.get(path) === draft) onError(path, error);
        return false;
      }
    })();
    return draft.writing;
  }

  function schedule(path: string, content: string) {
    const old = drafts.get(path);
    clearTimeout(old?.timer);
    drafts.set(path, {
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

export function renamedPath(path: string, from: string, to: string) {
  const normPath = path.replace(/\\/g, "/");
  const normFrom = from.replace(/\\/g, "/").replace(/\/+$/, "");
  const normTo = to.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normFrom) return path;
  return normPath === normFrom || normPath.startsWith(normFrom + "/")
    ? normTo + normPath.slice(normFrom.length)
    : path;
}
