import type { DocVisualId } from '~/components/DocsVisuals';
import { FLAT_DOC_ENTRIES } from './docs-manifest';

export type InlineSegment =
  | string
  | { strong: string }
  | { code: string }
  | { kbd: string }
  | { link: string; to: string; external?: boolean };

export type TableCell = string | InlineSegment[];

export type DocVisualCallout = {
  index: number;
  label: string;
  detail: string;
};

export type DocBlock =
  | { type: 'paragraph'; content: InlineSegment[] }
  | {
      type: 'callout';
      tone: 'info' | 'tip' | 'warning';
      title?: string;
      content: InlineSegment[];
    }
  | {
      type: 'list';
      ordered?: boolean;
      items: InlineSegment[][];
    }
  | {
      type: 'code';
      language: string;
      code: string;
    }
  | {
      type: 'table';
      headers: string[];
      rows: TableCell[][];
    }
  | {
      type: 'visual';
      visualId: DocVisualId;
      caption: string;
      callouts?: DocVisualCallout[];
    }
  | {
      type: 'image';
      src: string;
      alt: string;
      caption?: string;
    };

export type DocSection = {
  id: string;
  title: string;
  level: 2 | 3;
  blocks: DocBlock[];
};

export type DocPage = {
  slug: string;
  title: string;
  description: string;
  lead: InlineSegment[];
  introBlocks?: DocBlock[];
  sections: DocSection[];
};

