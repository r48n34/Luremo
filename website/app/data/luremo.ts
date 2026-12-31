export const SITE = {
  name: 'Luremo',
  tagline: 'Your calm, fast developer workspace',
  version: '0.1.1',
  url: (import.meta.env.VITE_SITE_URL || 'https://luremo.vercel.app').replace(/\/$/, ''),
  githubUrl: 'https://github.com/r48n34/Luremo',
  releasesUrl: 'https://github.com/r48n34/Luremo/releases',
  issuesUrl: 'https://github.com/r48n34/Luremo/issues',
  licenseUrl: 'https://github.com/r48n34/Luremo/blob/main/LICENSE',
  changelogUrl: 'https://github.com/r48n34/Luremo/blob/main/CHANGELOG.md',
  securityUrl: 'https://github.com/r48n34/Luremo/blob/main/SECURITY.md',
} as const;

export type JsonLdNode = Record<string, unknown>;

export function buildBreadcrumbJsonLd(items: { name: string; path: string }[]): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => {
      const normalized = item.path.startsWith('/') ? item.path : `/${item.path}`;
      const itemUrl = `${SITE.url}${normalized === '/' ? '/' : normalized}`;
      return {
        '@type': 'ListItem',
        position: idx + 1,
        name: item.name,
        item: itemUrl,
      };
    }),
  };
}

export function buildPageMeta({
  title,
  description,
  path,
  canonicalPath,
  type = 'website',
  keywords,
  imageAlt = 'Luremo — Local-first developer workspace with Markdown notes, quick terminals, code editor, screenshots, and 12 offline tools',
  modifiedTime,
  section,
  jsonLd,
  noIndex = false,
}: {
  title: string;
  description: string;
  path: string;
  canonicalPath?: string;
  type?: 'website' | 'article';
  keywords?: string[];
  imageAlt?: string;
  modifiedTime?: string;
  section?: string;
  jsonLd?: JsonLdNode | JsonLdNode[];
  noIndex?: boolean;
}) {
  const targetPath = canonicalPath ?? path;
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  const canonicalUrl = `${SITE.url}${normalizedPath === '/' ? '/' : normalizedPath}`;
  const ogImageUrl = `${SITE.url}/og-image.png`;
  const robotsValue = noIndex
    ? 'noindex, nofollow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

  const meta: Record<string, unknown>[] = [
    { title },
    { name: 'description', content: description },
    { name: 'robots', content: robotsValue },
    { name: 'application-name', content: SITE.name },
    { name: 'author', content: SITE.name },
  ];

  if (keywords && keywords.length > 0) {
    meta.push({ name: 'keywords', content: keywords.join(', ') });
  }

  meta.push(
    { property: 'og:site_name', content: SITE.name },
    { property: 'og:locale', content: 'en_US' },
    { property: 'og:type', content: type },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:url', content: canonicalUrl },
    { property: 'og:image', content: ogImageUrl },
    { property: 'og:image:secure_url', content: ogImageUrl },
    { property: 'og:image:type', content: 'image/png' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { property: 'og:image:alt', content: imageAlt },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description },
    { name: 'twitter:image', content: ogImageUrl },
    { name: 'twitter:image:alt', content: imageAlt },
  );

  if (type === 'article' && modifiedTime) {
    meta.push({ property: 'article:modified_time', content: modifiedTime });
  }
  if (type === 'article' && section) {
    meta.push({ property: 'article:section', content: section });
  }

  if (!noIndex) {
    meta.push({ tagName: 'link', rel: 'canonical', href: canonicalUrl });
  }

  if (jsonLd) {
    meta.push({ 'script:ld+json': jsonLd });
  }

  return meta;
}

export type BuiltInTool = {
  id: string;
  name: string;
  category: 'Images' | 'PDF' | 'Everyday' | 'Audio' | 'Developer';
  summary: string;
  details: string;
  formats: string;
};

