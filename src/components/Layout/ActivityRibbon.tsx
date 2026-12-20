import { nextTheme } from "../../lib/appearance";
import { tools } from "../../lib/workbench";
import { Command, FileText, FolderKanban, Moon, RefreshCw, Settings, Sun } from "lucide-react";
import type { MainView, SidebarView, ThemeMode } from "../../types";

interface ActivityRibbonProps {
  sidebarOpen: boolean;
  sidebarView: SidebarView;
  mainView: MainView;
  theme: ThemeMode;
  syncIndicator: "synced" | "pending" | "syncing" | "error" | "disconnected";
  onSelectSidebar: (view: SidebarView) => void;
  onSelectMain: (view: MainView) => void;
  onOpenCommandPalette: () => void;
  onToggleTheme: () => void;
}

export function ActivityRibbon({
  sidebarOpen,
  sidebarView,
  mainView,
  theme,
  syncIndicator,
  onSelectSidebar,
  onSelectMain,
  onOpenCommandPalette,
  onToggleTheme,
}: ActivityRibbonProps) {
  return (
    <aside className="ribbon" aria-label="Workspace navigation">
      <div className="ribbon-brand" title="Dev-RBox">
        RB
      </div>

      <button
        type="button"
        className={`ribbon-btn ${mainView === "notes" && sidebarOpen && sidebarView === "notes" ? "is-active" : ""}`}
        title="Notes Vault (Ctrl+B to toggle sidebar)"
        aria-label="Notes Vault"
        onClick={() => {
          onSelectMain("notes");
          onSelectSidebar("notes");
        }}
      >
        <FileText size={17} strokeWidth={1.75} />
      </button>

      <button
        type="button"
        className={`ribbon-btn ${sidebarOpen && sidebarView === "folders" ? "is-active" : ""}`}
        title="OS Folder Bookmarks"
        aria-label="OS Folder Bookmarks"
        onClick={() => onSelectSidebar("folders")}
      >
        <FolderKanban size={17} strokeWidth={1.75} />
      </button>

      <button
        type="button"
        className="ribbon-btn"
        title="Quick Command Palette (Ctrl+K)"
        aria-label="Quick Command Palette"
        onClick={onOpenCommandPalette}
      >
        <Command size={17} strokeWidth={1.75} />
      </button>

      {tools.map(({ name, id, icon: Icon }) => (
        <button
          key={id}
          type="button"
          title={name}
          aria-label={name}
          className={"ribbon-btn " + (mainView === id ? "is-active" : "")}
          onClick={() => onSelectMain(id)}
        >
          <Icon size={17} strokeWidth={1.75} />
        </button>
      ))}

      <button
        type="button"
        className={`ribbon-btn ${mainView === "sync" ? "is-active" : ""}`}
        title="GitHub Sync (Ctrl+Shift+S to sync now)"
        aria-label="GitHub Sync"
        onClick={() => onSelectMain("sync")}
      >
        <RefreshCw
          size={17}
          strokeWidth={1.75}
          className={syncIndicator === "syncing" ? "spin" : undefined}
        />
        {syncIndicator !== "disconnected" && <span className={`ribbon-dot ${syncIndicator}`} />}
      </button>

      <div className="ribbon-spacer" />

      <button
        type="button"
        className="ribbon-btn"
        title={"Switch theme to " + nextTheme(theme)}
        aria-label="Toggle Theme"
        onClick={onToggleTheme}
      >
        {theme === "dark" ? (
          <Sun size={16} strokeWidth={1.75} />
        ) : (
          <Moon size={16} strokeWidth={1.75} />
        )}
      </button>

      <button
        type="button"
        className={`ribbon-btn ${mainView === "settings" ? "is-active" : ""}`}
        title="Settings"
        aria-label="Settings"
        onClick={() => onSelectMain("settings")}
      >
        <Settings size={17} strokeWidth={1.75} />
      </button>
    </aside>
  );
}
