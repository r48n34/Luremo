import type { Config } from '@react-router/dev/config';
import { DOC_PRERENDER_PATHS } from './app/data/docs-manifest';

export default {
  ssr: false,
  prerender: ['/', '/download', '/tools', ...DOC_PRERENDER_PATHS],
} satisfies Config;