export const BUILT_IN_TOOLS: BuiltInTool[] = [
  {
    id: 'file-converter',
    name: 'File Converter',
    category: 'Images',
    summary: 'Batch-convert and resize images locally with no file size limits.',
    details:
      'Convert folders of images between PNG, JPEG, WebP, BMP, TIFF, GIF, and multi-size ICO favicon packs (16 to 256 px). Adjust quality, resize dimensions, and strip metadata offline.',
    formats: 'PNG, JPEG, WebP, BMP, TIFF, GIF, ICO',
  },
  {
    id: 'image-editor',
    name: 'Image Editor',
    category: 'Images',
    summary: 'Crop, annotate, blur sensitive text, and frame screenshots.',
    details:
      'Open from disk, clipboard, or straight from a capture. Includes aspect-ratio crops, arrows, numbered steps, pixelate/blur redaction, color adjustments, gradient frames, and full-res Rust export.',
    formats: 'PNG, JPEG, WebP, BMP, GIF, TIFF, ICO',
  },
  {
    id: 'image-optimizer',
    name: 'Image Optimizer & EXIF Scrubber',
    category: 'Images',
    summary: 'Compress images, hit target KB limits, and scrub GPS/EXIF metadata.',
    details:
      'TinyPNG-style palette quantization with oxipng, target file-size binary search, a before/after comparison slider, and lossless EXIF/GPS metadata removal right on your machine.',
    formats: 'PNG, JPEG, WebP, EXIF',
  },
  {
    id: 'gif-studio',
    name: 'GIF Studio',
    category: 'Images',
    summary: 'Turn videos, animated GIFs, and image sequences into optimized GIFs.',
    details:
      'Convert MP4, MOV, WebM, and MKV videos, existing GIFs, or image sequences into compact GIFs locally with one-click presets, a size-vs-speed slider, delta optimization, and palette/dither controls.',
    formats: 'MP4, MOV, WebM, MKV, PNG, JPEG, WebP → GIF',
  },
  {
    id: 'pdf-studio',
    name: 'PDF Studio',
    category: 'PDF',
    summary: 'Merge, split, organize, sign, watermark, compress, and lock PDFs offline.',
    details:
      'Combine documents with custom page ranges, extract or reorder pages visually, export pages to images or text, add visual signatures and watermarks, compress streams, and lock/unlock with AES-256.',
    formats: 'PDF, PNG, JPG, TXT',
  },
  {
    id: 'color-studio',
    name: 'Color Studio',
    category: 'Everyday',
    summary: 'Screen eyedropper, OKLCH/Tailwind converter, WCAG checker, and palettes.',
    details:
      'Pick pixels anywhere on screen, convert between HEX, RGB, HSL, OKLCH, CMYK, and nearest Tailwind token, verify or auto-fix WCAG AA/AAA contrast, build shade ramps, and extract image palettes.',
    formats: 'HEX, OKLCH, WCAG, CSS',
  },
  {
    id: 'archive-studio',
    name: 'Archive Studio & Encryptor',
    category: 'Everyday',
    summary: 'Inspect and extract ZIP/TAR.GZ, or encrypt files with AES-256-GCM.',
    details:
      'Browse archives without extracting, selectively unzip with Zip-Slip protection, create compressed archives, and lock or decrypt files using streaming AES-256-GCM with Argon2id (.lenc).',
    formats: 'ZIP, TAR.GZ, .LENC',
  },
  {
    id: 'qr-studio',
    name: 'QR Studio',
    category: 'Everyday',
    summary: 'Generate custom SVG or PNG QR codes and scan from screen or camera.',
    details:
      'Create codes for URLs, Wi-Fi, vCards, Email, SMS, Phone, or batch lists with contrast-checked colors and embedded logos. Decode from image files, clipboard, screen regions, or webcam.',
    formats: 'SVG, PNG',
  },
  {
    id: 'audio-extractor',
    name: 'Audio Extractor',
    category: 'Audio',
    summary: 'Pull audio from videos or convert tracks with zero extra installs.',
    details:
      'Powered by a built-in pure-Rust audio engine with no FFmpeg dependency. Export stereo 48 kHz audio between 96 and 320 kbps directly on your computer.',
    formats: 'MP4, MOV, WebM, MKV → MP3, M4A, WAV, OGG, FLAC',
  },
  {
    id: 'sound-recorder',
    name: 'Sound Recorder',
    category: 'Audio',
    summary: 'Record microphone audio with live levels directly to disk.',
    details:
      'Pause and resume anytime, pick sample rate and bitrate, choose your output folder, and browse recent local recordings with zero cloud uploads.',
    formats: 'WAV, WebM, OGG, M4A',
  },
  {
    id: 'api-client',
    name: 'Local API Client',
    category: 'Developer',
    summary: 'HTTP/REST client with local collections, keyring secrets, and cURL import.',
    details:
      'Send GET/POST/PUT/PATCH/DELETE requests via Rust reqwest with zero CORS friction. Organize local collections and environments, store secrets in your OS Credential Manager, and import/export cURL.',
    formats: 'HTTP, REST, JSON, cURL',
  },
  {
    id: 'quick-utilities',
    name: 'Quick Utilities',
    category: 'Developer',
    summary: 'Format JSON, decode JWT and Base64, test regex, and search clipboard.',
    details:
      'Includes Unix/ISO timestamp conversion, UUID and SHA-256 hash generation, plus an in-memory Clipboard History that can skip or mask sensitive text and never syncs.',
    formats: 'JSON, JWT, Base64, URL, Time, Regex, SHA-256',
  },
];

