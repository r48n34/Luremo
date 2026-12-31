import type {
  ListeningPortEntry,
  MachineStats,
  ProcessEntry,
  ProcessSnapshot,
} from "./preferences";

export type ConsumerSector = "memory" | "cpu" | "gpu";
export type MonitorSector = "all" | ConsumerSector | "ports";
export type MonitorGroupMode = "apps" | "processes";
export type PerformanceLevel = "normal" | "elevated" | "high" | "unavailable";
export type PortSortKey = "port" | "name" | "pid" | "memory" | "uptime";
export type SortDirection = "asc" | "desc";

export interface PortSortState {
  key: PortSortKey;
  direction: SortDirection;
}

export interface MonitorViewPrefs {
  showChecks: boolean;
  showStorage: boolean;
  showDetails: boolean;
  showToggles: boolean;
  sector: MonitorSector;
  groupMode: MonitorGroupMode;
}

export function defaultMonitorViewPrefs(): MonitorViewPrefs {
  return {
    showChecks: false,
    showStorage: false,
    showDetails: false,
    showToggles: false,
    sector: "memory",
    groupMode: "apps",
  };
}

export function normalizeMonitorViewPrefs(raw: unknown): MonitorViewPrefs {
  const base = defaultMonitorViewPrefs();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  if (typeof r.showChecks === "boolean") base.showChecks = r.showChecks;
  if (typeof r.showStorage === "boolean") base.showStorage = r.showStorage;
  if (typeof r.showDetails === "boolean") base.showDetails = r.showDetails;
  if (typeof r.showToggles === "boolean") base.showToggles = r.showToggles;
  if (
    r.sector === "all" ||
    r.sector === "memory" ||
    r.sector === "cpu" ||
    r.sector === "gpu" ||
    r.sector === "ports"
  ) {
    base.sector = r.sector;
  }
  if (r.groupMode === "apps" || r.groupMode === "processes") {
    base.groupMode = r.groupMode;
  }
  return base;
}

export interface PerformanceCheck {
  id: "memory" | "cpu" | "gpu" | "storage";
  label: string;
  status: string;
  detail: string;
  level: PerformanceLevel;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const gib = 1073741824;
  const mib = 1048576;
  const kib = 1024;
  if (bytes >= gib) return `${(bytes / gib).toFixed(bytes >= 10 * gib ? 1 : 2)} GiB`;
  if (bytes >= mib) return `${(bytes / mib).toFixed(bytes >= 100 * mib ? 0 : 1)} MiB`;
  if (bytes >= kib) return `${(bytes / kib).toFixed(0)} KiB`;
  return `${Math.round(bytes)} B`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const clamped = Math.max(0, Math.min(100, value));
  if (clamped > 0 && clamped < 0.1) return "<0.1%";
  return `${clamped.toFixed(digits)}%`;
}

