import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { CopyButton, Drawer } from '@mantine/core';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Hash,
  Info,
  Lightbulb,
  Menu,
} from 'lucide-react';
import { Link, useLocation } from 'react-router';
import {
  extractTocHeadings,
  type DocBlock,
  type DocPage,
  type InlineSegment,
} from '~/data/docs-content';
import {
  DOC_SIDEBAR_GROUPS,
  formatDocDate,
  getDocEntry,
  getPrevNextDoc,
} from '~/data/docs-manifest';
import { SITE } from '~/data/luremo';
import { DocVisual } from './DocsVisuals';

function renderInline(segments: InlineSegment[]) {
  return segments.map((seg, idx) => {
    if (typeof seg === 'string') {
      return <Fragment key={idx}>{seg}</Fragment>;
    }
    if ('strong' in seg) {
      return <strong key={idx}>{seg.strong}</strong>;
    }
    if ('code' in seg) {
      return (
        <code key={idx} className="docs-inline-code">
          {seg.code}
        </code>
      );
    }
    if ('kbd' in seg) {
      return (
        <kbd key={idx} className="docs-kbd">
          {seg.kbd}
        </kbd>
      );
    }
    if (seg.external) {
      return (
        <a key={idx} href={seg.to} target="_blank" rel="noreferrer" className="docs-link">
          {seg.link}
        </a>
      );
    }
    return (
      <Link key={idx} to={seg.to} className="docs-link">
        {seg.link}
      </Link>
    );
  });
}

