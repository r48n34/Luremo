import type { ScreenshotConfig } from "../types";

export type EditableScreenshotSettings = Partial<Omit<ScreenshotConfig, "hotkeys" | "lastRegion">>;

// Serialize writes, including a final save when leaving the Screenshots page.
export function createScreenshotSettings(
  initial: ScreenshotConfig,
  save: (config: ScreenshotConfig) => Promise<ScreenshotConfig>,
  publish: (config: ScreenshotConfig) => void,
  onError: (error: unknown) => void,
) {
  let current = initial;
  let confirmed = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<boolean> | undefined;
  let dirty = false;

  function flush(): Promise<boolean> {
    clearTimeout(timer);
    if (!dirty) return pending ?? Promise.resolve(true);
    dirty = false;
    const snapshot = current;
    const write = async () => {
      let success = true;
      try {
        confirmed = await save(snapshot);
      } catch (error) {
        success = false;
        onError(error);
      }
      if (pending === task) {
        pending = undefined;
        if (!dirty) {
          // Native capture and hotkey changes are saved independently.
          current = { ...confirmed, hotkeys: current.hotkeys, lastRegion: current.lastRegion };
          publish(current);
        }
      }
      return success;
    };
    const task: Promise<boolean> = (pending ?? Promise.resolve(true)).then(write);
    pending = task;
    return task;
  }

  function update(patch: EditableScreenshotSettings, debounceMs = 0) {
    current = { ...current, ...patch };
    publish(current);
    dirty = true;
    if (!debounceMs) return flush();
    clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  }

  function syncNative(patch: Partial<Pick<ScreenshotConfig, "hotkeys" | "lastRegion">>) {
    current = { ...current, ...patch };
    publish(current);
  }

  return {
    update,
    flush,
    syncNative,
    get current() {
      return current;
    },
  };
}
