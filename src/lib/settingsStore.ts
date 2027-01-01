import { useMemo } from "react";
import { api } from "./tauri";
import { createWriter } from "./writer";

export function useSettingsStore(
  notify: (kind: "error", text: string) => void,
  queueStatus: () => void,
) {
  return useMemo(() => {
    const report = (error: unknown) => notify("error", `Could not save settings: ${String(error)}`);
    const profiles = createWriter(
      (profiles: unknown[]) => api.saveTerminalProfiles(profiles).then(queueStatus),
      report,
    );
    const bookmarks = createWriter(
      (bookmarks: unknown[]) => api.saveBookmarks(bookmarks).then(queueStatus),
      report,
    );
    const desktop = createWriter(api.saveDesktopPreferences, report);
    const writers = [profiles, bookmarks, desktop];
    return {
      profiles,
      bookmarks,
      desktop,
      busy: () => writers.some((w) => w.busy()),
      flush: async () => {
        await Promise.all(writers.map((w) => w.flush()));
      },
    };
  }, [notify, queueStatus]);
}
