import { expect, test } from "bun:test";
import {
  buildLocalhostUrl,
  buildPerformanceChecks,
  classifyUsageLevel,
  defaultMonitorViewPrefs,
  entryBarPercent,
  entryDisplaySubtitle,
  entryPrimaryTooltip,
  filterListeningPorts,
  formatBytes,
  formatPercent,
  formatRunTime,
  getSectorEntries,
  nextPortSort,
  normalizeMonitorViewPrefs,
  portRowKey,
  sortListeningPorts,
} from "../src/lib/monitor";
import type {
  ListeningPortEntry,
  MachineStats,
  ProcessEntry,
  ProcessSnapshot,
} from "../src/lib/preferences";

const gib = 1073741824;

function makeEntry(overrides: Partial<ProcessEntry>): ProcessEntry {
  return {
    pid: 100,
    name: "Code",
    rawName: "Code.exe",
    processCount: 1,
    cpu: 10,
    memory: 2 * gib,
    memoryPercent: 12.5,
    gpu: 4.5,
    runTime: 3665,
    ...overrides,
  };
}

const sampleSnapshot: ProcessSnapshot = {
  timestamp: 1735461338000,
  os: "windows",
  totalMemory: 16 * gib,
  usedMemory: 12.5 * gib,
  availableMemory: 3.5 * gib,
  swapUsed: 1 * gib,
  swapTotal: 4 * gib,
  cores: 8,
  processCount: 180,
  cpuUsage: 42.3,
  gpuUsage: 19.2,
  gpuSource: "Windows PDH",
  gpuPerProcessAvailable: true,
  gpuPerProcessNote: null,
  warmingUp: false,
  topMemory: [makeEntry({ name: "Google Chrome", processCount: 14, memory: 4 * gib, memoryPercent: 25 })],
  topCpu: [makeEntry({ name: "rustc", pid: 400, cpu: 31.2 })],
  topGpu: [makeEntry({ name: "Blender", pid: 900, gpu: 18.4 })],
  topMemoryProcesses: [makeEntry({ name: "chrome", rawName: "chrome.exe", pid: 222 })],
  topCpuProcesses: [makeEntry({ name: "rustc", rawName: "rustc.exe", pid: 400, cpu: 31.2 })],
  topGpuProcesses: [makeEntry({ name: "blender", rawName: "blender.exe", pid: 900, gpu: 18.4 })],
};

const sampleStats: MachineStats = {
  cpu: 42.3,
  gpu: 19.2,
  used: 12.5 * gib,
  total: 16 * gib,
  cores: 8,
  up: 1024,
  down: 2048,
  uptime: 7200,
  disks: [
    { name: "C:\\", total: 500 * gib, free: 40 * gib },
    { name: "D:\\", total: 1000 * gib, free: 600 * gib },
  ],
};

test("format helpers handle byte units, small percentages, and run times", () => {
  expect(formatBytes(0)).toBe("0 B");
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(2048)).toBe("2 KiB");
  expect(formatBytes(25 * 1048576)).toBe("25.0 MiB");
  expect(formatBytes(2.5 * gib)).toBe("2.50 GiB");
  expect(formatBytes(12.4 * gib)).toBe("12.4 GiB");

  expect(formatPercent(null)).toBe("—");
  expect(formatPercent(0)).toBe("0.0%");
  expect(formatPercent(0.04)).toBe("<0.1%");
  expect(formatPercent(18.44)).toBe("18.4%");
  expect(formatPercent(120)).toBe("100.0%");

  expect(formatRunTime(0)).toBe("—");
  expect(formatRunTime(45)).toBe("45s");
  expect(formatRunTime(125)).toBe("2m 5s");
  expect(formatRunTime(3720)).toBe("1h 2m");
  expect(formatRunTime(90000)).toBe("1d 1h");
});

test("getSectorEntries switches cleanly between grouped apps and raw processes", () => {
  expect(getSectorEntries(sampleSnapshot, "memory", "apps")[0].name).toBe("Google Chrome");
  expect(getSectorEntries(sampleSnapshot, "memory", "processes")[0].name).toBe("chrome");
  expect(getSectorEntries(sampleSnapshot, "cpu", "apps")[0].name).toBe("rustc");
  expect(getSectorEntries(sampleSnapshot, "gpu", "apps")[0].name).toBe("Blender");
  expect(getSectorEntries(null, "memory", "apps")).toEqual([]);
});

