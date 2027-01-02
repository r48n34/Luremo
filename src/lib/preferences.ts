import { useCallback, useMemo } from "react";
import {
  Activity,
  AppWindow,
  Bookmark,
  Camera,
  Clock3,
  FileText,
  Gauge,
  RefreshCw,
  Settings,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AI_USAGE_ENABLED, SCHEDULED_JOBS_ENABLED } from "./featureFlags";
import { useLocal } from "./workbench";

export type RibbonItemId =
  | "notes"
  | "apps"
  | "bookmarks"
  | "terminal"
  | "jobs"
  | "usage"
  | "monitor"
  | "screenshot"
  | "tools";

export interface RibbonItemMeta {
  id: RibbonItemId;
  label: string;
  description: string;
  icon: LucideIcon;
}

export interface RibbonMenuItem {
  id: RibbonItemId;
  visible: boolean;
}

const ALL_RIBBON_ITEMS: readonly RibbonItemMeta[] = [
  {
    id: "notes",
    label: "Notes Vault",
    description: "Browse and edit Markdown notes",
    icon: FileText,
  },
  {
    id: "apps",
    label: "Applications",
    description: "Pin and launch desktop shortcuts",
    icon: AppWindow,
  },
  {
    id: "bookmarks",
    label: "Bookmarks",
    description: "Save and pin frequently accessed websites",
    icon: Bookmark,
  },
  {
    id: "terminal",
    label: "Terminals",
    description: "Multi-pane terminal sessions",
    icon: SquareTerminal,
  },
  { id: "jobs", label: "Scheduled jobs", description: "Run scripts on a schedule", icon: Clock3 },
  { id: "usage", label: "AI usage", description: "Check CLI and API provider usage", icon: Gauge },
  {
    id: "monitor",
    label: "System monitor",
    description: "CPU, GPU, memory, network, and storage",
    icon: Activity,
  },
  {
    id: "screenshot",
    label: "Screenshots",
    description: "Capture screen, configure hotkeys, and browse history",
    icon: Camera,
  },
  {
    id: "tools",
    label: "Tools",
    description: "Media converters, audio extractor, and dev utilities",
    icon: Wrench,
  },
] as const;

export const RIBBON_ITEMS: readonly RibbonItemMeta[] = ALL_RIBBON_ITEMS.filter(
  (item) =>
    (item.id !== "jobs" || SCHEDULED_JOBS_ENABLED) && (item.id !== "usage" || AI_USAGE_ENABLED),
);

const RIBBON_IDS = new Set<string>(RIBBON_ITEMS.map((item) => item.id));

function migrateLegacyRibbonId(id: string): string {
  if (id === "utils" || id === "media") return "tools";
  return id;
}

export function defaultRibbonMenu(): RibbonMenuItem[] {
  return RIBBON_ITEMS.map((item) => ({ id: item.id, visible: true }));
}

export function normalizeRibbonMenu(raw: unknown): RibbonMenuItem[] {
  const result: RibbonMenuItem[] = [];
  const seen = new Set<RibbonItemId>();

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const rawId = (entry as { id?: unknown }).id;
      const visible = (entry as { visible?: unknown }).visible;
      if (typeof rawId !== "string") continue;
      const id = migrateLegacyRibbonId(rawId);
      if (!RIBBON_IDS.has(id)) continue;
      const ribbonId = id as RibbonItemId;
      if (seen.has(ribbonId)) continue;
      seen.add(ribbonId);
      result.push({ id: ribbonId, visible: typeof visible === "boolean" ? visible : true });
    }
  }

  for (const item of RIBBON_ITEMS) {
    if (!seen.has(item.id)) {
      result.push({ id: item.id, visible: true });
    }
  }

  return result;
}

export function reorderRibbonMenu(
  items: RibbonMenuItem[],
  fromId: RibbonItemId,
  toId: RibbonItemId,
  position: "before" | "after" = "before",
): RibbonMenuItem[] {
  if (fromId === toId) return items;
  const fromIdx = items.findIndex((item) => item.id === fromId);
  const toIdx = items.findIndex((item) => item.id === toId);
  if (fromIdx === -1 || toIdx === -1) return items;

  const next = [...items];
  const [moved] = next.splice(fromIdx, 1);
  let targetIdx = next.findIndex((item) => item.id === toId);
  if (position === "after") targetIdx += 1;
  next.splice(targetIdx, 0, moved);
  return next;
}