export type PillStyleOption = {
  id: string;
  label: string;
  description: string;
  bg: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  cpu: string;
  gpu: string;
  ram: string;
  net: string;
  divider: string;
  meterTrack: string;
};

export const PILL_STYLES: PillStyleOption[] = [
  {
    id: 'obsidian',
    label: 'Obsidian Instrument',
    description: 'Matte charcoal precision, monochrome ink & Bento cards',
    bg: 'linear-gradient(180deg, #1b1b20 0%, #111115 100%)',
    border: 'rgba(255, 255, 255, 0.14)',
    text: '#f4f4f6',
    muted: 'rgba(228, 228, 231, 0.68)',
    accent: '#34d399',
    cpu: '#34d399',
    gpu: '#a1a1aa',
    ram: '#fbbf24',
    net: '#7dd3fc',
    divider: 'rgba(255, 255, 255, 0.12)',
    meterTrack: 'rgba(255, 255, 255, 0.14)',
  },
  {
    id: 'liquid-glass',
    label: 'Liquid Glass',
    description: 'Spatial translucent frost with specular rim lighting',
    bg: 'linear-gradient(180deg, rgba(255, 255, 255, 0.16) 0%, transparent 50%), linear-gradient(150deg, rgba(28, 34, 48, 0.78) 0%, rgba(18, 22, 34, 0.82) 100%)',
    border: 'rgba(255, 255, 255, 0.34)',
    text: '#ffffff',
    muted: 'rgba(226, 232, 240, 0.78)',
    accent: '#7dd3fc',
    cpu: '#34d399',
    gpu: '#c4b5fd',
    ram: '#fde047',
    net: '#7dd3fc',
    divider: 'rgba(255, 255, 255, 0.2)',
    meterTrack: 'rgba(255, 255, 255, 0.18)',
  },
  {
    id: 'adaptive-minimal',
    label: 'Adaptive Minimal',
    description: 'Calm theme-adaptive porcelain & obsidian minimalism',
    bg: 'linear-gradient(135deg, rgba(248, 250, 252, 0.96) 0%, rgba(235, 240, 246, 0.96) 100%)',
    border: 'rgba(15, 23, 42, 0.16)',
    text: '#0f172a',
    muted: '#475569',
    accent: '#0d9488',
    cpu: '#0d9488',
    gpu: '#6366f1',
    ram: '#d97706',
    net: '#2563eb',
    divider: 'rgba(15, 23, 42, 0.12)',
    meterTrack: 'rgba(15, 23, 42, 0.12)',
  },
];

export type PillShapeId = 'capsule' | 'rounded' | 'squircle' | 'sharp' | 'chamfer' | 'split';

export const PILL_SHAPES: { id: PillShapeId; label: string }[] = [
  { id: 'capsule', label: 'Capsule' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'sharp', label: 'Sharp' },
  { id: 'chamfer', label: 'Chamfer' },
  { id: 'split', label: 'Split Chips' },
];

export const WORKSPACE_GUIDES = [
  {
    title: 'Screen Recorder',
    location: 'Screenshots',
    summary:
      'Record a region in MP4, WebM, or GIF. Pause between steps and preview the result in Recordings.',
    path: '/docs/screenshots#screen-recorder',
  },
  {
    title: 'Git panel',
    location: 'Terminals',
    summary:
      'Compare changes side by side, stage individual lines or hunks, and review commits on the timeline.',
    path: '/docs/terminals-and-editor#git-panel',
  },
  {
    title: 'Ports Inspector',
    location: 'System Monitor',
    summary:
      'Find the process using a port, inspect its command, and open a local server in the browser or API Client.',
    path: '/docs/system-monitor#ports-inspector',
  },
  {
    title: 'Terminal subgroups',
    location: 'Terminals',
    summary:
      'Nest project directories by client or service. Drag groups to reorganize them and search across collapsed folders.',
    path: '/docs/terminals-and-editor#terminal-subgroups',
  },
] as const;

