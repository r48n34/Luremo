import { Link } from 'react-router';
import { buildPageMeta } from '~/data/luremo';

export function meta() {
  return buildPageMeta({
    title: '404: Page Not Found | Luremo',
    description: 'The requested Luremo page could not be found.',
    path: '/404',
    noIndex: true,
  });
}

export default function NotFoundPage() {
  return (
    <section className="section-container error-boundary">
      <h1>Page not found</h1>
      <p>The requested page does not exist. Return to the homepage or documentation.</p>
      <div className="hero-actions" style={{ justifyContent: 'center' }}>
        <Link className="btn-primary" to="/">
          Back to homepage
        </Link>
        <Link className="btn-secondary" to="/docs">
          Browse docs
        </Link>
      </div>
    </section>
  );
}
