import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Anchor,
  Archive,
  AtSign,
  Award,
  BatteryCharging,
  Bell,
  Binary,
  Blocks,
  BookOpen,
  Bookmark,
  Bot,
  Box,
  Boxes,
  Braces,
  Brackets,
  Brain,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  Camera,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  Clock,
  Cloud,
  Code2,
  Cog,
  Coffee,
  Command,
  Compass,
  Container,
  Cpu,
  Crown,
  Database,
  Download,
  Eye,
  FileCode2,
  FileJson2,
  FileTerminal,
  FileText,
  Fingerprint,
  Flag,
  Flame,
  FlaskConical,
  Folder,
  FolderCode,
  FolderGit2,
  Gauge,
  Gem,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  Hammer,
  HardDrive,
  Hash,
  Headphones,
  Heart,
  HelpCircle,
  Home,
  Image,
  KeyRound,
  Laptop,
  Layers,
  LayoutDashboard,
  Leaf,
  Lightbulb,
  Link2,
  Lock,
  Mail,
  Map as MapIcon,
  Megaphone,
  MessageSquare,
  Mic,
  Microchip,
  Monitor,
  Moon,
  Music,
  Network,
  NotebookPen,
  Package,
  Paintbrush,
  Palette,
  PenTool,
  Pin,
  Play,
  Plug,
  Power,
  Puzzle,
  Radar,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sliders,
  Smartphone,
  Sparkles,
  SquareTerminal,
  Star,
  Sun,
  Table2,
  Tag,
  Target,
  TestTube2,
  Timer,
  Trophy,
  Upload,
  User,
  Users,
  Video,
  Wallet,
  Webhook,
  Wifi,
  Workflow,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

export type TermIconCategory = "dev" | "infra" | "files" | "tools" | "symbols";

export interface TermIconOption {
  id: string;
  label: string;
  category: TermIconCategory;
  keywords?: string;
  icon: LucideIcon;
}

const ICON_CATEGORIES: readonly { id: "all" | TermIconCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dev", label: "Dev" },
  { id: "infra", label: "Infra" },
  { id: "files", label: "Files" },
  { id: "tools", label: "Tools" },
  { id: "symbols", label: "Symbols" },
] as const;

