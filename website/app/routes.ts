import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  index('routes/home.tsx'),
  route('download', 'routes/download.tsx'),
  route('tools', 'routes/tools.tsx'),
  route('docs', 'routes/docs.tsx', { id: 'docs-index' }),
  route('docs/:slug', 'routes/docs.tsx', { id: 'docs-page' }),
  route('*', 'routes/not-found.tsx'),
] satisfies RouteConfig;
