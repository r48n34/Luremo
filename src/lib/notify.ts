import { api } from "./tauri";
import type { PillNoticeEvent } from "../types";

export interface DispatchNoticeOptions {
  kind: PillNoticeEvent["kind"];
  title: string;
  detail?: string;
  durationMs?: number;
  osNotifyEnabled: boolean;
  inAppNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export async function dispatchNotice(opts: DispatchNoticeOptions): Promise<void> {
  const text = opts.detail ? `${opts.title} — ${opts.detail}` : opts.title;
  const toastKind: "info" | "success" | "error" =
    opts.kind === "quota-critical" || opts.kind === "terminal-failed"
      ? "error"
      : opts.kind === "quota-reset" || opts.kind === "terminal-done"
        ? "success"
        : "info";

  const isFocused =
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    document.hasFocus();

  opts.inAppNotify(toastKind, text);

  const event: PillNoticeEvent = {
    id: crypto.randomUUID(),
    kind: opts.kind,
    title: opts.title,
    detail: opts.detail,
    durationMs: opts.durationMs ?? 5500,
  };
  void api.emitPillNotice(event).catch(() => undefined);

  if (opts.osNotifyEnabled && !isFocused) {
    void api.sendOsNotification(opts.title, opts.detail ?? "").catch(() => undefined);
  }
}
