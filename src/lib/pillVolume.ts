export interface OutputVolume {
  level: number;
  muted: boolean;
}

// Keep one request in flight and merge drag events into the next write.
export function createVolumeControl(
  request: (change: Partial<OutputVolume>) => Promise<[number, boolean]>,
  apply: (value: OutputVolume | null) => void,
) {
  let busy = false;
  let pending: Partial<OutputVolume> | undefined;

  return async function update(change?: Partial<OutputVolume>) {
    if (busy) {
      if (change) pending = { ...pending, ...change };
      return;
    }
    busy = true;
    try {
      let next = change ?? {};
      for (;;) {
        try {
          const [level, muted] = await request(next);
          if (!pending) apply({ level, muted });
        } catch {
          if (!pending) apply(null);
        }
        if (!pending) break;
        next = pending;
        pending = undefined;
      }
    } finally {
      busy = false;
    }
  };
}
