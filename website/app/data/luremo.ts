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
      'Convert folders of images between PNG, JPEG, WebP, BMP, TIFF, GIF, and multi-size ICO favicon packs (16 to 256 px). Adjust quality and dimensions entirely offline.',
    formats: 'PNG, JPEG, WebP, BMP, TIFF, GIF, ICO',
  },
  {
    id: 'image-editor',
    name: 'Image Editor',
    category: 'Images',
    summary: 'Crop, annotate, blur sensitive text, and frame screenshots.',
    details:
      'Open from disk, clipboard, or straight from a capture. Includes aspect-ratio crops, arrows, numbered steps, pixelate redaction, color adjustments, gradient frames, and undo/redo.',
    formats: 'PNG, JPEG, WebP, BMP, GIF, TIFF, ICO',
  },
  {
    id: 'pdf-studio',
    name: 'PDF Studio',
    category: 'PDF',
    summary: 'Merge, split, reorder, rotate, and turn images into PDFs offline.',
    details:
      'Combine documents with custom page ranges, extract individual pages, arrange thumbnails visually, bundle images onto A4 or Letter pages, and edit metadata with stream compression.',
    formats: 'PDF, PNG, JPEG, WebP',
  },
  {
    id: 'qr-studio',
    name: 'QR Studio',
    category: 'Everyday',
    summary: 'Generate custom SVG or PNG QR codes and scan from screen or camera.',
    details:
      'Create codes for URLs, Wi-Fi, vCards, Email, SMS, or batch lists with contrast-checked colors and embedded logos. Decode instantly from files, clipboard, screen regions, or webcam.',
    formats: 'SVG, PNG',
  },
  {
    id: 'audio-extractor',
    name: 'Audio Extractor',
    category: 'Audio',
    summary: 'Pull audio from videos or convert tracks with zero extra installs.',
    details:
      'Powered by a built-in pure-Rust audio engine with no FFmpeg dependency. Export stereo 48 kHz audio between 96 and 320 kbps directly on your computer.',
    formats: 'MP4, MOV, WebM, MKV to MP3, M4A, WAV, OGG, FLAC',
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
    id: 'quick-utilities',
    name: 'Quick Utilities',
    category: 'Developer',
    summary: 'Format JSON, decode JWT and Base64, test regex, and search clipboard.',
    details:
      'Includes Unix/ISO timestamp conversion, UUID and SHA-256 hash generation, plus an in-memory Clipboard History that can skip or mask sensitive text and never syncs.',
    formats: 'JSON, JWT, Base64, URL, Regex, SHA-256',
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
};

export const PILL_STYLES: PillStyleOption[] = [
  {
    id: 'cosmic',
    label: 'Cosmic',
    bg: 'linear-gradient(135deg, #0b0e1f 0%, #171a3c 55%, #1d1d4d 100%)',
    border: 'rgba(130, 150, 255, 0.34)',
    text: '#f5f6ff',
    muted: '#b0b8e6',
    accent: '#6f8eff',
  },
  {
    id: 'sakura',
    label: 'Sakura',
    bg: 'linear-gradient(135deg, #251521 0%, #3a1f31 60%, #2d1b2c 100%)',
    border: 'rgba(244, 158, 196, 0.34)',
    text: '#fff5f9',
    muted: '#e0b7ca',
    accent: '#f48fb1',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    bg: 'linear-gradient(135deg, #0b110d 0%, #101914 100%)',
    border: 'rgba(74, 222, 128, 0.3)',
    text: '#e6fbed',
    muted: '#94c9a8',
    accent: '#4ade80',
  },
  {
    id: 'frosted',
    label: 'Frosted Glass',
    bg: 'linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.06) 100%)',
    border: 'rgba(255, 255, 255, 0.28)',
    text: '#ffffff',
    muted: '#d4d4dc',
    accent: '#8ea8ff',
  },
  {
    id: 'slate',
    label: 'Minimal Slate',
    bg: 'linear-gradient(135deg, #16181f 0%, #1e212a 100%)',
    border: 'rgba(255, 255, 255, 0.14)',
    text: '#f4f4f6',
    muted: '#a1a1aa',
    accent: '#6088ff',
  },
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