export function formatRunTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatSampleClock(timestamp: number | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "—";
  const d = new Date(timestamp);
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function getSectorEntries(
  snapshot: ProcessSnapshot | null,
  sector: ConsumerSector,
  groupMode: MonitorGroupMode,
): ProcessEntry[] {
  if (!snapshot) return [];
  if (groupMode === "apps") {
    if (sector === "memory") return snapshot.topMemory;
    if (sector === "cpu") return snapshot.topCpu;
    return snapshot.topGpu;
  }
  if (sector === "memory") return snapshot.topMemoryProcesses;
  if (sector === "cpu") return snapshot.topCpuProcesses;
  return snapshot.topGpuProcesses;
}

export function classifyUsageLevel(pct: number | null | undefined): PerformanceLevel {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "unavailable";
  if (pct >= 90) return "high";
  if (pct >= 75) return "elevated";
  return "normal";
}

export function buildPerformanceChecks(
  stats: MachineStats | undefined,
  snapshot: ProcessSnapshot | null,
  peakCpu: number | null,
): PerformanceCheck[] {
  const checks: PerformanceCheck[] = [];

  const totalMem = snapshot?.totalMemory ?? stats?.total ?? 0;
  const usedMem = snapshot?.usedMemory ?? stats?.used ?? 0;
  const memPct = totalMem > 0 ? Math.max(0, Math.min(100, (usedMem / totalMem) * 100)) : null;
  const memLevel = classifyUsageLevel(memPct);
  const swapDetail =
    snapshot && snapshot.swapTotal > 0
      ? ` · swap ${formatBytes(snapshot.swapUsed)} / ${formatBytes(snapshot.swapTotal)}`
      : "";
  checks.push({
    id: "memory",
    label: "Memory pressure",
    status:
      memLevel === "high"
        ? "High"
        : memLevel === "elevated"
          ? "Elevated"
          : memLevel === "normal"
            ? "Normal"
            : "Waiting",
    detail:
      memPct !== null
        ? `${memPct.toFixed(1)}% used (${formatBytes(usedMem)} / ${formatBytes(totalMem)})${swapDetail}`
        : "Waiting for sample",
    level: memLevel,
  });

  const cpuPct = stats?.cpu ?? snapshot?.cpuUsage ?? null;
  const cpuLevel = classifyUsageLevel(cpuPct);
  const peakText = peakCpu !== null && Number.isFinite(peakCpu) ? ` · peak ${peakCpu.toFixed(1)}%` : "";
  checks.push({
    id: "cpu",
    label: "CPU headroom",
    status:
      cpuLevel === "high"
        ? "Saturated"
        : cpuLevel === "elevated"
          ? "Busy"
          : cpuLevel === "normal"
            ? "Healthy"
            : "Waiting",
    detail:
      cpuPct !== null
        ? `${cpuPct.toFixed(1)}% across ${stats?.cores ?? snapshot?.cores ?? 0} logical CPUs${peakText}`
        : "Waiting for sample",
    level: cpuLevel,
  });

  const gpuPct = snapshot ? snapshot.gpuUsage : (stats?.gpu ?? null);
  const gpuLevel = classifyUsageLevel(gpuPct);
  checks.push({
    id: "gpu",
    label: "GPU telemetry",
    status:
      gpuPct === null
        ? "Unavailable"
        : gpuLevel === "high"
          ? "Heavy"
          : gpuLevel === "elevated"
            ? "Active"
            : "Ready",
    detail: snapshot
      ? gpuPct !== null
        ? `${gpuPct.toFixed(1)}% · ${snapshot.gpuSource}`
        : (snapshot.gpuPerProcessNote ?? `Source: ${snapshot.gpuSource}`)
      : gpuPct !== null
        ? `${gpuPct.toFixed(1)}% busiest engine`
        : "No GPU counter reported",
    level: gpuLevel,
  });

  const disks = (stats?.disks ?? []).filter((d) => d.total > 0);
  if (disks.length > 0) {
    const busiest = disks.reduce((worst, cur) => {
      const curUsed = 1 - cur.free / cur.total;
      const worstUsed = 1 - worst.free / worst.total;
      return curUsed > worstUsed ? cur : worst;
    });
    const usedPct = Math.max(0, Math.min(100, (1 - busiest.free / busiest.total) * 100));
    const diskLevel = classifyUsageLevel(usedPct);
    checks.push({
      id: "storage",
      label: "Storage space",
      status: diskLevel === "high" ? "Low space" : diskLevel === "elevated" ? "Watch" : "Healthy",
      detail: `${busiest.name} ${formatBytes(busiest.free)} free (${usedPct.toFixed(0)}% used)`,
      level: diskLevel,
    });
  } else {
    checks.push({
      id: "storage",
      label: "Storage space",
      status: "Waiting",
      detail: "No fixed volumes reported",
      level: "unavailable",
    });
  }

  return checks;
}

export function entryDisplaySubtitle(entry: ProcessEntry, groupMode: MonitorGroupMode): string {
  if (groupMode === "apps") {
    return entry.processCount > 1
      ? `${entry.processCount} procs · PID ${entry.pid}`
      : `PID ${entry.pid}`;
  }
  return `PID ${entry.pid}`;
}

export function entryBarPercent(
  entry: ProcessEntry,
  sector: ConsumerSector,
): number {
  if (sector === "memory") return Math.max(0, Math.min(100, entry.memoryPercent));
  if (sector === "cpu") return Math.max(0, Math.min(100, entry.cpu));
  return Math.max(0, Math.min(100, entry.gpu ?? 0));
}

export function entryPrimaryTooltip(entry: ProcessEntry): string {
  const lines = [
    entry.rawName && entry.rawName !== entry.name ? `${entry.name} (${entry.rawName})` : entry.name,
    `PID: ${entry.pid}${entry.processCount > 1 ? ` (${entry.processCount} processes grouped)` : ""}`,
    `Memory: ${formatBytes(entry.memory)} (${formatPercent(entry.memoryPercent)})`,
    `CPU: ${formatPercent(entry.cpu)}`,
    `GPU: ${entry.gpu === null ? "Unavailable" : formatPercent(entry.gpu)}`,
  ];
  if (entry.runTime > 0) lines.push(`Uptime: ${formatRunTime(entry.runTime)}`);
  return lines.join("\n");
}

export function formatPortEndpoint(address: string, port: number): string {
  return address.includes(":") ? `[${address}]:${port}` : `${address}:${port}`;
}

export function buildLocalhostUrl(port: number, address = "localhost"): string {
  const host = address === "::" ? "::1" : address === "0.0.0.0" ? "127.0.0.1" : address;
  return `http://${formatPortEndpoint(host, port)}`;
}

export function portRowKey(entry: Pick<ListeningPortEntry, "protocol" | "port" | "pid">): string {
  return `${entry.protocol}-${entry.port}-${entry.pid}`;
}

export function defaultPortSortDirection(key: PortSortKey): SortDirection {
  return key === "memory" || key === "uptime" ? "desc" : "asc";
}

export function nextPortSort(
  current: PortSortState | null,
  key: PortSortKey,
): PortSortState | null {
  const initial = defaultPortSortDirection(key);
  if (!current || current.key !== key) {
    return { key, direction: initial };
  }
  if (current.direction === initial) {
    return { key, direction: initial === "asc" ? "desc" : "asc" };
  }
  return null;
}

function comparePositiveMetric(a: number, b: number, direction: SortDirection): number {
  const aValid = Number.isFinite(a) && a > 0;
  const bValid = Number.isFinite(b) && b > 0;
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return direction === "asc" ? a - b : b - a;
}

export function sortListeningPorts(
  entries: readonly ListeningPortEntry[],
  sort: PortSortState | null,
): ListeningPortEntry[] {
  const list = [...entries];
  if (!sort) return list;
  const factor = sort.direction === "asc" ? 1 : -1;
  return list.sort((a, b) => {
    switch (sort.key) {
      case "port":
        return (
          (a.port - b.port) * factor ||
          a.protocol.localeCompare(b.protocol) * factor ||
          a.pid - b.pid
        );
      case "name":
        return (
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) * factor ||
          (a.cmdline ?? "").localeCompare(b.cmdline ?? "", undefined, { sensitivity: "base" }) *
            factor ||
          a.port - b.port
        );
      case "pid":
        return (a.pid - b.pid) * factor || a.port - b.port;
      case "memory":
        return comparePositiveMetric(a.memory, b.memory, sort.direction) || a.port - b.port;
      case "uptime":
        return comparePositiveMetric(a.runTime, b.runTime, sort.direction) || a.port - b.port;
    }
  });
}

export function filterListeningPorts(
  entries: readonly ListeningPortEntry[],
  filter: "dev" | "all",
  query: string,
): ListeningPortEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filter === "dev" && entry.category !== "dev" && entry.category !== "database") {
      return false;
    }
    if (!q) return true;
    return (
      String(entry.port).includes(q) ||
      String(entry.pid).includes(q) ||
      entry.name.toLowerCase().includes(q) ||
      entry.rawName.toLowerCase().includes(q) ||
      entry.address.toLowerCase().includes(q) ||
      (entry.cmdline?.toLowerCase().includes(q) ?? false)
    );
  });
}
