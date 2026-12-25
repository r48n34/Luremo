// A refresh or tab close invalidates outstanding reads, even if the same path reopens.
export class PreviewReads {
  private pending = new Map<string, symbol>();

  begin(key: string) {
    if (this.pending.has(key)) return;
    const token = Symbol();
    this.pending.set(key, token);
    return () => {
      if (this.pending.get(key) !== token) return false;
      this.pending.delete(key);
      return true;
    };
  }

  retain(keys: Set<string>) {
    for (const key of this.pending.keys()) {
      if (!keys.has(key)) this.pending.delete(key);
    }
  }
}

// File names such as "constructor" can also be inherited object properties.
export function cachedPreview<T>(cache: Record<string, T>, path: string) {
  return Object.hasOwn(cache, path) ? cache[path] : null;
}

export function retainEntries<T>(cache: Record<string, T>, keys: Set<string>) {
  const stale = Object.keys(cache).filter((key) => !keys.has(key));
  if (!stale.length) return cache;
  const next = { ...cache };
  for (const key of stale) delete next[key];
  return next;
}
