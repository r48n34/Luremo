import { useState } from "react";
import { Columns2, Eye, FileText, PencilLine, X } from "lucide-react";
import { isDroppedOutsideWindow, NOTE_DRAG_MIME } from "../../lib/noteDrag";
import type { EditorMode, OpenTab } from "../../types";

interface TabBarProps {
  tabs: OpenTab[];
  activePath: string | null;
  editorMode: EditorMode;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onReorderTabs: (fromPath: string, toPath: string, position: "before" | "after") => void;
  onPopOutNote: (path: string, x?: number, y?: number) => void;
  onChangeEditorMode: (mode: EditorMode) => void;
}

export function TabBar({
  tabs,
  activePath,
  editorMode,
  onSelectTab,
  onCloseTab,
  onReorderTabs,
  onPopOutNote,
  onChangeEditorMode,
}: TabBarProps) {
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    path: string;
    position: "before" | "after";
  } | null>(null);

  return (
    <div className="tab-bar">
      <div className="tab-list" role="tablist">
        {tabs.map((tab) => {
          const isDirty = tab.content !== tab.savedContent;
          const isActive = tab.path === activePath;
          const isDragging = draggingPath === tab.path;
          const dropPos =
            dropTarget?.path === tab.path && draggingPath !== tab.path ? dropTarget.position : null;
          return (
            <div
              key={tab.path}
              role="tab"
              draggable
              aria-selected={isActive}
              className={`tab-item ${isActive ? "is-active" : ""} ${isDragging ? "is-dragging" : ""} ${dropPos ? `is-drop-${dropPos}` : ""}`}
              onClick={() => onSelectTab(tab.path)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.path);
                }
              }}
              onDragStart={(e) => {
                setDraggingPath(tab.path);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(NOTE_DRAG_MIME, tab.path);
                e.dataTransfer.setData("text/plain", tab.path);
              }}
              onDragOver={(e) => {
                if (!draggingPath || draggingPath === tab.path) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const position = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                if (dropTarget?.path !== tab.path || dropTarget.position !== position) {
                  setDropTarget({ path: tab.path, position });
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDropTarget((prev) => (prev?.path === tab.path ? null : prev));
                }
              }}
              onDrop={(e) => {
                if (!draggingPath || draggingPath === tab.path) return;
                e.preventDefault();
                const source = draggingPath;
                const position = dropTarget?.path === tab.path ? dropTarget.position : "before";
                setDraggingPath(null);
                setDropTarget(null);
                onReorderTabs(source, tab.path, position);
              }}
              onDragEnd={(e) => {
                const path = tab.path;
                setDraggingPath(null);
                setDropTarget(null);
                if (
                  isDroppedOutsideWindow({
                    dropEffect: e.dataTransfer?.dropEffect,
                    clientX: e.clientX,
                    clientY: e.clientY,
                    innerWidth: window.innerWidth,
                    innerHeight: window.innerHeight,
                    screenX: e.screenX,
                    screenY: e.screenY,
                    winScreenX: window.screenX,
                    winScreenY: window.screenY,
                    outerWidth: window.outerWidth,
                    outerHeight: window.outerHeight,
                  })
                ) {
                  onPopOutNote(path, e.screenX, e.screenY);
                }
              }}
              title={`${tab.path}\nDrag to reorder or drag outside window to open in a new window`}
            >
              <FileText size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
              <span className="tab-item-title">{tab.name}</span>
              {isDirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${tab.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.path);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      {activePath && (
        <div className="segmented" role="group" aria-label="Editor view mode">
          <button
            type="button"
            className={`segmented-btn ${editorMode === "edit" ? "is-active" : ""}`}
            onClick={() => onChangeEditorMode("edit")}
            title="Edit mode (Ctrl+E)"
          >
            <PencilLine size={12} />
            Edit
          </button>
          <button
            type="button"
            className={`segmented-btn ${editorMode === "split" ? "is-active" : ""}`}
            onClick={() => onChangeEditorMode("split")}
            title="Split view (Ctrl+E)"
          >
            <Columns2 size={12} />
            Split
          </button>
          <button
            type="button"
            className={`segmented-btn ${editorMode === "preview" ? "is-active" : ""}`}
            onClick={() => onChangeEditorMode("preview")}
            title="Reading preview (Ctrl+E)"
          >
            <Eye size={12} />
            Read
          </button>
        </div>
      )}
    </div>
  );
}
