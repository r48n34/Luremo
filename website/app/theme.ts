import { createTheme } from '@mantine/core';

export const luremoTheme = createTheme({
  primaryColor: 'cobalt',
  colors: {
    cobalt: [
      '#edf2ff',
      '#dbe4ff',
      '#bac8ff',
      '#8ea8ff',
      '#6885fb',
      '#4f6ef7',
      '#4462e8',
      '#3a57db',
      '#2f4ac4',
      '#243ba3',
    ],
    dark: [
      '#f5f5f7',
      '#d4d4dc',
      '#b4b4be',
      '#a1a1aa',
      '#71717a',
      '#3f3f46',
      '#27272d',
      '#18181d',
      '#111115',
      '#09090b',
    ],
  },
  fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontFamilyMonospace: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  headings: {
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    fontWeight: '600',
  },
  defaultRadius: 'md',
  cursorType: 'pointer',
});
