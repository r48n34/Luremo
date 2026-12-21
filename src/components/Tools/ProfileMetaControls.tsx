import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Box,
  Bug,
  ChevronDown,
  Code2,
  Cpu,
  Database,
  Flame,
  Folder,
  GitBranch,
  Globe,
  HelpCircle,
  Layers,
  Package,
  Play,
  Rocket,
  Server,
  Shield,
  SquareTerminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface TermIconOption {
  id: string;
  label: string;
  icon: LucideIcon;
}

export const TERM_ICONS: readonly TermIconOption[] = [
  { id: "default", label: "default", icon: HelpCircle },
  { id: "book", label: "book", icon: BookOpen },
  { id: "terminal", label: "terminal", icon: SquareTerminal },
  { id: "code", label: "code", icon: Code2 },
  { id: "server", label: "server", icon: Server },
  { id: "globe", label: "globe", icon: Globe },
  { id: "database", label: "database", icon: Database },
  { id: "rocket", label: "rocket", icon: Rocket },
  { id: "wrench", label: "wrench", icon: Wrench },
  { id: "layers", label: "layers", icon: Layers },
  { id: "folder", label: "folder", icon: Folder },
  { id: "zap", label: "zap", icon: Zap },
  { id: "cpu", label: "cpu", icon: Cpu },
  { id: "git", label: "git", icon: GitBranch },
  { id: "play", label: "play", icon: Play },
  { id: "box", label: "box", icon: Box },
  { id: "flame", label: "flame", icon: Flame },
  { id: "package", label: "package", icon: Package },
  { id: "shield", label: "shield", icon: Shield },
  { id: "bug", label: "bug", icon: Bug },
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
  const rootRef = useRef<HTMLDivElement | null>(null);
  const options = allowDefault ? TERM_ICONS : TERM_ICONS.filter((o) => o.id !== "default");
  const currentId = value && ICON_MAP.has(value) ? value : allowDefault ? "default" : "terminal";
  const current = TERM_ICONS.find((o) => o.id === currentId) ?? options[0];
  const CurrentIcon = current.icon;

  useEffect(() => {
    if (!open) return;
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
        <div className="term-icon-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((opt) => {
            const Icon = opt.icon;
            const selected = opt.id === currentId;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`term-icon-option ${selected ? "is-selected" : ""}`}
                onClick={() => {
                  onChange(opt.id === "default" ? "" : opt.id);
                  setOpen(false);
                }}
              >
                <Icon size={14} />
                <span>{opt.label}</span>
              </button>
            );
          })}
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
