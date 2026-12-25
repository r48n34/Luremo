import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Drawer,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Download, Menu, Moon, Sun, X } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { SITE } from '~/data/luremo';
import { BrandMark, GitHubMark } from './BrandMark';

const NAV_LINKS = [
  { to: '/#features', label: 'Features' },
  { to: '/#compare', label: 'Compare' },
  { to: '/#sync', label: 'GitHub Sync' },
];

export function SiteHeader() {
  const location = useLocation();
  const [opened, { toggle, close }] = useDisclosure(false);
  const [scrolled, setScrolled] = useState(false);
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme('dark', { getInitialValueInEffect: true });

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', computedColorScheme);
    }
  }, [computedColorScheme]);

  const handleToggleColorScheme = () => {
    setColorScheme(computedColorScheme === 'dark' ? 'light' : 'dark');
  };

  const normalizePath = (p: string) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);
  const currentPath = normalizePath(location.pathname);

  const isCurrent = (to: string) => {
    if (to.startsWith('/#')) return false;
    return currentPath === to;
  };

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
