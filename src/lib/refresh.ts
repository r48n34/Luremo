// Collapse a burst of refreshes into one active read and one trailing read.
// A result superseded by a newer request must never reach the UI.
export function latestRefresh<T>(read: () => Promise<T>, apply: (value: T) => void) {
  let running: Promise<T> | undefined;
  let again = false;
  async function drain(): Promise<T> {
    try {
      for (;;) {
        again = false;
        try {
          const value = await read();
          if (!again) {
            apply(value);
            return value;
          }
        } catch (error) {
          if (!again) throw error;
        }
      }
    } finally {
      running = undefined;
    }
  }
  return () => {
    if (running) again = true;
    return (running ??= drain());
  };
}
