export type WindowControlsSide = "left" | "right";

// Use the local platform while the native sync status is loading or offline.
export function desktopOsLabel(userAgent: string) {
  if (/Mac|iPod|iPhone|iPad/i.test(userAgent)) return "macOS";
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "Desktop";
}

export function windowControlsSide(osLabel: string): WindowControlsSide {
  return osLabel === "macOS" ? "left" : "right";
}

export const localOsLabel = desktopOsLabel(
  typeof navigator === "undefined" ? "" : navigator.userAgent,
);
export const isMacOs = localOsLabel === "macOS";
export const localWindowControlsSide = windowControlsSide(localOsLabel);