export const TERM_ICONS: readonly TermIconOption[] = [
  // Existing IDs kept unchanged for compatibility with saved profiles
  { id: "default", label: "default", category: "symbols", keywords: "auto none inherit", icon: HelpCircle },
  { id: "terminal", label: "terminal", category: "dev", keywords: "shell cli console bash ps", icon: SquareTerminal },
  { id: "code", label: "code", category: "dev", keywords: "dev programming script html", icon: Code2 },
  { id: "braces", label: "braces", category: "dev", keywords: "json object curly function", icon: Braces },
  { id: "brackets", label: "brackets", category: "dev", keywords: "array syntax code", icon: Brackets },
  { id: "binary", label: "binary", category: "dev", keywords: "bits bytes low level", icon: Binary },
  { id: "git", label: "git", category: "dev", keywords: "branch vcs repo", icon: GitBranch },
  { id: "commit", label: "commit", category: "dev", keywords: "git history push", icon: GitCommitHorizontal },
  { id: "merge", label: "merge", category: "dev", keywords: "git branch combine", icon: GitMerge },
  { id: "pr", label: "pull request", category: "dev", keywords: "git pr review", icon: GitPullRequest },
  { id: "bug", label: "bug", category: "dev", keywords: "debug fix issue error", icon: Bug },
  { id: "test-tube", label: "test tube", category: "dev", keywords: "test qa experiment", icon: TestTube2 },
  { id: "flask", label: "flask", category: "dev", keywords: "lab api python science", icon: FlaskConical },
  { id: "wrench", label: "wrench", category: "dev", keywords: "fix tool build config", icon: Wrench },
  { id: "hammer", label: "hammer", category: "dev", keywords: "build compile make", icon: Hammer },
  { id: "settings", label: "settings", category: "dev", keywords: "gear config preferences", icon: Settings },
  { id: "cog", label: "cog", category: "dev", keywords: "gear engine automation", icon: Cog },
  { id: "sliders", label: "sliders", category: "dev", keywords: "tune options controls", icon: Sliders },
  { id: "puzzle", label: "puzzle", category: "dev", keywords: "plugin extension addon", icon: Puzzle },
  { id: "blocks", label: "blocks", category: "dev", keywords: "modules components sdk", icon: Blocks },
  { id: "workflow", label: "workflow", category: "dev", keywords: "ci cd pipeline graph", icon: Workflow },
  { id: "cpu", label: "cpu", category: "dev", keywords: "processor compute perf", icon: Cpu },
  { id: "microchip", label: "chip", category: "dev", keywords: "hardware silicon embedded", icon: Microchip },
  { id: "bot", label: "bot", category: "dev", keywords: "ai agent automation robot", icon: Bot },
  { id: "sparkles", label: "sparkles", category: "dev", keywords: "ai magic generate llm", icon: Sparkles },
  { id: "brain", label: "brain", category: "dev", keywords: "ai ml model neural", icon: Brain },
  { id: "eye", label: "eye", category: "dev", keywords: "watch inspect preview", icon: Eye },
  { id: "search", label: "search", category: "dev", keywords: "find grep lookup", icon: Search },
  { id: "command", label: "command", category: "dev", keywords: "cmd key shortcut", icon: Command },

  // Infra, Cloud & Security
  { id: "server", label: "server", category: "infra", keywords: "backend host api node", icon: Server },
  { id: "database", label: "database", category: "infra", keywords: "db sql postgres mongo redis", icon: Database },
  { id: "hard-drive", label: "drive", category: "infra", keywords: "disk storage volume", icon: HardDrive },
  { id: "cloud", label: "cloud", category: "infra", keywords: "aws gcp azure deploy", icon: Cloud },
  { id: "globe", label: "globe", category: "infra", keywords: "web internet site http", icon: Globe },
  { id: "network", label: "network", category: "infra", keywords: "proxy mesh lan topology", icon: Network },
  { id: "wifi", label: "wifi", category: "infra", keywords: "wireless connection", icon: Wifi },
  { id: "radio", label: "radio", category: "infra", keywords: "stream broadcast socket", icon: Radio },
  { id: "webhook", label: "webhook", category: "infra", keywords: "event callback hook api", icon: Webhook },
  { id: "radar", label: "radar", category: "infra", keywords: "scan monitor telemetry", icon: Radar },
  { id: "activity", label: "activity", category: "infra", keywords: "pulse metrics health logs", icon: Activity },
  { id: "gauge", label: "gauge", category: "infra", keywords: "speed perf benchmark", icon: Gauge },
  { id: "link", label: "link", category: "infra", keywords: "url connect bridge", icon: Link2 },
  { id: "container", label: "container", category: "infra", keywords: "docker pod k8s image", icon: Container },
  { id: "box", label: "box", category: "infra", keywords: "docker crate bundle", icon: Box },
  { id: "boxes", label: "boxes", category: "infra", keywords: "clusters multi services", icon: Boxes },
  { id: "package", label: "package", category: "infra", keywords: "npm bun cargo release", icon: Package },
  { id: "layers", label: "layers", category: "infra", keywords: "stack fullstack architecture", icon: Layers },
  { id: "shield", label: "shield", category: "infra", keywords: "security auth firewall", icon: Shield },
  { id: "shield-check", label: "verified", category: "infra", keywords: "security pass ssl tls", icon: ShieldCheck },
  { id: "lock", label: "lock", category: "infra", keywords: "secret vault private auth", icon: Lock },
  { id: "key", label: "key", category: "infra", keywords: "ssh token oauth secret", icon: KeyRound },
  { id: "fingerprint", label: "identity", category: "infra", keywords: "auth bio security", icon: Fingerprint },

  // Files, Docs & Workspace
  { id: "folder", label: "folder", category: "files", keywords: "directory project repo", icon: Folder },
  { id: "folder-code", label: "code folder", category: "files", keywords: "src workspace project", icon: FolderCode },
  { id: "folder-git", label: "git folder", category: "files", keywords: "repository clone", icon: FolderGit2 },
  { id: "file-code", label: "code file", category: "files", keywords: "source script ts js rs", icon: FileCode2 },
  { id: "file-json", label: "json file", category: "files", keywords: "config schema data", icon: FileJson2 },
  { id: "file-terminal", label: "script", category: "files", keywords: "sh ps1 bat run", icon: FileTerminal },
  { id: "file-text", label: "document", category: "files", keywords: "readme txt log", icon: FileText },
  { id: "book", label: "book", category: "files", keywords: "docs guide wiki manual", icon: BookOpen },
  { id: "notebook", label: "notebook", category: "files", keywords: "notes journal write", icon: NotebookPen },
  { id: "clipboard", label: "clipboard", category: "files", keywords: "tasks checklist copy", icon: ClipboardList },
  { id: "archive", label: "archive", category: "files", keywords: "zip backup bundle", icon: Archive },
  { id: "layout", label: "dashboard", category: "files", keywords: "ui admin frontend", icon: LayoutDashboard },
  { id: "table", label: "table", category: "files", keywords: "grid csv data sheet", icon: Table2 },
  { id: "map", label: "map", category: "files", keywords: "route plan roadmap", icon: MapIcon },

  // Tools, Devices & Actions
  { id: "play", label: "play", category: "tools", keywords: "run start dev serve", icon: Play },
  { id: "rocket", label: "rocket", category: "tools", keywords: "deploy launch ship prod", icon: Rocket },
  { id: "zap", label: "zap", category: "tools", keywords: "fast vite hot reload lightning", icon: Zap },
  { id: "flame", label: "flame", category: "tools", keywords: "hot firebase burn stress", icon: Flame },
  { id: "send", label: "send", category: "tools", keywords: "dispatch request post", icon: Send },
  { id: "upload", label: "upload", category: "tools", keywords: "push publish deploy", icon: Upload },
  { id: "download", label: "download", category: "tools", keywords: "pull fetch install", icon: Download },
  { id: "refresh", label: "sync", category: "tools", keywords: "refresh reload watch", icon: RefreshCw },
  { id: "power", label: "power", category: "tools", keywords: "boot daemon service", icon: Power },
  { id: "plug", label: "plug", category: "tools", keywords: "integration mcp connect", icon: Plug },
  { id: "battery", label: "battery", category: "tools", keywords: "energy charging laptop", icon: BatteryCharging },
  { id: "timer", label: "timer", category: "tools", keywords: "cron benchmark schedule", icon: Timer },
  { id: "clock", label: "clock", category: "tools", keywords: "time schedule job", icon: Clock },
  { id: "calendar", label: "calendar", category: "tools", keywords: "date plan sprint", icon: Calendar },
  { id: "compass", label: "compass", category: "tools", keywords: "explore navigate safari", icon: Compass },
  { id: "target", label: "target", category: "tools", keywords: "goal focus prod", icon: Target },
  { id: "monitor", label: "monitor", category: "tools", keywords: "desktop screen display", icon: Monitor },
  { id: "laptop", label: "laptop", category: "tools", keywords: "local machine dev", icon: Laptop },
  { id: "smartphone", label: "mobile", category: "tools", keywords: "ios android app phone", icon: Smartphone },
  { id: "headphones", label: "audio", category: "tools", keywords: "sound podcast listen", icon: Headphones },
  { id: "mic", label: "mic", category: "tools", keywords: "voice record speech", icon: Mic },
  { id: "camera", label: "camera", category: "tools", keywords: "photo screenshot capture", icon: Camera },
  { id: "video", label: "video", category: "tools", keywords: "stream record media", icon: Video },
  { id: "music", label: "music", category: "tools", keywords: "media track spotify", icon: Music },
  { id: "image", label: "image", category: "tools", keywords: "picture asset media", icon: Image },
  { id: "palette", label: "palette", category: "tools", keywords: "design theme ui css", icon: Palette },
  { id: "paintbrush", label: "brush", category: "tools", keywords: "style art frontend", icon: Paintbrush },
  { id: "pen", label: "pen", category: "tools", keywords: "design vector edit", icon: PenTool },
  { id: "sun", label: "sun", category: "tools", keywords: "light day bright", icon: Sun },
  { id: "moon", label: "moon", category: "tools", keywords: "dark night sleep", icon: Moon },

  // Symbols & Everyday
  { id: "star", label: "star", category: "symbols", keywords: "favorite featured best", icon: Star },
  { id: "heart", label: "heart", category: "symbols", keywords: "love favorite health", icon: Heart },
  { id: "check", label: "check", category: "symbols", keywords: "done ok verified pass", icon: CircleCheck },
  { id: "bookmark", label: "bookmark", category: "symbols", keywords: "save read later", icon: Bookmark },
  { id: "pin", label: "pin", category: "symbols", keywords: "stick important top", icon: Pin },
  { id: "flag", label: "flag", category: "symbols", keywords: "feature milestone alert", icon: Flag },
  { id: "tag", label: "tag", category: "symbols", keywords: "label version release", icon: Tag },
  { id: "bell", label: "bell", category: "symbols", keywords: "notify alert webhook", icon: Bell },
  { id: "megaphone", label: "announce", category: "symbols", keywords: "broadcast news release", icon: Megaphone },
  { id: "message", label: "chat", category: "symbols", keywords: "slack discord message", icon: MessageSquare },
  { id: "mail", label: "mail", category: "symbols", keywords: "email smtp inbox", icon: Mail },
  { id: "lightbulb", label: "idea", category: "symbols", keywords: "tip brainstorm proto", icon: Lightbulb },
  { id: "award", label: "award", category: "symbols", keywords: "badge prize cert", icon: Award },
  { id: "crown", label: "crown", category: "symbols", keywords: "admin prod main king", icon: Crown },
  { id: "trophy", label: "trophy", category: "symbols", keywords: "win milestone goal", icon: Trophy },
  { id: "gem", label: "gem", category: "symbols", keywords: "ruby premium diamond", icon: Gem },
  { id: "anchor", label: "anchor", category: "symbols", keywords: "stable dock port", icon: Anchor },
  { id: "leaf", label: "leaf", category: "symbols", keywords: "green eco mongo spring", icon: Leaf },
  { id: "coffee", label: "coffee", category: "symbols", keywords: "java dev break", icon: Coffee },
  { id: "user", label: "user", category: "symbols", keywords: "profile personal account", icon: User },
  { id: "users", label: "team", category: "symbols", keywords: "group collab org", icon: Users },
  { id: "home", label: "home", category: "symbols", keywords: "root main local", icon: Home },
  { id: "building", label: "company", category: "symbols", keywords: "work enterprise client", icon: Building2 },
  { id: "briefcase", label: "work", category: "symbols", keywords: "job office client", icon: Briefcase },
  { id: "cart", label: "shop", category: "symbols", keywords: "ecommerce store pay", icon: ShoppingCart },
  { id: "wallet", label: "wallet", category: "symbols", keywords: "billing stripe finance", icon: Wallet },
  { id: "hash", label: "hash", category: "symbols", keywords: "channel number tag", icon: Hash },
  { id: "at", label: "at", category: "symbols", keywords: "mention handle email", icon: AtSign },
] as const;

