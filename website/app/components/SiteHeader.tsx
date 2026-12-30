import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActionIcon,
  Drawer,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Download, Menu, Moon, Search, Sun, X } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { SITE } from '~/data/luremo';
import { BrandMark, GitHubMark } from './BrandMark';
import { DocsSearchModal } from './DocsSearchModal';

const NAV_LINKS = [
  { to: '/#features', label: 'Features' },
  { to: '/#compare', label: 'Compare' },
  { to: '/#sync', label: 'GitHub Sync' },
  { to: '/docs', label: 'Docs' },
];

const DOCS_NAV_LINKS = [
  { to: '/docs', label: 'Guide' },
  { to: '/tools', label: 'Tools' },
  { to: '/download', label: 'Download' },
];

export function SiteHeader() {
  const location = useLocation();
  const [opened, { toggle, close }] = useDisclosure(false);
  const [searchOpened, setSearchOpened] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const searchShortcut = useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPod|iPhone|iPad/i.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K'),
    () => 'Ctrl K',
  );
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: true });

  const normalizePath = (p: string) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);
  const currentPath = normalizePath(location.pathname);
  const isDocs = currentPath === '/docs' || currentPath.startsWith('/docs/');

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!isDocs) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpened((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDocs]);

  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', computedColorScheme);
    }
  }, [computedColorScheme]);

  const handleToggleColorScheme = () => {
    setColorScheme(computedColorScheme === 'dark' ? 'light' : 'dark');
  };

  const isCurrent = (to: string) => {
    if (to.startsWith('/#')) return false;
    if (to === '/docs') return isDocs;
    return currentPath === to;
  };

  if (isDocs) {
    return (
      <>
        <div className="site-header-sticky is-docs-bar">
          <header className="site-header">
            <div className="docs-header-inner">
              <div className="docs-header-brand-slot">
                <Link to="/" className="brand-link" aria-label="Luremo home">
                  <BrandMark size={24} />
                  <span className="brand-wordmark">{SITE.name}</span>
                </Link>
              </div>

              <div className="docs-header-main">
                <button
                  type="button"
                  className="docs-navbar-search"
                  onClick={() => setSearchOpened(true)}
                  aria-label="Search documentation"
                >
                  <Search size={14} aria-hidden="true" />
                  <span className="docs-navbar-search-label">Search</span>
                  <kbd className="docs-kbd-sm">{searchShortcut}</kbd>
                </button>

                <div className="docs-header-right">
                  <nav aria-label="Primary" className="docs-header-nav">
                    {DOCS_NAV_LINKS.map((item) => (
                      <Link
                        key={item.to}
                        to={item.to}
                        className="docs-header-link"
                        aria-current={isCurrent(item.to) ? 'page' : undefined}
                      >
                        {item.label}
                      </Link>
                    ))}
                  </nav>

                  <span className="docs-version-pill">v{SITE.version}</span>

                  <ActionIcon
                    variant="subtle"
                    size="lg"
                    radius="md"
                    onClick={handleToggleColorScheme}
                    className="header-icon-btn"
                    aria-label={
                      computedColorScheme === 'dark'
                        ? 'Switch to light mode'
                        : 'Switch to dark mode'
                    }
                  >
                    <Sun size={17} className="theme-icon-sun" aria-hidden="true" />
                    <Moon size={17} className="theme-icon-moon" aria-hidden="true" />
                  </ActionIcon>

                  <ActionIcon
                    component="a"
                    href={SITE.githubUrl}
                    target="_blank"
                    rel="noreferrer"
                    variant="subtle"
                    size="lg"
                    radius="md"
                    className="header-icon-btn"
                    aria-label="Luremo on GitHub"
                  >
                    <GitHubMark size={18} />
                  </ActionIcon>

                  <UnstyledButton
                    type="button"
                    className="mobile-menu-trigger docs-mobile-trigger"
                    onClick={toggle}
                    aria-label={opened ? 'Close navigation menu' : 'Open navigation menu'}
                    aria-expanded={opened}
                  >
                    {opened ? <X size={19} /> : <Menu size={19} />}
                  </UnstyledButton>
                </div>
              </div>
            </div>
          </header>
        </div>

        <DocsSearchModal opened={searchOpened} onClose={() => setSearchOpened(false)} />

        <Drawer
          opened={opened}
          onClose={close}
          position="right"
          size="min(82dvw, 20rem)"
          zIndex={300}
          transitionProps={{ transition: 'fade', duration: 140 }}
          overlayProps={{ backgroundOpacity: 0.72, blur: 4 }}
          closeButtonProps={{ 'aria-label': 'Close navigation menu' }}
          classNames={{
            content: 'mobile-drawer-content',
            header: 'mobile-drawer-header',
            body: 'mobile-drawer-body',
            close: 'mobile-drawer-close',
          }}
          title={
            <span className="drawer-brand">
              <BrandMark size={22} />
              <span>{SITE.name}</span>
            </span>
          }
        >
          <nav aria-label="Mobile" className="mobile-nav">
            <ul className="mobile-nav-list">
              <li>
                <Link to="/" onClick={close} className="mobile-nav-link">
                  Home
                </Link>
              </li>
              {DOCS_NAV_LINKS.filter((item) => item.to !== '/download').map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={close}
                    className="mobile-nav-link"
                    aria-current={isCurrent(item.to) ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mobile-nav-actions">
              <Link to="/download" onClick={close} className="btn-primary mobile-full-btn">
                <Download size={16} aria-hidden="true" />
                <span>Download Luremo</span>
              </Link>
              <a
                href={SITE.githubUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary mobile-full-btn"
              >
                <GitHubMark size={16} />
                <span>View on GitHub</span>
              </a>
            </div>
          </nav>
        </Drawer>
      </>
    );
  }

  return (
    <div className={`site-header-sticky${scrolled ? ' is-stuck' : ''}`}>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand-link" aria-label="Luremo home">
            <BrandMark size={26} />
            <span className="brand-wordmark">{SITE.name}</span>
          </Link>

          <nav aria-label="Primary" className="nav-pill-desktop">
            <ul className="nav-pill-list">
              {NAV_LINKS.map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    className="nav-pill-link"
                    aria-current={isCurrent(item.to) ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="header-actions-desktop">
            <ActionIcon
              variant="subtle"
              size="lg"
              radius="md"
              onClick={handleToggleColorScheme}
              className="header-icon-btn"
              aria-label={
                computedColorScheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
              }
            >
              <Sun size={17} className="theme-icon-sun" aria-hidden="true" />
              <Moon size={17} className="theme-icon-moon" aria-hidden="true" />
            </ActionIcon>

            <ActionIcon
              component="a"
              href={SITE.githubUrl}
              target="_blank"
              rel="noreferrer"
              variant="subtle"
              size="lg"
              radius="md"
              className="header-icon-btn"
              aria-label="Luremo on GitHub"
            >
              <GitHubMark size={18} />
            </ActionIcon>

            <Link to="/download" className="header-download-btn">
              Download
            </Link>
          </div>

          <div className="mobile-header-actions">
            <ActionIcon
              variant="subtle"
              size="lg"
              radius="md"
              onClick={handleToggleColorScheme}
              className="header-icon-btn"
              aria-label={
                computedColorScheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
              }
            >
              <Sun size={17} className="theme-icon-sun" aria-hidden="true" />
              <Moon size={17} className="theme-icon-moon" aria-hidden="true" />
            </ActionIcon>

            <ActionIcon
              component="a"
              href={SITE.githubUrl}
              target="_blank"
              rel="noreferrer"
              variant="subtle"
              size="lg"
              radius="md"
              className="header-icon-btn"
              aria-label="Luremo on GitHub"
            >
              <GitHubMark size={17} />
            </ActionIcon>

            <UnstyledButton
              type="button"
              className="mobile-menu-trigger"
              onClick={toggle}
              aria-label={opened ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={opened}
            >
              {opened ? <X size={20} /> : <Menu size={20} />}
            </UnstyledButton>
          </div>
        </div>
      </header>

      <Drawer
        opened={opened}
        onClose={close}
        position="right"
        size="min(82dvw, 20rem)"
        zIndex={300}
        transitionProps={{ transition: 'fade', duration: 140 }}
        overlayProps={{ backgroundOpacity: 0.72, blur: 4 }}
        closeButtonProps={{ 'aria-label': 'Close navigation menu' }}
        classNames={{
          content: 'mobile-drawer-content',
          header: 'mobile-drawer-header',
          body: 'mobile-drawer-body',
          close: 'mobile-drawer-close',
        }}
        title={
          <span className="drawer-brand">
            <BrandMark size={22} />
            <span>{SITE.name}</span>
          </span>
        }
      >
        <nav aria-label="Mobile" className="mobile-nav">
          <ul className="mobile-nav-list">
            <li>
              <Link to="/" onClick={close} className="mobile-nav-link">
                Home
              </Link>
            </li>
            {NAV_LINKS.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  onClick={close}
                  className="mobile-nav-link"
                  aria-current={isCurrent(item.to) ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>

          <div className="mobile-nav-actions">
            <Link to="/download" onClick={close} className="btn-primary mobile-full-btn">
              <Download size={16} aria-hidden="true" />
              <span>Download Luremo</span>
            </Link>
            <a
              href={SITE.githubUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary mobile-full-btn"
            >
              <GitHubMark size={16} />
              <span>View on GitHub</span>
            </a>
          </div>
        </nav>
      </Drawer>
    </div>
  );
}
