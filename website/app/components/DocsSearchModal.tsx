import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@mantine/core';
import { CornerDownLeft, FileText, Hash, Search } from 'lucide-react';
import { useNavigate } from 'react-router';
import { buildDocsSearchIndex } from '~/data/docs-content';

interface DocsSearchModalProps {
  opened: boolean;
  onClose: () => void;
}

export function DocsSearchModal({ opened, onClose }: DocsSearchModalProps) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const searchIndex = useMemo(() => buildDocsSearchIndex(), []);

  const results = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return searchIndex.filter((item) => !item.sectionId).slice(0, 8);
    }
    const terms = trimmed.split(/\s+/).filter(Boolean);
    return searchIndex
      .filter((item) => terms.every((term) => item.searchText.includes(term)))
      .sort((a, b) => {
        const aTitle = (a.heading ?? a.pageTitle).toLowerCase().includes(trimmed) ? 0 : 1;
        const bTitle = (b.heading ?? b.pageTitle).toLowerCase().includes(trimmed) ? 0 : 1;
        return aTitle - bTitle;
      })
      .slice(0, 12);
  }, [query, searchIndex]);

  useEffect(() => {
    if (!opened) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [opened]);

  useEffect(() => {
    if (!opened) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, opened]);

  const handleClose = () => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  };

  const selectResult = (slug: string, sectionId?: string) => {
    handleClose();
    navigate(sectionId ? `/docs/${slug}#${sectionId}` : `/docs/${slug}`);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = results[activeIndex];
      if (target) selectResult(target.slug, target.sectionId);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      withCloseButton={false}
      padding={0}
      radius="md"
      size="lg"
      zIndex={400}
      centered={false}
      yOffset="10vh"
      overlayProps={{ backgroundOpacity: 0.65, blur: 4 }}
      classNames={{
        content: 'docs-search-modal-content',
        body: 'docs-search-modal-body',
      }}
      aria-label="Search documentation"
    >
      <div className="docs-search-bar">
        <Search size={17} aria-hidden="true" className="docs-search-bar-icon" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search docs…"
          className="docs-search-input"
          aria-label="Search documentation pages and headings"
        />
        <button type="button" onClick={handleClose} className="docs-search-esc">
          Esc
        </button>
      </div>

      <div className="docs-search-results">
        {results.length === 0 ? (
          <div className="docs-search-empty">No results for &ldquo;{query}&rdquo;</div>
        ) : (
          <ul className="docs-search-list" aria-label="Search results">
            {results.map((item, idx) => (
              <li key={item.id}>
                <button
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  aria-current={idx === activeIndex ? 'true' : undefined}
                  className={`docs-search-result${idx === activeIndex ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectResult(item.slug, item.sectionId)}
                >
                  <span className="docs-sr-icon" aria-hidden="true">
                    {item.sectionId ? <Hash size={15} /> : <FileText size={15} />}
                  </span>
                  <span className="docs-sr-copy">
                    <span className="docs-sr-title">
                      <span className="docs-sr-group">
                        {item.sectionId
                          ? `${item.groupTitle} / ${item.pageTitle}`
                          : item.groupTitle}
                      </span>
                      <span className="docs-sr-sep" aria-hidden="true">
                        /
                      </span>
                      <strong>{item.heading ?? item.pageTitle}</strong>
                    </span>
                    <span className="docs-sr-snippet">{item.snippet}</span>
                  </span>
                  <CornerDownLeft size={14} aria-hidden="true" className="docs-sr-enter" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="docs-search-footer" aria-hidden="true">
        <span>
          <kbd className="docs-kbd-sm">↑</kbd>
          <kbd className="docs-kbd-sm">↓</kbd> Navigate
        </span>
        <span>
          <kbd className="docs-kbd-sm">Enter</kbd> Open
        </span>
        <span>
          <kbd className="docs-kbd-sm">Esc</kbd> Close
        </span>
      </div>
    </Modal>
  );
}
