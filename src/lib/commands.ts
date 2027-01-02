import { createElement } from "react";
import type { MainView } from "../types";
import { api } from "./tauri";
import type { CommandItem } from "../components/CommandPalette/CommandPalette";
import type { MediaToolId } from "./mediaTools";
import type { PdfTab } from "../components/Tools/PdfStudioTool";
import type { AiCliLauncher } from "./aiLaunchers";
import { getBookmarkHost, sortBookmarksPinnedFirst, type Bookmark } from "./bookmarks";
import { SCHEDULED_JOBS_ENABLED } from "./featureFlags";
import { tools, pathBaseName, type Workbench } from "./workbench";
import {
  AppWindow,
  Archive,
  FileCode2,
  Bookmark as BookmarkIcon,
  Camera,
  SquareTerminal,
  Clock3,
  Crop,
  FileText,
  Film,
  Sparkles,
  Image as ImageIcon,
  Mic,
  Minimize2,
  Music,
  Pipette,
  QrCode,
  Send,
  Wrench,
} from "lucide-react";

interface CommandContext {
  setMainView(view: MainView): void;
  setMediaTool(tool: MediaToolId): void;
  setPdfTab(tab: PdfTab): void;
  openCodeEditor(): void;
  aiLaunchers: AiCliLauncher[];
  work: Workbench;
  launchAiCli(root: string, launcher: AiCliLauncher): void;
  bookmarks: Bookmark[];
  notify(kind: "error", text: string): void;
}

