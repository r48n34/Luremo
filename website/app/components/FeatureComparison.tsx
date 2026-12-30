import { ArrowRight, Check, Minus, X } from 'lucide-react';
import { Link } from 'react-router';
import { BrandMark } from './BrandMark';

type Availability = 'included' | 'not-bundled' | 'not-part-of-luremo';

type ComparisonRow = {
  feature: string;
  luremo: Availability;
  traditionalToolbox: Availability;
};

const COMPARISON_GROUPS: {
  title: string;
  description: string;
  rows: ComparisonRow[];
}[] = [
  {
    title: 'AI & vibe-coding workflow',
    description:
      'Luremo is built to work alongside coding agents. Launch your AI CLIs quickly, keep local snippets ready, and jump between terminals and notes.',
    rows: [
      {
        feature: 'Clickable file:line terminal links & local command snippets',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'One-click launchers for AI coding CLIs',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
    ],
  },
  {
    title: 'Development workspace',
    description:
      'Both cover editing and the terminal. Luremo adds a notes workflow, while a traditional toolbox often goes deeper on debugger and framework tooling.',
    rows: [
      {
        feature: 'Code editor with split panes',
        luremo: 'included',
        traditionalToolbox: 'included',
      },
      {
        feature: 'Integrated terminal',
        luremo: 'included',
        traditionalToolbox: 'included',
      },
      {
        feature: 'Local Markdown notes with wikilinks, live sync & PDF/TXT/DOCX export',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Private GitHub backup with per-OS desktop prefs & commit restore',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Refactoring, debugger & profiler',
        luremo: 'not-part-of-luremo',
        traditionalToolbox: 'included',
      },
      {
        feature: 'Framework & database tooling',
        luremo: 'not-part-of-luremo',
        traditionalToolbox: 'included',
      },
    ],
  },
  {
    title: 'Everyday toolkit',
    description:
      'The extras that often mean another app, subscription, or upload website, already inside the same free download.',
    rows: [
      {
        feature: 'Region screenshots with pin-to-screen & capture history',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Offline PDF merge, split & page organization',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Batch image conversion & redaction editor',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'QR code batch creation, customization & scanning',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Audio extraction, conversion & microphone recording',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Per-process CPU, memory & GPU monitor with health checks',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: 'Floating desktop pill with live stats, top apps & Now Playing',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
      {
        feature: '36 themes with custom backgrounds & 14 ambient light effects',
        luremo: 'included',
        traditionalToolbox: 'not-bundled',
      },
    ],
  },
];

const STATUS_LABELS: Record<Availability, string> = {
  included: 'Included',
  'not-bundled': 'Not bundled',
  'not-part-of-luremo': 'Not part of Luremo',
};

function AvailabilityMark({ status }: { status: Availability }) {
  const Icon = status === 'included' ? Check : status === 'not-bundled' ? X : Minus;

  return (
    <span className={`comparison-mark comparison-mark-${status}`}>
      <Icon size={15} strokeWidth={status === 'included' ? 2.8 : 2.3} aria-hidden="true" />
      <span className="visually-hidden">{STATUS_LABELS[status]}</span>
    </span>
  );
}

export function FeatureComparison() {
  return (
    <section
      id="compare"
      className="section-container section-band compare-section"
      aria-labelledby="compare-heading"
    >
      <div className="compare-intro">
        <h2 id="compare-heading" className="section-heading compare-heading">
          Big toolbox. One free app.
        </h2>
        <p className="compare-lede">
          Traditional coding toolboxes grew up around editors, files, and extensions.{' '}
          <strong className="compare-lede-emphasis">Luremo is born for AI and vibe coding:</strong>{' '}
          launch AI coding agents from quick terminals, and keep notes and everyday tools in one
          calm, free workspace. Every Luremo feature below is included in the free download.
        </p>
      </div>

      <div className="comparison-frame">
        <table className="comparison-table">
          <caption className="visually-hidden">
            Feature and licensing comparison between Luremo and a traditional coding toolbox
          </caption>
          <colgroup>
            <col className="compare-col-feature" />
            <col className="compare-col-luremo" />
            <col className="compare-col-toolbox" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="compare-feature-heading">
                Feature
              </th>
              <th
                scope="col"
                className="compare-vendor-heading compare-vendor-luremo"
                aria-label="Luremo: free, all features included"
              >
                <span className="compare-vendor-label">
                  <BrandMark size={19} />
                  <span>Luremo</span>
                </span>
                <span className="compare-vendor-price">Free, all included</span>
              </th>
              <th
                scope="col"
                className="compare-vendor-heading"
                aria-label="Traditional coding toolbox: paid plans are typical"
              >
                <span className="compare-vendor-label">
                  <span className="compare-vendor-name-full">Traditional coding toolbox</span>
                  <span className="compare-vendor-name-compact">Classic toolbox</span>
                </span>
                <span className="compare-vendor-price">
                  <span className="compare-vendor-price-full">Typically paid</span>
                  <span className="compare-vendor-price-compact">Paid plans</span>
                </span>
              </th>
            </tr>
          </thead>

          {COMPARISON_GROUPS.map((group) => (
            <tbody key={group.title} className="compare-group">
              <tr className="compare-group-row">
                <th colSpan={3} scope="rowgroup" className="compare-group-heading">
                  <h3 className="compare-group-title">{group.title}</h3>
                  <p className="compare-group-desc">{group.description}</p>
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr key={row.feature} className="compare-row">
                  <th scope="row" className="compare-feature">
                    {row.feature}
                  </th>
                  <td className="compare-cell compare-cell-luremo">
                    <AvailabilityMark status={row.luremo} />
                  </td>
                  <td className="compare-cell">
                    <AvailabilityMark status={row.traditionalToolbox} />
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>

        <div className="compare-promise">
          <p className="compare-zero" aria-hidden="true">
            $0
          </p>
          <div className="compare-promise-copy">
            <h3 className="compare-promise-title">Free means all of it.</h3>
            <p className="compare-promise-text">
              No subscription. No paid upgrade for the notes vault, GitHub sync, offline tools,
              screenshots, or Desktop Pill.
            </p>
          </div>
          <Link to="/download" className="text-link-action compare-promise-link">
            <span>Download Luremo</span>
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>

      <div className="compare-meta">
        <ul className="compare-legend" aria-label="Feature key">
          <li>
            <span className="comparison-mark comparison-mark-included" aria-hidden="true">
              <Check size={14} strokeWidth={2.8} />
            </span>
            <span>Included</span>
          </li>
          <li>
            <span className="comparison-mark comparison-mark-not-bundled" aria-hidden="true">
              <X size={14} strokeWidth={2.3} />
            </span>
            <span>Not bundled</span>
          </li>
          <li>
            <span className="comparison-mark comparison-mark-not-part-of-luremo" aria-hidden="true">
              <Minus size={14} strokeWidth={2.3} />
            </span>
            <span>Not part of Luremo</span>
          </li>
        </ul>

        <p className="compare-footnote">
          Compared in December 2026 with the features typically bundled in a traditional coding
          toolbox. This is a category-level comparison, not a specific product. Actual feature sets
          and licensing vary by product; plugins or separate subscriptions may add capabilities,
          including AI tools. Luremo is not affiliated with any coding-tool vendor.
        </p>
      </div>
    </section>
  );
}