export type ShortcutGroup = {
  title: string;
  description: string;
  items: { keys: string[]; action: string }[];
};

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Global shortcuts',
    description: 'Work from anywhere on your computer. Use Cmd instead of Ctrl on macOS.',
    items: [
      { keys: ['Ctrl', 'Shift', 'Space'], action: 'Toggle floating Quick Scratchpad' },
      { keys: ['Ctrl', 'Alt', 'S'], action: 'Capture a screen region with magnifier' },
      { keys: ['Ctrl', 'Alt', 'R'], action: 'Select a screen region to record' },
    ],
  },
  {
    title: 'Quick Search prefixes',
    description: 'Press Ctrl+K or Ctrl+P inside Luremo, then start with a symbol to filter.',
    items: [
      { keys: ['#'], action: 'Search and open notes in your vault' },
      { keys: ['@'], action: 'Preview a file in your active project folder' },
      { keys: ['='], action: 'Jump to a built-in utility or Clipboard History' },
      { keys: ['>'], action: 'Run a command, switch theme, or sync now' },
      { keys: ['!'], action: 'Run a shell command inside a saved folder' },
    ],
  },
  {
    title: 'Main window',
    description: 'Everyday keyboard flow for notes, layout, and backup.',
    items: [
      { keys: ['Ctrl', 'K'], action: 'Open Quick Search' },
      { keys: ['Ctrl', 'N'], action: 'Create a new note' },
      { keys: ['Ctrl', 'Shift', 'F'], action: 'Search text across all notes' },
      { keys: ['Ctrl', 'E'], action: 'Switch Edit, Split, and Preview modes' },
      { keys: ['Ctrl', 'B'], action: 'Show or hide the sidebar' },
      { keys: ['Ctrl', 'Shift', 'S'], action: 'Sync with your private GitHub repository' },
      { keys: ['Ctrl', '`'], action: 'Jump between Notes Vault and Terminals' },
    ],
  },
];

export const PLATFORM_SPECS = [
  {
    id: 'windows',
    label: 'Windows',
    headline: 'Windows 10 and Windows 11',
    note: 'Installers are published through GitHub Releases. Includes optional launch at login, system tray background mode, and classic Explorer right-click menu integration.',
    requirements: [
      'Windows 10 (64-bit) or Windows 11',
      'WebView2 Runtime (preinstalled on Windows 11)',
      'Installers are currently unsigned — SmartScreen may prompt once on first install (More info → Run anyway)',
      'Credentials stored securely in Windows Credential Manager',
      'Offline support for notes, screenshots, PDF, image, and audio tools',
    ],
    ctaLabel: 'Download from GitHub Releases',
    buildHint: 'Produces native .msi / .exe installers when built locally.',
  },
  {
    id: 'macos',
    label: 'macOS',
    headline: 'macOS desktop support (source build)',
    note: 'Prebuilt macOS .dmg installers are coming soon. Today you can build Luremo natively on Apple Silicon or Intel Macs from source with Rust and Bun.',
    requirements: [
      'macOS with Apple Silicon or Intel (build from source for your architecture)',
      'Use Cmd in place of Ctrl for global and window shortcuts',
      'Credentials stored securely in macOS Keychain',
      'Allow Screen Recording for screenshots, video capture, and the eyedropper',
    ],
    ctaLabel: 'Build on macOS from source',
    buildHint: 'Run bun run tauri build on macOS to produce a native app bundle.',
  },
] as const;

export const THEMES_PREVIEW = [
  'Dark',
  'Light',
  'Ocean',
  'Forest',
  'Paper',
  'Nord',
  'Dracula',
  'Rosé Pine',
  'Tokyo Night',
  'Catppuccin Mocha',
  'Gruvbox Dark',
  'Solarized Light',
];

export const BUILD_COMMANDS = `# Clone the repository
git clone https://github.com/r48n34/Luremo.git
cd Luremo

# Install dependencies
bun install

# Run in development mode
bun run tauri dev

# Build production installer / executable
bun run tauri build`;
