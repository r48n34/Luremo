import { useParams } from 'react-router';
import { DocsLayout } from '~/components/DocsLayout';
import { getDocPage } from '~/data/docs-content';
import { DEFAULT_DOC_SLUG, getDocEntry } from '~/data/docs-manifest';

export function meta({ params }: { params: { slug?: string } }) {
  const slug = params.slug ?? DEFAULT_DOC_SLUG;
  const entry = getDocEntry(slug);
  if (!entry) {
    return [{ title: 'Page not found | Luremo Docs' }];
  }
  return [
    { title: `${entry.title} | Luremo Docs` },
    { name: 'description', content: entry.description },
  ];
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