const DOC_PAGES: Record<string, DocPage> = {
  'what-is-luremo': {
    slug: 'what-is-luremo',
    title: 'What is Luremo?',
    description:
      'Overview of Luremo, its local-first workspace design, and what is included out of the box.',
    lead: [
      'Luremo is a lightweight, local-first desktop workspace built with ',
      { strong: 'Tauri v2, Rust, and React' },
      '. Instead of juggling separate apps for notes, screenshots, PDF merging, QR scanning, image editing, quick terminals, and system widgets, Luremo keeps your everyday essentials inside one calm, fast window.',
    ],
    introBlocks: [
      {
        type: 'callout',
        tone: 'info',
        content: [
          'Just want to get up and running? Skip straight to ',
          { link: 'Installation', to: '/docs/installation' },
          ' or the ',
          { link: 'Quick Start guide', to: '/docs/quick-start' },
          '.',
        ],
      },
    ],
    sections: [
      {
        id: 'why-luremo',
        title: 'Core Principles',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Local-first & offline by default' },
                ' — Converting images, editing PDFs, scrubbing EXIF metadata, scanning QR codes, and extracting audio run natively on your computer with zero uploads.',
              ],
              [
                { strong: 'Your files stay yours' },
                ' — Notes are ordinary ',
                { code: '.md' },
                ' / ',
                { code: '.mdx' },
                ' files stored in a folder you choose on disk.',
              ],
              [
                { strong: 'Fast & lightweight' },
                ' — Opens quickly, sits cleanly in your system tray when minimized, and uses pure-Rust backends instead of heavy runtime bundles.',
              ],
              [
                { strong: 'Customizable layout' },
                ' — Switch among 36 built-in themes, add custom backgrounds, reorder the left Activity Ribbon, and hide anything you do not use.',
              ],
            ],
          },
        ],
      },
      {
        id: 'whats-inside',
        title: "What's Inside",
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Area', 'Highlights'],
            rows: [
              [
                [{ strong: 'Notes & Scratchpad' }],
                [
                  'Edit, Split, and Preview views, ',
                  { code: '[[wikilinks]]' },
                  ', live cross-window draft sync, tab restore, PDF/TXT/DOCX export, and global ',
                  { kbd: 'Ctrl+Shift+Space' },
                  ' Quick Scratchpad.',
                ],
              ],
              [
                [{ strong: 'Terminals & Code Editor' }],
                [
                  'Nested directory groups, a Git panel for staging changes and reviewing commits, clickable ',
                  { code: 'file:line' },
                  ' links, local snippets, and a split-pane built-in code editor.',
                ],
              ],
              [
                [{ strong: 'Screenshots' }],
                [
                  'Region capture (',
                  { kbd: 'Ctrl+Alt+S' },
                  ') with a magnifier and window snapping. Use Screen Recorder to save MP4, WebM, or GIF clips.',
                ],
              ],
              [
                [{ strong: 'Desktop Pill' }],
                [
                  'Always-on-top floating bar showing clock, CPU, GPU, RAM, Top CPU & Memory apps, network speed, storage, uptime, and Now Playing in 3 refined UI designs and 6 shapes.',
                ],
              ],
              [
                [{ strong: 'System Monitor' }],
                [
                  'Check CPU, GPU, memory, network, and storage. Use Ports Inspector to find the process behind a listening port.',
                ],
              ],
              [
                [{ strong: '12 Offline Tools' }],
                [
                  'File Converter, Image Editor, Image Optimizer & EXIF Scrubber, GIF Studio, PDF Studio, Color Studio, Archive Studio & Encryptor, QR Studio, Audio Extractor, Sound Recorder, Local API Client, and Quick Utilities.',
                ],
              ],
              [
                [{ strong: 'Optional GitHub Sync' }],
                [
                  'Back up notes, bookmarks, settings, and per-OS desktop preferences directly to your own private GitHub repository using a Personal Access Token.',
                ],
              ],
            ],
          },
        ],
      },
      {
        id: 'desktop-shell',
        title: 'Understanding the Workspace Shell',
        level: 2,
        blocks: [
          {
            type: 'visual',
            visualId: 'workspace-shell',
            caption: 'Luremo 3-zone desktop shell and where each core control lives.',
            callouts: [
              {
                index: 1,
                label: 'Top Command Bar',
                detail: 'Press Ctrl+K / Ctrl+P to jump anywhere.',
              },
              {
                index: 2,
                label: 'Activity Ribbon',
                detail: 'Switch between Notes, Terminals, System Monitor, Screenshots, and Tools.',
              },
              {
                index: 3,
                label: 'View Mode Toggle',
                detail: 'Flip Edit, Split, and Preview (Ctrl+E).',
              },
              {
                index: 4,
                label: 'Settings & Sync',
                detail: 'Pinned at bottom of the left ribbon.',
              },
              {
                index: 5,
                label: 'Status Bar',
                detail: 'Live CPU/GPU/RAM stats, save status, and Sync pill.',
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              'Luremo uses a clean three-zone layout inspired by Obsidian and VS Code so everything stays predictable:',
            ],
          },
          {
            type: 'list',
            items: [
              [
                { strong: 'Top Command Bar' },
                ' — Contains the ',
                { code: 'LR Luremo' },
                ' menu on the left, the centered Quick Search button (',
                { kbd: 'Ctrl+K' },
                ' / ',
                { kbd: 'Ctrl+P' },
                '), and the app menu plus window controls on the right.',
              ],
              [
                { strong: 'Left Activity Ribbon' },
                ' — Quick icons for Notes Vault, Applications, Bookmarks, Terminals, System Monitor, Screenshots, and Tools, with Settings and GitHub Sync pinned at the bottom.',
              ],
              [
                { strong: 'Bottom Status Bar' },
                ' — Displays live PC stats (configurable to left or right), OS label, active note word/line/save state, and your GitHub Sync status pill.',
              ],
            ],
          },
        ],
      },
    ],
  },

  installation: {
    slug: 'installation',
    title: 'Installation',
    description:
      'Install Luremo on Windows or macOS from GitHub Releases, or build locally from source.',
    lead: [
      'Luremo supports ',
      { strong: 'Windows 10 / 11' },
      ' (prebuilt ',
      { code: '.msi' },
      ' / ',
      { code: '.exe' },
      ') and ',
      { strong: 'macOS' },
      ' (prebuilt Apple Silicon ',
      { code: '.dmg' },
      ', or build from source on Intel Macs).',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'installation-flow',
        caption: 'First-time installation flow from download to your local Notes Vault.',
        callouts: [
          {
            index: 1,
            label: 'Install',
            detail: 'Grab a release installer or build with Rust + Bun.',
          },
          {
            index: 2,
            label: 'Choose Vault',
            detail: 'Point to any folder of plain .md / .mdx files.',
          },
          {
            index: 3,
            label: 'Optional Setup',
            detail: 'Enable tray mode, autostart, Pill, or GitHub Sync.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'windows',
        title: 'Install on Windows',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Official Windows installers are distributed as native ',
              { code: '.msi' },
              ' or ',
              { code: '.exe' },
              ' packages through ',
              {
                link: 'GitHub Releases',
                to: 'https://github.com/r48n34/Luremo/releases',
                external: true,
              },
              '.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Open the latest release on GitHub Releases and download the Windows installer.'],
              [
                'Run the installer and follow the setup prompts. Windows 11 already includes the required ',
                { strong: 'WebView2 Runtime' },
                '.',
              ],
              [
                'Launch Luremo from the Start menu. On first open, choose where your local Notes Vault folder should live.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Optional Windows integration',
            content: [
              'After installing, visit ',
              { strong: 'Settings → Workspace & OS' },
              ' to enable ',
              { strong: 'Launch at login' },
              ' or add ',
              { strong: '"Open in Luremo"' },
              ' to both classic and Windows 11 File Explorer right-click menus.',
            ],
          },
        ],
      },
      {
        id: 'macos',
        title: 'Install on macOS',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Prebuilt macOS Apple Silicon ',
              { code: '.dmg' },
              ' installers are published through ',
              {
                link: 'GitHub Releases',
                to: 'https://github.com/r48n34/Luremo/releases',
                external: true,
              },
              '. On Intel Macs, you can build Luremo natively from source using the commands below (see ',
              { link: 'Build from Source', to: '#build-from-source' },
              ').',
            ],
          },
          {
            type: 'list',
            items: [
              [
                'On macOS, press ',
                { kbd: 'Cmd' },
                ' wherever shortcuts show ',
                { kbd: 'Ctrl' },
                '.',
              ],
              [
                'Secrets (such as your GitHub token) are stored safely in ',
                { strong: 'macOS Keychain' },
                '.',
              ],
              [
                'macOS will ask for ',
                { strong: 'Screen Recording' },
                ' permission for screenshots, screen recordings, and the eyedropper.',
              ],
              [
                'Installed app launchers use native macOS app icon extraction (bundle ',
                { code: '.icns' },
                ' fallback via ',
                { code: 'sips' },
                ').',
              ],
            ],
          },
        ],
      },
      {
        id: 'build-from-source',
        title: 'Build from Source',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'To run in development mode or generate your own native installer, make sure you have ',
              { strong: 'Rust (stable)' },
              ' (plus MSVC Build Tools on Windows) and ',
              { strong: 'Bun' },
              ' (or Node.js) installed.',
            ],
          },
          {
            type: 'code',
            language: 'powershell',
            code: `# 1. Clone the repository
git clone https://github.com/r48n34/Luremo.git
cd Luremo

# 2. Install frontend dependencies
bun install

# 3. Start in development mode
bun run tauri dev

# 4. Build production installer / executable
bun run tauri build`,
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Verify your local build',
            content: [
              'You can run frontend tests with ',
              { code: 'bun test' },
              ', frontend build with ',
              { code: 'bun run build' },
              ', and Rust backend tests with ',
              { code: 'cargo test --manifest-path src-tauri/Cargo.toml' },
              '.',
            ],
          },
        ],
      },
      {
        id: 'updates',
        title: 'Checking for Updates',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Settings → Updates' },
              ' to compare your installed Luremo version against the latest production release published on GitHub Releases.',
            ],
          },
        ],
      },
    ],
  },

  'quick-start': {
    slug: 'quick-start',
    title: 'Quick Start',
    description:
      'Set up your private GitHub repo, generate a scoped access token, link Sync, and start using Luremo.',
    lead: [
      'A fast walkthrough to get Luremo set up on your computer — starting with the ',
      {
        strong:
          'most important step: creating a private GitHub repository, generating a scoped access token, and linking it to GitHub Sync',
      },
      ' so your notes, bookmarks, and settings stay backed up safely across devices.',
    ],
    sections: [
      {
        id: 'step-1-github-sync',
        title: '1. Set Up Private GitHub Sync (Most Important)',
        level: 2,
        blocks: [
          {
            type: 'visual',
            visualId: 'github-sync-controls',
            caption:
              'Recommended single-repo setup: create a private repo first, create a scoped fine-grained token, then link it inside Luremo.',
            callouts: [
              {
                index: 1,
                label: 'Private Repo',
                detail: 'Create a dedicated Private repo first (e.g. luremo-notes).',
              },
              {
                index: 2,
                label: 'Fine-Grained Token',
                detail: 'Only select your repo + Contents: Read and write.',
              },
              {
                index: 3,
                label: 'Link in Luremo',
                detail: 'Paste github_pat_… in GitHub Sync and pick Connect Existing Repo.',
              },
              {
                index: 4,
                label: 'Conflict Safety',
                detail: 'Keep Ask on conflict enabled so edits are never overwritten silently.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Important: Use a private repo & fine-grained token',
            content: [
              'Always choose ',
              { strong: 'Private' },
              ' for your sync repository, and prefer a ',
              { strong: 'Fine-grained personal access token' },
              ' (',
              { code: 'github_pat_...' },
              ') limited to that single repository. Browser OAuth sign-in is temporarily disabled.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                { strong: 'Create a private GitHub repository' },
                ' — Open ',
                {
                  link: 'github.com/new',
                  to: 'https://github.com/new',
                  external: true,
                },
                ', name it (for example ',
                { code: 'luremo-notes' },
                '), select ',
                { strong: 'Private' },
                ', and click ',
                { strong: 'Create repository' },
                '.',
              ],
              [
                { strong: 'Generate a scoped access token' },
                ' — Open ',
                {
                  link: 'Fine-grained personal access tokens',
                  to: 'https://github.com/settings/personal-access-tokens/new',
                  external: true,
                },
                ', name it ',
                { code: 'Luremo Notes Sync' },
                ', and pick an expiration (for example ',
                { strong: '90 days' },
                ').',
              ],
              [
                'Under ',
                { strong: 'Repository access' },
                ', pick ',
                { strong: 'Only select repositories' },
                ' → choose only your new private repo.',
              ],
              [
                'Under ',
                { strong: 'Permissions → Repository permissions' },
                ', set ',
                { strong: 'Contents' },
                ' to ',
                { strong: 'Read and write' },
                ' (Metadata: Read-only is added automatically). Leave all other permissions off.',
              ],
              [
                'Click ',
                { strong: 'Generate token' },
                ' and copy the ',
                { code: 'github_pat_...' },
                ' value immediately (GitHub only shows it once).',
              ],
              [
                { strong: 'Link it inside Luremo' },
                ' — Click ',
                { strong: 'GitHub Sync' },
                ' at the bottom of the left Activity Ribbon, paste your ',
                { code: 'github_pat_...' },
                ' token, and click ',
                { strong: 'Connect' },
                '. (Saved securely in Windows Credential Manager or macOS Keychain.)',
              ],
              [
                { strong: 'Select your private repo & sync' },
                ' — Under ',
                { strong: 'Connect Existing Repo' },
                ', click your private repo. Luremo links ',
                { code: 'main' },
                ' and runs your first sync right away. Press ',
                { kbd: 'Ctrl+Shift+S' },
                ' anytime afterward to sync manually.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            content: [
              'Want details on what syncs vs. stays local, auto-sync intervals, or conflict handling? See the full ',
              { link: 'GitHub Sync guide', to: '/docs/github-sync' },
              '.',
            ],
          },
        ],
      },
      {
        id: 'sync-step-1-repo',
        title: '1a. Create a Private Repo on GitHub',
        level: 3,
        blocks: [
          {
            type: 'visual',
            visualId: 'github-create-repo',
            caption: 'Screen guide for github.com/new — always pick Private for your notes.',
            callouts: [
              {
                index: 1,
                label: 'Repository name',
                detail: 'Name it something memorable like luremo-notes.',
              },
              {
                index: 2,
                label: 'Private',
                detail: 'Keep your notes, bookmarks, and terminal profiles private.',
              },
              {
                index: 3,
                label: 'Create repository',
                detail: 'Click to create the empty repo before generating your token.',
              },
            ],
          },
        ],
      },
      {
        id: 'sync-step-2-token',
        title: '1b. Generate a Fine-Grained Access Token',
        level: 3,
        blocks: [
          {
            type: 'visual',
            visualId: 'github-create-token',
            caption:
              'Screen guide for github.com/settings/personal-access-tokens/new — scope it to just one repo.',
            callouts: [
              {
                index: 1,
                label: 'Token name & expiry',
                detail: 'e.g. Luremo Notes Sync with a 90-day expiration.',
              },
              {
                index: 2,
                label: 'Only select repositories',
                detail: 'Restrict access strictly to your private notes repo.',
              },
              {
                index: 3,
                label: 'Contents: Read and write',
                detail: 'Leave every other permission off (Metadata is automatic).',
              },
              {
                index: 4,
                label: 'Copy github_pat_…',
                detail: 'GitHub shows this token once — copy it right after generating.',
              },
            ],
          },
        ],
      },
      {
        id: 'sync-step-3-connect',
        title: '1c. Paste the Token in Luremo',
        level: 3,
        blocks: [
          {
            type: 'visual',
            visualId: 'luremo-connect-token',
            caption: 'Luremo GitHub Sync sign-in screen — tokens are stored in your OS keychain.',
            callouts: [
              {
                index: 1,
                label: 'GitHub Sync icon',
                detail: 'Click the sync icon pinned at the bottom of the left ribbon.',
              },
              {
                index: 2,
                label: 'Token field',
                detail: 'Paste your github_pat_… token; Luremo confirms it is fine-grained.',
              },
              {
                index: 3,
                label: 'Connect',
                detail:
                  'Verifies and saves securely to Windows Credential Manager / macOS Keychain.',
              },
            ],
          },
        ],
      },
      {
        id: 'sync-step-4-link',
        title: '1d. Link Your Private Repo & Sync',
        level: 3,
        blocks: [
          {
            type: 'visual',
            visualId: 'luremo-link-repo',
            caption: 'Select your private repository under Connect Existing Repo to start syncing.',
            callouts: [
              {
                index: 1,
                label: 'Connect Existing Repo',
                detail: 'Click Connect next to your private repo (links main immediately).',
              },
              {
                index: 2,
                label: 'Conflict policy',
                detail: 'Keep Ask on conflict so multi-device edits are always safe.',
              },
              {
                index: 3,
                label: 'Sync Now',
                detail: 'Click Sync Now or press Ctrl+Shift+S anytime to sync manually.',
              },
            ],
          },
        ],
      },
      {
        id: 'step-2-vault',
        title: '2. Choose Your Notes Vault Folder',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Luremo stores notes as plain ',
              { code: '.md' },
              ' / ',
              { code: '.mdx' },
              ' files on disk. You can point it at an existing folder (including an Obsidian vault) or let it use a fresh folder:',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Open ', { strong: 'Settings → Workspace & OS' }, '.'],
              [
                'Select your local vault folder. Note that the vault folder path stays local to this device even with GitHub Sync enabled.',
              ],
              [
                'Press ',
                { kbd: 'Ctrl+N' },
                ' to create your first note and ',
                { kbd: 'Ctrl+E' },
                ' to toggle between Edit, Split, and Preview modes.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Ready to explore daily features?',
            content: [
              'Continue to ',
              { link: 'Quick Search & Shortcuts', to: '/docs/quick-search-and-shortcuts' },
              ' under ',
              { strong: 'Using Luremo' },
              ' to learn ',
              { kbd: 'Ctrl+K' },
              ' prefixes, global hotkeys, themes, and the Desktop Pill.',
            ],
          },
        ],
      },
    ],
  },

  'quick-search-and-shortcuts': {
    slug: 'quick-search-and-shortcuts',
    title: 'Quick Search & Shortcuts',
    description:
      'Master Quick Search (Ctrl+K) prefixes, global hotkeys, and everyday personalization basics.',
    lead: [
      'Move around Luremo without leaving the keyboard using ',
      { strong: 'Quick Search' },
      ' prefixes, global shortcuts that work from any app, and quick personalization toggles.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'quick-start-search',
        caption:
          'Use single-character prefixes inside Ctrl+K to filter notes, files, tools, and commands.',
      },
    ],
    sections: [
      {
        id: 'quick-search',
        title: 'Quick Search (Ctrl+K / Ctrl+P)',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Press ',
              { kbd: 'Ctrl+K' },
              ' (or ',
              { kbd: 'Ctrl+P' },
              ') anywhere inside Luremo to jump instantly. Add a symbol prefix at the start to narrow results:',
            ],
          },
          {
            type: 'table',
            headers: ['Prefix', 'What it searches'],
            rows: [
              [[{ code: '#' }], ['Search and open notes in your vault']],
              [[{ code: '@' }], ['Preview a file in your active project folder']],
              [[{ code: '=' }], ['Jump to a built-in utility or Clipboard History']],
              [[{ code: '>' }], ['Run a command, switch theme, open Code Editor, or sync now']],
              [[{ code: '!' }], ['Run a shell command inside a saved project folder']],
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Press ', { kbd: 'Ctrl+K' }, ' (or click the top search bar).'],
              [
                'Type a prefix (like ',
                { code: '#' },
                ' or ',
                { code: '=' },
                ') followed by a few letters.',
              ],
              [
                'Press ',
                { kbd: 'Enter' },
                ' to open the highlighted note, file, tool, or command.',
              ],
            ],
          },
        ],
      },
      {
        id: 'global-shortcuts',
        title: 'Global Shortcuts',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'These hotkeys work from anywhere on your computer — even while Luremo is minimized to the system tray. On macOS, use ',
              { kbd: 'Cmd' },
              ' in place of ',
              { kbd: 'Ctrl' },
              '.',
            ],
          },
          {
            type: 'list',
            items: [
              [
                { kbd: 'Ctrl+Shift+Space' },
                ' — Toggle the always-on-top ',
                { strong: 'Quick Scratchpad' },
                ' from any app. Save drafts directly into your Notes Vault when ready.',
              ],
              [
                { kbd: 'Ctrl+Alt+S' },
                ' — Freeze the screen and drag-select a ',
                { strong: 'Screenshot region' },
                ' with magnifier and window snapping.',
              ],
              [
                { kbd: 'Ctrl+Alt+R' },
                ' — Select a region to record with ',
                { link: 'Screen Recorder', to: '/docs/screenshots#screen-recorder' },
                '.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            content: [
              'Customize the Scratchpad hotkey under ',
              { strong: 'Settings → Workspace & OS' },
              ' and screenshot hotkeys under ',
              { strong: 'Screenshots → Hotkeys' },
              '. For the full keybinding reference, see ',
              { link: 'Keyboard Shortcuts', to: '/docs/shortcuts' },
              '.',
            ],
          },
        ],
      },
      {
        id: 'personalize-basics',
        title: 'Personalize Essentials',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Switch theme' },
                ' — Pick from 36 built-in dark and light themes under ',
                { strong: 'Settings → Appearance & Editor' },
                '.',
              ],
              [
                { strong: 'Turn on Desktop Pill' },
                ' — Enable the floating readout in ',
                { strong: 'Settings → Desktop Pill' },
                ' (or from the system tray icon).',
              ],
              [
                { strong: 'Reorder left menu' },
                ' — Drag or hide icons in the left Activity Ribbon under ',
                { strong: 'Settings → Left Menu' },
                '.',
              ],
            ],
          },
        ],
      },
    ],
  },

  'notes-vault': {
    slug: 'notes-vault',
    title: 'Notes Vault & Scratchpad',
    description:
      'Work with plain local Markdown files, Edit/Split/Preview views, wikilinks, and floating tabs.',
    lead: [
      'Your Notes Vault works directly with standard Markdown files on disk — auto-saved as you type, searchable across every folder, and easy to link together.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'notes-scratchpad',
        caption: 'Notes Vault split view and the floating Quick Scratchpad window.',
        callouts: [
          {
            index: 1,
            label: 'Vault Tree',
            detail: 'Browse folders and search all notes (Ctrl+Shift+F).',
          },
          { index: 2, label: 'Note Tabs', detail: 'Drag any tab outside Luremo to pop it out.' },
          { index: 3, label: 'Mode Toggle', detail: 'Switch Edit, Split, or Preview (Ctrl+E).' },
          {
            index: 4,
            label: 'Quick Scratchpad',
            detail: 'Ctrl+Shift+Space from anywhere on your PC.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'editing-modes',
        title: 'Notes Vault',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Three views' },
                ' — Switch between ',
                { strong: 'Edit' },
                ', ',
                { strong: 'Split' },
                ', and ',
                { strong: 'Preview' },
                ' using the top-right tab bar toggle or ',
                { kbd: 'Ctrl+E' },
                '.',
              ],
              [
                { strong: 'Internal links' },
                ' — Connect related notes with ',
                { code: '[[note-name]]' },
                ' syntax.',
              ],
              [
                { strong: 'Full-text search' },
                ' — Press ',
                { kbd: 'Ctrl+Shift+F' },
                ' to search across every note in your vault.',
              ],
              [
                { strong: 'Floating detached notes & live sync' },
                ' — Drag any note tab outside the main window to pop it out into its own window. Edits, unsaved drafts, and saves stay synchronized in real time across the main window and detached note windows.',
              ],
              [
                { strong: 'Restore open note tabs' },
                ' — Luremo can reopen your last open note tabs on launch. Toggle this in ',
                { strong: 'Settings → Workspace & OS' },
                ' (the on/off preference syncs with GitHub; open tab paths stay local per vault).',
              ],
              [
                { strong: 'Export notes (PDF, TXT, DOCX)' },
                ' — Right-click any note in the vault tree and choose ',
                { strong: 'Export' },
                ': ',
                { code: '.pdf' },
                ' (cross-platform native WebView printing on Windows, macOS, Linux, and BSD), ',
                { code: '.txt' },
                ' (clean plain text), or ',
                { code: '.docx' },
                ' (pure-Rust Word document supporting headings, fenced code blocks, GFM tables, lists, and links/wikilinks).',
              ],
            ],
          },
        ],
      },
      {
        id: 'notes-quick-guide',
        title: 'Quick Guide: Notes',
        level: 3,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Click ',
                { strong: 'Notes Vault' },
                ' in the left ribbon (or press ',
                { kbd: 'Ctrl+N' },
                ' to create a new file).',
              ],
              [
                'Write in Markdown — changes auto-save straight to your local ',
                { code: '.md' },
                ' file as you type.',
              ],
              [
                'Press ',
                { kbd: 'Ctrl+E' },
                ' to switch between Edit, Split, and Preview, or drag any tab out of Luremo to float it on screen.',
              ],
            ],
          },
        ],
      },
      {
        id: 'quick-scratchpad',
        title: 'Quick Scratchpad',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Press ',
              { kbd: 'Ctrl+Shift+Space' },
              ' from anywhere on your computer to toggle the floating Quick Scratchpad.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Press ',
                { kbd: 'Ctrl+Shift+Space' },
                ' from any app to open or hide the floating draft box.',
              ],
              [
                'Pin ',
                { strong: 'Always on top' },
                ' if you want to keep it visible while reading or coding.',
              ],
              [
                'Click ',
                { strong: 'Copy' },
                ', ',
                { strong: 'Clean up' },
                ', ',
                { strong: 'Clear' },
                ', or ',
                { strong: 'Save to Vault' },
                ' when finished.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            content: [
              'Customize the global shortcut anytime under ',
              { strong: 'Settings → Workspace & OS' },
              '.',
            ],
          },
        ],
      },
    ],
  },

  'terminals-and-editor': {
    slug: 'terminals-and-editor',
    title: 'Terminals & Code Editor',
    description:
      'Organize projects with terminal subgroups, stage changes in the Git panel, and edit files in split panes.',
    lead: [
      'Group related directories, run commands in split panes, and open the Git panel or code editor for the selected project.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'terminals-editor',
        caption: 'Project groups, IDE launchers, split Code Editor, and integrated terminal.',
        callouts: [
          {
            index: 1,
            label: 'Project Groups',
            detail: 'Pin favorites and organize folders by group.',
          },
          { index: 2, label: 'Launchers', detail: 'Open folders in external IDEs or AI CLIs.' },
          {
            index: 3,
            label: 'file:line Links',
            detail: 'Ctrl+click / Cmd+click paths to jump straight in.',
          },
          { index: 4, label: 'Snippets Bar', detail: 'Reusable commands that stay local only.' },
        ],
      },
    ],
    sections: [
      {
        id: 'terminals',
        title: 'Quick Terminals',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              ['Jump straight between Notes Vault and Terminals with ', { kbd: 'Ctrl+`' }, '.'],
              [
                'Save project directories into custom ',
                { strong: 'groups' },
                ', pin favorites to the top, and drag-and-drop to reorder.',
              ],
              [
                'Click URLs or ',
                { code: 'file:line' },
                ' paths (with ',
                { kbd: 'Ctrl+click' },
                ' / ',
                { kbd: 'Cmd+click' },
                ') to open links or preview files instantly.',
              ],
              [
                'Keep reusable commands in the ',
                { strong: 'Snippets bar' },
                ' — snippets stay local and never sync to GitHub.',
              ],
              [
                'Launch external editors (IDEs configured in ',
                { strong: 'Settings → Workspace & OS' },
                ') or AI coding CLIs from any folder menu.',
              ],
            ],
          },
        ],
      },
      {
        id: 'terminal-subgroups',
        title: 'Terminal subgroups',
        level: 2,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'In ',
                { strong: 'Terminals → Directories' },
                ', choose ',
                { strong: 'New group' },
                ' and name it after a client or project. Hover over its header and choose ',
                { strong: 'New subgroup' },
                ' to add a folder such as Frontend or API.',
              ],
              [
                'Drag a directory onto the subgroup. Drop a group on another group’s center to nest it, or near the top or bottom edge to reorder it. With a group focused, use ',
                { kbd: 'Alt+↑' },
                ' or ',
                { kbd: 'Alt+↓' },
                ' to move it among siblings.',
              ],
              [
                'Filter by directory or group name to find projects inside collapsed groups. Clear the filter before moving groups.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            content: [
              'Deleting a group leaves files on disk. Its directories become ungrouped and its subgroups move up one level. Luremo adds a number to any duplicate names.',
            ],
          },
        ],
      },
      {
        id: 'terminals-quick-guide',
        title: 'Quick Guide: Terminals',
        level: 3,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open ',
                { strong: 'Terminals' },
                ' in the left ribbon (or press ',
                { kbd: 'Ctrl+`' },
                ').',
              ],
              ['Add your project folders, drag them into groups, and pin favorites to the top.'],
              [
                'Click any snippet in the bottom bar to run it immediately, or ',
                { kbd: 'Ctrl+click' },
                ' a ',
                { code: 'file:line' },
                ' link to preview the file.',
              ],
            ],
          },
        ],
      },
      {
        id: 'git-panel',
        title: 'Git panel',
        level: 2,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Select a project directory in ',
                { strong: 'Terminals' },
                ' and click ',
                { strong: 'Git' },
                '. The panel uses your installed Git CLI. Open ',
                { strong: 'Changes' },
                ' and select a file to compare it in ',
                { strong: 'Unified' },
                ' or ',
                { strong: 'Split' },
                ' view.',
              ],
              [
                'Check a file to stage it, or select individual lines or ',
                { strong: 'Stage hunk' },
                ' to include just part of a file. A ',
                { strong: 'Partial' },
                ' badge means the file still has unstaged changes.',
              ],
              [
                'Enter a commit summary and choose ',
                { strong: 'Commit' },
                '. Open ',
                { strong: 'Timeline' },
                ' to inspect the files in a previous commit. Use ',
                { strong: 'Branches' },
                ' to switch branches or ',
                { strong: 'Stashes' },
                ' to set work aside.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            content: [
              'The Git panel works on the selected project. GitHub Sync backs up your Luremo workspace separately.',
            ],
          },
        ],
      },
      {
        id: 'code-editor',
        title: 'Built-in Code Editor',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open any folder via ',
              { strong: 'Terminals → Open code editor' },
              ', or press ',
              { kbd: 'Ctrl+K' },
              ' and choose ',
              { strong: 'Open Code Editor' },
              ' for a standalone scratch tab.',
            ],
          },
          {
            type: 'list',
            items: [
              ['Horizontal and vertical split panes (', { kbd: 'Ctrl+\\' }, ').'],
              [
                'File tree, project-wide search (',
                { kbd: 'Ctrl+Shift+F' },
                '), and symbol outline.',
              ],
              [
                'Find & replace (',
                { kbd: 'Ctrl+H' },
                '), go-to-line (',
                { kbd: 'Ctrl+G' },
                '), word wrap, and Format JSON.',
              ],
              [
                'Built-in integrated terminal (',
                { kbd: 'Ctrl+`' },
                ') when a project folder is open.',
              ],
              [
                'Supports local UTF-8 text files up to ',
                { strong: '4 MiB' },
                ' with consistent ',
                { code: 'LF' },
                ' or ',
                { code: 'CRLF' },
                ' line endings.',
              ],
            ],
          },
        ],
      },
      {
        id: 'editor-quick-guide',
        title: 'Quick Guide: Code Editor',
        level: 3,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Click ',
                { strong: 'Open code editor' },
                ' on a project folder (or press ',
                { kbd: 'Ctrl+K' },
                ' for a scratch tab).',
              ],
              [
                'Use ',
                { kbd: 'Ctrl+P' },
                ' to jump to files/lines and ',
                { kbd: 'Ctrl+\\' },
                ' to split panes side-by-side.',
              ],
              [
                'Press ',
                { kbd: 'Ctrl+`' },
                ' inside the editor to toggle the integrated terminal for that folder.',
              ],
            ],
          },
        ],
      },
    ],
  },

  screenshots: {
    slug: 'screenshots',
    title: 'Screenshots & Screen Recorder',
    description:
      'Take and annotate screenshots or use Screen Recorder to save a region as MP4, WebM, or GIF.',
    lead: [
      'Capture a still image or record a walkthrough. Find stills in History and video clips and GIFs in Recordings.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'screenshots-controls',
        caption: 'Screenshot tabs, region selection overlay, and post-capture preview toast.',
        callouts: [
          {
            index: 1,
            label: 'Section Tabs',
            detail: 'Configure history, capture delay, formats, and hotkeys.',
          },
          {
            index: 2,
            label: 'Region Capture',
            detail: 'Press Ctrl+Alt+S for snapping + pixel magnifier.',
          },
          {
            index: 3,
            label: 'Preview Toast',
            detail: 'Copy, pin on screen, edit, scan QR, or delete immediately.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'screen-recorder',
        title: 'Screen Recorder',
        level: 2,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open ',
                { strong: 'Screenshots' },
                ' and pick a recording format and frame rate. MP4 and WebM depend on the encoders available on your device. Choose GIF for a short looping demo.',
              ],
              [
                'Click ',
                { strong: 'Record Region' },
                ' or press ',
                { kbd: 'Ctrl+Alt+R' },
                ', then drag over the area you want to record. Use the floating bar to pause or resume. ',
                { strong: 'Stop' },
                ' saves the clip. ',
                { kbd: 'Esc' },
                ' in the bar discards it.',
              ],
              [
                'Open ',
                { strong: 'Screenshots → Recordings' },
                ' to preview the clip, copy its path, or reveal the file. Delete removes the file from disk. If another app has the file open, close it and retry.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            content: [
              'Recordings have no audio. Adjust the duration limit and cursor visibility in Screenshots → Capture & After Capture. On macOS, grant Screen Recording permission; the recorder matches your selected region from a pre-selection snapshot, so select an area with distinct static content (Last Region recording is Windows-only). Linux region capture is unavailable.',
            ],
          },
        ],
      },
      {
        id: 'capturing',
        title: 'Region Capture & Options',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                'Press ',
                { kbd: 'Ctrl+Alt+S' },
                ' to freeze the screen and drag-select a region with crosshair, pixel magnifier, dimmed backdrop, and window snapping.',
              ],
              [
                'Optionally assign a hotkey for ',
                { strong: 'Capture Last Region' },
                ' in ',
                { strong: 'Screenshots → Hotkeys' },
                '.',
              ],
              [
                'Toggle cursor inclusion, set a delay (',
                { code: '0–10 s' },
                '), hide Luremo while capturing, and auto-copy image or file path.',
              ],
            ],
          },
        ],
      },
      {
        id: 'screenshots-quick-guide',
        title: 'Quick Guide: Capture & Edit',
        level: 3,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              ['Press ', { kbd: 'Ctrl+Alt+S' }, ' anywhere and drag to select a window or region.'],
              [
                'Use the pop-up toast to ',
                { strong: 'Copy' },
                ', ',
                { strong: 'Pin' },
                ' on top of other windows, open in ',
                { strong: 'Image Editor' },
                ', or scan a ',
                { strong: 'QR code' },
                '.',
              ],
              [
                'Browse, search, favorite, or re-open past captures anytime in ',
                { strong: 'Screenshots → History' },
                '.',
              ],
            ],
          },
        ],
      },
      {
        id: 'toast-and-pin',
        title: 'Preview Toast & Pinned Screenshots',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'After each capture, a quick toast lets you copy, pin on screen, open in the Image Editor, scan QR codes inside the capture, reveal the file, or delete. Configure the toast duration (',
              { code: '3 s' },
              ', ',
              { code: '5 s' },
              ', ',
              { code: '8 s' },
              ', ',
              { code: '12 s' },
              ', or stay until closed) inside ',
              { strong: 'Screenshots → Capture' },
              '.',
            ],
          },
          {
            type: 'paragraph',
            content: [
              'Pinned screenshots float always-on-top with zoom, opacity adjustment, copy, save, and close controls.',
            ],
          },
        ],
      },
      {
        id: 'output-settings',
        title: 'Output Formats & Filename Tokens',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Option', 'Available Choices'],
            rows: [
              ['Formats', ['PNG (Fast / Balanced / Best), JPEG, WebP, BMP, GIF, TIFF']],
              [
                'Subfolders',
                [
                  'None, ',
                  { code: 'YYYY-MM' },
                  ', ',
                  { code: 'YYYY/MM' },
                  ', ',
                  { code: 'YYYY-MM-DD' },
                ],
              ],
              [
                'Filename tokens',
                [
                  { code: '%y' },
                  ', ',
                  { code: '%mo' },
                  ', ',
                  { code: '%d' },
                  ', ',
                  { code: '%h' },
                  ', ',
                  { code: '%mi' },
                  ', ',
                  { code: '%s' },
                  ', ',
                  { code: '%mode' },
                  ', ',
                  { code: '%w' },
                  ', ',
                  { code: '%hpx' },
                  ', ',
                  { code: '%rand' },
                ],
              ],
            ],
          },
        ],
      },
    ],
  },

  'desktop-pill': {
    slug: 'desktop-pill',
    title: 'Desktop Pill',
    description:
      'Configure the floating bar with live stats, Top CPU & Memory apps, 3 UI designs, and 6 shapes.',
    lead: [
      'Enable ',
      { strong: 'Desktop Pill' },
      ' in ',
      { strong: 'Settings → Desktop Pill' },
      ' (or from the system tray icon) to keep a sleek, always-on-top readout docked anywhere on your screen.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'desktop-pill-controls',
        caption:
          'Desktop Pill metric layout, 3 UI designs, 6 shapes, 9 dock presets, and pointer controls.',
        callouts: [
          {
            index: 1,
            label: '3 UI Designs & 6 Shapes',
            detail: 'Obsidian Instrument, Liquid Glass, or Adaptive Minimal in 6 silhouettes.',
          },
          {
            index: 2,
            label: '9 Dock Presets',
            detail: 'Snap to any corner, edge, or beside the taskbar.',
          },
          {
            index: 3,
            label: 'Interactions',
            detail: 'Drag & lock position, hover for Top CPU & RAM apps, double-click to open.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'displayed-items',
        title: 'Metrics, Order & Media',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Live items' },
                ' — Clock (12h/24h), CPU, GPU, RAM, Upload speed, Download speed, Storage, Uptime, and Now Playing media.',
              ],
              [
                { strong: 'Status dot & load colors' },
                ' — A subtle indicator dot and load-colored utilization readouts/mini bars highlight elevated CPU, GPU, or RAM load at a glance.',
              ],
              [
                { strong: 'Order presets' },
                ' — Choose ',
                { strong: 'Time first' },
                ', ',
                { strong: 'Performance first' },
                ', or ',
                { strong: 'Media first' },
                ', or drag items into any custom order.',
              ],
              [
                { strong: 'Mini bars & dividers' },
                ' — Optionally show utilization progress bars beneath CPU/GPU/RAM/Disk and hairline dividers between sections.',
              ],
            ],
          },
        ],
      },
      {
        id: 'styles-and-shapes',
        title: 'UI Designs, Shapes & Animations',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Property', 'Options'],
            rows: [
              [
                '3 UI Designs',
                [
                  'Obsidian Instrument (matte charcoal, monochrome ink & Bento cards), Liquid Glass (spatial translucent frost with specular rim), Adaptive Minimal (theme-adaptive porcelain & obsidian)',
                ],
              ],
              ['6 Shapes', ['Capsule, Rounded, Squircle, Sharp, Chamfer, Split Chips']],
              ['Orientation & Size', ['Horizontal or Vertical · Compact, Standard, Large']],
              ['Borders & Fonts', ['Subtle, Glow, Accent, None · Sans, Mono, Display']],
              [
                '7 Animations',
                [
                  'Static, Aurora Flow, Shimmer, Breathe, Border Beam, Starlight, Load Pulse (Calm / Normal / Lively)',
                ],
              ],
              ['Opacity', [{ code: '55%–100%' }, ' adjustable slider']],
            ],
          },
        ],
      },
      {
        id: 'pill-quick-guide',
        title: 'Quick Guide: Setup Desktop Pill',
        level: 3,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open ',
                { strong: 'Settings → Desktop Pill' },
                ' and toggle it on (or enable it from the system tray icon).',
              ],
              [
                'Pick the metrics to display (Clock, CPU, GPU, RAM, Network, Storage, Uptime, Now Playing) and choose an order preset.',
              ],
              [
                'Choose Obsidian Instrument, Liquid Glass, or Adaptive Minimal, select a shape and dock preset, then drag anywhere and lock its position if you like.',
              ],
            ],
          },
        ],
      },
      {
        id: 'hover-and-docking',
        title: 'Hover Panel, Sync & Positioning',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Top CPU & Memory apps' },
                ' — Toggle ',
                { strong: 'Top CPU & Memory apps' },
                ' to view the busiest apps right inside the System Monitor hover card (with a monitor view menu and right-click options).',
              ],
              [
                { strong: 'Hover cards' },
                ' — Hover the pill to browse System Monitor, Media controls, pinned Notes, Bookmarks, Terminals, Applications, Tools, and GitHub Sync status.',
              ],
              [
                { strong: '9 Dock presets' },
                ' — Top Left, Top Center, Top Right, Left Edge, Taskbar, Right Edge, Bottom Left, Bottom Center, and Bottom Right.',
              ],
              [
                { strong: 'Per-OS GitHub Sync' },
                ' — Desktop Pill design, metrics, and toggles sync separately for Windows, macOS, and Linux, while monitor-specific coordinates stay local to each machine.',
              ],
              [
                { strong: 'Quick interactions' },
                ' — Drag anywhere, lock its position, double-click to bring Luremo to the front, or right-click for quick actions.',
              ],
            ],
          },
        ],
      },
    ],
  },

  'system-monitor': {
    slug: 'system-monitor',
    title: 'System Monitor',
    description:
      'Track resource use and find which processes own listening TCP and UDP ports with Ports Inspector.',
    lead: [
      'Open ',
      { strong: 'System Monitor' },
      ' to check live CPU, GPU, memory, network speed, and disk capacity alongside the ',
      { strong: 'Top 5 consumers' },
      ' on your machine.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'system-monitor-overview',
        caption: 'Overview cards, Top 5 consumers table, View menu controls, and row inspector.',
        callouts: [
          {
            index: 1,
            label: 'Clickable Sector Cards',
            detail: 'Click Memory, CPU, or GPU cards to focus the Top 5 table.',
          },
          {
            index: 2,
            label: 'Top 5 Apps or Processes',
            detail: 'Group by Application or inspect individual PIDs.',
          },
          {
            index: 3,
            label: 'Row Inspector',
            detail: 'Click any row to see PID, process count, CPU, GPU, RAM, and uptime.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'ports-inspector',
        title: 'Ports Inspector',
        level: 2,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open ',
                { strong: 'System Monitor → Ports' },
                '. Start with ',
                { strong: 'Dev & DBs' },
                ' for development servers and databases. Switch to ',
                { strong: 'All listening' },
                ' to see other processes, or enable ',
                { strong: 'UDP' },
                ' to include UDP sockets.',
              ],
              [
                'Filter by port, app, or command. For example, search for ',
                { code: '5173' },
                ' and select a row to check the process ID (PID), command, working directory, and memory use. Click a column heading to sort.',
              ],
              [
                'Open the row menu to copy the endpoint or reveal the executable. For an HTTP server, choose ',
                { strong: 'Open in browser' },
                ' or ',
                { strong: 'Test in Local API Client' },
                '.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            content: [
              'Before using Kill process, check the PID and command. Stopping a process affects every port it owns and may interrupt unsaved work.',
            ],
          },
        ],
      },
      {
        id: 'overview-and-consumers',
        title: 'Overview Cards & Top 5 Consumers',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Live overview cards' },
                ' — Sparkline cards for ',
                { strong: 'CPU' },
                ', ',
                { strong: 'GPU' },
                ', ',
                { strong: 'Memory' },
                ' (including swap when details are enabled), ',
                { strong: 'Network ↓' },
                ', and ',
                { strong: 'Network ↑' },
                '. Click Memory, CPU, or GPU to jump to its Top 5 list.',
              ],
              [
                { strong: 'Group by Application or Process' },
                ' — Switch between aggregated app usage (showing process counts like ',
                { code: '×16' },
                ') and individual OS processes.',
              ],
              [
                { strong: 'Row Inspector' },
                ' — Click any row (or right-click → Inspect details) to view PID, process count, memory, CPU, GPU, and uptime.',
              ],
              [
                { strong: 'Per-process GPU telemetry' },
                ' — Uses ',
                { strong: 'Windows PDH' },
                ' on Windows and ',
                { strong: 'macOS IOAccelerator' },
                ' (',
                { code: 'ioreg' },
                ') on macOS, showing clear status notes if telemetry is warming up or unavailable on your OS.',
              ],
            ],
          },
        ],
      },
      {
        id: 'view-menu-and-checks',
        title: 'View Menu, Health Checks & Storage',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Detailed columns' },
                ' — Toggle extra CPU, GPU, Memory, and Uptime columns alongside the primary metric.',
              ],
              [
                { strong: 'Performance health checks' },
                ' — Optional cards summarizing Memory, CPU, GPU, and Storage pressure levels (Normal, Elevated, High, Unavailable).',
              ],
              [
                { strong: 'Storage & Status Bar toggles' },
                ' — Show or hide disk usage cards, choose which metrics appear in the bottom Status Bar, and move the Status Bar readout left or right.',
              ],
              [
                { strong: 'Pause & manual refresh' },
                ' — Pause live polling anytime or trigger an instant snapshot refresh from the header toolbar.',
              ],
            ],
          },
        ],
      },
    ],
  },

  'built-in-tools': {
    slug: 'built-in-tools',
    title: 'Built-in Offline Tools',
    description:
      'Reference for all 12 pure-Rust offline utilities across Images, PDF, Audio, Everyday, and Developer.',
    lead: [
      'Open ',
      { strong: 'Tools' },
      ' from the left Activity Ribbon — or drag and drop a supported file straight onto the window — to jump directly into the right pure-Rust local tool.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'tools-hub-map',
        caption: 'All 12 built-in offline tools organized across 5 categories.',
        callouts: [
          {
            index: 1,
            label: 'Drag & Drop Routing',
            detail: 'Drop images, PDFs, archives, or videos to open the right tool.',
          },
          {
            index: 2,
            label: 'Quick Utilities',
            detail: 'Press Ctrl+K and type = to open Dev utilities & Clipboard History.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'tools-catalog',
        title: 'At a Glance: All 12 Tools',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Section', 'Included Tools', 'Offline Processing'],
            rows: [
              [
                [{ strong: 'Images' }],
                'File Converter · Image Editor · Image Optimizer & EXIF Scrubber · GIF Studio',
                'PNG, JPEG, WebP, BMP, TIFF, GIF, ICO',
              ],
              [[{ strong: 'PDF' }], 'PDF Studio', 'Merge, split, organize, sign, lock, export'],
              [
                [{ strong: 'Audio & Video' }],
                'Audio Extractor · Sound Recorder',
                'MP3, M4A, WAV, OGG, FLAC (no FFmpeg)',
              ],
              [
                [{ strong: 'Everyday' }],
                'Color Studio · Archive Studio & Encryptor · QR Studio',
                'OKLCH/WCAG, ZIP/.LENC, SVG/PNG QR',
              ],
              [
                [{ strong: 'Developer' }],
                'Local API Client · Quick Utilities & Clipboard History',
                'HTTP/cURL, JSON/JWT/Regex, RAM clipboard',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            content: [
              'Pin your favorite tools to the top of the Tools Hub, drag files onto the window for auto-routing, or press ',
              { kbd: 'Ctrl+K' },
              ' and type ',
              { code: '=' },
              ' to jump straight to Dev utilities & Clipboard History.',
            ],
          },
        ],
      },
      {
        id: 'section-images',
        title: 'Images Tools',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Tools → Images' },
              ' (or drop any image file onto the Tools Hub) for batch conversion, screenshot editing, and lossless optimization.',
            ],
          },
        ],
      },
      {
        id: 'tool-file-converter',
        title: 'File Converter',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Batch-convert and resize images between ',
              { code: 'PNG' },
              ', ',
              { code: 'JPEG' },
              ', ',
              { code: 'WebP' },
              ', ',
              { code: 'BMP' },
              ', ',
              { code: 'TIFF' },
              ', ',
              { code: 'GIF' },
              ', and multi-size ',
              { code: 'ICO' },
              ' favicon packs (16–256 px) with no file size limit.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Drop one or more image files onto ',
                { strong: 'File Converter' },
                ' (or click to browse).',
              ],
              ['Pick the target format, JPEG quality, and optional resize dimensions.'],
              ['Run the batch job — converted files are written locally right on your PC.'],
            ],
          },
        ],
      },
      {
        id: 'tool-image-editor',
        title: 'Image Editor',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Crop, rotate, flip, adjust colors, annotate with arrows/numbered steps, blur or pixelate private info, and add clean gradient frames with full-resolution Rust export.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open an image from disk, paste from clipboard, or click ',
                { strong: 'Edit' },
                ' on a Screenshot toast.',
              ],
              [
                'Apply crops (',
                { code: '1:1' },
                ', ',
                { code: '16:9' },
                ', free), color tweaks, annotations, or pixelate redaction.',
              ],
              ['Export to PNG, JPEG, WebP, BMP, GIF, TIFF, or ICO (with full Undo/Redo support).'],
            ],
          },
        ],
      },
      {
        id: 'tool-image-optimizer',
        title: 'Image Optimizer & EXIF Scrubber',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Compress PNG, JPEG, and WebP using palette quantization (oxipng) or target KB file-size search, preview changes with a before/after slider, and remove GPS/EXIF metadata losslessly.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Add images you want to shrink or clean before sharing online.'],
              ['Set a quality slider or target KB limit, and toggle EXIF/GPS metadata removal.'],
              ['Compare before/after visually, then export the smaller optimized copies.'],
            ],
          },
        ],
      },
      {
        id: 'tool-gif-studio',
        title: 'GIF Studio',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Turn ',
              { code: 'MP4' },
              ', ',
              { code: 'MOV' },
              ', ',
              { code: 'WebM' },
              ', and ',
              { code: 'MKV' },
              ' videos, animated GIFs, or image sequences into compact, optimized GIFs locally with one-click presets, a size-vs-speed slider, delta optimization, and palette/dither controls.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Drop a video clip, existing GIF, or sequence of images into ',
                { strong: 'GIF Studio' },
                '.',
              ],
              [
                'Pick a preset or tune resolution, frame rate, speed, palette colors, and dithering.',
              ],
              [
                'Export the optimized GIF directly to disk — processed completely offline in pure Rust.',
              ],
            ],
          },
        ],
      },
      {
        id: 'section-pdf',
        title: 'PDF Tools',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Tools → PDF' },
              ' (or drop a ',
              { code: '.pdf' },
              ' file onto the Tools Hub) to organize, sign, compress, and lock PDFs completely offline.',
            ],
          },
        ],
      },
      {
        id: 'tool-pdf-studio',
        title: 'PDF Studio',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Pure-Rust PDF toolkit supporting ',
              { strong: 'Merge' },
              ', ',
              { strong: 'Split' },
              ', ',
              { strong: 'Organize' },
              ', ',
              { strong: 'Images → PDF' },
              ', ',
              { strong: 'Export to PNG/JPG/TXT' },
              ', ',
              { strong: 'Sign & Watermark' },
              ', ',
              { strong: 'Compress & Metadata' },
              ', and ',
              { strong: 'AES-256 Lock/Unlock' },
              '.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Drop your PDF(s) or images into ',
                { strong: 'PDF Studio' },
                ' and pick the tab you need (Merge, Split, Organize, Sign, Compress, or Lock).',
              ],
              [
                'Arrange thumbnails, set page ranges, add a signature/watermark, or choose compression/password options.',
              ],
              [
                'Save the output PDF (or exported PNG/JPG/TXT files) directly to your disk with zero uploads.',
              ],
            ],
          },
        ],
      },
      {
        id: 'section-audio',
        title: 'Audio & Video Tools',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Tools → Audio & video' },
              ' to extract audio from videos, re-encode tracks, or record from your microphone — no FFmpeg installation needed.',
            ],
          },
        ],
      },
      {
        id: 'tool-audio-extractor',
        title: 'Audio Extractor',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Pull stereo 48 kHz audio from ',
              { code: 'MP4' },
              ', ',
              { code: 'MOV' },
              ', ',
              { code: 'WebM' },
              ', or ',
              { code: 'MKV' },
              ' videos — or re-encode audio to ',
              { code: 'MP3' },
              ', ',
              { code: 'M4A' },
              ', ',
              { code: 'WAV' },
              ', ',
              { code: 'OGG' },
              ', or ',
              { code: 'FLAC' },
              ' (96–320 kbps).',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Drop one or more video or audio files into ', { strong: 'Audio Extractor' }, '.'],
              ['Choose your output format (lossy or lossless) and bitrate (96–320 kbps).'],
              ['Start extraction — the built-in pure-Rust engine saves files locally.'],
            ],
          },
        ],
      },
      {
        id: 'tool-sound-recorder',
        title: 'Sound Recorder',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Record directly from any connected microphone to ',
              { code: 'WAV' },
              ', ',
              { code: 'WebM' },
              ', ',
              { code: 'OGG' },
              ', or ',
              { code: 'M4A' },
              ' with a live input level meter.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              ['Select your microphone, output format, sample rate, and save folder.'],
              [
                'Click ',
                { strong: 'Record' },
                ' (pause and resume anytime while watching the live level meter).',
              ],
              [
                'Click ',
                { strong: 'Stop' },
                ' to save and access the file in your recent recordings list.',
              ],
            ],
          },
        ],
      },
      {
        id: 'section-everyday',
        title: 'Everyday Tools',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Tools → Everyday' },
              ' for quick desktop essentials: colors & contrast checking, encrypted archives, and QR codes.',
            ],
          },
        ],
      },
      {
        id: 'tool-color-studio',
        title: 'Color Studio',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Screen eyedropper loupe, ',
              { code: 'HEX/RGB/HSL/OKLCH/CMYK' },
              ' and nearest Tailwind converter, WCAG AA/AAA contrast checker with auto-fix, shade ramps, and image palette extraction.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Pick a pixel anywhere on screen with the eyedropper, paste a color value, or drop an image to extract its palette.',
              ],
              [
                'Check foreground/background contrast against WCAG AA/AAA ratios and apply one-click fixes if needed.',
              ],
              ['Copy the output token in HEX, RGB, OKLCH, CSS variable, or Tailwind class format.'],
            ],
          },
        ],
      },
      {
        id: 'tool-archive-studio',
        title: 'Archive Studio & Encryptor',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Inspect and selectively extract ',
              { code: 'ZIP' },
              ' / ',
              { code: 'TAR.GZ' },
              ' archives with Zip-Slip protection, build AES-256 ZIPs, or encrypt/decrypt individual files with streaming AES-256-GCM + Argon2id (',
              { code: '.lenc' },
              ').',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Drop a ',
                { code: '.zip' },
                ', ',
                { code: '.tar.gz' },
                ', or ',
                { code: '.lenc' },
                ' file to inspect contents or decrypt, or add files to pack/lock.',
              ],
              ['For encryption, set a strong password (never stored or synced by Luremo).'],
              ['Extract selectively to a safe folder or save the new encrypted archive locally.'],
            ],
          },
        ],
      },
      {
        id: 'tool-qr-studio',
        title: 'QR Studio',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Create single or batch QR codes for URL, Text, Wi-Fi, vCard, Email, SMS, or Phone with contrast-checked colors and center logos (',
              { code: 'SVG' },
              ' / ',
              { code: 'PNG' },
              ') — or scan from files, clipboard, screen region, or webcam.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Choose ',
                { strong: 'Create' },
                ' (pick payload type, customize colors/logo, or paste multiple lines for batch) or ',
                { strong: 'Scan' },
                '.',
              ],
              [
                'When scanning, paste an image, capture a screen region, pick a file, or use your webcam.',
              ],
              ['Export crisp SVG/PNG QR codes or copy decoded results straight from scan history.'],
            ],
          },
        ],
      },
      {
        id: 'section-developer',
        title: 'Developer Tools',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Open ',
              { strong: 'Tools → Developer' },
              ' for local API testing, text transforms, and private clipboard history (or press ',
              { kbd: 'Ctrl+K' },
              ' and type ',
              { code: '=' },
              ' for Dev utilities & Clipboard History).',
            ],
          },
        ],
      },
      {
        id: 'tool-api-client',
        title: 'Local API Client',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Lightweight local HTTP/REST client powered by Rust ',
              { code: 'reqwest' },
              ' (zero CORS issues), supporting collections, environments, OS-keyring secrets, and cURL import/export.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Create a request (GET/POST/PUT/PATCH/DELETE), enter a URL, or paste a ',
                { code: 'cURL' },
                ' command to import.',
              ],
              [
                'Save reusable headers, tokens, and environment variables — secret values stay safely in your OS Credential Manager.',
              ],
              [
                'Send the request and inspect formatted JSON responses, status codes, and timing locally.',
              ],
            ],
          },
        ],
      },
      {
        id: 'tool-quick-utilities',
        title: 'Quick Utilities & Clipboard History',
        level: 3,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'All-in-one local transforms (JSON formatter/minifier, JWT decoder, Base64/URL encode/decode, Unix/ISO timestamps, Regex tester, UUID & SHA-256 generator) plus an in-memory Clipboard History.',
            ],
          },
          {
            type: 'list',
            ordered: true,
            items: [
              [
                'Open ',
                { strong: 'Quick Utilities' },
                ' and choose a transform tab (JSON, JWT, Base64, URL, Time, Regex, or Hash/UUID).',
              ],
              [
                'Paste input text to format, decode, or test instantly without leaving your desktop.',
              ],
              [
                'Switch to ',
                { strong: 'Clipboard History' },
                ' to search or pin recent copies — sensitive text can be auto-skipped or masked in ',
                { strong: 'Settings → Workspace & OS' },
                '.',
              ],
            ],
          },
        ],
      },
    ],
  },

  'basic-settings': {
    slug: 'basic-settings',
    title: 'Basic Settings',
    description:
      'Customize themes, backgrounds, opacity, zoom, navigation menus, startup behavior, and close options.',
    lead: [
      'Open ',
      { strong: 'Settings' },
      ' near the bottom of the left Activity Ribbon. Each settings section tells you clearly whether a preference syncs with GitHub or stays local to your device.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'settings-overview',
        caption: 'Settings navigation sections and clear Syncs vs. Local scope badges.',
        callouts: [
          {
            index: 1,
            label: 'Settings Sections',
            detail: 'Navigate Appearance, Left Menu, Pill, OS, Sync, and Updates.',
          },
          {
            index: 2,
            label: 'Syncs with GitHub',
            detail: 'Themes, editor mode, font size, and sync policy.',
          },
          {
            index: 3,
            label: 'Local Only',
            detail:
              'Wallpaper image file, tray close behavior, startup, Explorer menu, and vault path.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'appearance-editor',
        title: 'Appearance & Editor',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Setting', 'Options / Range', 'Sync Scope'],
            rows: [
              [
                'Theme',
                [
                  '36 built-in themes (22 Dark including Dark, Ocean, Nord, Dracula, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, Kanagawa, Everforest; 14 Light including Light, Paper, Sakura, Arctic Sky, Matcha Cream)',
                ],
                ['Syncs with GitHub'],
              ],
              ['Default Editor Mode', ['Edit, Split, or Preview'], ['Syncs with GitHub']],
              [
                'Font Size & Reading Style',
                ['Font size, family, line spacing, reading width'],
                ['Syncs per OS'],
              ],
              [
                'Border Radius',
                [
                  '4 presets: ',
                  { strong: 'Sharp' },
                  ', ',
                  { strong: 'Subtle' },
                  ', ',
                  { strong: 'Default' },
                  ', ',
                  { strong: 'Rounded' },
                  ' (coordinates native Windows corner rounding & drops to 0 px when maximized)',
                ],
                ['Syncs per OS'],
              ],
              [
                'Custom Background',
                [
                  'Upload/drop an image (Cover, Contain, or Tile), opacity ',
                  { code: '10%–100%' },
                  ', blur ',
                  { code: '0–24 px' },
                ],
                ['Settings sync per OS; image file local'],
              ],
              [
                'Ambient Light Animations',
                [
                  '14 effects including Aurora Drift, Ambient Orbs, Prism Beams, Starlight, Silk Mesh, Soft Halo, Horizon Glow, Nebula Swirl, and more',
                ],
                ['Syncs per OS'],
              ],
              ['Window Opacity', [{ code: '45%–100%' }, ' translucency'], ['Syncs per OS']],
              [
                'Interface Zoom',
                [
                  { code: '50%–200%' },
                  ' (also ',
                  { kbd: 'Ctrl+=' },
                  ' / ',
                  { kbd: 'Ctrl+-' },
                  ' / ',
                  { kbd: 'Ctrl+0' },
                  ')',
                ],
                ['Syncs per OS'],
              ],
            ],
          },
        ],
      },
      {
        id: 'left-menu-toolbar',
        title: 'Left Menu & Status Bar',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'Left Menu (Activity Ribbon)' },
                ' — Drag items to reorder them or toggle visibility on/off. Hidden items remain accessible from the app menu and ',
                { kbd: 'Ctrl+K' },
                '. Settings and GitHub Sync stay pinned at the bottom.',
              ],
              [
                { strong: 'Status Bar System Monitor' },
                ' — Choose which PC stats appear in the bottom Status Bar and whether the readout sits on the left or right.',
              ],
            ],
          },
        ],
      },
      {
        id: 'workspace-os',
        title: 'Workspace & OS Integration',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Most items in ',
              { strong: 'Settings → Workspace & OS' },
              ' stay strictly on this device (only the ',
              { strong: 'Restore Open Note Tabs' },
              ' on/off toggle syncs with GitHub):',
            ],
          },
          {
            type: 'list',
            items: [
              [
                { strong: 'Restore Open Note Tabs' },
                ' — Reopen the note tabs you left open on next launch (on/off setting syncs with GitHub; open tab paths stay local per vault).',
              ],
              [
                { strong: 'Notes Vault Path' },
                ' — Change or open the local folder holding your Markdown notes.',
              ],
              [
                { strong: 'Default Code IDEs' },
                ' — Detect installed external editors (like VS Code or Cursor) and order them for folder launchers.',
              ],
              [
                { strong: 'Quick Scratchpad Hotkey' },
                ' — Customize the global shortcut (default ',
                { kbd: 'Ctrl+Shift+Space' },
                ').',
              ],
              [
                { strong: 'Launch at Login' },
                ' — Automatically start Luremo when you sign in to your computer.',
              ],
              [
                { strong: 'Window Close Behavior' },
                ' — Pick between ',
                { strong: 'Close to system tray' },
                ' (keeps hotkeys and Desktop Pill active), ',
                { strong: 'Save & close' },
                ', or ',
                { strong: 'Close without saving' },
                '.',
              ],
              [
                { strong: 'Windows Explorer Context Menu' },
                ' — Toggle ',
                { strong: '"Open in Luremo"' },
                ' for both classic and Windows 11 top-level right-click menus.',
              ],
              [
                { strong: 'Clipboard Secret Handling' },
                ' — Choose whether Clipboard History should ',
                { strong: 'skip' },
                ' or ',
                { strong: 'mask' },
                ' detected sensitive text.',
              ],
            ],
          },
        ],
      },
      {
        id: 'desktop-pill-settings',
        title: 'Desktop Pill & Sync Options',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'Use ',
              { strong: 'Settings → Desktop Pill' },
              ' to toggle visibility, reorder metrics, pick UI designs/shapes/animations, enable Top CPU & Memory apps, and snap to 9 dock presets. Desktop Pill preferences sync per OS (Windows, macOS, Linux), while monitor-specific coordinates stay local. See the full ',
              { link: 'Desktop Pill guide', to: '/docs/desktop-pill' },
              '.',
            ],
          },
          {
            type: 'paragraph',
            content: [
              'Use ',
              { strong: 'Settings → GitHub Sync' },
              ' to set your automatic sync interval and conflict resolution policy (',
              { strong: 'Ask on conflict' },
              ', ',
              { strong: 'Always use local' },
              ', or ',
              { strong: 'Always use cloud' },
              ').',
            ],
          },
        ],
      },
    ],
  },

  'github-sync': {
    slug: 'github-sync',
    title: 'GitHub Sync',
    description:
      'Set up private repository backup with a Fine-Grained Personal Access Token and conflict safety.',
    lead: [
      'Optionally back up and sync your notes, bookmarks, terminal profiles, and workspace preferences directly to a ',
      { strong: 'private repository on your own GitHub account' },
      ' — no external Git CLI required.',
    ],
    introBlocks: [
      {
        type: 'callout',
        tone: 'warning',
        title: 'Sign-in note',
        content: [
          'Browser sign-in (GitHub Device Flow OAuth) is temporarily disabled. Please connect using a ',
          { strong: 'GitHub Personal Access Token' },
          ', which is stored safely in Windows Credential Manager or macOS Keychain.',
        ],
      },
      {
        type: 'visual',
        visualId: 'github-sync-controls',
        caption:
          'Recommended single-repo flow: create private repo first, create a scoped fine-grained token, then link it inside Luremo.',
        callouts: [
          {
            index: 1,
            label: 'Create Private Repo',
            detail: 'Open github.com/new and create a Private repo (e.g. luremo-notes).',
          },
          {
            index: 2,
            label: 'Fine-Grained Token',
            detail: 'Only select your repo and set Contents to Read and write.',
          },
          {
            index: 3,
            label: 'Connect & Link Repo',
            detail: 'Paste github_pat_… in GitHub Sync, then pick Connect Existing Repo.',
          },
          {
            index: 4,
            label: 'Conflict Policy',
            detail: 'Defaults to Ask on conflict to protect your edits.',
          },
        ],
      },
    ],
    sections: [
      {
        id: 'setup-steps',
        title: 'Step-by-Step Setup',
        level: 2,
        blocks: [
          {
            type: 'list',
            ordered: true,
            items: [
              [
                { strong: 'Create a private GitHub repository first' },
                ' — Open ',
                {
                  link: 'github.com/new',
                  to: 'https://github.com/new',
                  external: true,
                },
                ', enter a name (for example ',
                { code: 'luremo-notes' },
                '), select ',
                { strong: 'Private' },
                ', and click ',
                { strong: 'Create repository' },
                '.',
              ],
              [
                { strong: 'Create a single-repo Fine-Grained Personal Access Token' },
                ' — Open ',
                {
                  link: 'Fine-grained personal access tokens',
                  to: 'https://github.com/settings/personal-access-tokens/new',
                  external: true,
                },
                ', name it ',
                { code: 'Luremo Notes Sync' },
                ', and pick an expiration (for example ',
                { strong: '90 days' },
                ').',
              ],
              [
                'Under ',
                { strong: 'Repository access' },
                ', select ',
                { strong: 'Only select repositories' },
                ' and choose only your private notes repository.',
              ],
              [
                'Under ',
                { strong: 'Permissions → Repository permissions' },
                ', set ',
                { strong: 'Contents' },
                ' to ',
                { strong: 'Read and write' },
                '. Leave all other permissions off (Metadata: Read-only is added automatically).',
              ],
              [
                'Click ',
                { strong: 'Generate token' },
                ' and copy your ',
                { code: 'github_pat_...' },
                ' token. (Avoid classic ',
                { code: 'ghp_...' },
                ' tokens since they grant broad access across repositories.)',
              ],
              [
                { strong: 'Connect your token in Luremo' },
                ' — Open ',
                { strong: 'GitHub Sync' },
                ' at the bottom of the left Activity Ribbon, paste the ',
                { code: 'github_pat_...' },
                ' token, and click ',
                { strong: 'Connect' },
                '. Luremo stores it in Windows Credential Manager or macOS Keychain.',
              ],
              [
                { strong: 'Link your private repository' },
                ' — Under ',
                { strong: 'Connect Existing Repo' },
                ', select your private repo (note: single-repo fine-grained tokens cannot create new repos, so use ',
                { strong: 'Connect Existing Repo' },
                ' rather than Create New Sync Repo). Luremo links ',
                { code: 'main' },
                ' and syncs right away.',
              ],
              [
                'Visit ',
                { strong: 'Settings → GitHub Sync' },
                ' to configure automatic startup/interval syncing and your conflict strategy. Press ',
                { kbd: 'Ctrl+Shift+S' },
                ' anytime to sync manually.',
              ],
            ],
          },
          {
            type: 'visual',
            visualId: 'github-create-repo',
            caption: 'Step 1: Create a Private repository at github.com/new.',
          },
          {
            type: 'visual',
            visualId: 'github-create-token',
            caption:
              'Step 2: Create a single-repo Fine-Grained Personal Access Token with Contents: Read and write.',
          },
          {
            type: 'visual',
            visualId: 'luremo-connect-token',
            caption: 'Step 3: Paste your github_pat_… token in Luremo and click Connect.',
          },
          {
            type: 'visual',
            visualId: 'luremo-link-repo',
            caption: 'Step 4: Link your repo under Connect Existing Repo and start syncing.',
          },
        ],
      },
      {
        id: 'what-syncs',
        title: 'What Syncs vs. What Stays Local',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Syncs to Private GitHub Repo', 'Always Stays Local on This Device'],
            rows: [
              ['Saved Markdown notes (.md / .mdx)', 'Unsaved edits & attachments (images, PDFs)'],
              [
                'Bookmarks (titles, URLs, groups, notes, pins)',
                'Hidden items & empty folders (e.g. .obsidian)',
              ],
              [
                'Theme, editor mode, font size & restore note tabs toggle',
                'Local vault path, open tab lists & terminal directory roots',
              ],
              [
                'Desktop preferences (per OS: Pill, opacity, backdrop settings, border radius, typography, zoom)',
                'Custom wallpaper image file & monitor-specific pill coordinates',
              ],
              ['Automatic sync settings', 'GitHub sign-in token & OAuth client ID'],
              [
                'Terminal profiles (layouts, shells, commands, env)',
                'Terminal snippets & Clipboard History',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Per-OS desktop profiles & commit restore',
            content: [
              'Desktop preferences are stored separately per OS at ',
              { code: 'settings/desktop-preferences.windows.json' },
              ', ',
              { code: 'settings/desktop-preferences.macos.json' },
              ', and ',
              { code: 'settings/desktop-preferences.linux.json' },
              ' so each operating system keeps its own setup. Under ',
              { strong: 'Branch History' },
              ', you can selectively restore ',
              { strong: 'Desktop Preferences' },
              ' for your current OS alongside Appearance, Workspace, and Sync Options while keeping local vault paths and pill coordinates untouched.',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Keep secrets out of synced files',
            content: [
              'Always use a ',
              { strong: 'private repository' },
              '. Anyone with read access can view saved commands and environment variables, and Git history can retain deleted content even after removal.',
            ],
          },
        ],
      },
      {
        id: 'conflict-resolution',
        title: 'Conflict Resolution',
        level: 2,
        blocks: [
          {
            type: 'paragraph',
            content: [
              'If the same note changes on two computers between syncs, Luremo protects your edits according to your selected policy:',
            ],
          },
          {
            type: 'list',
            items: [
              [
                { strong: 'Ask on conflict (default)' },
                ' — Opens the Conflict Resolver modal so you can pick Local, Cloud, or Keep Both for each note.',
              ],
              [{ strong: 'Always use local' }, ' — Prefers the copy on this computer.'],
              [{ strong: 'Always use cloud' }, ' — Prefers the copy stored in GitHub.'],
            ],
          },
        ],
      },
    ],
  },

  shortcuts: {
    slug: 'shortcuts',
    title: 'Keyboard Shortcuts',
    description:
      'Global hotkeys, Quick Search prefixes, main window shortcuts, and Code Editor keybindings.',
    lead: [
      'On macOS, use ',
      { kbd: 'Cmd' },
      ' instead of ',
      { kbd: 'Ctrl' },
      '. Global shortcuts continue working while Luremo is minimized to the system tray.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'shortcuts-map',
        caption: 'At-a-glance shortcut map across Global, Main Window, and Code Editor contexts.',
      },
    ],
    sections: [
      {
        id: 'global',
        title: 'Global Shortcuts',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Shortcut', 'Action'],
            rows: [
              [[{ kbd: 'Ctrl+Shift+Space' }], ['Show or hide the floating Quick Scratchpad']],
              [[{ kbd: 'Ctrl+Alt+S' }], ['Capture a screenshot region with magnifier']],
              [[{ kbd: 'Ctrl+Alt+R' }], ['Select a screen region to record']],
            ],
          },
        ],
      },
      {
        id: 'quick-search-prefixes',
        title: 'Quick Search Prefixes (Ctrl+K / Ctrl+P)',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Prefix', 'What It Searches'],
            rows: [
              [[{ code: '#' }], ['Search and open notes in your vault']],
              [[{ code: '@' }], ['Preview a file in your active project folder']],
              [[{ code: '=' }], ['Jump to a built-in utility or Clipboard History']],
              [[{ code: '>' }], ['Run a command, switch theme, open Code Editor, or sync now']],
              [[{ code: '!' }], ['Run a shell command inside a saved folder']],
            ],
          },
        ],
      },
      {
        id: 'main-window',
        title: 'Main Window',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Shortcut', 'Action'],
            rows: [
              [[{ kbd: 'Ctrl+K' }, ' / ', { kbd: 'Ctrl+P' }], ['Open Quick Search']],
              [[{ kbd: 'Ctrl+N' }], ['Create a new note']],
              [[{ kbd: 'Ctrl+Shift+F' }], ['Search text across all notes']],
              [[{ kbd: 'Ctrl+E' }], ['Switch between Edit, Split, and Preview']],
              [[{ kbd: 'Ctrl+B' }], ['Show or hide the sidebar']],
              [[{ kbd: 'Ctrl+S' }], ['Save the current note']],
              [[{ kbd: 'Ctrl+Shift+S' }], ['Sync with GitHub now']],
              [[{ kbd: 'Ctrl+W' }], ['Close the current note tab']],
              [
                [{ kbd: 'Ctrl+=' }, ' / ', { kbd: 'Ctrl+-' }, ' / ', { kbd: 'Ctrl+0' }],
                ['Zoom in, zoom out, or reset zoom (50%–200%)'],
              ],
              [[{ kbd: 'Ctrl+`' }], ['Jump between Notes Vault and Terminals']],
            ],
          },
        ],
      },
      {
        id: 'code-editor',
        title: 'Code Editor',
        level: 2,
        blocks: [
          {
            type: 'table',
            headers: ['Shortcut', 'Action'],
            rows: [
              [[{ kbd: 'Ctrl+N' }], ['Start a new scratch tab']],
              [[{ kbd: 'Ctrl+O' }], ['Open a file']],
              [
                [{ kbd: 'Ctrl+P' }],
                ['Reopen a recent file or jump to ', { code: 'src/main.tsx:87' }],
              ],
              [[{ kbd: 'Ctrl+G' }], ['Go to a line number']],
              [
                [{ kbd: 'Ctrl+F' }, ' / ', { kbd: 'Ctrl+H' }],
                ['Find or find-and-replace in current file'],
              ],
              [[{ kbd: 'Ctrl+Shift+F' }], ['Search across the open project folder']],
              [
                [{ kbd: 'Ctrl+S' }, ' / ', { kbd: 'Ctrl+Shift+S' }],
                ['Save or save as a new filename'],
              ],
              [
                [{ kbd: 'Ctrl+R' }, ' / ', { kbd: 'F5' }],
                ['Refresh files from disk (keeps unsaved edits)'],
              ],
              [[{ kbd: 'Ctrl+\\' }], ['Split the editor pane']],
              [[{ kbd: 'Ctrl+B' }], ['Show or hide the editor sidebar']],
              [[{ kbd: 'Ctrl+`' }], ['Show or hide the integrated terminal']],
              [[{ kbd: 'Ctrl+Tab' }], ['Switch between open tabs']],
              [[{ kbd: 'Ctrl+W' }], ['Close the current tab']],
            ],
          },
        ],
      },
    ],
  },

  privacy: {
    slug: 'privacy',
    title: 'Privacy & Local Data',
    description:
      'Learn what runs offline, what stays local, and how credentials are protected in your OS keychain.',
    lead: [
      'Luremo is designed around local ownership: your documents live as plain files on your PC, offline utilities never send data to remote servers, and credentials stay in your operating system keychain.',
    ],
    introBlocks: [
      {
        type: 'visual',
        visualId: 'privacy-boundaries',
        caption:
          'Clear separation between local-only data, OS keychain secrets, and optional GitHub Sync.',
      },
    ],
    sections: [
      {
        id: 'offline-processing',
        title: 'Offline by Default',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                'All 12 built-in tools run natively in Rust on your machine with zero hidden file uploads.',
              ],
              [
                'Image optimization includes lossless EXIF/GPS metadata scrubbing before you share photos.',
              ],
              [
                'Archive Studio supports streaming AES-256-GCM + Argon2id encryption (',
                { code: '.lenc' },
                ') with Zip-Slip extraction protection.',
              ],
            ],
          },
        ],
      },
      {
        id: 'credentials-and-secrets',
        title: 'Protected Credentials & Sensitive Items',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                { strong: 'OS Credential Store' },
                ' — GitHub Personal Access Tokens and Local API Client secrets are stored in ',
                { strong: 'Windows Credential Manager' },
                ' or ',
                { strong: 'macOS Keychain' },
                ', never in plaintext synced files.',
              ],
              [
                { strong: 'Clipboard History' },
                ' — Lives strictly in memory, never syncs to GitHub, and can automatically ',
                { strong: 'skip' },
                ' or ',
                { strong: 'mask' },
                ' detected sensitive text.',
              ],
              [
                { strong: 'Terminal Snippets' },
                ' — Always remain local and are excluded from GitHub Sync.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            content: [
              'Luremo source code is open to inspect on ',
              {
                link: 'GitHub',
                to: 'https://github.com/r48n34/Luremo',
                external: true,
              },
              '.',
            ],
          },
        ],
      },
      {
        id: 'website-privacy',
        title: 'Documentation Website Privacy',
        level: 2,
        blocks: [
          {
            type: 'list',
            items: [
              [
                'This website uses no analytics scripts, advertising trackers, or tracking cookies.',
              ],
              [
                'Typography loads ',
                { code: 'Geist' },
                ' and ',
                { code: 'JetBrains Mono' },
                ' from Google Fonts (your browser requests those font files directly from Google).',
              ],
            ],
          },
        ],
      },
    ],
  },
};

