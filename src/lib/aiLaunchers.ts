import { useLocal } from "./workbench";

export interface AiCliLauncher {
  id: string;
  label: string;
  command: string;
  icon: string;
  color: string;
  enabled: boolean;
}

export const DEFAULT_AI_LAUNCHERS: AiCliLauncher[] = [
  {
    id: "ai-codex",
    label: "Codex CLI",
    command: "codex",
    icon: "bot",
    color: "cyan",
    enabled: true,
  },
  {
    id: "ai-claude",
    label: "Claude Code",
    command: "claude",
    icon: "sparkles",
    color: "amber",
    enabled: true,
  },
  {
    id: "ai-agy",
    label: "Antigravity",
    command: "agy",
    icon: "rocket",
    color: "blue",
    enabled: true,
  },
];

export function normalizeAiLaunchers(raw: unknown): AiCliLauncher[] {
  if (!Array.isArray(raw)) return [...DEFAULT_AI_LAUNCHERS];
  const out: AiCliLauncher[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const l = item as Partial<AiCliLauncher>;
    if (typeof l.id !== "string" || !l.id || seen.has(l.id)) continue;
    if (typeof l.label !== "string" || !l.label.trim()) continue;
    if (typeof l.command !== "string" || !l.command.trim()) continue;
    seen.add(l.id);
    out.push({
      id: l.id,
      label: l.label.trim(),
      command: l.command.trim(),
      icon: typeof l.icon === "string" && l.icon ? l.icon : "bot",
      color: typeof l.color === "string" ? l.color : "blue",
      enabled: typeof l.enabled === "boolean" ? l.enabled : true,
    });
  }
  return out;
}

export function useAiLaunchers() {
  const [raw, setRaw] = useLocal<AiCliLauncher[]>("aiCliLaunchers", DEFAULT_AI_LAUNCHERS);
  const launchers = normalizeAiLaunchers(raw);
  const setLaunchers = (
    updater: AiCliLauncher[] | ((prev: AiCliLauncher[]) => AiCliLauncher[]),
  ) => {
    setRaw((prev) => {
      const normalized = normalizeAiLaunchers(prev);
      return normalizeAiLaunchers(typeof updater === "function" ? updater(normalized) : updater);
    });
  };
  return { launchers, setLaunchers };
}