test("buildPerformanceChecks classifies pressure, headroom, GPU source, and disk space", () => {
  expect(classifyUsageLevel(null)).toBe("unavailable");
  expect(classifyUsageLevel(50)).toBe("normal");
  expect(classifyUsageLevel(75)).toBe("elevated");
  expect(classifyUsageLevel(92)).toBe("high");

  const checks = buildPerformanceChecks(sampleStats, sampleSnapshot, 88.5);
  const byId = Object.fromEntries(checks.map((c) => [c.id, c]));

  expect(byId.memory.level).toBe("elevated");
  expect(byId.memory.status).toBe("Elevated");
  expect(byId.memory.detail).toContain("swap");

  expect(byId.cpu.level).toBe("normal");
  expect(byId.cpu.detail).toContain("peak 88.5%");

  expect(byId.gpu.level).toBe("normal");
  expect(byId.gpu.detail).toContain("Windows PDH");

  expect(byId.storage.level).toBe("high");
  expect(byId.storage.status).toBe("Low space");
  expect(byId.storage.detail).toContain("C:\\");

  const macFallback = buildPerformanceChecks(
    { ...sampleStats, gpu: null },
    {
      ...sampleSnapshot,
      os: "macos",
      gpuUsage: null,
      gpuSource: "macOS IOAccelerator",
      gpuPerProcessAvailable: false,
      gpuPerProcessNote: "Per-app GPU utilization is not exposed by this Mac's IOAccelerator driver.",
    },
    null,
  );
  const macGpu = macFallback.find((c) => c.id === "gpu")!;
  expect(macGpu.level).toBe("unavailable");
  expect(macGpu.status).toBe("Unavailable");
  expect(macGpu.detail).toContain("IOAccelerator");
});

test("entry display helpers format grouped subtitle, bar share, and tooltip", () => {
  const grouped = makeEntry({ name: "Google Chrome", rawName: "Google Chrome Helper", processCount: 12, pid: 555 });
  expect(entryDisplaySubtitle(grouped, "apps")).toBe("12 procs · PID 555");
  expect(entryDisplaySubtitle(grouped, "processes")).toBe("PID 555");

  expect(entryBarPercent(grouped, "memory")).toBe(12.5);
  expect(entryBarPercent(grouped, "cpu")).toBe(10);
  expect(entryBarPercent(grouped, "gpu")).toBe(4.5);

  const tip = entryPrimaryTooltip(grouped);
  expect(tip).toContain("Google Chrome (Google Chrome Helper)");
  expect(tip).toContain("12 processes grouped");
  expect(tip).toContain("Memory:");
  expect(tip).toContain("CPU:");
  expect(tip).toContain("GPU:");
  expect(tip).toContain("Uptime: 1h 1m");
});

test("monitor view prefs default to simple hidden details and normalize safely", () => {
  const defaults = defaultMonitorViewPrefs();
  expect(defaults).toEqual({
    showChecks: false,
    showStorage: false,
    showDetails: false,
    showToggles: false,
    sector: "memory",
    groupMode: "apps",
  });
  expect(normalizeMonitorViewPrefs(null)).toEqual(defaults);
  expect(
    normalizeMonitorViewPrefs({
      showChecks: true,
      showStorage: "bad",
      showDetails: true,
      sector: "cpu",
      groupMode: "processes",
    }),
  ).toEqual({
    showChecks: true,
    showStorage: false,
    showDetails: true,
    showToggles: false,
    sector: "cpu",
    groupMode: "processes",
  });
  expect(normalizeMonitorViewPrefs({ sector: "invalid", groupMode: "nope" })).toEqual(defaults);
  expect(normalizeMonitorViewPrefs({ sector: "ports" }).sector).toBe("ports");
});

