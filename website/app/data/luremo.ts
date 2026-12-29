export const SITE = {
  name: 'Luremo',
  version: '0.1.0',
  tagline: 'Your calm, fast desktop workspace',
  githubUrl: 'https://github.com/r48n34/Luremo',
  releasesUrl: 'https://github.com/r48n34/Luremo/releases',
  issuesUrl: 'https://github.com/r48n34/Luremo/issues',
} as const;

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
    id: 'cosmic',
    label: 'Cosmic',
    bg: 'linear-gradient(105deg, #070a14 0%, #141436 50%, #1d1b4b 100%)',
    border: 'rgba(165, 180, 252, 0.36)',
    text: '#f8fafc',
    muted: 'rgba(226, 232, 240, 0.72)',
    accent: '#5eead4',
    cpu: '#5eead4',
    gpu: '#c4b5fd',
    ram: '#fbbf24',
    net: '#60a5fa',
    divider: 'rgba(255, 255, 255, 0.14)',
    meterTrack: 'rgba(255, 255, 255, 0.14)',
  },
  {
    id: 'aurora',
    label: 'Aurora',
    bg: 'linear-gradient(120deg, #061821 0%, #0d4b4a 38%, #1e3a8a 72%, #4c1d95 100%)',
    border: 'rgba(94, 234, 212, 0.44)',
    text: '#ecfeff',
    muted: 'rgba(207, 250, 254, 0.78)',
    accent: '#5eead4',
    cpu: '#5eead4',
    gpu: '#c4b5fd',
    ram: '#fde047',
    net: '#7dd3fc',
    divider: 'rgba(255, 255, 255, 0.18)',
    meterTrack: 'rgba(255, 255, 255, 0.16)',
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    bg: 'linear-gradient(125deg, #0c0618 0%, #2b0b38 52%, #0e2444 100%)',
    border: 'rgba(244, 114, 182, 0.52)',
    text: '#fdf4ff',
    muted: 'rgba(245, 208, 254, 0.75)',
    accent: '#22d3ee',
    cpu: '#22d3ee',
    gpu: '#f472b6',
    ram: '#fde047',
    net: '#60a5fa',
    divider: 'rgba(244, 114, 182, 0.24)',
    meterTrack: 'rgba(255, 255, 255, 0.16)',
  },
  {
    id: 'sakura',
    label: 'Sakura',
    bg: 'linear-gradient(120deg, #271224 0%, #59203f 54%, #9d3b66 100%)',
    border: 'rgba(251, 207, 232, 0.42)',
    text: '#fff1f2',
    muted: 'rgba(254, 205, 211, 0.8)',
    accent: '#fbcfe8',
    cpu: '#fbcfe8',
    gpu: '#f9a8d4',
    ram: '#fde68a',
    net: '#bae6fd',
    divider: 'rgba(255, 255, 255, 0.18)',
    meterTrack: 'rgba(255, 255, 255, 0.16)',
  },
  {
    id: 'glass',
    label: 'Frosted Glass',
    bg: 'linear-gradient(135deg, rgba(255, 255, 255, 0.2) 0%, rgba(148, 163, 184, 0.12) 100%)',
    border: 'rgba(255, 255, 255, 0.34)',
    text: '#f8fafc',
    muted: 'rgba(226, 232, 240, 0.8)',
    accent: '#e0f2fe',
    cpu: '#7dd3fc',
    gpu: '#c4b5fd',
    ram: '#fde047',
    net: '#93c5fd',
    divider: 'rgba(255, 255, 255, 0.2)',
    meterTrack: 'rgba(255, 255, 255, 0.18)',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    bg: 'linear-gradient(180deg, #071109 0%, #030804 100%)',
    border: 'rgba(74, 222, 128, 0.42)',
    text: '#bbf7d0',
    muted: 'rgba(134, 239, 172, 0.72)',
    accent: '#4ade80',
    cpu: '#4ade80',
    gpu: '#86efac',
    ram: '#bef264',
    net: '#5eead4',
    divider: 'rgba(74, 222, 128, 0.22)',
    meterTrack: 'rgba(74, 222, 128, 0.16)',
  },
  {
    id: 'ember',
    label: 'Ember',
    bg: 'linear-gradient(120deg, #160c0a 0%, #431407 52%, #9a3412 100%)',
    border: 'rgba(251, 146, 60, 0.44)',
    text: '#fff7ed',
    muted: 'rgba(254, 215, 170, 0.8)',
    accent: '#fb923c',
    cpu: '#fde047',
    gpu: '#fb923c',
    ram: '#fca5a5',
    net: '#fdba74',
    divider: 'rgba(255, 255, 255, 0.16)',
    meterTrack: 'rgba(255, 255, 255, 0.16)',
  },
  {
    id: 'ocean',
    label: 'Ocean',
    bg: 'linear-gradient(125deg, #071929 0%, #0c3550 60%, #0f4c6e 100%)',
    border: 'rgba(69, 184, 221, 0.4)',
    text: '#ecfeff',
    muted: 'rgba(186, 230, 253, 0.8)',
    accent: '#67e8f9',
    cpu: '#67e8f9',
    gpu: '#7dd3fc',
    ram: '#fcd34d',
    net: '#38bdf8',
    divider: 'rgba(255, 255, 255, 0.16)',
    meterTrack: 'rgba(255, 255, 255, 0.16)',
  },
  {
    id: 'light',
    label: 'Light Mode',
    bg: 'linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(235, 241, 248, 0.98) 100%)',
    border: 'rgba(15, 23, 42, 0.16)',
    text: '#0f172a',
    muted: '#475569',
    accent: '#2563eb',
    cpu: '#0d9488',
    gpu: '#7c3aed',
    ram: '#d97706',
    net: '#2563eb',
    divider: 'rgba(15, 23, 42, 0.12)',
    meterTrack: 'rgba(15, 23, 42, 0.12)',
  },
  {
    id: 'minimal',
    label: 'Minimal Slate',
    bg: 'linear-gradient(180deg, #20232a 0%, #181b20 100%)',
    border: 'rgba(226, 232, 240, 0.24)',
    text: '#e2e8f0',
    muted: '#94a3b8',
    accent: '#60a5fa',
    cpu: '#93c5fd',
    gpu: '#cbd5e1',
    ram: '#fde68a',
    net: '#7dd3fc',
    divider: 'rgba(255, 255, 255, 0.12)',
    meterTrack: 'rgba(255, 255, 255, 0.12)',
  },
];

