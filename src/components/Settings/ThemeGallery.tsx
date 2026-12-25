import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { THEME_CATALOG } from "../../lib/appearance";
import type { ThemeMode } from "../../types";

type ThemeFilter = "all" | "dark" | "light";

interface ThemeGalleryProps {
  value: ThemeMode;
  onChange: (theme: ThemeMode) => void;
}

export function ThemeGallery({ value, onChange }: ThemeGalleryProps) {
  const [filter, setFilter] = useState<ThemeFilter>("all");

  const counts = useMemo(() => {
    let dark = 0;
    let light = 0;
    for (const t of THEME_CATALOG) {
      if (t.mode === "dark") dark += 1;
      else light += 1;
    }
    return { all: THEME_CATALOG.length, dark, light };
  }, []);

  const visibleThemes = useMemo(() => {
    if (filter === "all") return THEME_CATALOG;
    return THEME_CATALOG.filter((t) => t.mode === filter);
  }, [filter]);

  return (
    <div className="theme-gallery">
      <div className="theme-gallery-header">
        <span className="theme-gallery-title">Browse palettes</span>
        <div className="segmented" role="group" aria-label="Filter themes by mode">
          <button
            type="button"
            className={`segmented-btn ${filter === "all" ? "is-active" : ""}`}
            aria-pressed={filter === "all"}
            onClick={() => setFilter("all")}
          >
            All ({counts.all})
          </button>
          <button
            type="button"
            className={`segmented-btn ${filter === "dark" ? "is-active" : ""}`}
            aria-pressed={filter === "dark"}
            onClick={() => setFilter("dark")}
          >
            Dark ({counts.dark})
          </button>
          <button
            type="button"
            className={`segmented-btn ${filter === "light" ? "is-active" : ""}`}
            aria-pressed={filter === "light"}
            onClick={() => setFilter("light")}
          >
            Light ({counts.light})
          </button>
        </div>
      </div>

      <div className="theme-gallery-grid" role="group" aria-label="Theme gallery">
        {visibleThemes.map((item) => {
          const isSelected = item.id === value;
          const [canvas, surface, accent] = item.swatches;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isSelected}
              title={item.description}
              className={`theme-gallery-card ${isSelected ? "is-selected" : ""}`}
              onClick={() => onChange(item.id)}
            >
              <span
                className="theme-gallery-preview"
                style={{ backgroundColor: canvas }}
                aria-hidden="true"
              >
                <span className="theme-gallery-rail" style={{ backgroundColor: surface }}>
                  <span className="theme-gallery-dot" style={{ backgroundColor: accent }} />
                </span>
                <span className="theme-gallery-body">
                  <span className="theme-gallery-bar" style={{ backgroundColor: accent }} />
                  <span
                    className="theme-gallery-card-mini"
                    style={{ backgroundColor: surface }}
                  />
                </span>
              </span>
              <span className="theme-gallery-meta">
                <span className="theme-gallery-name">{item.label}</span>
                <span className="theme-gallery-right">
                  {isSelected ? (
                    <span className="theme-gallery-check" aria-label="Selected">
                      <Check size={12} strokeWidth={2.4} />
                    </span>
                  ) : (
                    <span className={`theme-mode-badge is-${item.mode}`}>
                      {item.mode === "dark" ? "Dark" : "Light"}
                    </span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
