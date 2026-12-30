import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from '@react-router/dev/config';
import { DOC_PRERENDER_PATHS } from './app/data/docs-manifest';

export default {
  ssr: false,
  prerender: ['/', '/download', '/tools', '/404', ...DOC_PRERENDER_PATHS],
  buildEnd({ reactRouterConfig }) {
    const src = resolve(reactRouterConfig.buildDirectory, 'client/404/index.html');
    const dest = resolve(reactRouterConfig.buildDirectory, 'client/404.html');
    if (existsSync(src)) {
      copyFileSync(src, dest);
    }
  },
} satisfies Config;
