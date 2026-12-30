import { Link } from 'react-router';
import { SITE } from '~/data/luremo';
import { BrandMark, GitHubMark } from './BrandMark';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="section-container site-footer-inner">
        <div className="footer-brand-col">
          <Link to="/" className="brand-link">
            <BrandMark size={22} />
            <span className="footer-brand-name">{SITE.name}</span>
          </Link>
          <p className="footer-note">
            Local-first desktop workspace for markdown notes, terminals, code editing, screenshots,
            and system pills.
          </p>
        </div>

        <nav aria-label="Footer" className="footer-links-grid">
          <div className="footer-col">
            <p className="footer-col-title">Product</p>
            <ul className="footer-col-list">
              <li>
                <Link to="/#features">Features</Link>
              </li>
              <li>
                <Link to="/#sync">GitHub Sync</Link>
              </li>
              <li>
                <Link to="/docs">Documentation</Link>
              </li>
              <li>
                <Link to="/download">Download</Link>
              </li>
              <li>
                <Link to="/tools">Extras &amp; shortcuts</Link>
              </li>
              <li>
                <Link to="/docs/privacy">Privacy</Link>
              </li>
            </ul>
          </div>

          <div className="footer-col">
            <p className="footer-col-title">Source</p>
            <ul className="footer-col-list">
              <li>
                <a href={SITE.githubUrl} target="_blank" rel="noreferrer">
                  <GitHubMark size={14} />
                  <span>GitHub repository</span>
                </a>
              </li>
              <li>
                <a href={SITE.releasesUrl} target="_blank" rel="noreferrer">
                  Releases
                </a>
              </li>
              <li>
                <a href={SITE.changelogUrl} target="_blank" rel="noreferrer">
                  Changelog
                </a>
              </li>
              <li>
                <a href={SITE.issuesUrl} target="_blank" rel="noreferrer">
                  Report an issue
                </a>
              </li>
              <li>
                <a href={SITE.securityUrl} target="_blank" rel="noreferrer">
                  Security
                </a>
              </li>
              <li>
                <a href={SITE.licenseUrl} target="_blank" rel="noreferrer">
                  MIT License
                </a>
              </li>
            </ul>
          </div>
        </nav>
      </div>

      <div className="section-container footer-bottom">
        <p className="footer-copyright">Luremo desktop</p>
        <p className="footer-platform">
          <a href={SITE.githubUrl} target="_blank" rel="noreferrer" className="footer-meta-link">
            <GitHubMark size={14} />
            <span>r48n34/Luremo</span>
          </a>
          <span className="footer-meta-sep" aria-hidden="true">
            ·
          </span>
          <a href={SITE.licenseUrl} target="_blank" rel="noreferrer" className="footer-meta-link">
            MIT License
          </a>
        </p>
      </div>
    </footer>
  );
}
