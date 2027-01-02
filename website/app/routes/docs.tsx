import { useParams } from 'react-router';
import { DocsLayout } from '~/components/DocsLayout';
import { getDocPage } from '~/data/docs-content';
import { DEFAULT_DOC_SLUG, getDocEntry } from '~/data/docs-manifest';
import { buildBreadcrumbJsonLd, buildPageMeta, SITE } from '~/data/luremo';

export function meta({ params }: { params: { slug?: string } }) {
  const isDocsIndex = !params.slug;
  const slug = params.slug ?? DEFAULT_DOC_SLUG;
  const entry = getDocEntry(slug);
  const path = params.slug ? `/docs/${slug}` : '/docs';
  if (!entry) {
    return buildPageMeta({
      title: 'Page Not Found | Luremo Docs',
      description: 'The requested documentation page could not be found.',
      path,
      noIndex: true,
    });
  }

  const canonicalPath = `/docs/${slug}`;
  const title = isDocsIndex
    ? 'Luremo Documentation — Guides, Tools & Shortcuts'
    : `${entry.title} | Luremo Docs`;

  return buildPageMeta({
    title,
    description: entry.description,
    path,
    canonicalPath,
    type: 'article',
    modifiedTime: entry.updatedAt,
    section: entry.groupTitle,
    keywords: [
      'Luremo docs',
      entry.title,
      entry.groupTitle,
      'Luremo guide',
      'local-first workspace',
    ],
    jsonLd: [
      buildBreadcrumbJsonLd([
        { name: 'Home', path: '/' },
        { name: 'Docs', path: '/docs/what-is-luremo' },
        ...(slug === 'what-is-luremo' ? [] : [{ name: entry.title, path: canonicalPath }]),
      ]),
      {
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: entry.title,
        description: entry.description,
        dateModified: entry.updatedAt,
        url: `${SITE.url}${canonicalPath}`,
        isPartOf: {
          '@type': 'WebSite',
          name: `${SITE.name} Docs`,
          url: `${SITE.url}/docs/what-is-luremo`,
        },
      },
    ],
  });
}

export default function DocsPage() {
  const params = useParams();
  const slug = params.slug ?? DEFAULT_DOC_SLUG;
  const page = getDocPage(slug);

  if (!page) {
    throw new Response('Documentation page not found', { status: 404 });
  }

  return <DocsLayout page={page} />;
}
