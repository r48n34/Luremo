import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Bookmark as BookmarkIcon,
  Check,
  Copy,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  filterBookmarks,
  getBookmarkHost,
  getBookmarkInitials,
  normalizeBookmarkUrl,
  removeBookmark,
  toggleBookmarkPinned,
  upsertBookmark,
  type Bookmark,
} from "../../lib/bookmarks";
import { api } from "../../lib/tauri";

interface BookmarksPageProps {
  bookmarks: Bookmark[];
  syncConnected: boolean;
  hasSyncRepo: boolean;
  onChangeBookmarks: (updater: Bookmark[] | ((prev: Bookmark[]) => Bookmark[])) => void;
  onOpenUrl: (url: string) => void;
  onOpenSync: () => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

function tileHue(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

function BookmarkTile({ title, url }: { title: string; url: string }) {
  const host = getBookmarkHost(url);
  const initials = getBookmarkInitials(title, url);
  const hue = tileHue(host || title);
  return (
    <span
      className="app-tile"
      aria-hidden="true"
      style={{ "--app-hue": String(hue) } as React.CSSProperties}
    >
      {initials}
    </span>
  );
}

interface FormState {
  id?: string;
  url: string;
  title: string;
  group?: string;
  note: string;
  pinned: boolean;
}

const EMPTY_FORM: FormState = {
  url: "",
  title: "",
  note: "",
  pinned: false,
};

export function BookmarksPage({
  bookmarks,
  syncConnected,
  hasSyncRepo,
  onChangeBookmarks,
  onOpenUrl,
  onOpenSync,
  onNotify,
}: BookmarksPageProps) {
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [fetchingTitle, setFetchingTitle] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const fetchSeqRef = useRef(0);
  const titleInputId = useId();

  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

  useEffect(() => {
    if (formOpen) {
      requestAnimationFrame(() => urlInputRef.current?.focus());
    }
  }, [formOpen]);

  const hasQuery = Boolean(query.trim());

  const filtered = useMemo(
    () => filterBookmarks(bookmarks, query, null, null),
    [bookmarks, query],
  );

  const pinnedItems = useMemo(() => filtered.filter((b) => b.pinned), [filtered]);
  const savedItems = useMemo(
    () =>
      filtered
        .filter((b) => !b.pinned)
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })),
    [filtered],
  );

  const totalPinned = useMemo(
    () => bookmarks.reduce((count, b) => (b.pinned ? count + 1 : count), 0),
    [bookmarks],
  );

  const openAddForm = () => {
    fetchSeqRef.current += 1;
    setFetchingTitle(false);
    setForm(EMPTY_FORM);
    setFormError("");
    setFormOpen(true);
  };

  const openEditForm = (item: Bookmark) => {
    fetchSeqRef.current += 1;
    setFetchingTitle(false);
    setForm({
      id: item.id,
      url: item.url,
      title: item.title,
      // Preserve any previously saved folder even while folder UI is disabled.
      group: item.group,
      note: item.note ?? "",
      pinned: item.pinned,
    });
    setFormError("");
    setFormOpen(true);
  };

  const closeForm = () => {
    fetchSeqRef.current += 1;
    setFetchingTitle(false);
    setFormOpen(false);
    setForm(EMPTY_FORM);
    setFormError("");
  };

  const handleFetchTitle = async () => {
    const normalized = normalizeBookmarkUrl(form.url);
    if (!normalized) {
      setFormError("Please enter a valid http:// or https:// URL first.");
      return;
    }
    const seq = ++fetchSeqRef.current;
    setFetchingTitle(true);
    setFormError("");
    try {
      const fetched = await api.fetchBookmarkTitle(normalized);
      if (fetchSeqRef.current !== seq) return;
      setForm((prev) => ({ ...prev, url: normalized, title: fetched }));
    } catch (err) {
      if (fetchSeqRef.current !== seq) return;
      setFormError(String(err));
    } finally {
      if (fetchSeqRef.current === seq) {
        setFetchingTitle(false);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = upsertBookmark(bookmarks, form);
    if (res.error || !res.saved) {
      setFormError(res.error ?? "Could not save bookmark.");
      return;
    }
    const saved = res.saved;
    onChangeBookmarks(res.bookmarks);
    onNotify("success", form.id ? `Updated "${saved.title}"` : `Saved "${saved.title}"`);
    closeForm();
  };

  const handleDeleteCurrent = () => {
    if (!form.id) return;
    const target = bookmarks.find((b) => b.id === form.id);
    onChangeBookmarks((prev) => removeBookmark(prev, form.id!));
    onNotify("info", target ? `Removed "${target.title}"` : "Bookmark removed");
    closeForm();
  };

  const handleCopy = (item: Bookmark) => {
    void navigator.clipboard
      .writeText(item.url)
      .then(() => {
        setCopiedId(item.id);
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = window.setTimeout(() => {
          setCopiedId((prev) => (prev === item.id ? null : prev));
        }, 1400);
        onNotify("info", "URL copied to clipboard");
      })
      .catch(() => onNotify("error", "Could not copy URL"));
  };

  const clearQuery = () => {
    setQuery("");
    searchRef.current?.focus();
  };

  const renderCard = (item: Bookmark) => {
    const host = getBookmarkHost(item.url);
    const tooltip = [item.title, item.url, item.note].filter(Boolean).join("\n");
    const isCopied = copiedId === item.id;
    return (
      <div key={item.id} className={`app-card bm-card ${item.pinned ? "is-pinned" : ""}`}>
        <button
          type="button"
          className="app-card-launch"
          title={tooltip}
          onClick={() => onOpenUrl(item.url)}
        >
          <BookmarkTile title={item.title} url={item.url} />
          <span className="app-card-meta">
            <span className="app-card-name">{item.title}</span>
            <span className="app-card-sub">{host}</span>
          </span>
        </button>
        <div className="bm-card-actions">
          <button
            type="button"
            className="aui-icon-btn bm-action-secondary"
            title={isCopied ? "Copied" : "Copy URL"}
            aria-label={`Copy URL for ${item.title}`}
            onClick={() => handleCopy(item)}
          >
            {isCopied ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <button
            type="button"
            className="aui-icon-btn bm-action-secondary"
            title="Edit bookmark"
            aria-label={`Edit ${item.title}`}
            onClick={() => openEditForm(item)}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className={`aui-icon-btn ${item.pinned ? "bm-pin-active" : "bm-action-secondary app-pin-btn"}`}
            title={item.pinned ? "Unpin" : "Pin to top"}
            aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            onClick={() => onChangeBookmarks((prev) => toggleBookmarkPinned(prev, item.id))}
          >
            {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="tools panel-scroll">
      <div className="tool-page bm-page">
        <header>
          <div>
            <h1>Bookmarks</h1>
            <p className="bm-subtitle">
              <span>{bookmarks.length} saved</span>
              {totalPinned > 0 && <span> · {totalPinned} pinned</span>}
              <span> · </span>
              <button
                type="button"
                className="bm-sync-link"
                onClick={onOpenSync}
                title="Stored in settings/bookmarks.json and synced via GitHub Sync"
              >
                {syncConnected && hasSyncRepo ? "Synced" : "Local only"}
              </button>
            </p>
          </div>
          <button type="button" className="aui-btn aui-btn-primary" onClick={openAddForm}>
            <Plus size={15} />
            Add URL
          </button>
        </header>

        {bookmarks.length === 0 ? (
          <div className="tool-card bm-empty">
            <BookmarkIcon size={22} className="bm-empty-icon" aria-hidden="true" />
            <p>Save websites you open often. Pin favorites to keep them at the top.</p>
            <button type="button" className="aui-btn aui-btn-primary" onClick={openAddForm}>
              <Plus size={14} />
              Add your first URL
            </button>
          </div>
        ) : (
          <>
            <div className="bm-toolbar">
              <div className="apps-search-wrap">
                <Search size={15} className="apps-search-icon" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  className="apps-search-input"
                  placeholder="Search bookmarks…"
                  aria-label="Search bookmarks"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && hasQuery) {
                      e.preventDefault();
                      clearQuery();
                    }
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="aui-icon-btn apps-search-clear"
                    aria-label="Clear search"
                    title="Clear search"
                    onClick={clearQuery}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="tool-card bm-empty">
                <p>No bookmarks match your search.</p>
                <button type="button" className="aui-btn aui-btn-sm" onClick={clearQuery}>
                  Clear search
                </button>
              </div>
            ) : (
              <>
                {pinnedItems.length > 0 && (
                  <section className="apps-section" aria-label="Pinned bookmarks">
                    <div className="apps-section-head">
                      <h2>Pinned</h2>
                    </div>
                    <div className="apps-grid">{pinnedItems.map(renderCard)}</div>
                  </section>
                )}

                {savedItems.length > 0 && (
                  <section className="apps-section" aria-label="Saved bookmarks">
                    {pinnedItems.length > 0 && (
                      <div className="apps-section-head">
                        <h2>All others</h2>
                      </div>
                    )}
                    <div className="apps-grid">{savedItems.map(renderCard)}</div>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>

      {formOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeForm();
          }}
        >
          <form
            className="modal-card bm-modal"
            role="dialog"
            aria-modal="true"
            aria-label={form.id ? "Edit bookmark" : "Add bookmark"}
            onSubmit={handleSubmit}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeForm();
              }
            }}
          >
            <div className="bm-modal-head">
              <h2>{form.id ? "Edit bookmark" : "Add bookmark"}</h2>
              <button
                type="button"
                className="aui-icon-btn"
                aria-label="Close"
                onClick={closeForm}
              >
                <X size={15} />
              </button>
            </div>

            <div className="bm-modal-fields">
              <label className="bm-field">
                <span>URL</span>
                <input
                  ref={urlInputRef}
                  type="text"
                  inputMode="url"
                  placeholder="https://github.com/org/repo"
                  value={form.url}
                  onChange={(e) => {
                    fetchSeqRef.current += 1;
                    setFetchingTitle(false);
                    setForm((prev) => ({ ...prev, url: e.target.value }));
                    if (formError) setFormError("");
                  }}
                />
              </label>

              <div className="bm-field">
                <label htmlFor={titleInputId}>Title</label>
                <div className="bm-title-row">
                  <input
                    id={titleInputId}
                    type="text"
                    placeholder="Optional"
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="aui-btn bm-fetch-btn"
                    disabled={fetchingTitle || !form.url.trim()}
                    onClick={() => void handleFetchTitle()}
                    title="Fetch page title from the URL"
                  >
                    {fetchingTitle && <Loader2 size={13} className="spin" />}
                    {fetchingTitle ? "Fetching…" : "Fetch"}
                  </button>
                </div>
              </div>

              <label className="bm-field">
                <span>Note</span>
                <input
                  type="text"
                  placeholder="Optional"
                  value={form.note}
                  onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
                />
              </label>

              <label className="bm-pin-toggle">
                <input
                  type="checkbox"
                  checked={form.pinned}
                  onChange={(e) => setForm((prev) => ({ ...prev, pinned: e.target.checked }))}
                />
                <Pin size={13} />
                <span>Pin to top</span>
              </label>
            </div>

            {formError && (
              <p className="bm-form-error" role="alert">
                {formError}
              </p>
            )}

            <div className="bm-modal-footer">
              <div>
                {form.id && (
                  <button
                    type="button"
                    className="aui-btn bm-delete-btn"
                    onClick={handleDeleteCurrent}
                  >
                    <Trash2 size={13} />
                    Delete
                  </button>
                )}
              </div>
              <div className="bm-modal-actions">
                <button type="button" className="aui-btn" onClick={closeForm}>
                  Cancel
                </button>
                <button type="submit" className="aui-btn aui-btn-primary">
                  Save
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
