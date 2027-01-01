// One writer per file. A newer snapshot supersedes any queued (but not active) write.
export function createWriter<T>(
  save: (value: T) => Promise<unknown>,
  onError: (error: unknown) => void,
  delay = 250,
) {
  let pending: { value: T } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;

  async function drain() {
    while (pending) {
      const job = pending;
      pending = undefined;
      try {
        await save(job.value);
      } catch (error) {
        // Never let a failed old write displace a newer edit.
        if (pending) continue;
        pending = job;
        throw error;
      }
    }
  }

  function flush(): Promise<void> {
    clearTimeout(timer);
    if (active) return active.then(() => (pending ? flush() : undefined));
    if (!pending) return Promise.resolve();
    active = drain().finally(() => {
      active = undefined;
    });
    return active;
  }

  return {
    flush,
    busy: () => Boolean(active || pending),
    schedule(value: T) {
      pending = { value };
      clearTimeout(timer);
      timer = setTimeout(() => void flush().catch(onError), delay);
    },
  };
}
