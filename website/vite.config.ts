import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig, type Plugin } from 'vite';

// Serve prerendered <route>/index.html files for extensionless paths during `vite preview`
// (matching Cloudflare Pages, Netlify, and Vercel static routing behavior).
function ssgPreviewFallback(): Plugin {
  return {
    name: 'ssg-preview-fallback',
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? '';
        if (rawUrl && rawUrl !== '/' && !rawUrl.endsWith('/') && !rawUrl.includes('.')) {
          const candidate = resolve('build/client', `.${rawUrl}`, 'index.html');
          if (existsSync(candidate)) {
            req.url = `${rawUrl}/index.html`;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [reactRouter(), ssgPreviewFallback()],
  resolve: {
    tsconfigPaths: true,
  },
});