export function getDocPage(slug: string): DocPage | undefined {
  return DOC_PAGES[slug];
}

export type TocHeading = {
  id: string;
  title: string;
  level: 2 | 3;
};

export function extractTocHeadings(page: DocPage): TocHeading[] {
  return page.sections.map((section) => ({
    id: section.id,
    title: section.title,
    level: section.level,
  }));
}

function segmentsToPlainText(segments: InlineSegment[]): string {
  return segments
    .map((seg) => {
      if (typeof seg === 'string') return seg;
      if ('strong' in seg) return seg.strong;
      if ('code' in seg) return seg.code;
      if ('kbd' in seg) return seg.kbd;
      return seg.link;
    })
    .join('');
}

function blockToPlainText(block: DocBlock): string {
  if (block.type === 'paragraph' || block.type === 'callout') {
    return segmentsToPlainText(block.content);
  }
  if (block.type === 'list') {
    return block.items.map(segmentsToPlainText).join(' ');
  }
  if (block.type === 'code') {
    return block.code;
  }
  if (block.type === 'visual') {
    const calloutText = block.callouts?.map((c) => `${c.label} ${c.detail}`).join(' ') ?? '';
    return `${block.caption} ${calloutText}`;
  }
  if (block.type === 'image') {
    return `${block.alt} ${block.caption ?? ''}`;
  }
  return block.rows
    .flat()
    .map((cell) => (typeof cell === 'string' ? cell : segmentsToPlainText(cell)))
    .join(' ');
}

