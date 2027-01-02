import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import { SegmentedControl } from '@mantine/core';
import { Link } from 'react-router';
import {
  buildBreadcrumbJsonLd,
  buildPageMeta,
  BUILT_IN_TOOLS,
  SHORTCUT_GROUPS,
  SITE,
  THEMES_PREVIEW,
  WORKSPACE_GUIDES,
} from '~/data/luremo';

export function meta() {
  const description =
    'Find the Screen Recorder, Git panel, Ports Inspector, and terminal subgroups in Luremo. Browse 12 offline utilities, keyboard shortcuts, and 36 themes.';

  return buildPageMeta({
    title: 'Workspace Features, 12 Offline Tools & Shortcuts | Luremo',
    description,
    path: '/tools',
    keywords: [
      'offline PDF studio',
      'offline image optimizer EXIF scrubber',
      'offline GIF studio',
      'local REST API client',
      'pure rust audio extractor',
      'offline QR code studio',
      'Luremo keyboard shortcuts',
    ],
    jsonLd: [
      buildBreadcrumbJsonLd([
        { name: 'Home', path: '/' },
        { name: 'Tools & Shortcuts', path: '/tools' },
      ]),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: 'Luremo Built-in Offline Tools',
        url: `${SITE.url}/tools`,
        numberOfItems: BUILT_IN_TOOLS.length,
        itemListElement: BUILT_IN_TOOLS.map((tool, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: tool.name,
          description: tool.summary,
        })),
      },
    ],
  });
}

const CATEGORIES = ['All', 'Images', 'PDF', 'Everyday', 'Audio', 'Developer'] as const;

export default function ToolsPage() {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');

  const filteredTools =
    category === 'All'
      ? BUILT_IN_TOOLS
      : BUILT_IN_TOOLS.filter((tool) => tool.category === category);

  return (
    <div className="subpage-flow">
      <section className="section-container subpage-hero">
        <p className="subpage-eyebrow">Pure-Rust Utilities · Zero Cloud Uploads · 36 Themes</p>
        <h1 className="subpage-title">Workspace features &amp; tools</h1>
        <p className="subpage-subtitle">
          Explore project tools in Terminals, Screenshots, and System Monitor, or browse the 12
          utilities in the Tools hub.
        </p>
      </section>

      <section className="section-container section-band-tight">
        <nav className="workspace-guides" aria-label="Workspace guides">
          {WORKSPACE_GUIDES.map((guide) => (
            <Link key={guide.path} to={guide.path}>
              <span className="tool-ledger-formats">{guide.location}</span>
              <strong className="tool-ledger-name">
                {guide.title} <ArrowUpRight size={16} aria-hidden="true" />
              </strong>
              <span className="tool-ledger-desc">{guide.summary}</span>
            </Link>
          ))}
        </nav>
      </section>

      <section className="section-container section-band">
        <h2 className="section-heading">12 offline utilities</h2>
        <div className="filter-bar">
          <SegmentedControl
            withItemsBorders={false}
            value={category}
            onChange={(val) => setCategory(val as (typeof CATEGORIES)[number])}
            data={CATEGORIES.map((item) => ({ label: item, value: item }))}
            className="category-segmented"
            aria-label="Filter tools by category"
          />
        </div>

        <div className="tools-ledger">
          {filteredTools.map((tool) => (
            <article key={tool.id} className="tool-ledger-row">
              <div className="tool-ledger-head">
                <h3 className="tool-ledger-name">{tool.name}</h3>
                <span className="tool-ledger-formats">{tool.formats}</span>
              </div>
              <p className="tool-ledger-desc">{tool.details}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section-container section-band">
        <h2 className="section-heading">Keyboard shortcuts</h2>
        <p className="section-lead-text">
          Use Cmd in place of Ctrl on macOS. Global shortcuts work even when Luremo is minimized to
          the system tray.
        </p>

        <div className="shortcuts-stack">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcut-block">
              <h3 className="shortcut-group-title">{group.title}</h3>
              <div className="table-scroll-wrap">
                <table className="shortcut-table">
                  <caption>{group.description}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Shortcut</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.items.map((item) => (
                      <tr key={item.action}>
                        <td className="shortcut-key-cell">
                          {item.keys.map((key, idx) => (
                            <span key={`${key}-${idx}`} className="kbd-combo">
                              {idx > 0 && <span className="kbd-plus">+</span>}
                              <kbd className="hero-kbd">{key}</kbd>
                            </span>
                          ))}
                        </td>
                        <td>{item.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="section-container section-band">
        <div className="themes-summary-panel">
          <div>
            <h2 className="section-heading">36 built-in themes</h2>
            <p className="staircase-desc">
              Switch between dark and light palettes including {THEMES_PREVIEW.join(', ')}, plus
              custom backgrounds, 14 ambient light animations, and adjustable window opacity.
            </p>
          </div>
          <Link to="/download" className="btn-primary">
            Download Luremo
          </Link>
        </div>
      </section>
    </div>
  );
}
