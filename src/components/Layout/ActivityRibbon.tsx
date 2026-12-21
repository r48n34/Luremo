import { nextTheme } from "../../lib/appearance";
import {
  getActiveRibbonItem,
  RIBBON_ITEMS,
  type RibbonItemId,
  type RibbonMenuItem,
} from "../../lib/preferences";
import { Moon, Settings, Sun } from "lucide-react";
import type { MainView, SidebarView, ThemeMode } from "../../types";

interface ActivityRibbonProps {
  menuItems: RibbonMenuItem[];
  sidebarOpen: boolean;
  sidebarView: SidebarView;
  foldersFocused: boolean;
  mainView: MainView;
  theme: ThemeMode;
  syncIndicator: "synced" | "pending" | "syncing" | "error" | "disconnected";
  onSelectNotes: () => void;
  onSelectFolders: () => void;
  onSelectMain: (view: MainView) => void;
  onToggleTheme: () => void;
}

const RIBBON_META = new Map(RIBBON_ITEMS.map((item) => [item.id, item]));

export function ActivityRibbon({
  menuItems,
  sidebarOpen,
  sidebarView,
  foldersFocused,
  mainView,
  theme,
  syncIndicator,
  onSelectNotes,
  onSelectFolders,
  onSelectMain,
  onToggleTheme,
}: ActivityRibbonProps) {
  const activeItem = getActiveRibbonItem(mainView, sidebarOpen, sidebarView, foldersFocused);

  const getTitle = (id: RibbonItemId, label: string) => {
    if (id === "notes") return "Notes Vault (Ctrl+B to toggle sidebar)";
    if (id === "sync") return "GitHub Sync (Ctrl+Shift+S to sync now)";
    return label;
  };

  const handleClick = (id: RibbonItemId) => {
    if (id === "notes") {
      onSelectNotes();
    } else if (id === "folders") {
      onSelectFolders();
    } else {
      onSelectMain(id);
    }
  };

  return (
    <aside className="ribbon" aria-label="Workspace navigation">
      {menuItems.map(({ id, visible }) => {
        if (!visible) return null;
        const meta = RIBBON_META.get(id);
        if (!meta) return null;
        const Icon = meta.icon;
        const active = activeItem === id;
        return (
          <button
            key={id}
            type="button"
            className={`ribbon-btn ${active ? "is-active" : ""}`}
            title={getTitle(id, meta.label)}
            aria-label={meta.label}
            aria-current={active ? "page" : undefined}
            onClick={() => handleClick(id)}
          >
            <Icon
              size={17}
              strokeWidth={1.75}
              className={id === "sync" && syncIndicator === "syncing" ? "spin" : undefined}
            />
            {id === "sync" && syncIndicator !== "disconnected" && (
              <span className={`ribbon-dot ${syncIndicator}`} />
            )}
          </button>
        );
      })}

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
        className={`ribbon-btn ${activeItem === "settings" ? "is-active" : ""}`}
        title="Settings"
        aria-label="Settings"
        aria-current={activeItem === "settings" ? "page" : undefined}
        onClick={() => onSelectMain("settings")}
      >
        <Settings size={17} strokeWidth={1.75} />
      </button>
    </aside>
  );
}