export function buildCommands({
  setMainView,
  setMediaTool,
  setPdfTab,
  openCodeEditor,
  aiLaunchers,
  work,
  launchAiCli,
  bookmarks,
  notify,
}: CommandContext): CommandItem[] {
  return [
    ...tools.map(({ id, name, icon: Icon }) => ({
      id: `tool:${id}`,
      section: "Sync & App" as const,
      title: name,
      icon: createElement(Icon, { size: 15 }),
      searchText: name,
      run: () => setMainView(id),
    })),
    {
      id: "screenshot:region",
      section: "Sync & App" as const,
      title: "Screenshot: Capture Region",
      subtitle: "Freeze screen and drag-select an area",
      icon: createElement(Camera, { size: 15 }),
      searchText: "screenshot capture region crop snip sharex",
      run: () =>
        void api
          .triggerScreenshotCapture("region", null, true)
          .catch((err) => notify("error", String(err))),
    },
    {
      id: "media:image-converter",
      section: "Sync & App" as const,
      title: "Transfer file local (Image Converter)",
      subtitle: "Tools · PNG, JPEG, WebP, BMP, TIFF, GIF, ICO",
      icon: createElement(ImageIcon, { size: 15 }),
      searchText:
        "tools multimedia transfer file local convert image png jpeg jpg webp bmp tiff gif ico favicon resize strip exif",
      run: () => {
        setMediaTool("image-converter");
        setMainView("tools");
      },
    },
    {
      id: "media:image-editor",
      section: "Sync & App" as const,
      title: "Fast image editor",
      subtitle: "Tools · Crop, annotate, redact, adjust, frame",
      icon: createElement(Crop, { size: 15 }),
      searchText:
        "tools image editor crop rotate flip blur pixelate redact arrow text step badge frame shadow screenshot",
      run: () => {
        setMediaTool("image-editor");
        setMainView("tools");
      },
    },
    {
      id: "tools:pdf-studio",
      section: "Sync & App" as const,
      title: "PDF Studio (Merge, Split, Organize)",
      subtitle: "Tools · PDFsam-style local PDF toolkit",
      icon: createElement(FileText, { size: 15 }),
      searchText:
        "tools pdf studio pdfsam merge split extract reorder rotate blank page images to pdf compress metadata",
      run: () => {
        setPdfTab("merge");
        setMediaTool("pdf-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:pdf-split",
      section: "Sync & App" as const,
      title: "PDF Studio: Split PDF",
      subtitle: "Tools · Split by page, chunk, or custom ranges",
      icon: createElement(FileText, { size: 15 }),
      searchText: "tools pdf split extract pages ranges",
      run: () => {
        setPdfTab("split");
        setMediaTool("pdf-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:pdf-export",
      section: "Sync & App" as const,
      title: "PDF Studio: Export to Images & Text",
      subtitle: "Tools · Render pages at 72–300 DPI or extract plain text",
      icon: createElement(FileText, { size: 15 }),
      searchText: "tools pdf export png jpg webp dpi extract text txt",
      run: () => {
        setPdfTab("export");
        setMediaTool("pdf-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:pdf-sign",
      section: "Sync & App" as const,
      title: "PDF Studio: Sign & Watermark",
      subtitle: "Tools · Visual signature, text watermark, page numbers",
      icon: createElement(FileText, { size: 15 }),
      searchText: "tools pdf sign signature stamp watermark page numbers",
      run: () => {
        setPdfTab("sign");
        setMediaTool("pdf-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:pdf-security",
      section: "Sync & App" as const,
      title: "PDF Studio: Lock / Unlock PDF",
      subtitle: "Tools · AES-256 encryption and password removal",
      icon: createElement(FileText, { size: 15 }),
      searchText: "tools pdf lock unlock encrypt decrypt password aes",
      run: () => {
        setPdfTab("security");
        setMediaTool("pdf-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:image-optimizer",
      section: "Sync & App" as const,
      title: "Image Optimizer & EXIF Scrubber",
      subtitle: "Tools · TinyPNG-style PNG, target KB, lossless GPS/EXIF scrub",
      icon: createElement(Minimize2, { size: 15 }),
      searchText: "tools image optimizer compress tinypng oxipng exif gps metadata scrub",
      run: () => {
        setMediaTool("image-optimizer");
        setMainView("tools");
      },
    },
    {
      id: "tools:gif-studio",
      section: "Sync & App" as const,
      title: "GIF Studio (Media to GIF)",
      subtitle: "Tools · Videos, GIFs & image sequences with easy presets",
      icon: createElement(Film, { size: 15 }),
      searchText:
        "tools gif studio video to gif image to gif boomerang meme slack discord convert compress",
      run: () => {
        setMediaTool("gif-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:color-studio",
      section: "Sync & App" as const,
      title: "Color Studio (Eyedropper, WCAG, Palettes)",
      subtitle: "Tools · HEX, RGB, HSL, OKLCH, Tailwind, contrast checker",
      icon: createElement(Pipette, { size: 15 }),
      searchText: "tools color picker eyedropper palette hex rgb hsl oklch tailwind wcag contrast",
      run: () => {
        setMediaTool("color-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:archive-studio",
      section: "Sync & App" as const,
      title: "Archive Studio & File Encryptor",
      subtitle: "Tools · ZIP, TAR.GZ inspect/extract & AES-256-GCM .lenc",
      icon: createElement(Archive, { size: 15 }),
      searchText: "tools archive zip tar gz extract compress encrypt decrypt lenc vault",
      run: () => {
        setMediaTool("archive-studio");
        setMainView("tools");
      },
    },
    {
      id: "tools:api-client",
      section: "Sync & App" as const,
      title: "Local API Client (HTTP / REST / cURL)",
      subtitle: "Tools · Collections, OS keyring secrets, zero CORS",
      icon: createElement(Send, { size: 15 }),
      searchText: "tools api client http rest postman insomnia curl json request env",
      run: () => {
        setMediaTool("api-client");
        setMainView("tools");
      },
    },
    {
      id: "tools:qr-studio",
      section: "Sync & App" as const,
      title: "QR Studio (Create & Scan)",
      subtitle: "Tools · URL, Wi-Fi, vCard, batch, screen/clipboard scan",
      icon: createElement(QrCode, { size: 15 }),
      searchText:
        "tools qr code studio create generate scan decode wifi vcard url svg png logo camera clipboard screen",
      run: () => {
        setMediaTool("qr-studio");
        setMainView("tools");
      },
    },
    {
      id: "media:audio-extractor",
      section: "Sync & App" as const,
      title: "Audio Extractor",
      subtitle: "Tools · MP4, MOV, WebM, MKV → MP3, M4A, WAV, OGG, FLAC",
      icon: createElement(Music, { size: 15 }),
      searchText:
        "tools multimedia audio extractor video mp4 mov webm mkv mp3 m4a aac wav ogg flac",
      run: () => {
        setMediaTool("audio-extractor");
        setMainView("tools");
      },
    },
    {
      id: "media:sound-recorder",
      section: "Sync & App" as const,
      title: "Sound Recorder",
      subtitle: "Tools · Record microphone to WAV, WebM, OGG, or M4A",
      icon: createElement(Mic, { size: 15 }),
      searchText:
        "tools multimedia sound recorder microphone mic voice record audio wav webm ogg m4a",
      run: () => {
        setMediaTool("sound-recorder");
        setMainView("tools");
      },
    },
    {
      id: "tools:dev-utilities",
      section: "Sync & App" as const,
      title: "Dev utilities",
      subtitle: "Tools · JSON, JWT, Base64, URL, Regex, Timestamp, Clipboard",
      icon: createElement(Wrench, { size: 15 }),
      searchText:
        "tools dev utilities json jwt base64 url regex timestamp uuid sha256 clipboard history",
      run: () => {
        setMediaTool("dev-utilities");
        setMainView("tools");
      },
    },
    {
      id: "util:editor",
      section: "Sync & App" as const,
      title: "Open Code Editor",
      subtitle: "Edit a file or start a scratch tab",
      icon: createElement(FileCode2, { size: 15 }),
      searchText: "standalone code editor file scratch tab",
      run: openCodeEditor,
    },
    {
      id: "util:scratchpad",
      section: "Sync & App" as const,
      title: "Toggle Global Scratchpad",
      subtitle: "Always-on-top local scratch window",
      shortcut: "Ctrl+Shift+Space",
      icon: createElement(Sparkles, { size: 15 }),
      searchText: "scratchpad quick note floating",
      run: () => void api.toggleScratchpadWindow().catch((err) => notify("error", String(err))),
    },
    ...aiLaunchers
      .filter((l) => l.enabled && (work.selectedRoot || work.roots[0]))
      .map((l) => {
        const targetRoot = work.selectedRoot || work.roots[0] || "";
        return {
          id: `ai:${l.id}`,
          section: "Sync & App" as const,
          title: `Launch ${l.label} in ${pathBaseName(targetRoot)}`,
          subtitle: l.command,
          icon: createElement(Sparkles, { size: 15 }),
          searchText: `ai agent launch ${l.label} ${l.command}`,
          run: () => launchAiCli(targetRoot, l),
        };
      }),
    ...work.apps.map((a) => ({
      id: `app:${a.id}`,
      section: "Sync & App" as const,
      title: "Launch " + a.name,
      subtitle: a.path,
      icon: createElement(AppWindow, { size: 15 }),
      searchText: "launch app " + a.name,
      run: () => work.launch(a),
    })),
    ...sortBookmarksPinnedFirst(bookmarks).map((b) => ({
      id: `bookmark:${b.id}`,
      section: "Sync & App" as const,
      title: "Open " + b.title,
      subtitle: b.pinned ? `Pinned · ${getBookmarkHost(b.url)}` : getBookmarkHost(b.url),
      icon: createElement(BookmarkIcon, { size: 15 }),
      searchText: `bookmark url open ${b.title} ${b.url} ${b.group} ${b.note ?? ""}`,
      run: () => {
        void api.openExternalUrl(b.url).catch((err) => notify("error", String(err)));
      },
    })),
    ...work.profiles.map((p) => {
      const targetRoot = work.selectedRoot || work.roots[0] || "";
      const paneSummary = p.description?.trim() || p.panes.map((x) => x.name).join(" · ");
      return {
        id: `profile:${p.id}`,
        section: "Sync & App" as const,
        title: "Start " + p.name,
        subtitle: targetRoot ? `${paneSummary} · in ${pathBaseName(targetRoot)}` : paneSummary,
        icon: createElement(SquareTerminal, { size: 15 }),
        searchText: `terminal profile ${p.name} ${p.description ?? ""}`,
        run: () => work.startOnRoot(p, targetRoot),
      };
    }),
    ...(SCHEDULED_JOBS_ENABLED
      ? work.jobs.map((j) => ({
          id: `job:${j.id}`,
          section: "Sync & App" as const,
          title: "Run job " + j.name,
          subtitle: j.pane.command,
          icon: createElement(Clock3, { size: 15 }),
          searchText: "run job " + j.name,
          run: () => {
            const id = work.run(j);
            if (id) work.showOutput(id);
          },
        }))
      : []),
  ];
}
