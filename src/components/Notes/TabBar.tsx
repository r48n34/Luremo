import { Columns2, Eye, FileText, PencilLine, X } from "lucide-react";
import type { EditorMode, OpenTab } from "../../types";

interface TabBarProps {
  tabs: OpenTab[];
  activePath: string | null;
  editorMode: EditorMode;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeEditorMode: (mode: EditorMode) => void;
}

export function TabBar({
  tabs,
  activePath,
  editorMode,
  onSelectTab,
  onCloseTab,
  onChangeEditorMode,
}: TabBarProps) {
  return (
    <div className="tab-bar">
      <div className="tab-list" role="tablist">
        {tabs.map((tab) => {
          const isDirty = tab.content !== tab.savedContent;
          const isActive = tab.path === activePath;
          return (
            <div
              key={tab.path}
              role="tab"
              aria-selected={isActive}
              className={`tab-item ${isActive ? "is-active" : ""}`}
              onClick={() => onSelectTab(tab.path)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.path);
                }
              }}
              title={tab.path}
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
