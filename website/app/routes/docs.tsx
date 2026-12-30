import { useParams } from 'react-router';
import { DocsLayout } from '~/components/DocsLayout';
import { getDocPage } from '~/data/docs-content';
import { DEFAULT_DOC_SLUG, getDocEntry } from '~/data/docs-manifest';
import { buildPageMeta } from '~/data/luremo';

export function meta({ params }: { params: { slug?: string } }) {
  const slug = params.slug ?? DEFAULT_DOC_SLUG;
  const entry = getDocEntry(slug);
  const path = params.slug ? `/docs/${slug}` : '/docs';
  if (!entry) {
    return buildPageMeta({
      title: 'Page not found | Luremo Docs',
      description: 'The requested documentation page could not be found.',
      path,
      noIndex: true,
    });
  }
  return buildPageMeta({
    title: `${entry.title} | Luremo Docs`,
    description: entry.description,
    path,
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
