import { stripNoteExtension } from "./noteFormat";
import type { OpenTab, VaultEntry } from "../types";

export const NOTE_DRAG_MIME = "application/x-rbox-note";

export function findNoteByTarget(entries: readonly VaultEntry[], target: string): VaultEntry | null {
  const norm = stripNoteExtension(target.trim().replace(/\\/g, "/")).toLowerCase();
  if (!norm) return null;
  const search = (list: readonly VaultEntry[]): VaultEntry | null => {
    for (const e of list) {
      if (e.isDir) {
        const hit = search(e.children);
        if (hit) return hit;
      } else {
        const pathNoExt = stripNoteExtension(e.path.replace(/\\/g, "/")).toLowerCase();
        if (e.name.toLowerCase() === norm || pathNoExt === norm) {
          return e;
        }
      }
    }
    return null;
  };
  return search(entries);
}

export function noteParentDir(path: string): string {
  const norm = path.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? "" : norm.slice(0, idx);
}

export function noteFileName(path: string): string {
  const norm = path.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export function moveNoteTargetPath(notePath: string, targetDir: string): string | null {
  const cleanTarget = targetDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const fileName = noteFileName(notePath);
  if (!fileName) return null;
  const currentParent = noteParentDir(notePath);
  if (currentParent.toLowerCase() === cleanTarget.toLowerCase()) {
    return null;
  }
  return cleanTarget ? `${cleanTarget}/${fileName}` : fileName;
}

export function reorderTabs(
  tabs: OpenTab[],
  fromPath: string,
  toPath: string,
  position: "before" | "after" = "before",
): OpenTab[] {
  if (fromPath === toPath) return tabs;
  const fromIdx = tabs.findIndex((t) => t.path === fromPath);
  const toIdx = tabs.findIndex((t) => t.path === toPath);
  if (fromIdx === -1 || toIdx === -1) return tabs;

  const next = [...tabs];
  const [moved] = next.splice(fromIdx, 1);
  let targetIdx = next.findIndex((t) => t.path === toPath);
  if (position === "after") targetIdx += 1;
  next.splice(targetIdx, 0, moved);
  return next;
}

export interface DropBounds {
  dropEffect: string | undefined;
  clientX: number;
  clientY: number;
  innerWidth: number;
  innerHeight: number;
  screenX: number;
  screenY: number;
  winScreenX: number;
  winScreenY: number;
  outerWidth: number;
  outerHeight: number;
}

export function isDroppedOutsideWindow(bounds: DropBounds): boolean {
  if (bounds.dropEffect && bounds.dropEffect !== "none") {
    return false;
  }
  const outsideViewport =
    bounds.clientX < 0 ||
    bounds.clientY < 0 ||
    bounds.clientX > bounds.innerWidth ||
    bounds.clientY > bounds.innerHeight;
  if (outsideViewport) {
    return true;
  }
  if (bounds.outerWidth > 0 && bounds.outerHeight > 0) {
    if (bounds.screenX !== 0 || bounds.screenY !== 0) {
      return (
        bounds.screenX < bounds.winScreenX ||
        bounds.screenY < bounds.winScreenY ||
        bounds.screenX > bounds.winScreenX + bounds.outerWidth ||
        bounds.screenY > bounds.winScreenY + bounds.outerHeight
      );
    }
  }
  return false;
}
