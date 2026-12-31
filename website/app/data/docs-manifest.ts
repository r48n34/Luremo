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
        updatedAt: '2026-12-31',
      },
      {
        slug: 'installation',
        title: 'Installation',
        description:
          'Install Luremo on Windows or macOS from GitHub Releases, or build locally from source.',
        updatedAt: '2026-12-31',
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
        updatedAt: '2026-12-31',
      },
      {
        slug: 'notes-vault',
        title: 'Notes Vault & Scratchpad',
        description:
          'Work with local Markdown files, live cross-window draft sync, tab restore, and PDF/TXT/DOCX export.',
        updatedAt: '2026-12-30',
      },
      {
        slug: 'terminals-and-editor',
        title: 'Terminals & Code Editor',
        description:
          'Organize projects with terminal subgroups, stage changes in the Git panel, and edit files in split panes.',
        updatedAt: '2026-12-31',
      },
      {
        slug: 'screenshots',
        title: 'Screenshots & Screen Recorder',
        description:
          'Take and annotate screenshots or use Screen Recorder to save a region as MP4, WebM, or GIF.',
        updatedAt: '2026-12-31',
      },
      {
        slug: 'desktop-pill',
        title: 'Desktop Pill',
        description:
          'Configure the floating bar with live stats, Top CPU & Memory apps, 3 UI designs, and 6 shapes.',
        updatedAt: '2026-12-30',
      },
      {
        slug: 'system-monitor',
        title: 'System Monitor',
        description:
          'Track resource use and find which processes own listening TCP and UDP ports with Ports Inspector.',
        updatedAt: '2026-12-31',
      },
      {
        slug: 'built-in-tools',
        title: 'Built-in Offline Tools',
        description:
          'Reference for all 12 pure-Rust offline utilities across Images, PDF, Audio, Everyday, and Developer.',
        updatedAt: '2026-12-30',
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
          'Customize themes, border radius, backgrounds, opacity, zoom, tab restore, and startup behavior.',
        updatedAt: '2026-12-30',
      },
      {
        slug: 'github-sync',
        title: 'GitHub Sync',
        description:
          'Back up notes, per-OS desktop preferences, and settings to a private GitHub repo with commit restore.',
        updatedAt: '2026-12-30',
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
        updatedAt: '2026-12-31',
      },
      {
        slug: 'privacy',
        title: 'Privacy & Local Data',
        description:
          'Learn what runs offline, what stays local, and how credentials are protected in your OS keychain.',
        updatedAt: '2026-12-30',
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