test("filterListeningPorts filters dev/database vs all and searches port, name, and cmdline", () => {
  const ports: ListeningPortEntry[] = [
    {
      port: 5173,
      protocol: "tcp",
      address: "127.0.0.1",
      ipVersions: ["v4", "v6"],
      pid: 1001,
      name: "node",
      rawName: "node.exe",
      exePath: null,
      cmdline: "node node_modules/vite/bin/vite.js --port 5173",
      cwd: null,
      memory: 120 * 1048576,
      cpu: 1.2,
      runTime: 600,
      category: "dev",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
    {
      port: 5432,
      protocol: "tcp",
      address: "127.0.0.1",
      ipVersions: ["v4"],
      pid: 2002,
      name: "postgres",
      rawName: "postgres.exe",
      exePath: null,
      cmdline: null,
      cwd: null,
      memory: 80 * 1048576,
      cpu: 0.4,
      runTime: 3600,
      category: "database",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
    {
      port: 135,
      protocol: "tcp",
      address: "0.0.0.0",
      ipVersions: ["v4"],
      pid: 400,
      name: "svchost",
      rawName: "svchost.exe",
      exePath: null,
      cmdline: null,
      cwd: null,
      memory: 20 * 1048576,
      cpu: 0.1,
      runTime: 7200,
      category: "system",
      isLoopback: false,
      isSelf: false,
      canTerminate: false,
    },
  ];

  expect(buildLocalhostUrl(5173)).toBe("http://localhost:5173");
  expect(buildLocalhostUrl(5173, "192.168.1.10")).toBe("http://192.168.1.10:5173");
  expect(buildLocalhostUrl(5173, "0.0.0.0")).toBe("http://127.0.0.1:5173");
  expect(buildLocalhostUrl(5173, "::")).toBe("http://[::1]:5173");
  expect(buildLocalhostUrl(5173, "::1")).toBe("http://[::1]:5173");
  expect(filterListeningPorts(ports, "dev", "").map((p) => p.port)).toEqual([5173, 5432]);
  expect(filterListeningPorts(ports, "all", "").map((p) => p.port)).toEqual([5173, 5432, 135]);
  expect(filterListeningPorts(ports, "all", "vite").map((p) => p.port)).toEqual([5173]);
  expect(filterListeningPorts(ports, "all", "135").map((p) => p.port)).toEqual([135]);
  expect(filterListeningPorts(ports, "dev", "2002").map((p) => p.port)).toEqual([5432]);
});

test("nextPortSort cycles initial direction, opposite direction, and resets to null", () => {
  expect(nextPortSort(null, "port")).toEqual({ key: "port", direction: "asc" });
  expect(nextPortSort({ key: "port", direction: "asc" }, "port")).toEqual({
    key: "port",
    direction: "desc",
  });
  expect(nextPortSort({ key: "port", direction: "desc" }, "port")).toBeNull();

  // Memory and uptime start descending.
  expect(nextPortSort(null, "memory")).toEqual({ key: "memory", direction: "desc" });
  expect(nextPortSort({ key: "memory", direction: "desc" }, "memory")).toEqual({
    key: "memory",
    direction: "asc",
  });
  expect(nextPortSort({ key: "memory", direction: "asc" }, "memory")).toBeNull();

  // Switching columns resets to the new column's default direction.
  expect(nextPortSort({ key: "port", direction: "desc" }, "uptime")).toEqual({
    key: "uptime",
    direction: "desc",
  });
});

test("sortListeningPorts sorts by port, name, pid, memory, and uptime with missing metrics last", () => {
  const ports: ListeningPortEntry[] = [
    {
      port: 8188,
      protocol: "tcp",
      address: "127.0.0.1",
      ipVersions: ["v4"],
      pid: 35440,
      name: "python",
      rawName: "python.exe",
      exePath: null,
      cmdline: null,
      cwd: null,
      memory: 6 * gib,
      cpu: 1.0,
      runTime: 4620,
      category: "dev",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
    {
      port: 1420,
      protocol: "tcp",
      address: "::1",
      ipVersions: ["v6"],
      pid: 12664,
      name: "node",
      rawName: "node.exe",
      exePath: null,
      cmdline: null,
      cwd: null,
      memory: 112 * 1048576,
      cpu: 0.4,
      runTime: 1512,
      category: "dev",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
    {
      port: 5432,
      protocol: "tcp",
      address: "127.0.0.1",
      ipVersions: ["v4", "v6"],
      pid: 8648,
      name: "postgres",
      rawName: "postgres.exe",
      exePath: null,
      cmdline: null,
      cwd: null,
      memory: 0,
      cpu: 0,
      runTime: 0,
      category: "database",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
  ];

  expect(portRowKey(ports[0])).toBe("tcp-8188-35440");
  expect(sortListeningPorts(ports, null).map((p) => p.port)).toEqual([8188, 1420, 5432]);
  expect(sortListeningPorts(ports, { key: "port", direction: "asc" }).map((p) => p.port)).toEqual([
    1420, 5432, 8188,
  ]);
  expect(sortListeningPorts(ports, { key: "port", direction: "desc" }).map((p) => p.port)).toEqual([
    8188, 5432, 1420,
  ]);
  expect(sortListeningPorts(ports, { key: "name", direction: "asc" }).map((p) => p.name)).toEqual([
    "node",
    "postgres",
    "python",
  ]);
  expect(sortListeningPorts(ports, { key: "pid", direction: "asc" }).map((p) => p.pid)).toEqual([
    8648, 12664, 35440,
  ]);
  expect(sortListeningPorts(ports, { key: "memory", direction: "desc" }).map((p) => p.port)).toEqual(
    [8188, 1420, 5432],
  );
  // Missing memory (0 -> "—") stays at the bottom even in ascending sort.
  expect(sortListeningPorts(ports, { key: "memory", direction: "asc" }).map((p) => p.port)).toEqual([
    1420, 8188, 5432,
  ]);
  expect(sortListeningPorts(ports, { key: "uptime", direction: "desc" }).map((p) => p.port)).toEqual(
    [8188, 1420, 5432],
  );
  expect(sortListeningPorts(ports, { key: "uptime", direction: "asc" }).map((p) => p.port)).toEqual([
    1420, 8188, 5432,
  ]);
});
