import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig, type Plugin } from 'vite';

// Serve prerendered <route>/index.html files for extensionless paths during `vite preview`
// (matching Vercel static routing behavior).
function ssgPreviewFallback(): Plugin {
  return {
    name: 'ssg-preview-fallback',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? '';
        if (rawUrl && rawUrl !== '/' && !rawUrl.endsWith('/') && !rawUrl.includes('.')) {
          const candidate = resolve('build/client', `.${rawUrl}`, 'index.html');
          if (existsSync(candidate)) {
            req.url = `${rawUrl}/index.html`;
          } else if (existsSync(resolve('build/client/404.html'))) {
            res.statusCode = 404;
            req.url = '/404.html';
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
