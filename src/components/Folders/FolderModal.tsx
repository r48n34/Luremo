import { useState } from "react";
import { FolderSearch, X } from "lucide-react";
import { api } from "../../lib/tauri";
import type { FolderBookmark, OsKind } from "../../types";

interface FolderModalProps {
  initial: FolderBookmark | null;
  currentOs: OsKind;
  onSave: (bookmark: FolderBookmark) => void;
  onClose: () => void;
}

export function FolderModal({
  initial,
  currentOs,
  onSave,
  onClose,
}: FolderModalProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState(initial?.category ?? "Work");
  const [pinned, setPinned] = useState(initial?.pinned ?? true);
  const [windowsPath, setWindowsPath] = useState(initial?.paths.windows ?? "");
  const [macosPath, setMacosPath] = useState(initial?.paths.macos ?? "");
  const [preferredEditor, setPreferredEditor] = useState(
    initial?.preferredEditor ?? ""
  );

  const pickNativeFolder = async (targetOs: "windows" | "macos") => {
    const picked = await api.pickFolder("Choose OS Folder to Pin");
    if (!picked) return;
    if (targetOs === "windows") {
      setWindowsPath(picked);
    } else {
      setMacosPath(picked);
    }
    if (!name.trim()) {
      const folderName = picked.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
      if (folderName) setName(folderName);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const bookmark: FolderBookmark = {
      id: initial?.id ?? crypto.randomUUID(),
      name: name.trim(),
      category: category.trim() || "General",
      pinned,
      paths: {
        windows: windowsPath.trim() || null,
        macos: macosPath.trim() || null,
      },
      preferredEditor: preferredEditor.trim() || null,
      lastOpenedAt: initial?.lastOpenedAt ?? null,
    };
    onSave(bookmark);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={initial ? "Edit Folder Bookmark" : "Pin OS Folder"}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="aui-card-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="aui-card-title">
              {initial ? "Edit Folder Bookmark" : "Pin OS Folder"}
            </h2>
            <p className="aui-card-desc">
              Store separate Windows and macOS paths under one synced bookmark.
            </p>
          </div>
          <button type="button" className="aui-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <label className="form-label">Bookmark Name</label>
            <input
              className="aui-input"
              autoFocus
              required
              placeholder="e.g. GitHub Projects"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label className="form-label">
              Windows Path {currentOs === "windows" && "(Current OS)"}
            </label>
            <div className="form-row">
              <input
                className="aui-input"
                style={{ fontFamily: "var(--aui-font-mono)" }}
                placeholder="D:\Projects\my-app"
                value={windowsPath}
                onChange={(e) => setWindowsPath(e.target.value)}
              />
              <button
                type="button"
                className="aui-btn"
                onClick={() => void pickNativeFolder("windows")}
              >
                <FolderSearch size={14} />
                Browse
              </button>
            </div>
          </div>

          <div className="form-field">
            <label className="form-label">
              macOS Path {currentOs === "macos" && "(Current OS)"} (Optional)
            </label>
            <div className="form-row">
              <input
                className="aui-input"
                style={{ fontFamily: "var(--aui-font-mono)" }}
                placeholder="/Users/you/Projects/my-app"
                value={macosPath}
                onChange={(e) => setMacosPath(e.target.value)}
              />
              {currentOs === "macos" && (
                <button
                  type="button"
                  className="aui-btn"
                  onClick={() => void pickNativeFolder("macos")}
                >
                  <FolderSearch size={14} />
                  Browse
                </button>
              )}
            </div>
          </div>

          <div className="form-row" style={{ marginBottom: 12 }}>
            <div className="form-field" style={{ flex: 1, marginBottom: 0 }}>
              <label className="form-label">Category</label>
              <input
                className="aui-input"
                placeholder="Work, Personal, Tools..."
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>

            <div className="form-field" style={{ flex: 1, marginBottom: 0 }}>
              <label className="form-label">Editor Override (Optional)</label>
              <input
                className="aui-input"
                style={{ fontFamily: "var(--aui-font-mono)" }}
                placeholder="code (default)"
                value={preferredEditor}
                onChange={(e) => setPreferredEditor(e.target.value)}
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 14,
              paddingTop: 12,
              borderTop: "1px solid var(--aui-border)",
            }}
          >
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              <button
                type="button"
                role="switch"
                aria-checked={pinned}
                className={`aui-switch ${pinned ? "is-on" : ""}`}
                onClick={() => setPinned((p) => !p)}
              />
              Pin to top
            </label>

            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="aui-btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="aui-btn aui-btn-primary">
                {initial ? "Save Changes" : "Pin Folder"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