const ICON_MAP = new Map<string, LucideIcon>(TERM_ICONS.map((opt) => [opt.id, opt.icon]));

export interface TermColorOption {
  id: string;
  label: string;
  hex: string | null;
}

export const TERM_COLORS: readonly TermColorOption[] = [
  { id: "", label: "Default", hex: null },
  { id: "black", label: "Black", hex: "#1b1f27" },
  { id: "red", label: "Red", hex: "#e5484d" },
  { id: "green", label: "Green", hex: "#2ebd74" },
  { id: "yellow", label: "Yellow", hex: "#e5d935" },
  { id: "blue", label: "Blue", hex: "#2f7cf6" },
  { id: "magenta", label: "Magenta", hex: "#c24ad8" },
  { id: "cyan", label: "Cyan", hex: "#22b8cf" },
  { id: "white", label: "White", hex: "#e5e7eb" },
  { id: "brightBlack", label: "Gray", hex: "#6b7280" },
  { id: "brightRed", label: "Bright Red", hex: "#f87171" },
  { id: "brightGreen", label: "Bright Green", hex: "#38d98b" },
  { id: "brightYellow", label: "Bright Yellow", hex: "#f9f15a" },
  { id: "brightBlue", label: "Bright Blue", hex: "#599cff" },
  { id: "brightMagenta", label: "Bright Magenta", hex: "#e07ee8" },
  { id: "brightCyan", label: "Bright Cyan", hex: "#4cd7ed" },
  { id: "brightWhite", label: "Bright White", hex: "#ffffff" },
] as const;

