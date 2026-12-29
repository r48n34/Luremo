export type DocNavItem = {
  slug: string;
  title: string;
  description: string;
  /** ISO date string (YYYY-MM-DD) updated whenever this guide changes. */
  updatedAt: string;
};

export type DocSidebarGroup = {
  id: string;
  title: string;
  items: DocNavItem[];
};

export const DEFAULT_DOC_SLUG = 'what-is-luremo';

export const DOC_SIDEBAR_GROUPS: DocSidebarGroup[] = [
  {
    id: 'introduction',
    title: 'Introduction',
    items: [
      {
        slug: 'what-is-luremo',
        title: 'What is Luremo?',
        description:
          'Overview of Luremo, its local-first workspace design, and what is included out of the box.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'installation',
        title: 'Installation',
        description:
          'Install Luremo on Windows or macOS from GitHub Releases, or build locally from source.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'quick-start',
        title: 'Quick Start',
        description:
          'Create a private GitHub repo, generate a fine-grained access token, link Sync, and pick your Notes Vault.',
        updatedAt: '2026-12-29',
      },
    ],
  },
  {
    id: 'using-luremo',
    title: 'Using Luremo',
    items: [
      {
        slug: 'quick-search-and-shortcuts',
        title: 'Quick Search & Shortcuts',
        description:
          'Master Quick Search (Ctrl+K) prefixes, global hotkeys, and everyday personalization basics.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'notes-vault',
        title: 'Notes Vault & Scratchpad',
        description:
          'Work with plain local Markdown files, Edit/Split/Preview views, wikilinks, and floating tabs.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'terminals-and-editor',
        title: 'Terminals & Code Editor',
        description:
          'Organize multi-pane terminals, snippets, IDE launchers, and the built-in split code editor.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'screenshots',
        title: 'Screenshots',
        description:
          'Capture screen regions with a magnifier, pin shots on screen, annotate, and manage history.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'desktop-pill',
        title: 'Desktop Pill',
        description:
          'Configure the floating always-on-top bar with live stats, Now Playing, 16 styles, and 6 shapes.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'built-in-tools',
        title: 'Built-in Offline Tools',
        description:
          'Reference for all 11 pure-Rust offline utilities across Images, PDF, Audio, Everyday, and Developer.',
        updatedAt: '2026-12-29',
      },
    ],
  },
  {
    id: 'settings-and-sync',
    title: 'Settings & Sync',
    items: [
      {
        slug: 'basic-settings',
        title: 'Basic Settings',
        description:
          'Customize themes, backgrounds, opacity, zoom, navigation menus, startup behavior, and close options.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'github-sync',
        title: 'GitHub Sync',
        description:
          'Set up private repository backup with a Fine-Grained Personal Access Token and conflict safety.',
        updatedAt: '2026-12-29',
      },
    ],
  },
  {
    id: 'reference',
    title: 'Reference',
    items: [
      {
        slug: 'shortcuts',
        title: 'Keyboard Shortcuts',
        description:
          'Global hotkeys, Quick Search prefixes, main window shortcuts, and Code Editor keybindings.',
        updatedAt: '2026-12-29',
      },
      {
        slug: 'privacy',
        title: 'Privacy & Local Data',
        description:
          'Learn what runs offline, what stays local, and how credentials are protected in your OS keychain.',
        updatedAt: '2026-12-29',
      },
    ],
  },
];

export type FlatDocEntry = DocNavItem & {
  groupId: string;
  groupTitle: string;
};

export const FLAT_DOC_ENTRIES: FlatDocEntry[] = DOC_SIDEBAR_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    ...item,
    groupId: group.id,
    groupTitle: group.title,
  })),
);

export const DOC_SLUGS: string[] = FLAT_DOC_ENTRIES.map((entry) => entry.slug);

export const DOC_PRERENDER_PATHS: string[] = ['/docs', ...DOC_SLUGS.map((slug) => `/docs/${slug}`)];

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Timezone-stable date formatter (prevents SSR/prerender hydration mismatches). */
export function formatDocDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTH_NAMES[monthIdx];
  if (!month || !Number.isFinite(day)) return isoDate;
  return `${month} ${day}, ${year}`;
}

export function getDocEntry(slug: string): FlatDocEntry | undefined {
  return FLAT_DOC_ENTRIES.find((entry) => entry.slug === slug);
}

export function getPrevNextDoc(slug: string): {
  prev: FlatDocEntry | null;
  next: FlatDocEntry | null;
} {
  const index = FLAT_DOC_ENTRIES.findIndex((entry) => entry.slug === slug);
  if (index === -1) return { prev: null, next: null };
  return {
    prev: index > 0 ? FLAT_DOC_ENTRIES[index - 1] : null,
    next: index < FLAT_DOC_ENTRIES.length - 1 ? FLAT_DOC_ENTRIES[index + 1] : null,
  };
}