export type PillShapeId = 'capsule' | 'squircle' | 'chamfer' | 'split';

export const PILL_SHAPES: { id: PillShapeId; label: string }[] = [
  { id: 'capsule', label: 'Capsule' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'chamfer', label: 'Chamfer' },
  { id: 'split', label: 'Split Chips' },
];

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
    note: 'Installers are published through GitHub Releases. Includes optional launch at login, system tray background mode, and Explorer right-click menu integration.',
    requirements: [
      'Windows 10 (64-bit) or Windows 11',
      'WebView2 Runtime (preinstalled on Windows 11)',
      'Credentials stored securely in Windows Credential Manager',
      'Offline support for notes, screenshots, PDF, image, and audio tools',
    ],
    ctaLabel: 'Download from GitHub Releases',
    buildHint: 'Produces native .msi / .exe installers when built locally.',
  },
  {
    id: 'macos',
    label: 'macOS',
    headline: 'macOS desktop support',
    note: 'Check GitHub Releases for current macOS builds, or build locally from source with Rust and Bun.',
    requirements: [
      'macOS with Apple Silicon or Intel (build from source for your architecture)',
      'Use Cmd in place of Ctrl for global and window shortcuts',
      'Credentials stored securely in macOS Keychain',
      'Screen recording permission required only for region screenshots',
    ],
    ctaLabel: 'View macOS releases on GitHub',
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