function renderBlock(block: DocBlock, key: number) {
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={key} className="docs-p">
          {renderInline(block.content)}
        </p>
      );
    case 'callout': {
      const Icon =
        block.tone === 'warning' ? AlertTriangle : block.tone === 'tip' ? Lightbulb : Info;
      return (
        <div key={key} className={`docs-callout is-${block.tone}`}>
          <div className="docs-callout-head">
            <Icon size={15} aria-hidden="true" />
            <span>
              {block.title ??
                (block.tone === 'warning' ? 'Note' : block.tone === 'tip' ? 'Tip' : 'Quickstart')}
            </span>
          </div>
          <p className="docs-callout-body">{renderInline(block.content)}</p>
        </div>
      );
    }
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key} className={block.ordered ? 'docs-ol' : 'docs-ul'}>
          {block.items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </Tag>
      );
    }
    case 'code':
      return (
        <div key={key} className="docs-code-wrap">
          <div className="docs-code-header">
            <span className="docs-code-lang">{block.language}</span>
            <CopyButton value={block.code}>
              {({ copied, copy }) => (
                <button
                  type="button"
                  onClick={copy}
                  className="docs-code-copy"
                  aria-label={copied ? 'Copied code' : 'Copy code'}
                >
                  {copied ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </CopyButton>
          </div>
          <pre className="docs-code-pre">
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'table':
      return (
        <div key={key} className="docs-table-wrap">
          <table className="docs-table">
            <thead>
              <tr>
                {block.headers.map((header) => (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>{typeof cell === 'string' ? cell : renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'visual':
      return (
        <figure key={key} className="docs-visual-figure">
          <div className="docs-visual-frame">
            <DocVisual id={block.visualId} />
          </div>
          <figcaption className="docs-visual-caption">
            <span className="docs-visual-caption-text">{block.caption}</span>
            {block.callouts && block.callouts.length > 0 && (
              <ol className="docs-visual-legend">
                {block.callouts.map((c) => (
                  <li key={c.index}>
                    <span className="dv-pin" aria-hidden="true">
                      {c.index}
                    </span>
                    <span className="docs-legend-copy">
                      <strong>{c.label}:</strong> {c.detail}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </figcaption>
        </figure>
      );
    case 'image':
      return (
        <figure key={key} className="docs-visual-figure">
          <div className="docs-visual-frame is-image">
            <img src={block.src} alt={block.alt} className="docs-figure-img" loading="lazy" />
          </div>
          {block.caption && (
            <figcaption className="docs-visual-caption">
              <span className="docs-visual-caption-text">{block.caption}</span>
            </figcaption>
          )}
        </figure>
      );
  }
}

interface SidebarNavProps {
  activeSlug: string;
  onNavigate?: () => void;
}

function DocsSidebarNav({ activeSlug, onNavigate }: SidebarNavProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <nav aria-label="Documentation" className="docs-sidebar-nav">
      {DOC_SIDEBAR_GROUPS.map((group) => {
        const isCollapsed = Boolean(collapsed[group.id]);
        return (
          <div key={group.id} className="docs-sidebar-group">
            <button
              type="button"
              className="docs-group-toggle"
              aria-expanded={!isCollapsed}
              onClick={() => toggleGroup(group.id)}
            >
              <span>{group.title}</span>
              {isCollapsed ? (
                <ChevronRight size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
            </button>

            {!isCollapsed && (
              <ul className="docs-group-list">
                {group.items.map((item) => {
                  const isActive = item.slug === activeSlug;
                  return (
                    <li key={item.slug}>
                      <Link
                        to={`/docs/${item.slug}`}
                        className={`docs-sidebar-link${isActive ? ' is-active' : ''}`}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={onNavigate}
                      >
                        {item.title}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export function DocsLayout({ page }: { page: DocPage }) {
  const location = useLocation();
  const outlineWrapRef = useRef<HTMLDivElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const routeKey = `${page.slug}${location.hash}`;
  const [outlineOpenFor, setOutlineOpenFor] = useState<string | null>(null);
  const outlineOpen = outlineOpenFor === routeKey;
  const headings = useMemo(() => extractTocHeadings(page), [page]);
  const [activeEntry, setActiveEntry] = useState<{ key: string; id: string } | null>(null);
  const { prev, next } = getPrevNextDoc(page.slug);
  const metaEntry = getDocEntry(page.slug);
  const updatedIso = metaEntry?.updatedAt ?? '2026-12-29';
  const updatedLabel = formatDocDate(updatedIso);

  const hashId = location.hash ? location.hash.slice(1) : '';
  let decodedHash = hashId;
  try {
    decodedHash = decodeURIComponent(hashId);
  } catch {
    // keep raw hash
  }
  const activeId =
    activeEntry?.key === routeKey
      ? activeEntry.id
      : decodedHash && headings.some((h) => h.id === decodedHash)
        ? decodedHash
        : (headings[0]?.id ?? '');
  const setActiveId = (id: string) => setActiveEntry({ key: routeKey, id });
  const closeOutline = () => setOutlineOpenFor(null);

  useEffect(() => {
    if (!outlineOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (outlineWrapRef.current && !outlineWrapRef.current.contains(event.target as Node)) {
        setOutlineOpenFor(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOutlineOpenFor(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [outlineOpen]);

  useEffect(() => {
    if (headings.length === 0) return;

    const elements = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => Boolean(el));

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveEntry({ key: routeKey, id: visible[0].target.id });
        }
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: 0 },
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [headings, routeKey]);

  return (
    <div className="docs-shell">
      {/* Mobile / tablet sticky sub-bar (VitePress style) */}
      <div className="docs-local-nav">
        <button
          type="button"
          className="docs-local-btn"
          onClick={() => setMobileMenuOpen(true)}
          aria-expanded={mobileMenuOpen}
        >
          <Menu size={16} aria-hidden="true" />
          <span>Menu</span>
        </button>

        {headings.length > 0 && (
          <div className="docs-local-outline-wrap" ref={outlineWrapRef}>
            <button
              type="button"
              className="docs-local-btn"
              onClick={() =>
                setOutlineOpenFor((prevKey) => (prevKey === routeKey ? null : routeKey))
              }
              aria-expanded={outlineOpen}
            >
              <span>On this page</span>
              <ChevronRight
                size={14}
                aria-hidden="true"
                style={{
                  transform: outlineOpen ? 'rotate(90deg)' : undefined,
                  transition: 'transform 150ms ease',
                }}
              />
            </button>
            {outlineOpen && (
              <div className="docs-local-outline-dropdown">
                <ul>
                  {headings.map((h) => (
                    <li key={h.id}>
                      <a
                        href={`#${h.id}`}
                        className={
                          `${h.level === 3 ? 'is-nested ' : ''}${activeId === h.id ? 'is-active' : ''}`.trim() ||
                          undefined
                        }
                        onClick={() => {
                          setActiveId(h.id);
                          closeOutline();
                        }}
                      >
                        {h.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Left sticky desktop sidebar */}
      <aside className="docs-sidebar">
        <div className="docs-sidebar-inner">
          <DocsSidebarNav activeSlug={page.slug} />
        </div>
      </aside>

      {/* Mobile slide-over navigation drawer */}
      <Drawer
        opened={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        position="left"
        size="min(84vw, 19rem)"
        zIndex={350}
        title="Documentation"
        classNames={{
          content: 'mobile-drawer-content',
          header: 'mobile-drawer-header',
          body: 'mobile-drawer-body',
          close: 'mobile-drawer-close',
        }}
      >
        <DocsSidebarNav activeSlug={page.slug} onNavigate={() => setMobileMenuOpen(false)} />
      </Drawer>

      {/* Center documentation article */}
      <div className="docs-content-outer">
        <article className="docs-article">
          <header className="docs-article-header">
            <h1 className="docs-h1">{page.title}</h1>
            <div className="docs-meta-line">
              <CalendarClock size={13} aria-hidden="true" />
              <span>
                Updated <time dateTime={updatedIso}>{updatedLabel}</time>
              </span>
            </div>
            <p className="docs-lead">{renderInline(page.lead)}</p>
          </header>

          {page.introBlocks?.map((block, idx) => renderBlock(block, idx))}

          {page.sections.map((section) => {
            const HeadingTag = section.level === 2 ? 'h2' : 'h3';
            return (
              <section key={section.id} id={section.id} className="docs-section">
                <HeadingTag className={section.level === 2 ? 'docs-h2' : 'docs-h3'}>
                  <span>{section.title}</span>
                  <a
                    href={`#${section.id}`}
                    className="docs-anchor"
                    aria-label={`Permalink to ${section.title}`}
                  >
                    <Hash size={15} aria-hidden="true" />
                  </a>
                </HeadingTag>
                {section.blocks.map((block, bIdx) => renderBlock(block, bIdx))}
              </section>
            );
          })}

          <div className="docs-last-updated">
            <span>
              Last updated: <time dateTime={updatedIso}>{updatedLabel}</time>
            </span>
          </div>

          {/* VitePress-style Prev / Next pagination */}
          <nav aria-label="Pagination" className="docs-pager">
            {prev ? (
              <Link to={`/docs/${prev.slug}`} className="docs-pager-link is-prev">
                <span className="docs-pager-dir">
                  <ArrowLeft size={13} aria-hidden="true" />
                  <span>Previous page</span>
                </span>
                <span className="docs-pager-title">{prev.title}</span>
              </Link>
            ) : (
              <span />
            )}

            {next ? (
              <Link to={`/docs/${next.slug}`} className="docs-pager-link is-next">
                <span className="docs-pager-dir">
                  <span>Next page</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </span>
                <span className="docs-pager-title">{next.title}</span>
              </Link>
            ) : (
              <span />
            )}
          </nav>

          <footer className="docs-article-footer">
            <span>Luremo v{SITE.version} · Local-first desktop workspace</span>
            <a href={SITE.githubUrl} target="_blank" rel="noreferrer">
              View source on GitHub
            </a>
          </footer>
        </article>
      </div>

      {/* Right sticky "On this page" outline */}
      <aside className="docs-outline" aria-label="On this page">
        {headings.length > 0 && (
          <div className="docs-outline-inner">
            <p className="docs-outline-title">On this page</p>
            <ul className="docs-outline-list">
              {headings.map((heading) => (
                <li key={heading.id}>
                  <a
                    href={`#${heading.id}`}
                    className={`docs-outline-link${heading.level === 3 ? ' is-nested' : ''}${activeId === heading.id ? ' is-active' : ''}`}
                    onClick={() => setActiveId(heading.id)}
                  >
                    {heading.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}
