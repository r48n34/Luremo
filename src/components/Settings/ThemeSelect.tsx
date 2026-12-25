import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { filterThemes, getThemeMeta, THEME_CATALOG, type ThemeMeta } from "../../lib/appearance";
import type { ThemeMode } from "../../types";

interface ThemeSelectProps {
  value: ThemeMode;
  onChange: (theme: ThemeMode) => void;
  ariaLabel?: string;
}

function ThemeSwatches({ swatches }: { swatches: ThemeMeta["swatches"] }) {
  return (
    <span className="theme-swatches" aria-hidden="true">
      {swatches.map((color, idx) => (
        <span key={idx} className="theme-swatch-dot" style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

export function ThemeSelect({ value, onChange, ariaLabel = "Theme" }: ThemeSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<"all" | "dark" | "light">("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dropUp, setDropUp] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const inputId = `${baseId}-search`;

  const selectedMeta = getThemeMeta(value);
  const filtered = useMemo(() => {
    const byQuery = filterThemes(query);
    if (modeFilter === "all") return byQuery;
    return byQuery.filter((t) => t.mode === modeFilter);
  }, [query, modeFilter]);

  // Keep highlighted option valid as query or mode filter changes
  useEffect(() => {
    if (!open) return;
    if (query.trim().length > 0 || modeFilter !== "all") {
      setActiveIndex(0);
      return;
    }
    const idx = filtered.findIndex((t) => t.id === value);
    setActiveIndex(idx >= 0 ? idx : 0);
  }, [open, query, modeFilter, filtered, value]);

  // Measure space to flip upward if close to bottom edge, and focus search input
  useEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const spaceBelow = window.innerHeight - rect.bottom;
      setDropUp(spaceBelow < 320 && rect.top > spaceBelow);
    }
    requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
  }, [open]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (!open || filtered.length === 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, filtered.length]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  const closeMenu = (restoreFocus: boolean) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  const selectTheme = (themeId: ThemeMode) => {
    onChange(themeId);
    closeMenu(true);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(Math.max(0, filtered.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectTheme(target.id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query.length > 0) {
        setQuery("");
      } else {
        closeMenu(true);
      }
    }
  };

  const activeOption = filtered[activeIndex];

  return (
    <div className={`theme-select ${open ? "is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="theme-select-trigger"
        aria-label={`${ariaLabel}: ${selectedMeta.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu(false) : setOpen(true))}
      >
        <ThemeSwatches swatches={selectedMeta.swatches} />
        <span className="theme-select-value">{selectedMeta.label}</span>
        <span className={`theme-mode-badge is-${selectedMeta.mode}`}>
          {selectedMeta.mode === "dark" ? "Dark" : "Light"}
        </span>
        <ChevronDown
          size={14}
          className={`theme-select-caret ${open ? "is-rotated" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          className={`theme-select-popover ${dropUp ? "is-drop-up" : ""}`}
          role="dialog"
          aria-label="Choose theme"
        >
          <div className="theme-select-search">
            <Search size={13} className="theme-select-search-icon" aria-hidden="true" />
            <input
              ref={searchRef}
              id={inputId}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={activeOption ? `${baseId}-opt-${activeOption.id}` : undefined}
              aria-label="Search themes by name or keyword"
              className="theme-select-search-input"
              placeholder="Search themes or keywords..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {query.length > 0 && (
              <button
                type="button"
                className="theme-select-clear"
                aria-label="Clear theme search"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="theme-select-meta">
            <span>
              {query.trim() || modeFilter !== "all"
                ? `${filtered.length} of ${THEME_CATALOG.length} themes`
                : `${THEME_CATALOG.length} themes available`}
            </span>
            <span className="theme-select-filters" role="group" aria-label="Filter themes">
              {(["all", "dark", "light"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={modeFilter === m}
                  className={`theme-select-filter-btn ${modeFilter === m ? "is-active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setModeFilter(m);
                    searchRef.current?.focus();
                  }}
                >
                  {m === "all" ? "All" : m === "dark" ? "Dark" : "Light"}
                </button>
              ))}
            </span>
          </div>

          <div
            ref={listRef}
            id={listboxId}
            className="theme-select-list"
            role="listbox"
            aria-label={ariaLabel}
          >
            {filtered.length === 0 ? (
              <div className="theme-select-empty">
                No themes match “{query.trim()}”. Try keywords like <span>warm</span>,{" "}
                <span>green</span>, <span>light</span>, or <span>coding</span>.
              </div>
            ) : (
              filtered.map((item, idx) => {
                const isSelected = item.id === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    id={`${baseId}-opt-${item.id}`}
                    data-option-index={idx}
                    type="button"
                    tabIndex={-1}
                    role="option"
                    aria-selected={isSelected}
                    className={`theme-select-option ${isSelected ? "is-selected" : ""} ${isActive ? "is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectTheme(item.id)}
                  >
                    <ThemeSwatches swatches={item.swatches} />
                    <span className="theme-select-option-body">
                      <span className="theme-select-option-top">
                        <span className="theme-select-option-label">{item.label}</span>
                        <span className={`theme-mode-badge is-${item.mode}`}>
                          {item.mode === "dark" ? "Dark" : "Light"}
                        </span>
                      </span>
                      <span className="theme-select-option-desc">{item.description}</span>
                    </span>
                    <span className="theme-select-option-check" aria-hidden="true">
                      {isSelected && <Check size={14} strokeWidth={2.2} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