const COLOR_MAP = new Map<string, string | null>(TERM_COLORS.map((c) => [c.id, c.hex]));

export function termColorHex(colorId?: string): string | undefined {
  if (!colorId) return undefined;
  const found = COLOR_MAP.get(colorId);
  if (found) return found;
  if (/^#[0-9a-fA-F]{3,8}$/.test(colorId)) return colorId;
  return undefined;
}

export function TermIcon({
  name,
  fallback = "terminal",
  size = 15,
  color,
  className,
}: {
  name?: string;
  fallback?: string;
  size?: number;
  color?: string;
  className?: string;
}) {
  const key = name && name !== "default" ? name : fallback;
  const Icon = ICON_MAP.get(key) ?? SquareTerminal;
  const hex = termColorHex(color);
  return <Icon size={size} className={className} style={hex ? { color: hex } : undefined} />;
}

export function IconPicker({
  value,
  onChange,
  ariaLabel,
  allowDefault = false,
}: {
  value?: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  allowDefault?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | TermIconCategory>("all");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const baseOptions = useMemo(
    () => (allowDefault ? TERM_ICONS : TERM_ICONS.filter((o) => o.id !== "default")),
    [allowDefault],
  );
  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return baseOptions.filter((opt) => {
      if (category !== "all" && opt.category !== category) return false;
      if (!q) return true;
      return (
        opt.label.toLowerCase().includes(q) ||
        opt.id.toLowerCase().includes(q) ||
        (opt.keywords?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [baseOptions, category, query]);
  const currentId = value && ICON_MAP.has(value) ? value : allowDefault ? "default" : "terminal";
  const current = TERM_ICONS.find((o) => o.id === currentId) ?? baseOptions[0];
  const CurrentIcon = current.icon;

  useEffect(() => {
    if (!open) {
      setQuery("");
      setCategory("all");
      return;
    }
    requestAnimationFrame(() => searchRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="term-icon-picker" ref={rootRef}>
      <button
        type="button"
        className="term-icon-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <CurrentIcon size={14} className="term-icon-trigger-glyph" />
        <span className="term-icon-trigger-label">{current.label}</span>
        <ChevronDown size={14} className="term-icon-trigger-caret" />
      </button>
      {open && (
        <div className="term-icon-menu">
          <div className="term-icon-menu-head">
            <div className="term-icon-search-wrap">
              <Search size={13} className="term-icon-search-icon" aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                className="term-icon-search"
                aria-label="Search icons"
                placeholder={`Search ${baseOptions.length} icons…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
              />
              {query && (
                <button
                  type="button"
                  className="aui-icon-btn term-icon-search-clear"
                  aria-label="Clear icon search"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="term-icon-cats" role="tablist" aria-label="Icon categories">
              {ICON_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={category === cat.id}
                  className={`term-icon-cat-btn ${category === cat.id ? "is-active" : ""}`}
                  onClick={() => setCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>
          {filteredOptions.length === 0 ? (
            <div className="term-icon-empty">No icons match "{query.trim()}"</div>
          ) : (
            <div className="term-icon-grid" role="listbox" aria-label={ariaLabel}>
              {filteredOptions.map((opt) => {
                const Icon = opt.icon;
                const selected = opt.id === currentId;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    title={opt.label}
                    className={`term-icon-option ${selected ? "is-selected" : ""}`}
                    onClick={() => {
                      onChange(opt.id === "default" ? "" : opt.id);
                      setOpen(false);
                    }}
                  >
                    <Icon size={17} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ColorSwatches({
  value,
  onChange,
  ariaLabel,
}: {
  value?: string;
  onChange: (next: string) => void;
  ariaLabel: string;
}) {
  const current = value ?? "";
  return (
    <div className="term-swatch-row" role="radiogroup" aria-label={ariaLabel}>
      {TERM_COLORS.map((swatch) => {
        const selected = current === swatch.id;
        return (
          <button
            key={swatch.id || "default"}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={swatch.label}
            title={swatch.label}
            className={`term-swatch ${swatch.hex ? "" : "is-none"} ${swatch.id === "black" ? "is-dark" : ""} ${selected ? "is-selected" : ""}`}
            style={swatch.hex ? { backgroundColor: swatch.hex } : undefined}
            onClick={() => onChange(swatch.id)}
          />
        );
      })}
    </div>
  );
}
