import {
  RIBBON_ITEMS,
  type RibbonItemId,
  type RibbonMenuItem,
} from "../../lib/preferences";
import { RefreshCw, Settings } from "lucide-react";
import type { MainView } from "../../types";

interface ActivityRibbonProps {
  menuItems: RibbonMenuItem[];
  mainView: MainView;
  syncIndicator: "synced" | "pending" | "syncing" | "error" | "disconnected";
  onSelectNotes: () => void;
  onSelectMain: (view: MainView) => void;
}

const RIBBON_META = new Map(RIBBON_ITEMS.map((item) => [item.id, item]));

export function ActivityRibbon({
  menuItems,
  mainView,
  syncIndicator,
  onSelectNotes,
  onSelectMain,
}: ActivityRibbonProps) {
  const activeItem = mainView;

  const getTitle = (id: RibbonItemId, label: string) => {
    if (id === "notes") return "Notes Vault (Ctrl+B to toggle sidebar)";
    return label;
  };

  const handleClick = (id: RibbonItemId) => {
    if (id === "notes") {
      onSelectNotes();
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
            <Icon size={17} strokeWidth={1.75} />
          </button>
        );
      })}

      <div className="ribbon-spacer" />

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

      <button
        type="button"
        className={`ribbon-btn ${activeItem === "sync" ? "is-active" : ""}`}
        title="GitHub Sync (Ctrl+Shift+S to sync now)"
        aria-label="GitHub Sync"
        aria-current={activeItem === "sync" ? "page" : undefined}
        onClick={() => onSelectMain("sync")}
      >
        <RefreshCw
          size={17}
          strokeWidth={1.75}
          className={syncIndicator === "syncing" ? "spin" : undefined}
        />
        {syncIndicator !== "disconnected" && (
          <span className={`ribbon-dot ${syncIndicator}`} />
        )}
      </button>
    </aside>
  );
}
