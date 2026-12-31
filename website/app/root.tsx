import '@mantine/core/styles.css';
import './styles/global.css';
import './styles/docs.css';

import { useEffect } from 'react';
import { ColorSchemeScript, MantineProvider, mantineHtmlProps } from '@mantine/core';
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
} from 'react-router';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { buildPageMeta, SITE } from './data/luremo';
import { luremoTheme } from './theme';

export function meta() {
  return buildPageMeta({
    title: `${SITE.name} — Local-First Developer Workspace & Offline Tools`,
    description:
      'Free, local-first desktop app built with Rust: Markdown notes with private GitHub sync, quick terminals, code editor, screenshots, 12 offline tools, and floating system pills.',
    path: '/',
  });
}

export function links() {
  return [
    { rel: 'icon', type: 'image/png', sizes: '64x64', href: '/favicon.png' },
    { rel: 'apple-touch-icon', sizes: '256x256', href: '/luremo-icon.png' },
    { rel: 'manifest', href: '/site.webmanifest' },
    { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
    {
      rel: 'preconnect',
      href: 'https://fonts.gstatic.com',
      crossOrigin: 'anonymous',
    },
    {
      rel: 'stylesheet',
      href: 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap',
    },
  ];
}

function PageFrame({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const isDocs =
    location.pathname === '/docs' ||
    location.pathname === '/docs/' ||
    location.pathname.startsWith('/docs/');

  useEffect(() => {
    if (!location.hash) return;
    const rawId = location.hash.slice(1);
    let targetId = rawId;
    try {
      targetId = decodeURIComponent(rawId);
    } catch {
      // Keep raw hash fragment if it contains invalid percent-encoding.
    }
    const raf = window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [location.hash]);

  return (
    <div className="page-shell">
      <SiteHeader />
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
      {!isDocs && <SiteFooter />}
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" {...mantineHtmlProps}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)" />
        <meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)" />
        <meta name="referrer" content="strict-origin-when-cross-origin" />
        <ColorSchemeScript defaultColorScheme="dark" />
        <Meta />
        <Links />
      </head>
      <body>
        <MantineProvider theme={luremoTheme} defaultColorScheme="dark">
          <a href="#main-content" className="skip-link">
            Skip to main content
          </a>
          <PageFrame>{children}</PageFrame>
        </MantineProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  let heading = 'Something went wrong';
  let details = 'An unexpected error occurred while rendering this page.';

  if (isRouteErrorResponse(error)) {
    heading = error.status === 404 ? 'Page not found' : `Error ${error.status}`;
    details =
      error.status === 404
        ? 'The requested page does not exist. Return to the homepage or documentation.'
        : error.statusText || details;
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
  }

  return (
    <section className="section-container error-boundary">
      <h1>{heading}</h1>
      <p>{details}</p>
      <a className="btn-primary" href="/">
        Back to homepage
      </a>
    </section>
  );
}