export function moveRibbonItem(
  items: RibbonMenuItem[],
  id: RibbonItemId,
  delta: -1 | 1,
): RibbonMenuItem[] {
  const idx = items.findIndex((item) => item.id === id);
  const target = idx + delta;
  if (idx === -1 || target < 0 || target >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

export function toggleRibbonItem(items: RibbonMenuItem[], id: RibbonItemId): RibbonMenuItem[] {
  return items.map((item) => (item.id === id ? { ...item, visible: !item.visible } : item));
}

export function useRibbonMenu() {
  const [raw, setRaw] = useLocal<RibbonMenuItem[]>("ribbonMenu", defaultRibbonMenu());
  const menu = useMemo(() => normalizeRibbonMenu(raw), [raw]);
  const setMenu = useCallback(
    (updater: RibbonMenuItem[] | ((prev: RibbonMenuItem[]) => RibbonMenuItem[])) => {
      setRaw((prev) => {
        const normalized = normalizeRibbonMenu(prev);
        return typeof updater === "function" ? updater(normalized) : updater;
      });
    },
    [setRaw],
  );
  return useMemo(() => ({ menu, setMenu }), [menu, setMenu]);
}

export type ActiveRibbonItem = RibbonItemId | "sync" | "settings";

export function shouldShowSidebar(mainView: ActiveRibbonItem, sidebarOpen: boolean): boolean {
  return sidebarOpen && (mainView === "notes" || mainView === "terminal");
}

export const APP_MENU_PAGES = [
  ...RIBBON_ITEMS,
  { id: "sync", label: "GitHub Sync", icon: RefreshCw },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

export type AiProviderId = "codex" | "agy" | "go" | "claude" | "command" | "openai" | "router";

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  shortLabel: string;
  hint: string;
  cli: boolean;
}

export const AI_PROVIDERS: readonly AiProviderMeta[] = [
  { id: "codex", label: "Codex", shortLabel: "Codex", hint: "Signed-in Codex CLI", cli: true },
  { id: "agy", label: "Antigravity", shortLabel: "Agy", hint: "Signed-in agy CLI", cli: true },
  { id: "go", label: "OpenCode Go", shortLabel: "Go", hint: "Go subscription API key", cli: false },
  {
    id: "claude",
    label: "Claude",
    shortLabel: "Claude",
    hint: "Anthropic organization admin key",
    cli: false,
  },
  {
    id: "command",
    label: "Command Code",
    shortLabel: "Cmd",
    hint: "Command Code API key",
    cli: false,
  },
  {
    id: "openai",
    label: "OpenAI API",
    shortLabel: "OpenAI",
    hint: "Organization admin key",
    cli: false,
  },
  {
    id: "router",
    label: "OpenRouter",
    shortLabel: "Router",
    hint: "OpenRouter API key",
    cli: false,
  },
] as const;

const AI_PROVIDER_IDS = new Set<string>(AI_PROVIDERS.map((p) => p.id));

export function normalizeAiProvider(raw: unknown): AiProviderId {
  return typeof raw === "string" && AI_PROVIDER_IDS.has(raw) ? (raw as AiProviderId) : "claude";
}

export function getAiProviderMeta(id: AiProviderId): AiProviderMeta {
  return AI_PROVIDERS.find((p) => p.id === id) ?? AI_PROVIDERS[0];
}

export function isUsageProviderConnected(
  item: AiProviderMeta,
  keys: readonly string[],
  disconnectedCli: readonly AiProviderId[],
): boolean {
  return item.cli ? !disconnectedCli.includes(item.id) : keys.includes(item.id);
}

export function getAutoRefreshProviders(
  keys: readonly string[],
  visibleProviders: AiProviderVisibility,
  topBarProvider: AiProviderId,
  showInTopBar: boolean,
  disconnectedCli: readonly AiProviderId[] = [],
): AiProviderId[] {
  return AI_PROVIDERS.filter((item) => {
    if (!isUsageProviderConnected(item, keys, disconnectedCli)) return false;
    return visibleProviders[item.id] || (showInTopBar && item.id === topBarProvider);
  }).map((item) => item.id);
}

export function sortProvidersByConnection(
  providers: readonly AiProviderMeta[],
  keys: readonly string[],
  snapshots?: Partial<Record<AiProviderId, UsageMetric[]>>,
  errors?: Partial<Record<AiProviderId, string>>,
  disconnectedCli: readonly AiProviderId[] = [],
): AiProviderMeta[] {
  const rank = (item: AiProviderMeta): number => {
    if (!isUsageProviderConnected(item, keys, disconnectedCli)) return 1;
    if (item.cli) {
      const hasMetrics = (snapshots?.[item.id]?.length ?? 0) > 0;
      const hasError = Boolean(errors?.[item.id]);
      return hasMetrics || !hasError ? 0 : 1;
    }
    return 0;
  };
  return [...providers].sort((a, b) => rank(a) - rank(b));
}

export interface UsageMetric {
  label: string;
  value: number;
  unit: string;
  reset: string | number | null;
}

export type UsageFieldId = "tokens" | "cost" | "percent" | "requests" | "reset";

export interface UsageFieldMeta {
  id: UsageFieldId;
  label: string;
}

export const USAGE_FIELDS: readonly UsageFieldMeta[] = [
  { id: "tokens", label: "Tokens" },
  { id: "cost", label: "Cost (USD)" },
  { id: "percent", label: "Quota %" },
  { id: "requests", label: "Requests" },
  { id: "reset", label: "Reset time" },
] as const;

export type UsageFieldVisibility = Record<UsageFieldId, boolean>;
export type AiProviderVisibility = Record<AiProviderId, boolean>;

export interface AiUsagePrefs {
  visibleProviders: AiProviderVisibility;
  visibleFields: UsageFieldVisibility;
}

export function defaultAiUsagePrefs(): AiUsagePrefs {
  return {
    visibleProviders: {
      codex: true,
      agy: true,
      go: true,
      claude: true,
      command: true,
      openai: true,
      router: true,
    },
    visibleFields: {
      tokens: true,
      cost: true,
      percent: true,
      requests: true,
      reset: true,
    },
  };
}

export function normalizeAiUsagePrefs(raw: unknown): AiUsagePrefs {
  const base = defaultAiUsagePrefs();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as {
    visibleProviders?: Record<string, unknown>;
    visibleFields?: Record<string, unknown>;
  };
  if (record.visibleProviders && typeof record.visibleProviders === "object") {
    for (const p of AI_PROVIDERS) {
      if (typeof record.visibleProviders[p.id] === "boolean") {
        base.visibleProviders[p.id] = record.visibleProviders[p.id] as boolean;
      }
    }
  }
  if (record.visibleFields && typeof record.visibleFields === "object") {
    for (const f of USAGE_FIELDS) {
      if (typeof record.visibleFields[f.id] === "boolean") {
        base.visibleFields[f.id] = record.visibleFields[f.id] as boolean;
      }
    }
  }
  return base;
}

export function metricFieldType(metric: UsageMetric): Exclude<UsageFieldId, "reset"> {
  if (metric.unit === "tokens") return "tokens";
  if (metric.unit === "USD") return "cost";
  if (metric.unit === "%") return "percent";
  return "requests";
}

export function filterUsageMetrics(
  metrics: readonly UsageMetric[],
  fields: UsageFieldVisibility,
): UsageMetric[] {
  return metrics.filter((m) => fields[metricFieldType(m)]);
}

export function useAiUsagePrefs() {
  const [raw, setRaw] = useLocal<AiUsagePrefs>("aiUsagePrefs", defaultAiUsagePrefs());
  const prefs = useMemo(() => normalizeAiUsagePrefs(raw), [raw]);
  const toggleProvider = useCallback(
    (id: AiProviderId) =>
      setRaw((prev) => {
        const next = normalizeAiUsagePrefs(prev);
        return {
          ...next,
          visibleProviders: { ...next.visibleProviders, [id]: !next.visibleProviders[id] },
        };
      }),
    [setRaw],
  );
  const toggleField = useCallback(
    (id: UsageFieldId) =>
      setRaw((prev) => {
        const next = normalizeAiUsagePrefs(prev);
        return {
          ...next,
          visibleFields: { ...next.visibleFields, [id]: !next.visibleFields[id] },
        };
      }),
    [setRaw],
  );
  const reset = useCallback(() => setRaw(defaultAiUsagePrefs()), [setRaw]);
  return useMemo(
    () => ({ prefs, toggleProvider, toggleField, reset }),
    [prefs, reset, toggleField, toggleProvider],
  );
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

export function formatUsagePercent(value: number): string {
  // Ignore floating-point noise from converting remaining fractions to percentages.
  const tenths = Number.isFinite(value) ? Number((value * 10).toFixed(10)) : 0;
  return `${(Math.ceil(tenths) / 10).toFixed(1)}%`;
}

export function formatUsageMetric({ value, unit }: UsageMetric): string {
  if (unit === "%") return formatUsagePercent(value);
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${unit}`;
}

export function formatUsageBadge(
  metrics: UsageMetric[] | undefined,
  fields?: UsageFieldVisibility,
): { text: string; title: string } | null {
  if (!metrics || metrics.length === 0) return null;

  const visible = fields ? filterUsageMetrics(metrics, fields) : metrics;
  if (visible.length === 0) return null;

  const showReset = fields ? fields.reset : true;
  const title = visible
    .map((m) => {
      const base = `${m.label}: ${formatUsageMetric(m)}${m.unit === "%" ? " used" : ""}`;
      if (showReset && m.reset) {
        const ms =
          typeof m.reset === "number"
            ? m.reset > 1e12
              ? m.reset
              : m.reset * 1000
            : Date.parse(m.reset);
        if (Number.isFinite(ms)) {
          return `${base} (resets ${new Date(ms).toLocaleString()})`;
        }
      }
      return base;
    })
    .join("\n");

  const tokenMetrics = visible.filter((m) => m.unit === "tokens");
  if (tokenMetrics.length > 0) {
    const total = tokenMetrics.reduce((sum, m) => sum + m.value, 0);
    return { text: `${formatCompactNumber(total)} tok`, title };
  }

  const remaining = visible.find(
    (m) => m.unit === "USD" && m.label.toLowerCase().includes("remaining"),
  );
  if (remaining) {
    return { text: `$${remaining.value.toFixed(2)} left`, title };
  }

  const usd = visible.find((m) => m.unit === "USD");
  if (usd) {
    return { text: `$${usd.value.toFixed(2)}`, title };
  }

  const first = visible[0];
  if (first.unit === "%") {
    return { text: formatUsagePercent(first.value), title };
  }

  return { text: `${formatCompactNumber(first.value)} ${first.unit}`, title };
}

export interface TopBarConfig {
  showAiUsage: boolean;
  aiUsageProvider: AiProviderId;
  showAiRefreshButton: boolean;
}

export function defaultTopBarConfig(): TopBarConfig {
  return {
    showAiUsage: true,
    aiUsageProvider: "claude",
    showAiRefreshButton: true,
  };
}

export function normalizeTopBarConfig(raw: unknown): TopBarConfig {
  const base = defaultTopBarConfig();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Record<string, unknown>;
  if (typeof record.showAiUsage === "boolean") base.showAiUsage = record.showAiUsage;
  if (typeof record.showAiRefreshButton === "boolean") {
    base.showAiRefreshButton = record.showAiRefreshButton;
  }
  base.aiUsageProvider = normalizeAiProvider(record.aiUsageProvider);
  return base;
}

export function useTopBarConfig() {
  const [config, setConfig] = useLocal(
    "topBarConfig",
    defaultTopBarConfig(),
    normalizeTopBarConfig,
  );
  const updateConfig = useCallback(
    (patch: Partial<TopBarConfig>) =>
      setConfig((prev) => normalizeTopBarConfig({ ...prev, ...patch })),
    [setConfig],
  );
  return useMemo(() => ({ config, updateConfig }), [config, updateConfig]);
}

export type MonitorItemId = "cpu" | "gpu" | "memory" | "networkDown" | "networkUp" | "storage";

export interface MonitorItemMeta {
  id: MonitorItemId;
  label: string;
  cardTitle: string;
}

export type MonitorVisibility = Record<MonitorItemId, boolean>;

export const MONITOR_ITEMS: readonly MonitorItemMeta[] = [
  { id: "cpu", label: "CPU", cardTitle: "CPU" },
  { id: "gpu", label: "GPU", cardTitle: "GPU · busiest engine" },
  { id: "memory", label: "Memory", cardTitle: "Memory" },
  { id: "networkDown", label: "Network ↓", cardTitle: "Network ↓" },
  { id: "networkUp", label: "Network ↑", cardTitle: "Network ↑" },
  { id: "storage", label: "Storage", cardTitle: "Storage" },
] as const;

export function defaultMonitorVisibility(): MonitorVisibility {
  return {
    cpu: true,
    gpu: true,
    memory: true,
    networkDown: true,
    networkUp: true,
    storage: true,
  };
}

export function normalizeMonitorVisibility(raw: unknown): MonitorVisibility {
  const base = defaultMonitorVisibility();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Record<string, unknown>;
  for (const item of MONITOR_ITEMS) {
    if (typeof record[item.id] === "boolean") {
      base[item.id] = record[item.id] as boolean;
    }
  }
  return base;
}

export function toggleMonitorItem(
  visibility: MonitorVisibility,
  id: MonitorItemId,
): MonitorVisibility {
  return { ...visibility, [id]: !visibility[id] };
}

export function useMonitorVisibility() {
  const [raw, setRaw] = useLocal<MonitorVisibility>(
    "monitorVisibility",
    defaultMonitorVisibility(),
  );
  const visibility = useMemo(() => normalizeMonitorVisibility(raw), [raw]);
  const toggle = useCallback(
    (id: MonitorItemId) =>
      setRaw((prev) => toggleMonitorItem(normalizeMonitorVisibility(prev), id)),
    [setRaw],
  );
  const showAll = useCallback(() => setRaw(defaultMonitorVisibility()), [setRaw]);
  return useMemo(() => ({ visibility, toggle, showAll }), [showAll, toggle, visibility]);
}

export type MonitorBarPosition = "left" | "right";

export function normalizeMonitorBarPosition(raw: unknown): MonitorBarPosition {
  return raw === "right" ? "right" : "left";
}

export function useMonitorBarPosition() {
  const [raw, setRaw] = useLocal<MonitorBarPosition>("monitorBarPosition", "left");
  const position = useMemo(() => normalizeMonitorBarPosition(raw), [raw]);
  const setPosition = useCallback(
    (next: MonitorBarPosition) => setRaw(normalizeMonitorBarPosition(next)),
    [setRaw],
  );
  return useMemo(() => ({ position, setPosition }), [position, setPosition]);
}

export interface MachineStats {
  cpu: number;
  gpu: number | null;
  used: number;
  total: number;
  cores: number;
  up: number;
  down: number;
  uptime: number;
  disks: { name: string; total: number; free: number }[];
}

export interface ProcessEntry {
  pid: number;
  name: string;
  rawName: string;
  processCount: number;
  cpu: number;
  memory: number;
  memoryPercent: number;
  gpu: number | null;
  runTime: number;
}

export interface ProcessSnapshot {
  timestamp: number;
  os: string;
  totalMemory: number;
  usedMemory: number;
  availableMemory: number;
  swapUsed: number;
  swapTotal: number;
  cores: number;
  processCount: number;
  cpuUsage: number;
  gpuUsage: number | null;
  gpuSource: string;
  gpuPerProcessAvailable: boolean;
  gpuPerProcessNote: string | null;
  warmingUp: boolean;
  topMemory: ProcessEntry[];
  topCpu: ProcessEntry[];
  topGpu: ProcessEntry[];
  topMemoryProcesses: ProcessEntry[];
  topCpuProcesses: ProcessEntry[];
  topGpuProcesses: ProcessEntry[];
}

export type PortProtocol = "tcp" | "udp";
export type PortCategory = "dev" | "database" | "other" | "system";

export interface ListeningPortEntry {
  port: number;
  protocol: PortProtocol;
  address: string;
  ipVersions: string[];
  pid: number;
  name: string;
  rawName: string;
  exePath: string | null;
  cmdline: string | null;
  cwd: string | null;
  memory: number;
  cpu: number;
  runTime: number;
  category: PortCategory;
  isLoopback: boolean;
  isSelf: boolean;
  canTerminate: boolean;
}

export interface PortSnapshot {
  timestamp: number;
  entries: ListeningPortEntry[];
  devCount: number;
  totalCount: number;
  note: string | null;
}

export interface StatusBarStatItem {
  id: MonitorItemId;
  label: string;
  value: string;
  title: string;
  warn: boolean;
}

const formatGiB = (n: number) =>
  `${(Number.isFinite(n) && n > 0 ? n / 1073741824 : 0).toFixed(1)} GiB`;
const formatShortSpeed = (n: number) => {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  return safe >= 1048576 ? `${(safe / 1048576).toFixed(1)}M/s` : `${(safe / 1024).toFixed(0)}K/s`;
};

const clampPct = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0);

export function formatStatusBarStats(
  stats: MachineStats | undefined,
  visibility: MonitorVisibility,
): StatusBarStatItem[] {
  if (!stats) return [];
  const items: StatusBarStatItem[] = [];

  if (visibility.cpu) {
    const cpu = clampPct(stats.cpu);
    items.push({
      id: "cpu",
      label: "CPU",
      value: `${Math.round(cpu)}%`,
      title: `CPU usage: ${cpu.toFixed(1)}% (${stats.cores} logical CPUs)`,
      warn: cpu > 90,
    });
  }

  if (visibility.gpu && stats.gpu !== null && Number.isFinite(stats.gpu)) {
    const gpu = clampPct(stats.gpu);
    items.push({
      id: "gpu",
      label: "GPU",
      value: `${Math.round(gpu)}%`,
      title: `GPU (busiest engine): ${gpu.toFixed(1)}%`,
      warn: gpu > 90,
    });
  }

  if (visibility.memory && Number.isFinite(stats.total) && stats.total > 0) {
    const pct = clampPct((stats.used / stats.total) * 100);
    items.push({
      id: "memory",
      label: "RAM",
      value: `${Math.round(pct)}%`,
      title: `Memory: ${formatGiB(stats.used)} of ${formatGiB(stats.total)} (${pct.toFixed(1)}%)`,
      warn: pct > 90,
    });
  }

  if (visibility.networkDown) {
    items.push({
      id: "networkDown",
      label: "↓",
      value: formatShortSpeed(stats.down),
      title: `Network download: ${formatShortSpeed(stats.down)}`,
      warn: false,
    });
  }

  if (visibility.networkUp) {
    items.push({
      id: "networkUp",
      label: "↑",
      value: formatShortSpeed(stats.up),
      title: `Network upload: ${formatShortSpeed(stats.up)}`,
      warn: false,
    });
  }

  if (visibility.storage) {
    const validDisks = stats.disks.filter((d) => d.total > 0);
    if (validDisks.length > 0) {
      const busiest = validDisks.reduce((max, d) => {
        const dPct = 1 - d.free / d.total;
        const maxPct = 1 - max.free / max.total;
        return dPct > maxPct ? d : max;
      });
      const pct = (1 - busiest.free / busiest.total) * 100;
      const diskSummary = validDisks
        .map((d) => `${d.name} ${formatGiB(d.free)} free of ${formatGiB(d.total)}`)
        .join("\n");
      items.push({
        id: "storage",
        label: "Disk",
        value: `${Math.round(pct)}%`,
        title: `Storage:\n${diskSummary}`,
        warn: pct > 90,
      });
    }
  }

  return items;
}