export type DocsSearchEntry = {
  id: string;
  slug: string;
  pageTitle: string;
  groupTitle: string;
  sectionId?: string;
  heading?: string;
  snippet: string;
  searchText: string;
};

export function buildDocsSearchIndex(): DocsSearchEntry[] {
  const index: DocsSearchEntry[] = [];

  for (const meta of FLAT_DOC_ENTRIES) {
    const page = DOC_PAGES[meta.slug];
    if (!page) continue;

    const leadText = segmentsToPlainText(page.lead);
    index.push({
      id: page.slug,
      slug: page.slug,
      pageTitle: page.title,
      groupTitle: meta.groupTitle,
      snippet: leadText.slice(0, 140) + (leadText.length > 140 ? '…' : ''),
      searchText: `${meta.groupTitle} ${page.title} ${page.description} ${leadText}`.toLowerCase(),
    });

    for (const section of page.sections) {
      const bodyText = section.blocks.map(blockToPlainText).join(' ');
      index.push({
        id: `${page.slug}#${section.id}`,
        slug: page.slug,
        pageTitle: page.title,
        groupTitle: meta.groupTitle,
        sectionId: section.id,
        heading: section.title,
        snippet: bodyText.slice(0, 140) + (bodyText.length > 140 ? '…' : ''),
        searchText: `${meta.groupTitle} ${page.title} ${section.title} ${bodyText}`.toLowerCase(),
      });
    }
  }

  return index;
}
