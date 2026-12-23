import { stripNoteExtension } from "./noteFormat";
import type { OpenTab, VaultEntry } from "../types";

export const NOTE_DRAG_MIME = "application/x-rbox-note";

export function findNoteByTarget(
  entries: readonly VaultEntry[],
  target: string,
): VaultEntry | null {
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

export function isSameOrDescendantPath(dirPath: string, candidatePath: string): boolean {
  const cleanDir = dirPath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  const cleanCandidate = candidatePath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  if (!cleanDir) return false;
  return cleanCandidate === cleanDir || cleanCandidate.startsWith(`${cleanDir}/`);
}

export function canMoveEntryToDir(
  sourcePath: string,
  sourceIsDir: boolean,
  targetDir: string,
): boolean {
  if (!sourcePath) return false;
  const cleanTarget = targetDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (sourceIsDir && isSameOrDescendantPath(sourcePath, cleanTarget)) {
    return false;
  }
  return moveNoteTargetPath(sourcePath, cleanTarget) !== null;
}

export type NoteDropAction =
  | {
      kind: "reorder";
      parentDir: string;
      targetPath: string;
      position: "before" | "after";
    }
  | {
      kind: "into";
      targetDir: string;
    };

export interface NoteDropActionHit {
  /** Entry row directly under the pointer, if any. */
  rowPath?: string | null;
  /** Whether the row directly under the pointer is a folder. */
  rowIsDir?: boolean;
  /** Parent folder path of the row under the pointer ("" for vault root). */
  rowParentDir?: string | null;
  /** Vertical fraction [0, 1] within the row under the pointer. */
  rowRatio?: number;
  /** Folder group container wrapping the hovered gap, if any. */
  folderGroupPath?: string | null;
  /** True when the pointer is inside the note tree scroll container. */
  inRootContainer: boolean;
  /** Ordered sibling paths inside the target parent dir (for no-op checks). */
  getSiblings?: (parentDir: string) => readonly string[];
}

export function isReorderNoOp(
  siblings: readonly string[],
  sourcePath: string,
  targetPath: string,
  position: "before" | "after",
): boolean {
  const srcLow = sourcePath.toLowerCase();
  const tgtLow = targetPath.toLowerCase();
  if (srcLow === tgtLow) return true;
  const fromIdx = siblings.findIndex((p) => p.toLowerCase() === srcLow);
  const toIdx = siblings.findIndex((p) => p.toLowerCase() === tgtLow);
  if (fromIdx === -1 || toIdx === -1) return false;
  if (position === "before" && fromIdx === toIdx - 1) return true;
  if (position === "after" && fromIdx === toIdx + 1) return true;
  return false;
}

/**
 * Resolves whether dragging an entry (note or folder) should reorder before/after
 * a row, move into a folder/root, or do nothing.
 */
export function resolveNoteDropAction(
  sourcePath: string,
  sourceIsDir: boolean,
  hit: NoteDropActionHit,
): NoteDropAction | null {
  if (!sourcePath || !hit.inRootContainer) return null;

  if (hit.rowPath) {
    const rowPath = hit.rowPath;
    const rowParentDir = hit.rowParentDir ?? noteParentDir(rowPath);
    const ratio = hit.rowRatio ?? 0.5;

    // Never drop a folder into itself or inside one of its descendants
    if (sourceIsDir && isSameOrDescendantPath(sourcePath, rowPath)) {
      if (rowPath.toLowerCase() === sourcePath.toLowerCase()) return null;
      return null;
    }

    if (hit.rowIsDir) {
      if (ratio < 0.25) {
        const siblings = hit.getSiblings?.(rowParentDir) ?? [];
        if (
          sourcePath.toLowerCase() === rowPath.toLowerCase() ||
          isReorderNoOp(siblings, sourcePath, rowPath, "before")
        ) {
          return null;
        }
        return {
          kind: "reorder",
          parentDir: rowParentDir,
          targetPath: rowPath,
          position: "before",
        };
      }
      if (ratio > 0.75) {
        const siblings = hit.getSiblings?.(rowParentDir) ?? [];
        if (
          sourcePath.toLowerCase() === rowPath.toLowerCase() ||
          isReorderNoOp(siblings, sourcePath, rowPath, "after")
        ) {
          return null;
        }
        return { kind: "reorder", parentDir: rowParentDir, targetPath: rowPath, position: "after" };
      }
      return canMoveEntryToDir(sourcePath, sourceIsDir, rowPath)
        ? { kind: "into", targetDir: rowPath }
        : null;
    }

    // Note row: top half = before, bottom half = after
    const position: "before" | "after" = ratio < 0.5 ? "before" : "after";
    if (sourceIsDir && isSameOrDescendantPath(sourcePath, rowParentDir)) {
      return null;
    }
    const siblings = hit.getSiblings?.(rowParentDir) ?? [];
    if (isReorderNoOp(siblings, sourcePath, rowPath, position)) {
      return null;
    }
    return { kind: "reorder", parentDir: rowParentDir, targetPath: rowPath, position };
  }

  if (hit.folderGroupPath != null) {
    return canMoveEntryToDir(sourcePath, sourceIsDir, hit.folderGroupPath)
      ? { kind: "into", targetDir: hit.folderGroupPath }
      : null;
  }

  // Empty space in the root scroll container
  if (canMoveEntryToDir(sourcePath, sourceIsDir, "")) {
    return { kind: "into", targetDir: "" };
  }

  // Already at root: dropping into empty space below all root items moves to end
  const rootSiblings = hit.getSiblings?.("") ?? [];
  if (rootSiblings.length > 1) {
    const last = rootSiblings[rootSiblings.length - 1];
    if (last && !isReorderNoOp(rootSiblings, sourcePath, last, "after")) {
      return { kind: "reorder", parentDir: "", targetPath: last, position: "after" };
    }
  }
  return null;
}

export interface NoteDropZoneHit {
  /** Folder row path directly under the pointer, if any. */
  folderPath?: string | null;
  /** Parent folder path of a note row under the pointer in tree/compact view, if any. */
  noteParentDir?: string | null;
  /** True when the pointer is inside the note tree scroll container (empty root space). */
  inRootContainer: boolean;
}

/**
 * Resolves the destination directory path ("" for vault root) for a dragged note,
 * or null if dropping there is invalid or a no-op (same parent folder).
 */
export function resolveNoteDropDir(sourceNotePath: string, hit: NoteDropZoneHit): string | null {
  if (!sourceNotePath) return null;
  let candidate: string | null = null;
  if (hit.folderPath != null) {
    candidate = hit.folderPath;
  } else if (hit.noteParentDir != null) {
    candidate = hit.noteParentDir;
  } else if (hit.inRootContainer) {
    candidate = "";
  }
  if (candidate === null) return null;
  return moveNoteTargetPath(sourceNotePath, candidate) !== null ? candidate : null;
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
