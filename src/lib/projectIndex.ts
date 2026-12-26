// Share the walk while a file filter is being typed or briefly cleared.
// A refresh or deletion detaches the old request immediately.
export function projectIndex(read: (root: string) => Promise<string[]>) {
  const pending = new Map<string, Promise<string[]>>();
  return {
    invalidate(root: string) {
      pending.delete(root);
    },
    list(root: string) {
      const existing = pending.get(root);
      if (existing) return existing;
      const result = read(root).finally(() => {
        if (pending.get(root) === result) pending.delete(root);
      });
      pending.set(root, result);
      return result;
    },
  };
}
